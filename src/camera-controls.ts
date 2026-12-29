import {
    AudioVolumeControl,
    AudioVolumes,
    MediaObject,
    MixinProvider,
    MotionSensor,
    ObjectDetectionResult,
    ObjectDetectionTypes,
    ObjectDetector,
    ObjectsDetected,
    ScryptedDeviceBase,
    ScryptedDeviceType,
    ScryptedInterface,
    Setting,
    Settings,
    SettingValue,
    TamperSensor,
    VideoCamera,
    WritableDeviceState,
} from '@scrypted/sdk';
import { SettingsMixinDeviceBase } from '@scrypted/sdk/settings-mixin';
import { StorageSettings } from '@scrypted/sdk/storage-settings';
import {
    cameraFieldForSetting,
    clampDetectionLevel,
    detectionCatalog,
    detectionSettingKey,
    isOnValue,
    parseDetectionSettingKey,
    toOnOff,
    type DetectionDefinition,
} from './detection-catalog';
import { VigiEventSubscription } from './event-subscription';
import { VigiCameraEvent } from './openapi-events';
import { defaultOpenApiPort, VigiOpenApiClient } from './openapi-client';
import {
    detectConnectionSettings,
    getControlsMixinInterfaces,
    resolveOpenApiConnectionSettings,
    withTimeout,
} from './settings-utils';
import { describeVigiError, VigiError } from './vigi-error';

const motionHoldMilliseconds = 15_000;
const connectionKeys = ['host', 'username', 'password', 'port', 'allowSelfSignedCertificate'];

interface DetectionState {
    definition: DetectionDefinition;
    values: Record<string, unknown>;
}

class VigiCameraControlsMixin extends SettingsMixinDeviceBase<VideoCamera & Settings> implements MotionSensor, TamperSensor, ObjectDetector, AudioVolumeControl {
    private disposed = false;
    private client?: VigiOpenApiClient;
    private detections: DetectionState[] = [];
    private speakerVolume?: number;
    private microphoneVolume?: number;
    private motionTimer?: NodeJS.Timeout;
    private tamperTimer?: NodeJS.Timeout;
    private startPromise?: Promise<void>;
    private subscription = new VigiEventSubscription(this.console, () => this.getClient(), event => this.handleCameraEvent(event));

    storageSettings = new StorageSettings(this, {
        host: {
            subgroup: 'Connection',
            title: 'Host',
            placeholder: 'Use camera IP',
            description: 'Optional override. Leave empty to use the mixed camera IP, host, address, or RTSP URL host.',
        },
        username: {
            subgroup: 'Connection',
            title: 'Username',
            placeholder: 'Use camera username',
            description: 'Optional override. VIGI OpenAPI currently requires this to resolve to admin.',
        },
        password: {
            subgroup: 'Connection',
            title: 'Admin Password',
            type: 'password',
            placeholder: 'Use camera password',
            description: 'Optional override. Leave empty to use the mixed camera password.',
        },
        port: {
            subgroup: 'Connection',
            title: 'OpenAPI Port',
            type: 'number',
            defaultValue: defaultOpenApiPort,
            range: [1, 65535],
            description: 'The VIGI OpenAPI control port. The default is 20443. Enable OpenAPI on the camera web page first.',
        },
        eventPush: {
            subgroup: 'Events',
            title: 'Event Push',
            type: 'boolean',
            defaultValue: true,
            description: 'Keep camera message push enabled for detections that are already on, then subscribe to motion and smart-detection events.',
        },
        allowSelfSignedCertificate: {
            subgroup: 'Connection',
            title: 'Allow Self-Signed Certificate',
            type: 'boolean',
            defaultValue: true,
            description: 'VIGI OpenAPI uses the camera\'s local HTTPS certificate, which is usually self-signed. Turn this off only if the camera certificate is trusted by Scrypted.',
        },
    });

    constructor(options: ConstructorParameters<typeof SettingsMixinDeviceBase<VideoCamera & Settings>>[0]) {
        super(options);
        this.motionDetected = false;
        this.tampered = false;
        process.nextTick(() => {
            this.startPromise = this.start().catch(error => {
                this.console.error('VIGI Camera Controls failed to start:', describeVigiError(error));
            });
        });
    }

    async setAudioVolumes(audioVolumes: AudioVolumes): Promise<void> {
        const client = await this.getClient();
        if (audioVolumes.speaker !== undefined || audioVolumes.intercom !== undefined) {
            const volume = this.normalizeVolume(audioVolumes.speaker ?? audioVolumes.intercom);
            await client.request('setSpeakerVolume', { volume });
            this.speakerVolume = volume;
        }
        if (audioVolumes.microphone !== undefined) {
            const volume = this.normalizeVolume(audioVolumes.microphone);
            await client.request('setMicrophoneVolume', { volume });
            this.microphoneVolume = volume;
        }
        this.publishVolumes();
    }

    async getObjectTypes(): Promise<ObjectDetectionTypes> {
        const classes = new Set(['motion']);
        for (const detection of this.detections)
            classes.add(detection.definition.objectClass);
        return { classes: [...classes] };
    }

    async getDetectionInput(_detectionId: string, _eventId?: any): Promise<MediaObject> {
        const camera = this.mixinDevice as VideoCamera & { takePicture?: () => Promise<MediaObject> };
        if (typeof camera.takePicture !== 'function')
            throw new VigiError('The mixed camera cannot provide a detection snapshot.', 'config');
        return camera.takePicture();
    }

    async getMixinSettings(): Promise<Setting[]> {
        if (this.disposed)
            return [];

        const [settings, detected] = await Promise.all([
            this.storageSettings.getSettings(),
            this.getDetectedConnectionSettings().catch(() => undefined),
        ]);

        for (const setting of settings) {
            if (setting.key === 'host' && detected?.host) {
                setting.placeholder = detected.host;
                setting.description = `Optional override. Currently detected from the mixed camera as ${detected.host}.`;
            }
            else if (setting.key === 'username' && detected?.username) {
                setting.placeholder = detected.username;
                setting.description = `Optional override. Currently detected from the mixed camera as ${detected.username}. VIGI OpenAPI requires admin.`;
            }
            else if (setting.key === 'password' && detected?.password) {
                setting.placeholder = 'Using mixed camera password';
                setting.description = 'Optional override. A password was detected from the mixed camera settings.';
            }
        }

        try {
            await withTimeout(this.refreshCameraState(), 8000, 'Timed out reading VIGI camera controls.');
            settings.push(...this.liveSettings());
        }
        catch (error) {
            settings.push({
                key: 'controlsError',
                title: 'Camera Controls',
                value: describeVigiError(error),
                group: 'VIGI Camera Controls',
                readonly: true,
                description: 'Enable OpenAPI on the camera, confirm port 20443 is reachable, and use the local admin account.',
            });
        }

        return settings;
    }

    async putMixinSetting(key: string, value: SettingValue): Promise<boolean | void> {
        if (this.disposed)
            return false;

        if (connectionKeys.includes(key) || key === 'eventPush') {
            const result = await this.storageSettings.putSetting(key, value);
            await this.restart();
            return result;
        }

        if (key === 'speakerVolume' || key === 'microphoneVolume') {
            const volume = this.normalizeVolume(value);
            const client = await this.getClient();
            if (key === 'speakerVolume') {
                await client.request('setSpeakerVolume', { volume });
                this.speakerVolume = volume;
            }
            else {
                await client.request('setMicrophoneVolume', { volume });
                this.microphoneVolume = volume;
            }
            this.publishVolumes();
            return true;
        }

        const parsed = parseDetectionSettingKey(key);
        if (!parsed)
            return false;

        const detection = this.detections.find(item => item.definition.id === parsed.id);
        if (!detection)
            throw new VigiError('That VIGI detection is not available on this camera.', 'config');

        const cameraField = cameraFieldForSetting(parsed.field);
        let nextValue: string | number;
        try {
            nextValue = parsed.field === 'sensitivity' || parsed.field === 'threshold'
                ? clampDetectionLevel(value, detection.definition.title)
                : toOnOff(value);
        }
        catch (error) {
            throw new VigiError(error instanceof Error ? error.message : String(error), 'config');
        }
        await this.writeDetection(detection, { [cameraField]: nextValue });
        return true;
    }

    async dispose(): Promise<void> {
        if (this.disposed)
            return;
        this.disposed = true;
        await this.stopRuntime();
    }

    private async start(): Promise<void> {
        if (this.disposed)
            return;
        await this.refreshCameraState();
        if (this.storageSettings.values.eventPush !== false)
            await this.ensureEventPush();
        this.subscription.start();
        this.console.log('VIGI Camera Controls started.');
    }

    private async restart(): Promise<void> {
        await this.stopRuntime();
        if (this.disposed)
            return;
        this.startPromise = this.start().catch(error => {
            this.console.error('VIGI Camera Controls failed to restart:', describeVigiError(error));
        });
        await this.startPromise;
    }

    private async stopRuntime(): Promise<void> {
        await this.subscription.stop();
        this.client?.close();
        this.client = undefined;
        if (this.motionTimer)
            clearTimeout(this.motionTimer);
        if (this.tamperTimer)
            clearTimeout(this.tamperTimer);
        this.motionTimer = undefined;
        this.tamperTimer = undefined;
        this.motionDetected = false;
        this.tampered = false;
    }

    private async refreshCameraState(): Promise<void> {
        const client = await this.getClient();
        await this.refreshVolumes(client);
        this.detections = await this.readDetections(client);
        this.publishVolumes();
    }

    private async refreshVolumes(client: VigiOpenApiClient): Promise<void> {
        this.speakerVolume = undefined;
        this.microphoneVolume = undefined;
        try {
            const capability = await client.request('getAudioCapability');
            const speakerSupported = capability.result?.speaker?.volume?.toString() !== '0';
            const microphoneSupported = capability.result?.microphone?.volume?.toString() !== '0';
            if (speakerSupported)
                this.speakerVolume = this.readVolume(await client.request('getSpeakerVolume'));
            if (microphoneSupported)
                this.microphoneVolume = this.readVolume(await client.request('getMicrophoneVolume'));
        }
        catch {
            try {
                this.speakerVolume = this.readVolume(await client.request('getSpeakerVolume'));
            }
            catch {
                // Cameras without a speaker simply omit the volume control.
            }
            try {
                this.microphoneVolume = this.readVolume(await client.request('getMicrophoneVolume'));
            }
            catch {
                // Cameras without a microphone omit that control.
            }
        }
    }

    private async readDetections(client: VigiOpenApiClient): Promise<DetectionState[]> {
        const detections: DetectionState[] = [];

        for (const definition of detectionCatalog) {
            try {
                const response = await client.request(definition.getMethod);
                detections.push({
                    definition,
                    values: response.result && typeof response.result === 'object' ? response.result : {},
                });
            }
            catch (error) {
                if (error instanceof VigiError && (error.code === -10003 || error.code === -10030))
                    continue;
                throw error;
            }
        }

        return detections;
    }

    private liveSettings(): Setting[] {
        const settings: Setting[] = [];
        if (this.speakerVolume !== undefined) {
            settings.push({
                key: 'speakerVolume',
                title: 'Speaker Volume',
                subgroup: 'Audio',
                type: 'number',
                range: [0, 100],
                value: this.speakerVolume,
                description: 'Camera speaker volume used for talkback and camera audio alarms.',
            });
        }
        if (this.microphoneVolume !== undefined) {
            settings.push({
                key: 'microphoneVolume',
                title: 'Microphone Volume',
                subgroup: 'Audio',
                type: 'number',
                range: [0, 100],
                value: this.microphoneVolume,
            });
        }

        for (const detection of this.detections) {
            const { definition, values } = detection;
            if (definition.fields.includes('enabled')) {
                settings.push({
                    key: detectionSettingKey(definition.id, 'enabled'),
                    title: definition.title,
                    subgroup: definition.title,
                    type: 'boolean',
                    value: isOnValue(values.enabled),
                });
            }
            if (definition.fields.includes('sensitivity') && values.sensitivity !== undefined) {
                settings.push({
                    key: detectionSettingKey(definition.id, 'sensitivity'),
                    title: 'Sensitivity',
                    subgroup: definition.title,
                    type: 'number',
                    range: [1, 100],
                    value: Number(values.sensitivity),
                });
            }
            if (definition.fields.includes('threshold') && values.threshold !== undefined) {
                settings.push({
                    key: detectionSettingKey(definition.id, 'threshold'),
                    title: 'Threshold',
                    subgroup: definition.title,
                    type: 'number',
                    range: [1, 100],
                    value: Number(values.threshold),
                });
            }
            if (definition.fields.includes('sound_alarm_enabled')) {
                settings.push({
                    key: detectionSettingKey(definition.id, 'soundAlarm'),
                    title: 'Sound Alarm',
                    subgroup: definition.title,
                    type: 'boolean',
                    value: isOnValue(values.sound_alarm_enabled),
                });
            }
            if (definition.fields.includes('light_alarm_enabled')) {
                settings.push({
                    key: detectionSettingKey(definition.id, 'lightAlarm'),
                    title: 'Light Alarm',
                    subgroup: definition.title,
                    type: 'boolean',
                    value: isOnValue(values.light_alarm_enabled),
                });
            }
            if (definition.fields.includes('msg_push_enabled')) {
                settings.push({
                    key: detectionSettingKey(definition.id, 'msgPush'),
                    title: 'Message Push',
                    subgroup: definition.title,
                    type: 'boolean',
                    value: values.msg_push_enabled === undefined ? true : isOnValue(values.msg_push_enabled),
                    description: 'Required for Scrypted motion and detection events.',
                });
            }
        }

        return settings;
    }

    private async writeDetection(detection: DetectionState, patch: Record<string, unknown>): Promise<void> {
        const client = await this.getClient();
        const current = await client.request(detection.definition.getMethod);
        const values = {
            ...(current.result && typeof current.result === 'object' ? current.result : detection.values),
            ...patch,
        };
        const params: Record<string, unknown> = {};
        for (const field of detection.definition.fields) {
            if (values[field] !== undefined)
                params[field] = values[field];
        }
        await client.request(detection.definition.setMethod, params);
        detection.values = values;
    }

    private async ensureEventPush(): Promise<void> {
        for (const detection of this.detections) {
            if (!detection.definition.fields.includes('msg_push_enabled'))
                continue;
            if (!isOnValue(detection.values.enabled))
                continue;
            if (isOnValue(detection.values.msg_push_enabled))
                continue;
            try {
                await this.writeDetection(detection, { msg_push_enabled: 'on' });
            }
            catch (error) {
                this.console.error(`Could not enable message push for ${detection.definition.title}:`, describeVigiError(error));
            }
        }
    }

    private handleCameraEvent(event: VigiCameraEvent): void {
        this.motionDetected = true;
        this.onDeviceEvent(ScryptedInterface.MotionSensor, true).catch(() => undefined);
        if (this.motionTimer)
            clearTimeout(this.motionTimer);
        this.motionTimer = setTimeout(() => {
            this.motionDetected = false;
            this.onDeviceEvent(ScryptedInterface.MotionSensor, false).catch(() => undefined);
        }, motionHoldMilliseconds);

        if (event.tamper) {
            this.tampered = 'cover';
            this.onDeviceEvent(ScryptedInterface.TamperSensor, 'cover').catch(() => undefined);
            if (this.tamperTimer)
                clearTimeout(this.tamperTimer);
            this.tamperTimer = setTimeout(() => {
                this.tampered = false;
                this.onDeviceEvent(ScryptedInterface.TamperSensor, false).catch(() => undefined);
            }, motionHoldMilliseconds);
        }

        const detection: ObjectDetectionResult = {
            className: event.objectClass,
            score: 1,
        };
        const detected: ObjectsDetected = {
            timestamp: Date.now(),
            detectionId: `${event.detectionId || 'event'}-${event.time || Date.now()}`,
            detections: [detection],
        };
        this.onDeviceEvent(ScryptedInterface.ObjectDetector, detected).catch(() => undefined);
        this.console.log(`VIGI event: ${event.eventType}`);
    }

    private publishVolumes(): void {
        const audioVolumes: AudioVolumes = {};
        if (this.speakerVolume !== undefined) {
            audioVolumes.speaker = this.speakerVolume;
            audioVolumes.intercom = this.speakerVolume;
        }
        if (this.microphoneVolume !== undefined)
            audioVolumes.microphone = this.microphoneVolume;
        this.audioVolumes = audioVolumes;
    }

    private readVolume(response: { result?: { volume?: unknown } }): number {
        return this.normalizeVolume(response.result?.volume);
    }

    private normalizeVolume(value: unknown): number {
        const volume = Number(value);
        if (!Number.isFinite(volume))
            throw new VigiError('VIGI volume must be a number from 0 to 100.', 'config');
        return Math.max(0, Math.min(100, Math.round(volume)));
    }

    private async getClient(): Promise<VigiOpenApiClient> {
        if (this.client)
            return this.client;
        const connection = await this.getConnectionSettings();
        this.client = new VigiOpenApiClient({
            ...connection,
            allowSelfSignedCertificate: this.storageSettings.values.allowSelfSignedCertificate !== false,
        });
        return this.client;
    }

    private async getConnectionSettings() {
        const detected = await this.getDetectedConnectionSettings();
        return resolveOpenApiConnectionSettings({
            host: this.storageSettings.values.host,
            username: this.storageSettings.values.username,
            password: this.storageSettings.values.password,
            port: this.storageSettings.values.port,
        }, detected);
    }

    private async getDetectedConnectionSettings() {
        try {
            return detectConnectionSettings(await withTimeout(this.mixinDevice.getSettings(), 5000));
        }
        catch {
            return {};
        }
    }
}

export class VigiCameraControlsProvider extends ScryptedDeviceBase implements MixinProvider {
    async canMixin(type: ScryptedDeviceType, interfaces: string[]): Promise<string[] | undefined> {
        return getControlsMixinInterfaces(type, interfaces);
    }

    async getMixin(mixinDevice: VideoCamera & Settings, mixinDeviceInterfaces: ScryptedInterface[], mixinDeviceState: WritableDeviceState): Promise<any> {
        return new VigiCameraControlsMixin({
            mixinProviderNativeId: this.nativeId,
            group: 'VIGI Camera Controls',
            groupKey: 'vigi-controls',
            mixinDevice,
            mixinDeviceInterfaces,
            mixinDeviceState,
        });
    }

    async releaseMixin(id: string, mixinDevice: any): Promise<void> {
        await (mixinDevice as VigiCameraControlsMixin).dispose();
    }
}

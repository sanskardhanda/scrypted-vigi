export type DetectionField =
    | 'enabled'
    | 'sensitivity'
    | 'threshold'
    | 'sound_alarm_enabled'
    | 'light_alarm_enabled'
    | 'msg_push_enabled'
    | 'record_enabled';

export interface DetectionDefinition {
    id: string;
    title: string;
    moduleNames: string[];
    getMethod: string;
    setMethod: string;
    eventType: string;
    fields: DetectionField[];
    objectClass: string;
    tamper?: boolean;
}

const standardAlarmFields: DetectionField[] = [
    'enabled',
    'sound_alarm_enabled',
    'light_alarm_enabled',
    'msg_push_enabled',
    'record_enabled',
];

const sensitiveAlarmFields: DetectionField[] = [
    'enabled',
    'sensitivity',
    'sound_alarm_enabled',
    'light_alarm_enabled',
    'msg_push_enabled',
    'record_enabled',
];

export const detectionCatalog: DetectionDefinition[] = [
    {
        id: 'motion',
        title: 'Motion Detection',
        moduleNames: ['motionDetection', 'MotionDetection'],
        getMethod: 'getMotionDetectionSwitch',
        setMethod: 'setMotionDetectionSwitch',
        eventType: 'MotionDetection',
        fields: sensitiveAlarmFields,
        objectClass: 'motion',
    },
    {
        id: 'people',
        title: 'People Detection',
        moduleNames: ['PeopleDetection', 'peopleDetection'],
        getMethod: 'getPeopleDetectionSwitch',
        setMethod: 'setPeopleDetectionSwitch',
        eventType: 'PeopleDetection',
        fields: sensitiveAlarmFields,
        objectClass: 'person',
    },
    {
        id: 'vehicle',
        title: 'Vehicle Detection',
        moduleNames: ['VehicleDetection', 'vehicleDetection'],
        getMethod: 'getVehicleDetectionSwitch',
        setMethod: 'setVehicleDetectionSwitch',
        eventType: 'VehicleDetection',
        fields: sensitiveAlarmFields,
        objectClass: 'vehicle',
    },
    {
        id: 'tamper',
        title: 'Tamper Detection',
        moduleNames: ['tamperDetection', 'TamperDetection'],
        getMethod: 'getTamperDetectionSwitch',
        setMethod: 'setTamperDetectionSwitch',
        eventType: 'TamperDetection',
        fields: sensitiveAlarmFields,
        objectClass: 'tamper',
        tamper: true,
    },
    {
        id: 'crossline',
        title: 'Line Crossing Detection',
        moduleNames: ['CrossLineDetection', 'crosslineDetection'],
        getMethod: 'getCrosslineDetectionSwitch',
        setMethod: 'setCrosslineDetectionSwitch',
        eventType: 'CrossLineDetection',
        fields: standardAlarmFields,
        objectClass: 'motion',
    },
    {
        id: 'invasion',
        title: 'Intrusion Detection',
        moduleNames: ['InvasionDetection', 'invasionDetection'],
        getMethod: 'getInvasionDetectionSwitch',
        setMethod: 'setInvasionDetectionSwitch',
        eventType: 'InvasionDetection',
        fields: standardAlarmFields,
        objectClass: 'motion',
    },
    {
        id: 'areaEntry',
        title: 'Area Entry Detection',
        moduleNames: ['AreaEntryDetection', 'areaEntryDetection'],
        getMethod: 'getAreaEntryDetectionSwitch',
        setMethod: 'setAreaEntryDetectionSwitch',
        eventType: 'AreaEntryDetection',
        fields: standardAlarmFields,
        objectClass: 'motion',
    },
    {
        id: 'areaLeave',
        title: 'Area Leave Detection',
        moduleNames: ['AreaLeaveDetection', 'areaLeaveDetection'],
        getMethod: 'getAreaLeaveDetectionSwitch',
        setMethod: 'setAreaLeaveDetectionSwitch',
        eventType: 'AreaLeaveDetection',
        fields: standardAlarmFields,
        objectClass: 'motion',
    },
    {
        id: 'dropAndTake',
        title: 'Drop and Take Detection',
        moduleNames: ['DropAndTakeDetection', 'dropAndTakeDetection'],
        getMethod: 'getDropAndTakeDetectionSwitch',
        setMethod: 'setDropAndTakeDetectionSwitch',
        eventType: 'DropAndTakeDetection',
        fields: standardAlarmFields,
        objectClass: 'motion',
    },
    {
        id: 'loiter',
        title: 'Loitering Detection',
        moduleNames: ['LoiterDetection', 'loiterDetection'],
        getMethod: 'getLoiterDetectionSwitch',
        setMethod: 'setLoiterDetectionSwitch',
        eventType: 'LoiterDetection',
        fields: standardAlarmFields,
        objectClass: 'person',
    },
    {
        id: 'sceneChange',
        title: 'Scene Change Detection',
        moduleNames: ['SceneChangeDetection', 'sceneChangeDetection'],
        getMethod: 'getSceneChangeDetectionSwitch',
        setMethod: 'setSceneChangeDetectionSwitch',
        eventType: 'SceneChangeDetection',
        fields: sensitiveAlarmFields,
        objectClass: 'motion',
    },
    {
        id: 'audioAnomaly',
        title: 'Audio Anomaly Detection',
        moduleNames: ['AudioAnomalyDetection', 'audioAnomalyDetection'],
        getMethod: 'getAudioAnomalyDetectionSwitch',
        setMethod: 'setAudioAnomalyDetectionSwitch',
        eventType: 'AudioAnomalyDetection',
        fields: [...sensitiveAlarmFields, 'threshold'],
        objectClass: 'audio',
    },
    {
        id: 'queue',
        title: 'Queue Detection',
        moduleNames: ['QueueDetection', 'queueDetection'],
        getMethod: 'getQueueDetectionSwitch',
        setMethod: 'setQueueDetectionSwitch',
        eventType: 'QueueDetection',
        fields: ['enabled'],
        objectClass: 'person',
    },
];

export const detectionById = new Map(detectionCatalog.map(detection => [detection.id, detection]));

export function detectionSettingKey(id: string, field: 'enabled' | 'sensitivity' | 'threshold' | 'soundAlarm' | 'lightAlarm' | 'msgPush'): string {
    return `detection.${id}.${field}`;
}

export function parseDetectionSettingKey(key: string): { id: string; field: 'enabled' | 'sensitivity' | 'threshold' | 'soundAlarm' | 'lightAlarm' | 'msgPush' } | undefined {
    const match = /^detection\.([A-Za-z]+)\.(enabled|sensitivity|threshold|soundAlarm|lightAlarm|msgPush)$/.exec(key);
    if (!match)
        return;
    return { id: match[1], field: match[2] as 'enabled' | 'sensitivity' | 'threshold' | 'soundAlarm' | 'lightAlarm' | 'msgPush' };
}

export function cameraFieldForSetting(field: 'enabled' | 'sensitivity' | 'threshold' | 'soundAlarm' | 'lightAlarm' | 'msgPush'): DetectionField {
    if (field === 'soundAlarm')
        return 'sound_alarm_enabled';
    if (field === 'lightAlarm')
        return 'light_alarm_enabled';
    if (field === 'msgPush')
        return 'msg_push_enabled';
    return field;
}

export function isOnValue(value: unknown): boolean {
    if (typeof value === 'boolean')
        return value;
    if (typeof value === 'number')
        return value !== 0;
    const text = value?.toString().trim().toLowerCase();
    return text === 'on' || text === 'true' || text === '1';
}

export function toOnOff(value: unknown): 'on' | 'off' {
    return isOnValue(value) ? 'on' : 'off';
}

export function clampDetectionLevel(value: unknown, label: string): number {
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100)
        throw new Error(`${label} must be an integer from 1 to 100.`);
    return parsed;
}

export function findDetectionForEvent(eventType: string): DetectionDefinition | undefined {
    const normalized = eventType.trim();
    if (!normalized)
        return;
    return detectionCatalog.find(detection =>
        normalized === detection.eventType
        || normalized.startsWith(detection.eventType + '_'),
    );
}

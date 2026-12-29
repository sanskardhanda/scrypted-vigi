import { SubscribeMessageParser, VigiCameraEvent } from './openapi-events';
import { VigiOpenApiClient } from './openapi-client';
import { describeVigiError } from './vigi-error';

export interface EventSubscriptionOptions {
    heartbeatSeconds?: number;
    idleTimeoutMilliseconds?: number;
    reconnectDelayMilliseconds?: number;
}

export class VigiEventSubscription {
    private running = false;
    private loop?: Promise<void>;
    private abort?: AbortController;
    private reconnectTimer?: NodeJS.Timeout;
    private idleTimer?: NodeJS.Timeout;

    constructor(
        private readonly console: { log: (...args: any[]) => void; error: (...args: any[]) => void },
        private readonly getClient: () => Promise<VigiOpenApiClient>,
        private readonly onEvent: (event: VigiCameraEvent) => void,
        private readonly options: EventSubscriptionOptions = {},
    ) {}

    start(): void {
        if (this.running)
            return;
        this.running = true;
        this.loop = this.run().catch(error => {
            this.console.error('VIGI event subscription stopped:', describeVigiError(error));
        });
    }

    async stop(): Promise<void> {
        this.running = false;
        this.abort?.abort();
        this.abort = undefined;
        if (this.reconnectTimer)
            clearTimeout(this.reconnectTimer);
        this.reconnectTimer = undefined;
        if (this.idleTimer)
            clearTimeout(this.idleTimer);
        this.idleTimer = undefined;
        await this.loop?.catch(() => undefined);
        this.loop = undefined;
    }

    private async run(): Promise<void> {
        let delay = this.options.reconnectDelayMilliseconds ?? 1000;
        while (this.running) {
            try {
                await this.listenOnce();
                delay = this.options.reconnectDelayMilliseconds ?? 1000;
            }
            catch (error) {
                if (!this.running)
                    return;
                this.console.error('VIGI event subscription disconnected:', describeVigiError(error));
            }
            if (!this.running)
                return;
            await this.wait(delay);
            delay = Math.min(delay * 2, 30_000);
        }
    }

    private async listenOnce(): Promise<void> {
        const client = await this.getClient();
        const abort = new AbortController();
        this.abort = abort;
        const heartbeatSeconds = this.options.heartbeatSeconds ?? 15;
        const stream = await client.subscribe(['all'], heartbeatSeconds, abort.signal);
        const parser = new SubscribeMessageParser();
        const onAbort = () => stream.close();
        abort.signal.addEventListener('abort', onAbort, { once: true });
        this.armIdleTimer(heartbeatSeconds);

        try {
            for await (const chunk of stream.body) {
                if (!this.running || abort.signal.aborted)
                    break;
                this.armIdleTimer(heartbeatSeconds);
                for (const message of parser.feed(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))) {
                    if (message.success === false)
                        throw new Error(`VIGI event subscription failed (${message.errorCode ?? 'unknown'}).`);
                    if (message.event)
                        this.onEvent(message.event);
                }
            }
        }
        finally {
            abort.signal.removeEventListener('abort', onAbort);
            stream.close();
            if (this.idleTimer)
                clearTimeout(this.idleTimer);
            this.idleTimer = undefined;
            if (this.abort === abort)
                this.abort = undefined;
        }
    }

    private armIdleTimer(heartbeatSeconds: number): void {
        if (this.idleTimer)
            clearTimeout(this.idleTimer);
        const timeout = this.options.idleTimeoutMilliseconds ?? Math.max(45_000, heartbeatSeconds * 3000);
        this.idleTimer = setTimeout(() => {
            this.abort?.abort();
        }, timeout);
    }

    private wait(milliseconds: number): Promise<void> {
        return new Promise(resolve => {
            this.reconnectTimer = setTimeout(() => {
                this.reconnectTimer = undefined;
                resolve();
            }, milliseconds);
        });
    }
}

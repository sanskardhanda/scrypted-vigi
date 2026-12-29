import { findDetectionForEvent } from './detection-catalog';

export interface VigiCameraEvent {
    eventType: string;
    time?: number;
    detectionId?: string;
    objectClass: string;
    tamper: boolean;
}

export interface SubscribeMessage {
    heartbeat?: number;
    event?: VigiCameraEvent;
    success?: boolean;
    errorCode?: number;
}

const maxSubscribeBufferBytes = 1 * 1024 * 1024;

export class SubscribeMessageParser {
    private buffer = Buffer.alloc(0);

    feed(chunk: Buffer): SubscribeMessage[] {
        this.buffer = Buffer.concat([this.buffer, chunk]);
        if (this.buffer.length > maxSubscribeBufferBytes)
            this.buffer = this.buffer.subarray(this.buffer.length - maxSubscribeBufferBytes);

        const messages: SubscribeMessage[] = [];
        while (true) {
            const parsed = this.takeMessage();
            if (!parsed)
                break;
            messages.push(parsed);
        }
        return messages;
    }

    private takeMessage(): SubscribeMessage | undefined {
        this.skipNoise();
        if (!this.buffer.length)
            return;

        const jsonStart = this.buffer.indexOf('{');
        if (jsonStart === -1) {
            if (this.buffer.length > 4096)
                this.buffer = this.buffer.subarray(this.buffer.length - 16);
            return;
        }
        if (jsonStart > 0)
            this.buffer = this.buffer.subarray(jsonStart);

        const jsonEnd = findJsonObjectEnd(this.buffer);
        if (jsonEnd === -1)
            return;

        const text = this.buffer.subarray(0, jsonEnd + 1).toString();
        this.buffer = this.buffer.subarray(jsonEnd + 1);

        try {
            return parseSubscribeJson(JSON.parse(text));
        }
        catch {
            return { };
        }
    }

    private skipNoise(): void {
        while (this.buffer.length) {
            if (this.buffer[0] === 0x0d || this.buffer[0] === 0x0a || this.buffer[0] === 0x2d) {
                const headerEnd = this.buffer.indexOf('\r\n\r\n');
                if (this.buffer.subarray(0, 2).toString() === '--' && headerEnd !== -1) {
                    this.buffer = this.buffer.subarray(headerEnd + 4);
                    continue;
                }
                if (this.buffer[0] === 0x0d || this.buffer[0] === 0x0a) {
                    this.buffer = this.buffer.subarray(1);
                    continue;
                }
            }
            break;
        }
    }
}

export function parseSubscribeJson(value: any): SubscribeMessage {
    if (!value || typeof value !== 'object')
        return {};

    const heartbeat = value.Heartbeat ?? value.heartbeat;
    if (heartbeat !== undefined)
        return { heartbeat: Number(heartbeat) || 0 };

    const eventType = value.event_type ?? value.eventType;
    if (typeof eventType === 'string' && eventType.trim()) {
        const detection = findDetectionForEvent(eventType);
        return {
            event: {
                eventType,
                time: value.time !== undefined ? Number(value.time) : undefined,
                detectionId: detection?.id,
                objectClass: detection?.objectClass || 'motion',
                tamper: !!detection?.tamper,
            },
        };
    }

    const errorCode = value.errCode ?? value.error_code;
    if (value.result === 'success' || errorCode === 0 || errorCode === '0')
        return { success: true, errorCode: 0 };
    if (value.result === 'failed' || (errorCode !== undefined && Number(errorCode) !== 0))
        return { success: false, errorCode: Number(errorCode) };

    return {};
}

function findJsonObjectEnd(buffer: Buffer): number {
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = 0; i < buffer.length; i++) {
        const char = buffer[i];
        if (inString) {
            if (escaped)
                escaped = false;
            else if (char === 0x5c)
                escaped = true;
            else if (char === 0x22)
                inString = false;
            continue;
        }
        if (char === 0x22) {
            inString = true;
            continue;
        }
        if (char === 0x7b)
            depth++;
        else if (char === 0x7d) {
            depth--;
            if (depth === 0)
                return i;
        }
    }

    return -1;
}

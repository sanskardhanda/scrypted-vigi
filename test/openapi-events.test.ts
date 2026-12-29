import assert from 'node:assert/strict';
import test from 'node:test';
import { findDetectionForEvent } from '../src/detection-catalog';
import { parseSubscribeJson, SubscribeMessageParser } from '../src/openapi-events';

test('SubscribeMessageParser reads multipart heartbeats and events split across chunks', () => {
    const parser = new SubscribeMessageParser();
    const payload = [
        '----boundary--',
        'Content-Type: application/json',
        'Content-Length: 32',
        '{"result":"success","errCode":0}',
        '----boundary--',
        'Content-Type: application/json',
        'Content-Length: 18',
        '{"Heartbeat":"30"}',
        '----boundary--',
        'Content-Type: application/json',
        'Content-Length: 50',
        '{"event_type":"PeopleDetection","time":1723175020}',
        '',
    ].join('\r\n');

    const first = parser.feed(Buffer.from(payload.slice(0, 40)));
    const second = parser.feed(Buffer.from(payload.slice(40)));
    const messages = [...first, ...second];

    assert.equal(messages[0]?.success, true);
    assert.equal(messages[1]?.heartbeat, 30);
    assert.equal(messages[2]?.event?.eventType, 'PeopleDetection');
    assert.equal(messages[2]?.event?.objectClass, 'person');
    assert.equal(messages[2]?.event?.tamper, false);
});

test('parseSubscribeJson maps enhanced and tamper events', () => {
    const enhanced = parseSubscribeJson({ event_type: 'MotionDetection_people_enhance', time: 1 });
    assert.equal(enhanced.event?.detectionId, 'motion');
    assert.equal(enhanced.event?.objectClass, 'motion');

    const tamper = parseSubscribeJson({ event_type: 'TamperDetection', time: 2 });
    assert.equal(tamper.event?.tamper, true);
    assert.equal(findDetectionForEvent('VehicleDetection')?.objectClass, 'vehicle');
});

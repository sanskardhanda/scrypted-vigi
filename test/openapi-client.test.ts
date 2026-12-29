import assert from 'node:assert/strict';
import test from 'node:test';
import { computeOpenApiAuthResponse } from '../src/openapi-auth';
import { OpenApiJsonRequest, OpenApiTransport, VigiOpenApiClient } from '../src/openapi-client';
import { VigiError } from '../src/vigi-error';

function createClient(handler: (request: OpenApiJsonRequest) => Promise<any> | any) {
    const requests: OpenApiJsonRequest[] = [];
    const transport: OpenApiTransport = {
        async postJson(request) {
            requests.push(request);
            return handler(request);
        },
        async postStream(request) {
            requests.push(request);
            const result = await handler(request);
            return {
                statusCode: 200,
                headers: { 'content-type': 'multipart/mixed;boundary=--boundary--' },
                body: (async function* () {
                    yield Buffer.from(typeof result === 'string' ? result : JSON.stringify(result));
                })(),
                close() {},
            };
        },
    };
    const client = new VigiOpenApiClient({
        host: '192.168.1.50',
        username: 'admin',
        password: 'camera-password',
        transport,
    });
    return { client, requests };
}

function authenticateHandler(request: OpenApiJsonRequest) {
    if (request.path === '/' && request.body && (request.body as any).method === 'doAuth' && (request.body as any).params == null) {
        return {
            method: 'doAuth',
            authenticate: {
                realm: 'TP-LINK IP-Camera',
                nonce: 'nonce-1',
                algorithm: 'SHA-256',
                uri: 'doAuth',
                method: 'POST',
            },
            errCode: -10020,
        };
    }
    if (request.path === '/' && (request.body as any).params?.response) {
        const expected = computeOpenApiAuthResponse('admin', 'camera-password', {
            realm: 'TP-LINK IP-Camera',
            nonce: 'nonce-1',
            algorithm: 'SHA-256',
            uri: 'doAuth',
            method: 'POST',
        });
        assert.equal((request.body as any).params.response, expected);
        return { method: 'doAuth', stok: 'stok-1', errCode: 0 };
    }
}

test('VigiOpenApiClient authenticates and reads speaker volume', async () => {
    const { client, requests } = createClient(request => {
        const auth = authenticateHandler(request);
        if (auth)
            return auth;
        if (request.path === '/stok=stok-1' && (request.body as any).method === 'getSpeakerVolume')
            return { method: 'getSpeakerVolume', errCode: 0, result: { volume: 42 } };
        throw new Error('Unexpected request: ' + JSON.stringify(request.body));
    });

    const response = await client.request('getSpeakerVolume');
    assert.equal(response.result.volume, 42);
    assert.equal(requests.length, 3);
    assert.equal(requests[2].path, '/stok=stok-1');
});

test('VigiOpenApiClient writes a detection switch and reauthenticates once', async () => {
    let volumeCalls = 0;
    const { client, requests } = createClient(request => {
        const auth = authenticateHandler(request);
        if (auth)
            return auth;
        if ((request.body as any).method === 'setMotionDetectionSwitch') {
            volumeCalls++;
            if (volumeCalls === 1)
                return { method: 'setMotionDetectionSwitch', errCode: -10002 };
            assert.deepEqual((request.body as any).params, {
                enabled: 'on',
                sound_alarm_enabled: 'on',
                light_alarm_enabled: 'off',
            });
            return { method: 'setMotionDetectionSwitch', errCode: 0 };
        }
        throw new Error('Unexpected request: ' + JSON.stringify(request.body));
    });

    await client.request('setMotionDetectionSwitch', {
        enabled: 'on',
        sound_alarm_enabled: 'on',
        light_alarm_enabled: 'off',
    });
    assert.equal(volumeCalls, 2);
    assert.equal(requests.filter(request => request.path === '/').length, 4);
});

test('VigiOpenApiClient rejects a non-admin account before talking to the camera', () => {
    assert.throws(
        () => new VigiOpenApiClient({ host: '192.168.1.50', username: 'user', password: 'camera-password' }),
        (error: unknown) => error instanceof VigiError && /admin/.test(error.message),
    );
});

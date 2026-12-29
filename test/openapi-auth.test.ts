import assert from 'node:assert/strict';
import test from 'node:test';
import { computeOpenApiAuthResponse } from '../src/openapi-auth';
import { VigiError } from '../src/vigi-error';

test('computeOpenApiAuthResponse follows the documented SHA-256 doAuth formula', () => {
    assert.equal(
        computeOpenApiAuthResponse('admin', 'camera-password', {
            realm: 'TP-LINK IP-Camera',
            nonce: '6220dc9a1eea3ad4608a6a780a7958eb',
            algorithm: 'SHA-256',
            uri: 'doAuth',
            method: 'POST',
        }),
        '1cfb4b1cef0a1ecf250ad79c6de3fb976c93f473ac16f77b98a8135315edcecf',
    );
});

test('computeOpenApiAuthResponse rejects algorithms other than SHA-256', () => {
    assert.throws(
        () => computeOpenApiAuthResponse('admin', 'camera-password', {
            realm: 'TP-LINK IP-Camera',
            nonce: '6220dc9a1eea3ad4608a6a780a7958eb',
            algorithm: 'MD5',
            uri: 'doAuth',
            method: 'POST',
        }),
        (error: unknown) => error instanceof VigiError && /SHA-256|algorithm/i.test(error.message),
    );
});

test('computeOpenApiAuthResponse rejects an incomplete challenge', () => {
    assert.throws(
        () => computeOpenApiAuthResponse('admin', 'password', { realm: 'TP-LINK IP-Camera' }),
        (error: unknown) => error instanceof VigiError && error.kind === 'protocol',
    );
});

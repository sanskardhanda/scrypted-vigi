import assert from 'node:assert/strict';
import crypto from 'crypto';
import test from 'node:test';
import { computeOpenApiAuthResponse } from '../src/openapi-auth';
import { VigiError } from '../src/vigi-error';

function sha256(value: string): string {
    return crypto.createHash('sha256').update(value).digest('hex');
}

test('computeOpenApiAuthResponse follows the documented SHA-256 doAuth formula', () => {
    const username = 'admin';
    const password = 'camera-password';
    const authenticate = {
        realm: 'TP-LINK IP-Camera',
        nonce: '6220dc9a1eea3ad4608a6a780a7958eb',
        algorithm: 'SHA-256',
        uri: 'doAuth',
        method: 'POST',
    };
    const a1 = sha256(`${username}:${authenticate.realm}:${password}`);
    const a2 = sha256(`${authenticate.method}:${authenticate.uri}`);
    assert.equal(
        computeOpenApiAuthResponse(username, password, authenticate),
        sha256(`${a1}:${authenticate.nonce}:${a2}`),
    );
});

test('computeOpenApiAuthResponse rejects an incomplete challenge', () => {
    assert.throws(
        () => computeOpenApiAuthResponse('admin', 'password', { realm: 'TP-LINK IP-Camera' }),
        (error: unknown) => error instanceof VigiError && error.kind === 'protocol',
    );
});

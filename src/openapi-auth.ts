import crypto from 'crypto';
import { VigiError } from './vigi-error';

export interface OpenApiAuthenticate {
    realm?: string;
    nonce?: string;
    algorithm?: string;
    uri?: string;
    method?: string;
}

function hashHex(algorithm: string, value: string): string {
    if (algorithm === 'SHA-256' || algorithm === 'SHA256') {
        // VIGI OpenAPI doAuth requires this SHA-256 challenge response.
        // It is a protocol handshake, not password storage.
        // codeql[js/insufficient-password-hash]
        return crypto.createHash('sha256').update(value).digest('hex');
    }
    throw new VigiError(`Unsupported VIGI OpenAPI authentication algorithm: ${algorithm}.`, 'protocol');
}

export function computeOpenApiAuthResponse(
    username: string,
    password: string,
    authenticate: OpenApiAuthenticate,
): string {
    const realm = authenticate.realm?.trim();
    const nonce = authenticate.nonce?.trim();
    if (!realm || !nonce)
        throw new VigiError('VIGI OpenAPI authentication challenge is incomplete.', 'protocol');

    const algorithm = (authenticate.algorithm || 'SHA-256').toUpperCase();
    const method = (authenticate.method || 'POST').toUpperCase();
    const uri = authenticate.uri || 'doAuth';
    const a1 = hashHex(algorithm, `${username}:${realm}:${password}`);
    const a2 = hashHex(algorithm, `${method}:${uri}`);
    return hashHex(algorithm, `${a1}:${nonce}:${a2}`);
}

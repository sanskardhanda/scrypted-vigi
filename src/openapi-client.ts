import https from 'https';
import { computeOpenApiAuthResponse } from './openapi-auth';
import { VigiError } from './vigi-error';

export const defaultOpenApiPort = 20443;
export const maxOpenApiJsonBytes = 1 * 1024 * 1024;

export interface OpenApiConnectOptions {
    host: string;
    port?: number;
    username: string;
    password: string;
    requestTimeoutMilliseconds?: number;
    allowSelfSignedCertificate?: boolean;
    transport?: OpenApiTransport;
}

export interface OpenApiJsonRequest {
    host: string;
    port: number;
    path: string;
    body: unknown;
    timeoutMilliseconds: number;
    signal?: AbortSignal;
}

export interface OpenApiStreamResponse {
    statusCode: number;
    headers: Record<string, string | string[] | undefined>;
    body: AsyncIterable<Buffer>;
    close(): void;
}

export interface OpenApiTransport {
    postJson(request: OpenApiJsonRequest): Promise<any>;
    postStream(request: OpenApiJsonRequest): Promise<OpenApiStreamResponse>;
}

export interface OpenApiResult {
    method?: string;
    errCode?: number | string;
    error_code?: number | string;
    result?: any;
    stok?: string;
    authenticate?: {
        realm?: string;
        nonce?: string;
        algorithm?: string;
        uri?: string;
        method?: string;
    };
    [key: string]: any;
}

function boundedTimeout(value: unknown, fallback: number): number {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed <= 0)
        return fallback;
    return Math.max(1, Math.min(60_000, Math.round(parsed)));
}

export function openApiErrorCode(response: OpenApiResult | undefined): number | undefined {
    const value = response?.errCode ?? response?.error_code;
    if (value === undefined || value === null || value === '')
        return;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
}

function isUnauthorized(code: number | undefined): boolean {
    return code === -10002 || code === -10020;
}

function formatHost(host: string, port: number): string {
    const formattedHost = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
    return `${formattedHost}:${port}`;
}

function httpsHostname(host: string): string {
    return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
}

async function collectBody(stream: AsyncIterable<Buffer>, limit: number): Promise<Buffer> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of stream) {
        size += chunk.length;
        if (size > limit)
            throw new VigiError('VIGI OpenAPI response exceeded the size limit.', 'protocol');
        chunks.push(chunk);
    }
    return Buffer.concat(chunks);
}

export function createHttpsOpenApiTransport(allowSelfSignedCertificate = true): OpenApiTransport {
    const request = (options: OpenApiJsonRequest, stream: boolean) => new Promise<{
        statusCode: number;
        headers: Record<string, string | string[] | undefined>;
        body: AsyncIterable<Buffer>;
        close(): void;
    }>((resolve, reject) => {
        const body = Buffer.from(JSON.stringify(options.body));
        let responseStream: { destroy(): void } | undefined;
        const req = https.request({
            hostname: httpsHostname(options.host),
            port: options.port,
            path: options.path,
            method: 'POST',
            // VIGI cameras present a local self-signed OpenAPI certificate.
            // Certificate checks stay on unless the mixin explicitly allows that.
            rejectUnauthorized: !allowSelfSignedCertificate,
            servername: options.host.includes(':') ? undefined : options.host,
            headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
                'Content-Length': body.length,
            },
        }, res => {
            responseStream = res;
            resolve({
                statusCode: res.statusCode || 0,
                headers: res.headers,
                body: res,
                close: () => {
                    res.destroy();
                    req.destroy();
                },
            });
        });

        const timer = setTimeout(() => {
            req.destroy();
            responseStream?.destroy();
            reject(new VigiError(`Timed out calling the VIGI OpenAPI at ${formatHost(options.host, options.port)}.`, 'transport'));
        }, options.timeoutMilliseconds);

        const abort = () => {
            req.destroy();
            responseStream?.destroy();
            reject(new VigiError('VIGI OpenAPI request aborted.', 'config', { retryable: false }));
        };

        req.on('error', error => {
            clearTimeout(timer);
            options.signal?.removeEventListener('abort', abort);
            reject(error instanceof VigiError ? error : new VigiError(
                `Could not reach the VIGI OpenAPI at ${formatHost(options.host, options.port)}: ${error.message}`,
                'transport',
            ));
        });
        req.on('close', () => {
            if (!stream)
                clearTimeout(timer);
        });
        options.signal?.addEventListener('abort', abort, { once: true });
        if (options.signal?.aborted) {
            abort();
            return;
        }

        req.write(body);
        req.end();
        if (stream) {
            // Keep the timeout only for the handshake. The subscription stays
            // open until the camera, the caller, or the idle watchdog closes it.
            req.on('response', () => clearTimeout(timer));
        }
    });

    return {
        async postJson(options) {
            const response = await request(options, false);
            try {
                if (response.statusCode < 200 || response.statusCode >= 300) {
                    throw new VigiError(
                        `VIGI OpenAPI ${formatHost(options.host, options.port)}${options.path} returned ${response.statusCode}.`,
                        response.statusCode === 401 || response.statusCode === 403 ? 'auth' : 'protocol',
                        { status: response.statusCode },
                    );
                }
                const text = (await collectBody(response.body, maxOpenApiJsonBytes)).toString();
                try {
                    return text ? JSON.parse(text) : {};
                }
                catch {
                    throw new VigiError('VIGI OpenAPI returned invalid JSON.', 'protocol');
                }
            }
            finally {
                response.close();
            }
        },
        postStream(options) {
            return request(options, true);
        },
    };
}

export class VigiOpenApiClient {
    private stok?: string;
    private authenticatePromise?: Promise<void>;
    private readonly port: number;
    private readonly timeoutMilliseconds: number;
    private readonly transport: OpenApiTransport;

    constructor(private readonly options: OpenApiConnectOptions) {
        if (!options.host)
            throw new VigiError('VIGI host is required.', 'config');
        if (!options.username)
            throw new VigiError('VIGI username is required.', 'config');
        if (!options.password)
            throw new VigiError('VIGI admin password is required.', 'config');
        if (options.username !== 'admin')
            throw new VigiError('VIGI OpenAPI currently requires the admin account.', 'config');

        this.port = options.port || defaultOpenApiPort;
        this.timeoutMilliseconds = boundedTimeout(options.requestTimeoutMilliseconds, 10_000);
        this.transport = options.transport || createHttpsOpenApiTransport(options.allowSelfSignedCertificate !== false);
    }

    get token(): string | undefined {
        return this.stok;
    }

    async request(method: string, params?: unknown, signal?: AbortSignal): Promise<OpenApiResult> {
        await this.ensureAuthenticated(signal);
        const response = await this.postAuthenticated(method, params, signal);
        const code = openApiErrorCode(response);
        if (!isUnauthorized(code))
            return this.assertSuccess(method, response);

        this.stok = undefined;
        await this.ensureAuthenticated(signal);
        return this.assertSuccess(method, await this.postAuthenticated(method, params, signal));
    }

    async subscribe(eventTypes: string[], heartbeat: number, signal?: AbortSignal): Promise<OpenApiStreamResponse> {
        await this.ensureAuthenticated(signal);
        const response = await this.transport.postStream({
            host: this.options.host,
            port: this.port,
            path: `/stok=${encodeURIComponent(this.stok!)}`,
            body: {
                method: 'subscribeMsg',
                params: {
                    event_type: eventTypes,
                    heartbeat,
                },
            },
            timeoutMilliseconds: this.timeoutMilliseconds,
            signal,
        });

        if (response.statusCode === 401 || response.statusCode === 403) {
            response.close();
            this.stok = undefined;
            await this.ensureAuthenticated(signal);
            return this.transport.postStream({
                host: this.options.host,
                port: this.port,
                path: `/stok=${encodeURIComponent(this.stok!)}`,
                body: {
                    method: 'subscribeMsg',
                    params: {
                        event_type: eventTypes,
                        heartbeat,
                    },
                },
                timeoutMilliseconds: this.timeoutMilliseconds,
                signal,
            });
        }

        if (response.statusCode < 200 || response.statusCode >= 300) {
            response.close();
            throw new VigiError(
                `VIGI event subscription returned ${response.statusCode}.`,
                'protocol',
                { status: response.statusCode },
            );
        }

        return response;
    }

    close(): void {
        this.stok = undefined;
        this.authenticatePromise = undefined;
    }

    private async ensureAuthenticated(signal?: AbortSignal): Promise<void> {
        if (this.stok)
            return;
        if (!this.authenticatePromise)
            this.authenticatePromise = this.authenticate(signal).finally(() => {
                this.authenticatePromise = undefined;
            });
        await this.authenticatePromise;
    }

    private async authenticate(signal?: AbortSignal): Promise<void> {
        const challenge = await this.post('/', { method: 'doAuth', params: null }, signal);
        if (challenge.stok && openApiErrorCode(challenge) === 0) {
            this.stok = challenge.stok;
            return;
        }

        const authenticate = challenge.authenticate;
        if (!authenticate?.nonce || !authenticate.realm) {
            throw new VigiError(
                'VIGI OpenAPI did not return an authentication challenge. Enable OpenAPI on the camera and check the control port.',
                'auth',
                { code: openApiErrorCode(challenge) },
            );
        }

        const login = await this.post('/', {
            method: 'doAuth',
            params: {
                nonce: authenticate.nonce,
                response: computeOpenApiAuthResponse(this.options.username, this.options.password, authenticate),
            },
        }, signal);

        const code = openApiErrorCode(login);
        if (code === -10022)
            throw new VigiError('The camera locked OpenAPI login after too many failed attempts.', 'auth', { code, retryable: false });
        if (code !== 0 || !login.stok)
            throw new VigiError('The camera rejected the OpenAPI login. Check the admin password.', 'auth', { code, retryable: false });

        this.stok = login.stok;
    }

    private async postAuthenticated(method: string, params: unknown, signal?: AbortSignal): Promise<OpenApiResult> {
        const body = params === undefined ? { method } : { method, params };
        return this.post(`/stok=${encodeURIComponent(this.stok!)}`, body, signal);
    }

    private async post(path: string, body: unknown, signal?: AbortSignal): Promise<OpenApiResult> {
        return this.transport.postJson({
            host: this.options.host,
            port: this.port,
            path,
            body,
            timeoutMilliseconds: this.timeoutMilliseconds,
            signal,
        });
    }

    private assertSuccess(method: string, response: OpenApiResult): OpenApiResult {
        const code = openApiErrorCode(response);
        if (code === undefined || code === 0)
            return response;
        if (code === -10003 || code === -10030)
            throw new VigiError(`The camera does not support ${method}.`, 'camera', { code, retryable: false });
        if (code === -10022)
            throw new VigiError('The camera locked OpenAPI login after too many failed attempts.', 'auth', { code, retryable: false });
        if (isUnauthorized(code))
            throw new VigiError('The camera rejected the OpenAPI session. Check the admin password.', 'auth', { code });
        throw new VigiError(`VIGI OpenAPI ${method} failed (${code}).`, 'camera', { code });
    }
}

/**
 * Proxy-pool service: one implementation, two callers.
 *
 * The Settings page edits the pool through package-private JSON RPC routes and
 * the same methods are reachable from the host, mirroring the log service. The
 * pool itself is live: a saved change takes effect on the next request without
 * restarting the profile.
 */
import { noopLogger } from './logger.js';
import { DEFAULT_PROTOCOL_USER_AGENT } from './protocol-defaults.js';
import { normalizeEntry, loadProxyStore, saveProxyStore, redactProxyUrl, retryAfterMs, dispatcherFor, } from './proxy-pool.js';
export const PROXY_RPC_NAMESPACE = 'opencode-bridge-proxies';
const RPC_CHANNEL = '/api';
const RPC_ENDPOINTS = ['read', 'write', 'test', 'clear-cooldowns'];
export class ProxyService {
    pool;
    options;
    logger;
    probeTimeoutMs;
    constructor(pool, options) {
        this.pool = pool;
        this.options = options;
        this.logger = options.logger ?? noopLogger;
        this.probeTimeoutMs = Math.max(1000, options.probeTimeoutMs ?? 8000);
    }
    /** Clear live egress waits and legacy model waits immediately, without restarting. */
    clearCooldowns() {
        const active = this.pool.clearCooldowns();
        return active + (this.options.clearCooldowns?.() ?? 0);
    }
    read() {
        const stored = loadProxyStore(this.options.storePath);
        return { entries: this.pool.health(), store: this.options.storePath, managed: stored.urls !== null };
    }
    /**
     * Apply one edit to the live pool and persist it.
     *
     * The UI never receives or echoes proxy credentials, so it sends operations
     * (`add`/`remove`/`reset`) rather than a replacement list. A full `proxies`
     * array stays available for callers that own the values, such as tests.
     */
    write(payload) {
        const rejected = [];
        if (!isRecord(payload))
            throw new Error('write expects { add } | { remove } | { reset } | { proxies }');
        if (typeof payload.add === 'string') {
            const result = this.pool.add(payload.add);
            if (!result.ok)
                rejected.push({ raw: redactProxyUrl(payload.add), reason: result.reason ?? 'rejected' });
        }
        else if (typeof payload.remove === 'string') {
            if (!this.pool.removeById(payload.remove))
                rejected.push({ raw: payload.remove, reason: 'unknown entry' });
        }
        else if (payload.reset === true) {
            this.pool.replace(['direct']);
        }
        else if (Array.isArray(payload.proxies)) {
            const urls = payload.proxies.filter((value) => typeof value === 'string');
            this.pool.replace(urls);
            const accepted = new Set(this.pool.rawEntries().map((entry) => entry.url).filter(Boolean));
            for (const raw of urls) {
                const trimmed = raw.trim();
                if (!trimmed || ['direct', 'none'].includes(trimmed.toLowerCase()))
                    continue;
                const normalized = normalizeQuiet(trimmed);
                if (!normalized || !accepted.has(normalized))
                    rejected.push({ raw: redactProxyUrl(trimmed), reason: 'unsupported or duplicate proxy' });
            }
        }
        else {
            throw new Error('write expects { add } | { remove } | { reset } | { proxies }');
        }
        const saved = saveProxyStore(this.options.storePath, this.pool.urls());
        this.logger.info('proxy', 'pool updated', {
            size: this.pool.size,
            entries: this.pool.health().map((entry) => entry.display).join(', '),
            rejected: rejected.length,
        });
        return {
            entries: this.pool.health(),
            rejected,
            saved: saved.ok,
            ...(saved.ok ? {} : { storeError: saved.reason }),
        };
    }
    /**
     * Probe ready egresses with the relay listing (metadata only). Cooling entries
     * are reported without network access; probes cannot bypass a server wait.
     */
    async test() {
        const results = [];
        for (const entry of this.pool.rawEntries()) {
            const index = this.pool.indexOf(entry.id);
            if (index < 0)
                continue;
            const display = redactProxyUrl(entry.url);
            const wait = this.pool.waitAt(index);
            if (wait > 0) {
                results.push({ id: entry.id, display, ok: false, ms: 0, code: 'EGRESS_COOLING', retryAfterMs: wait });
                continue;
            }
            const started = Date.now();
            const timeout = AbortSignal.timeout(this.probeTimeoutMs);
            let response;
            try {
                const dispatcher = entry.url ? await (this.options.dispatcherFor ?? dispatcherFor)(entry.url) : undefined;
                if (entry.url && !dispatcher)
                    throw new Error('Proxy dispatcher unavailable');
                timeout.throwIfAborted();
                response = await fetch(`${this.options.baseUrl.replace(/\/$/, '')}/models`, {
                    method: 'GET',
                    headers: { 'user-agent': DEFAULT_PROTOCOL_USER_AGENT },
                    signal: timeout,
                    ...(dispatcher ? { dispatcher } : {}),
                });
                const ms = Date.now() - started;
                const current = this.pool.indexOf(entry.id);
                if (response.status === 429) {
                    const hint = retryAfterMs(response);
                    if (current >= 0)
                        this.pool.rateLimited(current, hint);
                    results.push({ id: entry.id, display, ok: false, ms, status: 429, code: 'RATE_LIMIT', ...(hint ? { retryAfterMs: hint } : {}) });
                }
                else if (!response.ok) {
                    results.push({ id: entry.id, display, ok: false, ms, status: response.status, code: 'HTTP_ERROR' });
                }
                else {
                    if (current >= 0)
                        this.pool.succeeded(current);
                    results.push({ id: entry.id, display, ok: true, ms, status: response.status });
                }
            }
            catch (error) {
                const code = transportCode(error);
                const current = this.pool.indexOf(entry.id);
                if (current >= 0)
                    this.pool.failed(current, code);
                results.push({ id: entry.id, display, ok: false, ms: Date.now() - started, code });
            }
            finally {
                if (response && !response.bodyUsed)
                    void response.body?.cancel().catch(() => { });
            }
        }
        this.logger.info('proxy', 'probe finished', {
            reachable: results.filter((r) => r.ok).length,
            total: results.length,
        });
        return { results, reachable: results.filter((r) => r.ok).length };
    }
}
function normalizeQuiet(raw) {
    const result = normalizeEntry(raw);
    return result.ok ? result.entry.url : undefined;
}
function transportCode(error) {
    const cause = error?.cause;
    if (cause && typeof cause.code === 'string')
        return cause.code;
    const code = error?.code;
    if (typeof code === 'string')
        return code;
    if (error?.name === 'TimeoutError')
        return 'TIMEOUT';
    return 'TRANSPORT_ERROR';
}
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
/** `/api/opencode-bridge-proxies/{read,write,test}` for the Settings page. */
export function registerProxyAccess(ctx, service) {
    const disposers = [];
    ctx.inject(['connection'], (ctxWithConnection) => {
        const connection = ctxWithConnection.connection;
        if (!connection?.fetch?.register)
            return () => { };
        const routeDisposers = RPC_ENDPOINTS.map((endpoint) => connection.fetch.register({
            path: `${RPC_CHANNEL}/${PROXY_RPC_NAMESPACE}/${endpoint}`,
            methods: ['POST'],
            requestBody: 'buffered',
            fetch: async (request) => {
                let envelope;
                try {
                    envelope = (await request.json());
                }
                catch {
                    return new Response('invalid JSON', { status: 400 });
                }
                const rpcId = typeof envelope.rpcId === 'string' ? envelope.rpcId : '';
                const method = typeof envelope.method === 'string' ? envelope.method : '';
                // Same validated envelope as the log routes (see log-service.ts).
                const reply = (result) => Response.json({ type: 'server-response', rpcId, result });
                const failure = (code, message) => reply({ ok: false, error: { code, message, details: {} } });
                if (method !== `${PROXY_RPC_NAMESPACE}/${endpoint}`)
                    return failure('bad-request', 'proxy request method does not match its endpoint');
                try {
                    if (endpoint === 'read')
                        return reply({ ok: true, value: service.read() });
                    if (endpoint === 'write')
                        return reply({ ok: true, value: service.write(envelope.payload) });
                    if (endpoint === 'clear-cooldowns')
                        return reply({ ok: true, value: { cleared: service.clearCooldowns() } });
                    return reply({ ok: true, value: await service.test() });
                }
                catch (error) {
                    return failure('internal', error instanceof Error ? error.message : String(error));
                }
            },
        }));
        return () => {
            for (const dispose of routeDisposers)
                void dispose();
        };
    });
    return () => {
        for (const dispose of disposers)
            void dispose();
    };
}

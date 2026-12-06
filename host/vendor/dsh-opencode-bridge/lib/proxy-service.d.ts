/**
 * Proxy-pool service: one implementation, two callers.
 *
 * The Settings page edits the pool through package-private JSON RPC routes and
 * the same methods are reachable from the host, mirroring the log service. The
 * pool itself is live: a saved change takes effect on the next request without
 * restarting the profile.
 */
import type { Context } from '@deepseek-ai/cordis';
import { type LoggerLike } from './logger.js';
import { ProxyPool, type ProxyHealth } from './proxy-pool.js';
export declare const PROXY_RPC_NAMESPACE = "opencode-bridge-proxies";
export interface ProxyView {
    entries: ProxyHealth[];
    store: string;
    /** True when the values came from the UI store rather than plugin config. */
    managed: boolean;
}
export interface ProbeResult {
    id: string;
    display: string;
    ok: boolean;
    ms: number;
    status?: number;
    code?: string;
    retryAfterMs?: number;
}
export interface ProxyServiceOptions {
    storePath: string;
    baseUrl: string;
    /** Probe timeout per egress. */
    probeTimeoutMs?: number;
    dispatcherFor?: (url: string) => Promise<unknown> | unknown;
    logger?: LoggerLike;
    /**
     * Drop legacy per-model server waits and return how many were removed.
     *
     * Compatibility cleanup for older releases. Live egress waits are always
     * cleared by the service itself, including when no legacy hook is supplied.
     */
    clearCooldowns?: () => number;
}
export declare class ProxyService {
    private readonly pool;
    private readonly options;
    private readonly logger;
    private readonly probeTimeoutMs;
    constructor(pool: ProxyPool, options: ProxyServiceOptions);
    /** Clear live egress waits and legacy model waits immediately, without restarting. */
    clearCooldowns(): number;
    read(): ProxyView;
    /**
     * Apply one edit to the live pool and persist it.
     *
     * The UI never receives or echoes proxy credentials, so it sends operations
     * (`add`/`remove`/`reset`) rather than a replacement list. A full `proxies`
     * array stays available for callers that own the values, such as tests.
     */
    write(payload: unknown): {
        entries: ProxyHealth[];
        rejected: Array<{
            raw: string;
            reason: string;
        }>;
        saved: boolean;
        storeError?: string;
    };
    /**
     * Probe ready egresses with the relay listing (metadata only). Cooling entries
     * are reported without network access; probes cannot bypass a server wait.
     */
    test(): Promise<{
        results: ProbeResult[];
        reachable: number;
    }>;
}
/** `/api/opencode-bridge-proxies/{read,write,test}` for the Settings page. */
export declare function registerProxyAccess(ctx: Context, service: ProxyService): () => void;

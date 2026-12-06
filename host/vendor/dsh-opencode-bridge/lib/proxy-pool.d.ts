/**
 * Egress pool for the relay.
 *
 * Some quota failures are egress-scoped; only ready configured exits may be
 * selected. Request-scoped errors and server-requested waits must not be
 * bypassed by immediate failover. Entries are the machine's IP ("direct") or an
 * HTTP(S) CONNECT or SOCKS proxy.
 *
 * Selection/state are testable independently of I/O; fetch and per-proxy
 * dispatcher helpers below are shared by inference and connectivity tests.
 */
export { retryAfterMs } from './retry-after.js';
/** One configured egress: an empty url means "use this machine's IP". */
export interface ProxyEntry {
    id: string;
    url: string;
}
export interface ProxyHealth {
    /** Stable, credential-free identity. */
    id: string;
    /** URL with credentials removed; safe to show in the UI and logs. */
    display: string;
    state: 'ready' | 'cooling';
    coolingUntil?: number;
    failures: number;
    lastCode?: string;
}
export interface PoolOptions {
    /** Base cooldown after a rate-limit rejection. */
    cooldownMs?: number;
    /** Upper bound for locally generated cooldowns (never a cap on server hints). */
    maxCooldownMs?: number;
    /** Injectable randomness for non-negative fallback jitter. */
    random?: () => number;
}
export declare const DIRECT_ID = "direct";
/**
 * Normalize one user-provided entry: bare `host:port` (HTTP), HTTP(S)/SOCKS
 * proxy URL, or the literal `direct`/empty string for the local IP.
 */
export declare function normalizeEntry(raw: string): {
    ok: true;
    entry: ProxyEntry;
} | {
    ok: false;
    reason: string;
};
/** Remove userinfo so a URL can be logged or displayed. */
export declare function redactProxyUrl(url: string): string;
/** Normalize a whole list, dropping duplicates while keeping the first position. */
export declare function normalizeList(raw: readonly string[]): {
    entries: ProxyEntry[];
    rejected: Array<{
        raw: string;
        reason: string;
    }>;
};
/**
 * Ordered egress selection with per-entry cooldowns.
 *
 * A healthy pool keeps using the earliest entry, so one profile normally keeps
 * one egress IP; a throttled or unreachable entry is retired for its cooldown.
 * acquire() returns only ready entries. A fully cooling pool refuses network
 * work until a deadline expires; the caller can report the remaining wait.
 */
export declare class ProxyPool {
    private slots;
    private readonly cooldownMs;
    private readonly maxCooldownMs;
    private readonly now;
    private readonly random;
    constructor(entries?: readonly string[], options?: PoolOptions, now?: () => number);
    get size(): number;
    /** Replace the configured egresses, preserving cooldown state for kept ids. */
    replace(entries: readonly string[]): void;
    entryAt(index: number): ProxyEntry | undefined;
    /** Raw entries including any credentials; never send these to the UI. */
    rawEntries(): ProxyEntry[];
    /** Remove one entry by its credential-free id. Returns false when absent. */
    removeById(id: string): boolean;
    /** Append one entry; returns false when it is a duplicate. */
    add(raw: string): {
        ok: boolean;
        reason?: string;
    };
    /** Earliest ready egress; excluded IDs prevent repeating an exit in one request. */
    acquire(excluded?: ReadonlySet<string>): {
        index: number;
        cooling: false;
    } | null;
    /** Match an in-flight response to its exit even after live edits reorder the pool. */
    indexOf(id: string): number;
    /** A probe is subject to the same deadlines as an inference request. */
    waitAt(index: number): number;
    /** Milliseconds until the next entry becomes usable again (0 when ready). */
    waitMs(): number;
    /**
     * Redacted labels of the currently configured egresses.
     *
     * A stored server wait is tied to the egress that produced it, so removing a proxy
     * from the list also retires the waits recorded on it.
     */
    egressLabels(): string[];
    succeeded(index: number): void;
    /** Rate limit (or any "this egress is exhausted" answer). */
    rateLimited(index: number, retryAfterMs?: number): void;
    /** Clear active egress waits and their backoff streaks without replacing entries. */
    clearCooldowns(): number;
    /** Transport failure: unreachable proxy, DNS, reset. Short cooldown. */
    failed(index: number, code: string): void;
    health(): ProxyHealth[];
    /** Configured urls in order, for persistence. */
    urls(): string[];
}
export interface ProxyStore {
    path: string;
    /** Entries loaded from disk; empty when the file is absent or unusable. */
    urls: string[] | null;
}
export declare function defaultProxyStorePath(): string;
export declare function loadProxyStore(file: string): ProxyStore;
export declare function saveProxyStore(file: string, urls: readonly string[]): {
    ok: true;
} | {
    ok: false;
    reason: string;
};
export interface AttemptEvent {
    /** Redacted egress description. */
    egress: string;
    status?: number;
    code?: string;
    rotated: boolean;
}
export interface PooledFetchInput {
    pool?: ProxyPool | undefined;
    url: string;
    init: RequestInit & {
        dispatcher?: unknown;
    };
    signal?: AbortSignal;
    dispatcherFor?: (url: string) => Promise<unknown> | unknown;
    onAttempt?: (event: AttemptEvent) => void;
    /** Response statuses eligible for throttle handling. */
    throttledStatuses?: readonly number[];
    /** Provider-specific scope. A request-scoped throttle must not rotate proxies. */
    throttleScope?: (response: Response, egress: string) => Promise<'request' | 'egress'>;
    /** Injectable for tests; defaults to the global fetch. */
    fetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
}
/** No HTTP request was sent: the caller must honor the pool's remaining wait. */
export declare class EgressCoolingError extends Error {
    readonly code = "EGRESS_COOLING";
    readonly retryAfterMs: number;
    constructor(wait: number);
}
/**
 * Bounded pre-response failover, not an independent retry loop. Each exit is
 * attempted at most once. A positive server wait always ends this invocation;
 * request-scoped throttles never rotate exits. Already cooling exits are never
 * selected, including metadata/background calls. No timers are started here.
 */
export declare function fetchWithPool(input: PooledFetchInput): Promise<Response>;
/** Cache initialization too: parallel requests must share one agent per URL. */
export declare function dispatcherFor(raw: string): Promise<unknown>;
/** Release pooled sockets and in-progress SOCKS negotiations on plugin unload. */
export declare function clearDispatchers(): Promise<void>;

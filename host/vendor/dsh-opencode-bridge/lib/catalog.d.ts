/**
 * Free-model catalog shared by the adapter and model discovery.
 *
 * One source, as the official client has: the OpenCode catalog at
 * `https://models.opencode.ai/api.json`, read every five minutes.
 *
 * The bridge used to intersect that catalog with a live `/models` request to the gateway.
 * Measurement on 2026-11-15 showed the intersection changed nothing — every free,
 * non-deprecated catalog entry was also served — while adding a request shape the official
 * client never sends. The availability signal already lives in the catalog's `status`
 * field, so the extra probe is gone.
 *
 * Periodic refresh is explicitly owned by start()/dispose(); standalone callers can use
 * list()/refresh() without creating a background timer.
 */
import { type LoggerLike } from './logger.js';
import { type ProxyPool } from './proxy-pool.js';
export interface FreeModel {
    id: string;
    name: string;
    description?: string;
    contextWindow?: number;
    maxOutputTokens?: number;
    inputModalities?: Array<'text' | 'image'>;
    efforts?: Array<{
        id: string;
        name: string;
    }>;
    api?: string;
    /** Catalog-declared reasoning replay field (e.g. `interleaved.field`). */
    reasoningField?: string;
}
export interface CatalogOptions {
    includeDeprecated: boolean;
    extraModels: string[];
    pool?: ProxyPool;
    dispatcherFor?: (url: string) => Promise<unknown> | unknown;
    /** 0 disables periodic refresh, not startup prefetch or on-demand caching. */
    refreshIntervalMs?: number;
    /** Total deadline for the request, including its response body. */
    fetchTimeoutMs?: number;
    /** Observer after a committed content change; host notification belongs to the caller. */
    onUpdated?: (models: readonly FreeModel[]) => void;
}
/** The official client refreshes its catalog on a five-minute TTL. */
export declare const DEFAULT_MODEL_REFRESH_INTERVAL_MS: number;
export declare const MIN_MODEL_REFRESH_INTERVAL_MS = 60000;
export declare const MAX_MODEL_REFRESH_INTERVAL_MS = 2147483647;
export declare function normalizeModelRefreshIntervalMs(value: unknown): number;
export declare class FreeModelCatalog {
    private readonly options;
    private readonly logger;
    private models;
    private fetchedAt;
    private retryAt;
    private failed;
    private inFlight;
    private requestAbort;
    private timer;
    private started;
    private disposed;
    readonly refreshIntervalMs: number;
    private readonly fetchTimeoutMs;
    constructor(options: CatalogOptions, logger?: LoggerLike);
    /** Network errors preserve cache; caller cancellation and disposal still reject. */
    list(signal?: AbortSignal): Promise<readonly FreeModel[]>;
    /** Force a refresh, joining an existing one rather than racing its result. */
    refresh(signal?: AbortSignal): Promise<readonly FreeModel[]>;
    /** Start one immediate prefetch plus a non-overlapping, completion-relative timer. */
    start(): () => void;
    dispose(): void;
    private tick;
    private fetchModels;
    private fetchCatalog;
}

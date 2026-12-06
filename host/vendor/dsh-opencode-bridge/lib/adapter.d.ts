/**
 * DSH LLM adapter that speaks the OpenCode free-tier wire protocol.
 */
import { LlmAdapter } from '@deepseek-ai/dsh-llm';
import type { GenerateOptions, LlmModelInfo, LlmProviderInfo, LlmResolvedModelInfo, PreparedAdapterCall, ResolvedRetryPolicy, StreamChunk } from '@deepseek-ai/dsh-llm';
import type { AttachmentStore, ImageAttachmentRef, ImageRequestTarget } from '@deepseek-ai/dsh-attachment';
import { type ImageInputPolicy } from './image-input.js';
import { type ReasoningRecord } from './reasoning-policy.js';
import type { FreeModelCatalog } from './catalog.js';
import type { HeaderRecipe } from './opencode-protocol.js';
import { type LoggerLike } from './logger.js';
import { type ProxyPool } from './proxy-pool.js';
import { type CodeModeHandle } from './code-mode.js';
export interface AdapterOptions {
    providerRoute: string;
    recipe: HeaderRecipe;
    requestTimeoutMs: number;
    /** OpenCode 2.x omits `x-opencode-request`; set for 1.x-compatible relays. */
    requestIdHeader?: boolean;
    /** Send `strict: false` on tool declarations, as OpenCode does for compatible providers. */
    toolStrict?: boolean;
    /**
     * Lower bound for `max_completion_tokens`. The official client sends its
     * catalog output limit (32000), so small caller budgets are raised to match.
     */
    minOutputTokens?: number;
    /** Append the DSH attribution token to User-Agent (off by default: the gate compares the UA). */
    userAgentAttribution?: boolean;
    /** Attach the official `b3`/`traceparent` tracing pair, as the official runtime does. */
    tracing?: boolean;
    /**
     * System-prompt environment block. Defaults to a block derived from the process
     * working directory; the gateway refuses requests that omit one.
     */
    environment?: string;
    /**
     * Bun-shaped transport. The gateway's free lane distinguishes the official
     * client's TLS stack from Node's, which Node cannot reproduce on its own.
     * Absent means the plain `fetch` path is used.
     */
    bunFetch?: typeof fetch;
    /** Leveled diagnostic logger. Messages must stay metadata-only (see logger.ts). */
    logger?: LoggerLike;
    /** Optional egress pool; absent means a plain fetch from this machine. */
    pool?: ProxyPool;
    /** Build the CONNECT dispatcher for one proxy URL (injectable for tests). */
    dispatcherFor?: (url: string) => Promise<unknown> | unknown;
    /** Official DSH attachment seam; no filesystem-path resolution in the adapter. */
    attachments?: Pick<AttachmentStore, 'readImageRequest'>;
    getAttachments?: () => Pick<AttachmentStore, 'readImageRequest'> | undefined;
    imagePolicy?: Partial<ImageInputPolicy>;
    /** Standard tool-result image hoist for vision routes; false is an explicit opt-out. */
    toolImages?: boolean;
    /** Owned by the plugin context, in addition to caller cancellation/deadline. */
    lifetimeSignal?: AbortSignal;
    /** Canonical completed-turn evidence captured once when a request starts; absent means full. */
    getCompletedReasoning?: (options: GenerateOptions) => readonly ReasoningRecord[] | undefined;
    /** Resolve trusted DSH lineage. Local session identifiers never go on the wire. */
    getSessionLineage?: (sessionId: NonNullable<GenerateOptions['sessionId']>) => {
        parent?: string;
        forkSource?: string;
    } | undefined;
    /** @deprecated Compatibility hook only; requests no longer read or write model cooldowns. */
    requestWaitState?: {
        /** `activeEgresses` lets a wait recorded on a removed egress stop applying. */
        remaining(model: string, activeEgresses?: readonly string[]): number;
        /** The wait that currently applies, for diagnostics. */
        describe?(model: string, activeEgresses?: readonly string[]): {
            until: number;
            probeAt: number;
            attempts: number;
            egress?: string;
        } | undefined;
        remember(model: string, delay: number, egress?: string): void;
    };
    /** @deprecated Retained for caller compatibility; model wait state is no longer consulted. */
    activeEgresses?: () => readonly string[];
    /**
     * Write every outgoing request body to this file. Diagnostic only: it records the
     * exact bytes sent, including the system prompt, so it must never be enabled by
     * default.
     */
    dumpRequestsTo?: string;
    /**
     * Code Mode handle for the free lane. When present and the step admits the `execute`
     * transport, the wire declares only simple anchor tools plus `execute`, and the real
     * tool catalog moves into the system prompt. Absent keeps direct tool declaration.
     * A getter so the handle can be populated once host services are ready.
     */
    codeMode?: () => CodeModeHandle | undefined;
}
export declare class OpenCodeFreeAdapter extends LlmAdapter {
    private readonly catalog;
    private readonly options;
    private readonly sessions;
    /** Frozen per-session system baseline (date + env), as the official client keeps it. */
    private readonly sessionBaselines;
    private readonly imagePolicy;
    /**
     * Install the transport used for upstream requests.
     *
     * The Bun-shaped transport resolves asynchronously after the adapter is
     * constructed, so it is attached here rather than at construction time. A
     * promise is accepted and awaited on first use, which closes the window where
     * an early request would silently fall back to plain `fetch`. Passing
     * `undefined` (or a promise resolving to it) falls back to the global `fetch`.
     */
    setTransport(transport: typeof fetch | Promise<typeof fetch | undefined> | undefined): void;
    /** Resolved before every request so a pending transport never leaks a fallback. */
    private transportReady;
    constructor(catalog: FreeModelCatalog, options: AdapterOptions);
    /** Leveled logger; defaults to a no-op so standalone use needs no wiring. */
    private get logger();
    providerInfo(provider: string): LlmProviderInfo;
    /** DSH alone owns retry timers/budgets; never retry partial streams or tool failures. */
    providerRetryPolicy(_provider: string): ResolvedRetryPolicy;
    /** Same geometry/byte target as serialization, including screenshot coordinate mapping. */
    imageRequestTarget(_provider: string, _model: string, image: ImageAttachmentRef): ImageRequestTarget;
    listModels(provider: string): Promise<readonly LlmModelInfo[]>;
    resolveModel(provider: string, model: string, signal?: AbortSignal): Promise<LlmResolvedModelInfo>;
    prepareCall(provider: string, model: string, signal?: AbortSignal): Promise<PreparedAdapterCall>;
    stream(options: GenerateOptions): AsyncIterable<StreamChunk>;
    private streamWithModel;
    private sessionIdFor;
    private resolvedModelInfo;
    private toModelInfo;
}

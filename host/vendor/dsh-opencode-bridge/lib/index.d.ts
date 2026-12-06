/**
 * dsh-opencode-bridge: OpenCode free models for DeepSeek Harness.
 *
 * Registers an LLM adapter that simulates the official OpenCode client wire
 * protocol so DSH can use the keyless free-tier models hosted at opencode.ai
 * (big-pickle, mimo-v2.6-flash-free, glm-5.3-flash-free, ...).
 */
import type { Context } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
export { FreeModelCatalog } from './catalog.js';
export { OpenCodeFreeAdapter } from './adapter.js';
export { prepareImageProjection, requestImageTarget, resolveImageInputPolicy, DEFAULT_IMAGE_INPUT_POLICY } from './image-input.js';
export type { ImageInputPolicy } from './image-input.js';
export * from './opencode-protocol.js';
export { PluginLogger, defaultLogDir } from './logger.js';
export { LogService } from './log-service.js';
export { ProxyPool, EgressCoolingError, retryAfterMs, normalizeEntry, redactProxyUrl, fetchWithPool } from './proxy-pool.js';
export { ProxyService } from './proxy-service.js';
export { ContextPreferencesService, createContextPreferenceTool, registerContextAccess } from './context-service.js';
export { completedReasoningProjection, trimCompletedReasoning, reasoningFingerprint } from './reasoning-policy.js';
export interface Config {
    /** OpenAI-compatible relay base. The free tier lives at /inference/v1. */
    baseUrl: string;
    /** Credential sent as `Bearer <key>`; the signed-out client sentinel is `public`. */
    apiKey: string;
    /** Protocol compatibility User-Agent; DSH attribution is retained when building requests. */
    userAgent: string;
    /** `x-opencode-client` value; the captured official 2.2.0 client sends `cli`. */
    client: string;
    /** Send `x-opencode-request` (1.x only; OpenCode 2.x prepares none). */
    requestIdHeader: boolean;
    /** Send `strict: false` on tool declarations, matching OpenCode's OpenAI Chat lowering. */
    toolStrict: boolean;
    /** Raise small caller output budgets to the official catalog default (32000). */
    minOutputTokens: number;
    /** Append the DSH attribution token to User-Agent; off by default because the free-tier gate compares the UA. */
    userAgentAttribution: boolean;
    /** Attach the official `b3`/`traceparent` tracing pair on every request. */
    tracing: boolean;
    /** Explicit `x-opencode-project`; `global` is the legacy bridge default, not a discovered project identity. */
    project: string;
    /** Working directory used to derive the official project id; empty uses the process cwd. */
    projectDirectory: string;
    /** Provider routes this adapter serves. */
    providers: string[];
    /** Offer models the registry marks deprecated when the relay still lists them. */
    includeDeprecated: boolean;
    /** Extra model ids to offer even when unknown to the registry. */
    extraModels: string[];
    /** Per-request timeout in milliseconds. */
    requestTimeoutMs: number;
    /** Periodic catalog refresh; 0 disables background refresh, positive values clamp to at least 60s. */
    modelRefreshIntervalMs: number;
    /** Live preference: trim only confirmed successful completed turns; default full. */
    trimCompletedReasoning: {
        get(): boolean;
    };
    /** Maximum pixels in a prepared image; geometry matches DSH coordinate mapping. */
    requestImagePixelBudget: number;
    /** Per-image encoded byte target for the official attachment request version. */
    requestImageMaxBytes: number;
    /** Sum of retained image base64 bytes per request before requesting offload. */
    maxRequestImageBytes: number;
    /** Maximum retained image occurrences per request, including repeated images. */
    maxRequestImages: number;
    /** Forward tool output images via associated user image parts on vision routes. */
    toolResultImages: boolean;
    /** Minimum log level written to disk: `debug` | `info` | `warn` | `error` | `off`. */
    logLevel: string;
    /** Log directory; empty means the profile default (`<profile>/logs/dsh-opencode-bridge`). */
    logDir: string;
    /** Per-file size ceiling in bytes before rotation. */
    logMaxBytes: number;
    /** Total log files kept (active + rotated); oldest is deleted first on overflow. */
    logMaxFiles: number;
    /** Retain log records for this many days; 0 disables age-based cleanup. */
    logMaxAgeDays: number;
    /** Egress pool: `direct`, HTTP(S) or SOCKS proxy URLs, tried in order. */
    proxies: string[];
    /** Local fallback cooldown for egress quota; server waits are never shortened. */
    proxyCooldownMs: number;
    /** Pool store written by the Settings page; empty means the profile data dir. */
    proxyStorePath: string;
    /** Diagnostic: write every outgoing request body to this file. Never enable by default. */
    dumpRequestsTo?: string;
    /** Use the Bun-shaped TLS transport (wreq-js) when its native binding is available. */
    bunTransport: boolean;
}
export declare const Config: Schema<Schemastery.ObjectS<NoInfer<{
    baseUrl: Schema<string, string, "defined">;
    apiKey: Schema<string, string, "defined">;
    userAgent: Schema<string, string, "defined">;
    client: Schema<string, string, "defined">;
    requestIdHeader: Schema<boolean, boolean, "defined">;
    toolStrict: Schema<boolean, boolean, "defined">;
    minOutputTokens: Schema<number, number, "defined">;
    userAgentAttribution: Schema<boolean, boolean, "defined">;
    tracing: Schema<boolean, boolean, "defined">;
    project: Schema<string, string, "defined">;
    projectDirectory: Schema<string, string, "defined">;
    providers: Schema<string[], string[], "defined">;
    includeDeprecated: Schema<boolean, boolean, "defined">;
    extraModels: Schema<string[], string[], "defined">;
    requestTimeoutMs: Schema<number, number, "defined">;
    modelRefreshIntervalMs: Schema<number, number, "defined">;
    requestImagePixelBudget: Schema<number, number, "defined">;
    requestImageMaxBytes: Schema<number, number, "defined">;
    maxRequestImageBytes: Schema<number, number, "defined">;
    maxRequestImages: Schema<number, number, "defined">;
    trimCompletedReasoning: Schema<boolean, boolean, "volatile-defined">;
    toolResultImages: Schema<boolean, boolean, "defined">;
    logLevel: Schema<string, string, "defined">;
    logDir: Schema<string, string, "defined">;
    logMaxBytes: Schema<number, number, "defined">;
    logMaxFiles: Schema<number, number, "defined">;
    logMaxAgeDays: Schema<number, number, "defined">;
    proxies: Schema<string[], string[], "defined">;
    proxyCooldownMs: Schema<number, number, "defined">;
    proxyStorePath: Schema<string, string, "defined">;
    /** Diagnostic: write every outgoing request body to this file. Never enable by default. */
    dumpRequestsTo: Schema<string, string, "plain">;
    bunTransport: Schema<boolean, boolean, "defined">;
}>>, Schemastery.ObjectT<NoInfer<{
    baseUrl: Schema<string, string, "defined">;
    apiKey: Schema<string, string, "defined">;
    userAgent: Schema<string, string, "defined">;
    client: Schema<string, string, "defined">;
    requestIdHeader: Schema<boolean, boolean, "defined">;
    toolStrict: Schema<boolean, boolean, "defined">;
    minOutputTokens: Schema<number, number, "defined">;
    userAgentAttribution: Schema<boolean, boolean, "defined">;
    tracing: Schema<boolean, boolean, "defined">;
    project: Schema<string, string, "defined">;
    projectDirectory: Schema<string, string, "defined">;
    providers: Schema<string[], string[], "defined">;
    includeDeprecated: Schema<boolean, boolean, "defined">;
    extraModels: Schema<string[], string[], "defined">;
    requestTimeoutMs: Schema<number, number, "defined">;
    modelRefreshIntervalMs: Schema<number, number, "defined">;
    requestImagePixelBudget: Schema<number, number, "defined">;
    requestImageMaxBytes: Schema<number, number, "defined">;
    maxRequestImageBytes: Schema<number, number, "defined">;
    maxRequestImages: Schema<number, number, "defined">;
    trimCompletedReasoning: Schema<boolean, boolean, "volatile-defined">;
    toolResultImages: Schema<boolean, boolean, "defined">;
    logLevel: Schema<string, string, "defined">;
    logDir: Schema<string, string, "defined">;
    logMaxBytes: Schema<number, number, "defined">;
    logMaxFiles: Schema<number, number, "defined">;
    logMaxAgeDays: Schema<number, number, "defined">;
    proxies: Schema<string[], string[], "defined">;
    proxyCooldownMs: Schema<number, number, "defined">;
    proxyStorePath: Schema<string, string, "defined">;
    /** Diagnostic: write every outgoing request body to this file. Never enable by default. */
    dumpRequestsTo: Schema<string, string, "plain">;
    bunTransport: Schema<boolean, boolean, "defined">;
}>>, "plain">;
export declare const name = "dsh-opencode-bridge";
export declare const inject: string[];
export declare function apply(ctx: Context, config: Config): void;

/**
 * OpenCode free-tier client protocol.
 *
 * The opencode.ai free tier (Zen relay / "new inference") only accepts requests
 * that look like they come from the official OpenCode client. Community reverse
 * engineering (2026-10) and our own live probes pin the gate down to three
 * layers, all verified against https://opencode.ai/inference/v1:
 *
 *  1. User-Agent: must contain `opencode/<major>.<minor>[.<patch>]` with a
 *     sufficiently new version. A versioned foreign product token such as
 *     `deepseek-harness/0.1.7` anywhere in the value is rejected, so DSH's
 *     attribution is appended with its `/<version>` stripped.
 *  2. Session identity: `x-opencode-session` / `x-opencode-session-id` carry a
 *     `ses_` id whose 12-hex time field is the CLI's descending encoding
 *     `~(ms * 0x1000 + counter)` truncated to 48 bits. The upstream decodes it
 *     and rejects counters that are not small (counter >= 100 fails live), so
 *     the counter is kept real (1 per millisecond tick). `x-opencode-request`
 *     uses the same encoding ascending under `msg_`. Both end in 14 random
 *     base62 characters. The session id stays stable per conversation.
 *  3. Tool fingerprint: the request body must declare OpenCode's own built-in
 *     tools. OpenCode v2.0.26 compares the exact `read` and `shell`
 *     descriptions/parameter schemas; older gates required the
 *     `bash`/`glob`/`grep`/`read` quartet. We send the verbatim `read`/`shell`
 *     definitions plus stub `bash`/`glob`/`grep`, cloak conflicting caller
 *     tools onto collision-free `*_client` aliases. Read/search decoys may be
 *     mapped only after conservative schema validation; executable decoys are
 *     rejected, never guessed into another runtime's shell.
 *
 * Request body follows the current OpenCode Chat encoder: stream usage is
 * requested, `auto` tool choice is left implicit, and body cache keys are not
 * invented where the provider has not declared support. Caller tool authority
 * remains independent from protocol compatibility declarations.
 */
import type { GenerateOptions, ImageBlock, ToolSchema } from '@deepseek-ai/dsh-llm';
export declare const SESSION_ID_RE: RegExp;
/** `Accept-Encoding` the official client sends (Bun's fetch default). */
export declare const OFFICIAL_ACCEPT_ENCODING = "gzip, deflate, br, zstd";
/**
 * Distributed-tracing pair the official runtime attaches to every model call.
 *
 * Observed shape (2026-11-12 captures, two independent runs):
 *   b3          = <32 hex trace>-<16 hex span>-1-<16 hex sampled trace>
 *   traceparent = 00-<same trace>-<same span>-01
 * Both share one trace id and one span id per request; ids are random hex, not
 * derived from the session or the clock. Values are minted per request.
 */
export interface TraceIds {
    b3: string;
    traceparent: string;
}
export declare function mintTraceIds(): TraceIds;
/** Official-client session id: descending encoding, low 12 bits `0xFFE` for counter 1. */
export declare function mintSessionId(): string;
/** Official-client request id: ascending encoding under `msg_`. */
export declare function mintRequestId(): string;
export interface HeaderRecipe {
    baseUrl: string;
    apiKey: string;
    userAgent: string;
    client: string;
    project: string;
    extraHeaders: Record<string, string>;
}
/**
 * The DSH attribution `user-agent` (product/version (+url)) collides with the
 * upstream UA gate: a versioned `deepseek-harness/<n>` spelling anywhere in the
 * value is rejected. Keep the attribution, drop only its `/<version>`.
 */
export declare function attributionSuffix(): string;
export interface HeaderOptions {
    /**
     * OpenCode 2.x prepares no `x-opencode-request`; only the 1.x client sent the
     * user message id there. Sending it to a 2.x-shaped request is extra.
     */
    requestIdHeader?: boolean;
    /**
     * Append the DSH attribution token to `user-agent`. The free-tier gate compares
     * the UA against the official client, so this is off by default and can be
     * turned back on for relays that expect the attribution.
     */
    attribution?: boolean;
    /** Attach the official `b3`/`traceparent` tracing pair (minted per request). */
    tracing?: boolean;
    /** Encoded id of the direct parent, or of a known source for a non-subagent fork. */
    parentSessionId?: string;
    forkSessionId?: string;
}
export declare function buildHeaders(recipe: HeaderRecipe, sessionId: string, requestId: string, options?: HeaderOptions): Record<string, string>;
export interface ChatTool {
    type: 'function';
    function: {
        name: string;
        description: string;
        parameters: Record<string, unknown>;
        strict?: boolean;
    };
}
export interface ToolsPlan {
    /** Outgoing OpenAI-style tool declarations. */
    tools: ChatTool[];
    /** Original caller tool names (execution targets). */
    callerNames: Set<string>;
    /** Exact caller contracts, never a process-wide registry snapshot. */
    callerTools: Map<string, ToolSchema>;
    /** Declared (wire) tool name -> the caller tool it stands for. */
    wireToCaller: Map<string, string>;
    /** True when `read` was declared as the identity anchor rather than a caller tool. */
    readAnchor: boolean;
}
/**
 * Placeholder declaration used only when the caller supplies no tools at all.
 *
 * The gateway refuses a request that declares no tools, but it accepts any tool
 * name (`research/any-tool-vs-read.json`), so this exists purely to satisfy that
 * rule. Its description therefore tells the model plainly not to call it: the
 * declaration is a protocol requirement, not a capability DSH offers.
 *
 * If the model calls it anyway, the adapter drops the call instead of failing the
 * turn.
 */
export declare const READ_ANCHOR: ChatTool;
export declare function planTools(callerTools: readonly ToolSchema[], options?: {
    strict?: boolean;
}): ToolsPlan;
export interface WireCall {
    id: string;
    name: string;
    arguments: string;
}
/** Identity: returned calls keep their id, name and raw argument bytes. */
export declare function normalizeToolCall(call: WireCall): WireCall;
export type ChatContentPart = {
    type: 'text';
    text: string;
} | {
    type: 'image_url';
    image_url: {
        url: string;
    };
};
/** Prepared by the attachment seam; the serializer itself performs no I/O. */
export interface ImageMessageProjection {
    readonly toolImages: boolean;
    imageParts(block: ImageBlock, role: 'user' | 'tool'): readonly ChatContentPart[];
}
export interface ChatMessage {
    role: 'system' | 'user' | 'assistant' | 'tool';
    content: string | ChatContentPart[] | null;
    /** Assistant reasoning replay; an explicit empty string is required on some thinking routes. */
    reasoning_content?: string;
    tool_calls?: Array<{
        id: string;
        type: 'function';
        function: {
            name: string;
            arguments: string;
        };
    }>;
    tool_call_id?: string;
}
export interface ChatMessageBuildOptions {
    /**
     * Official OpenCode sends `reasoning_content` only when the model requires it
     * (`requireReasoning`) or the assistant actually carried reasoning. Text-only
     * history therefore omits the field instead of sending an empty string.
     */
    requireReasoning?: boolean;
    /**
     * The `<env>` block appended after the DSH prompt. The gateway requires one to
     * be present; an empty string omits it (used by tests that do not exercise it).
     */
    environment?: string;
}
/**
 * Mirror OpenCode's `requireReasoning` defaulting for the OpenAI Chat route:
 * a catalog-declared reasoning field (e.g. `big-pickle`'s
 * `interleaved.field:"reasoning_content"`), an explicit compatibility flag, or a
 * DeepSeek model/endpoint. When true, every assistant message replays the field
 * (empty string when there is no reasoning text), matching the official encoder.
 */
export declare function requiresReasoningReplay(meta: {
    id?: string;
    reasoningField?: string;
} | undefined | null, model: string, baseUrl: string): boolean;
/**
 * The environment block the official harness always appends to the system
 * prompt. The gateway requires its presence: a request whose system prompt omits
 * it is refused with `FreeUsageLimitError`, while a 177-byte prompt containing
 * nothing but this block is accepted (`research/bun-env-hypothesis.json`).
 *
 * The values are not checked — rewriting the paths or flipping the git flag
 * still passes — so the block is generated from the real environment rather than
 * copied from a capture.
 */
/** Upward `.git` discovery, as the official client's worktree detection does. */
export declare function gitRootOf(cwd: string): string | undefined;
/** The official client prefers its own pre-created tmp dir (`<os.tmpdir>/opencode`). */
export declare function opencodeTmpDir(): string;
/**
 * The `<env>` block the official harness always appends. Five lines: the working
 * directory, the workspace (git worktree) root, the git flag, the platform, and a
 * preference for the client's own tmp dir. The gateway only requires the block's
 * presence; the extra lines and derivations are fidelity for future checks.
 */
export declare function environmentBlock(cwd: string, isGitRepo: boolean, platform?: NodeJS.Platform, workspaceRoot?: string, tmp?: string): string;
/** The block for this process's working directory, with official derivations. */
export declare function defaultEnvironmentBlock(): string;
/**
 * The built-in instruction text the official client always renders into the system
 * prompt: a session-start date line, then the environment intro + `<env>` block.
 * The date is frozen at session start by the caller (adapter), not per request.
 */
export declare function environmentInstructions(envBlock: string, date: string): string;
export declare function defaultEnvironmentInstructions(date?: string): string;
/** XML-escape for `<system-update>` wrappers, matching the official encoder. */
export declare function escapeSystemUpdateText(text: string): string;
/** A mid-conversation instruction change is a user message, never a re-appended env. */
export declare function systemUpdateBlock(text: string): string;
export declare function buildChatMessages(options: GenerateOptions, plan: ToolsPlan, images?: ImageMessageProjection, build?: ChatMessageBuildOptions): ChatMessage[];

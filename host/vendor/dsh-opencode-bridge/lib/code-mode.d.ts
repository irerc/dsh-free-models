/**
 * Code Mode for the free-tier route.
 *
 * The OpenCode free lane refuses a request that declares many rich tools (real
 * descriptions + complex schemas). The official client avoids this by keeping the
 * wire tool list small and moving the full tool catalog into the system prompt,
 * reached through a single code-execution transport (its "Code Mode").
 *
 * DSH ships the same machinery as the PTC executor, but its `run_code` transport is
 * executor-owned and cannot be registered as an ordinary tool. This module therefore
 * registers a normal tool named `execute` whose body delegates to a `PtcExecutor`
 * instance, reusing DSH's sandboxed program runtime and guarded nested dispatch. The
 * adapter declares simple anchors and `execute` on the wire. An admitted `subagent`
 * remains direct; the other callable tools are described in the SDK.
 *
 * Only the free-model provider routes are affected; other agents keep their executor.
 */
import type { Context } from '@deepseek-ai/cordis';
import type { ToolSchema } from '@deepseek-ai/dsh-llm';
import { type LoggerLike } from './logger.js';
/** Wire/registration name of the code-execution transport. A gateway-recognized name. */
export declare const CODE_MODE_TOOL_NAME = "execute";
export declare const DIRECT_SUBAGENT_TOOL_NAME = "subagent";
/**
 * Simple anchor declarations kept on the wire alongside the transport. The free lane
 * refuses a request whose only tool is the transport, and it rejects rich schemas, so a
 * few recognized names with trivial schemas satisfy its shape checks. They are not meant
 * to be called directly; the adapter drops a stray call to one.
 */
export declare const CODE_MODE_ANCHOR_NAMES: readonly ["read", "write", "edit", "glob", "grep", "websearch", "skill"];
export interface CodeModeHandle {
    /** Unregister the transport tool. */
    dispose(): void;
    /** Render the model-facing SDK catalog for the given visible tools (excluding the transport). */
    renderCatalog(tools: readonly ToolSchema[]): string;
    /** The instruction telling the model to reach every tool through the transport. */
    instruction: string;
}
export interface CodeModeOptions {
    /** Provider routes whose requests should use Code Mode. */
    providers: readonly string[];
    logger?: LoggerLike;
}
/**
 * Register the Code Mode transport for the given provider routes. Returns undefined when
 * the host has no PTC runtime, in which case the caller keeps direct tool declaration.
 */
export declare function createCodeMode(ctx: Context, options: CodeModeOptions): CodeModeHandle | undefined;

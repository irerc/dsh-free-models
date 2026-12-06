/**
 * Log service: one implementation, two callers.
 *
 * Per DSH plugin practice ("one operation, two callers"), the read/stat/clear/
 * level operations live here once and are reachable from both:
 *
 * - the settings UI, through package-private JSON RPC routes registered on
 *   `connection.fetch` under `/api/opencode-bridge-logs/*` (the same transport a
 *   verified shipped plugin uses), and
 * - the agent, through the `opencode_bridge_log` tool.
 *
 * Every byte served is already redacted by `PluginLogger`; nothing in this
 * module adds formatting that could reintroduce sensitive material.
 */
import type { Context } from '@deepseek-ai/cordis';
import { PluginLogger, type LogLevel } from './logger.js';
declare const RPC_NAMESPACE = "opencode-bridge-logs";
declare const RPC_CHANNEL = "/api";
export interface ReadValue {
    lines: string[];
    truncated: boolean;
    level: LogLevel;
    dir: string;
    totalBytes: number;
    files: Array<{
        name: string;
        bytes: number;
    }>;
}
export declare class LogService {
    private readonly logger;
    constructor(logger: PluginLogger);
    read(level?: LogLevel, limit?: number): ReadValue;
    clear(): {
        removed: number;
    };
    setLevel(level: LogLevel): {
        level: LogLevel;
    };
}
/**
 * Register the `/api/opencode-bridge-logs/*` routes and the `opencode_bridge_log`
 * tool. Returns one disposer for everything registered here.
 */
export declare function registerLogAccess(ctx: Context, service: LogService): () => void;
export { RPC_NAMESPACE, RPC_CHANNEL };

import { type LoggerLike } from './logger.js';
/** Only public model ids and absolute retry deadlines, never credentials or history. */
export declare function requestWaitScope(baseUrl: string, apiKey: string): string;
/**
 * One observed rejection.
 *
 * `until` is the recorded server deadline. `probeAt` and `attempts` describe the
 * short exponential wait used by older releases. The current adapter does not
 * consult these fields; they are retained for legacy-state parsing and cleanup.
 */
export interface RequestWaitSnapshot {
    model: string;
    until: number;
    probeAt: number;
    attempts: number;
    /** Redacted egress label the rejection came from; absent on recovered legacy rows. */
    egress?: string;
}
/** Recover only observed HTTP 429 waits, never local EGRESS_COOLING guesses. */
export declare function legacyRequestWaits(lines: readonly string[], now: number): Array<[string, number]>;
/**
 * Legacy per-model state, retained for migration and explicit cleanup.
 *
 * Older versions recorded an egress, raw deadline and exponential probe window.
 * Reading those formats lets an upgrade clear existing files without reviving a
 * lock from old log entries. New inference requests never use this table.
 */
/**
 * @deprecated Legacy state reader retained to erase cooldowns written by older releases.
 * Current inference requests neither consult this store nor record new model waits.
 */
export declare class RequestWaitStore {
    private readonly logger;
    private readonly now;
    private waits;
    private overflowUntil;
    private readonly file;
    private signature;
    /** True only when the state file is absent, so a clear is never undone by recovery. */
    private recoverFromLogs;
    constructor(file: string, logger?: LoggerLike, legacyLines?: readonly string[], now?: () => number);
    /**
     * Milliseconds before this model may be tried again.
     *
     * `activeEgresses` is the set of egress labels currently configured; a wait whose
     * egress is no longer in that set is ignored. Rows recovered from logs carry no
     * egress and always apply. An overflow wait applies to every model, because it
     * exists precisely for the models that did not fit in the table.
     */
    remaining(model: string, activeEgresses?: readonly string[]): number;
    /** The per-model wait that currently applies, for diagnostics and messages. */
    describe(model: string, activeEgresses?: readonly string[]): RequestWaitSnapshot | undefined;
    /**
     * Record a rejection.
     *
     * `delay` is the server's requested wait, kept as `until` for the record. The
     * blocking delay is a short doubling backoff so a transient refusal costs a minute
     * rather than the rest of the day.
     */
    remember(model: string, delay: number, egress?: string): void;
    /** Drop every stored wait; returns how many were removed. */
    clear(): number;
    /** Current waits, earliest probe first. */
    snapshot(): RequestWaitSnapshot[];
    private adopt;
    /** Load the state file, replacing the in-memory copy. Returns false when absent. */
    private load;
    private fileSignature;
    /** Pick up an external edit (a manual clear, another instance) without a restart. */
    private reloadIfChanged;
    private persist;
}

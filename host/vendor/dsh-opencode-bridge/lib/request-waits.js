import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { noopLogger } from './logger.js';
/** Only public model ids and absolute retry deadlines, never credentials or history. */
export function requestWaitScope(baseUrl, apiKey) {
    return createHash('sha256').update(baseUrl).update('\0').update(apiKey).digest('hex').slice(0, 24);
}
const validModel = (value) => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(value);
const validDeadline = (value) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const validEgress = (value) => typeof value === 'string' && value.length > 0 && value.length <= 200;
/** First probe delay after a rejection, doubling per consecutive rejection. */
const PROBE_BASE_MS = 60_000;
/** A probe is never delayed longer than this, whatever the server claims. */
const PROBE_CAP_MS = 15 * 60_000;
/** Recover only observed HTTP 429 waits, never local EGRESS_COOLING guesses. */
export function legacyRequestWaits(lines, now) {
    const out = new Map();
    for (const line of lines.slice(-5000)) {
        const match = /^(\S+) \[[A-Z ]+\] \[adapter\] [^{]+ (\{.*\})$/.exec(line);
        if (!match)
            continue;
        const ts = Date.parse(match[1]);
        if (!Number.isFinite(ts) || ts > now)
            continue;
        try {
            const row = JSON.parse(match[2]);
            if (row.status !== 429 || !['RATE_LIMIT', 'FREE_USAGE_LIMIT'].includes(String(row.code)) || !validModel(row.model))
                continue;
            const delay = row.serverRetryAfterMs ?? row.retryAfterMs;
            if (!validDeadline(delay))
                continue;
            const until = Math.min(Number.MAX_SAFE_INTEGER, ts + delay);
            if (until > now)
                out.set(row.model, Math.max(out.get(row.model) ?? 0, until));
        }
        catch { /* Truncated/invalid diagnostics cannot authorize a retry. */ }
    }
    return [...out];
}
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
export class RequestWaitStore {
    logger;
    now;
    waits = new Map();
    overflowUntil = 0;
    file;
    signature = '';
    /** True only when the state file is absent, so a clear is never undone by recovery. */
    recoverFromLogs = false;
    constructor(file, logger = noopLogger, legacyLines = [], now = Date.now) {
        this.logger = logger;
        this.now = now;
        this.file = path.resolve(file);
        const loaded = this.load();
        // Recovery exists for an upgrade that has no state file yet. An existing file is
        // authoritative, otherwise rebuilding from the log would undo a deliberate clear.
        const recovered = this.recoverFromLogs ? legacyRequestWaits(legacyLines, this.now()) : [];
        for (const [model, until] of recovered)
            this.adopt(model, until, undefined, 1);
        if (!loaded && recovered.length)
            this.persist();
        if (recovered.length)
            this.logger.info('retry', 'preserved observed model waits across upgrade', { models: recovered.length });
    }
    /**
     * Milliseconds before this model may be tried again.
     *
     * `activeEgresses` is the set of egress labels currently configured; a wait whose
     * egress is no longer in that set is ignored. Rows recovered from logs carry no
     * egress and always apply. An overflow wait applies to every model, because it
     * exists precisely for the models that did not fit in the table.
     */
    remaining(model, activeEgresses) {
        this.reloadIfChanged();
        const now = this.now();
        for (const [key, wait] of this.waits)
            if (wait.probeAt <= now && wait.until <= now)
                this.waits.delete(key);
        const wait = this.waits.get(model);
        const applicable = wait && (!wait.egress || !activeEgresses || activeEgresses.includes(wait.egress));
        const probeAt = applicable ? wait.probeAt : 0;
        const until = Math.max(probeAt, this.overflowUntil);
        return Math.max(0, Math.ceil(until - now));
    }
    /** The per-model wait that currently applies, for diagnostics and messages. */
    describe(model, activeEgresses) {
        this.reloadIfChanged();
        const now = this.now();
        for (const [key, wait] of this.waits)
            if (wait.probeAt <= now && wait.until <= now)
                this.waits.delete(key);
        const wait = this.waits.get(model);
        if (!wait)
            return undefined;
        if (wait.egress && activeEgresses && !activeEgresses.includes(wait.egress))
            return undefined;
        return wait;
    }
    /**
     * Record a rejection.
     *
     * `delay` is the server's requested wait, kept as `until` for the record. The
     * blocking delay is a short doubling backoff so a transient refusal costs a minute
     * rather than the rest of the day.
     */
    remember(model, delay, egress) {
        if (!validModel(model) || !validDeadline(Math.ceil(delay)))
            return;
        const previous = this.waits.get(model);
        const attempts = (previous?.attempts ?? 0) + 1;
        this.adopt(model, Math.min(Number.MAX_SAFE_INTEGER, this.now() + Math.ceil(delay)), validEgress(egress) ? egress : undefined, attempts);
        this.persist();
    }
    /** Drop every stored wait; returns how many were removed. */
    clear() {
        this.reloadIfChanged();
        const removed = this.waits.size + (this.overflowUntil > 0 ? 1 : 0);
        this.waits.clear();
        this.overflowUntil = 0;
        this.persist();
        return removed;
    }
    /** Current waits, earliest probe first. */
    snapshot() {
        this.reloadIfChanged();
        const now = this.now();
        return [...this.waits.values()].filter((wait) => wait.until > now || wait.probeAt > now).sort((a, b) => a.probeAt - b.probeAt);
    }
    adopt(model, until, egress, attempts, storedProbeAt) {
        const now = this.now();
        for (const [key, wait] of this.waits)
            if (wait.probeAt <= now && wait.until <= now)
                this.waits.delete(key);
        if (until <= now)
            return;
        const scheduled = now + Math.min(PROBE_CAP_MS, PROBE_BASE_MS * 2 ** Math.max(0, attempts - 1));
        const probeAt = Math.min(until, storedProbeAt !== undefined && storedProbeAt > now ? storedProbeAt : scheduled);
        if (this.waits.has(model) || this.waits.size < 256) {
            this.waits.set(model, { model, until, probeAt, attempts, ...(egress ? { egress } : {}) });
        }
        else
            this.overflowUntil = Math.max(this.overflowUntil, probeAt);
    }
    /** Load the state file, replacing the in-memory copy. Returns false when absent. */
    load() {
        this.signature = this.fileSignature();
        let exists = true;
        try {
            if (fs.statSync(this.file).size > 100_000)
                throw new Error('Oversized state');
            // A byte-order mark is tolerated: Windows editors add one, and treating it as
            // corruption would resurrect cleared waits from the log.
            const raw = fs.readFileSync(this.file, 'utf8').replace(/^\uFEFF/, '');
            const data = JSON.parse(raw);
            const rows = data?.waits;
            if (![1, 2, 3].includes(data?.version))
                throw new Error('Invalid state');
            if (!Array.isArray(rows) || rows.length > 1000)
                throw new Error('Invalid state');
            if (!Number.isSafeInteger(data.overflowUntil) || data.overflowUntil < 0)
                throw new Error('Invalid state');
            const parsed = [];
            for (const row of rows) {
                if (!Array.isArray(row) || row.length < 2 || row.length > 5)
                    throw new Error('Invalid state');
                if (!validModel(row[0]) || !validDeadline(row[1]))
                    throw new Error('Invalid state');
                const egress = row.length >= 3 && row[2] !== null ? row[2] : undefined;
                if (egress !== undefined && !validEgress(egress))
                    throw new Error('Invalid state');
                const probeAt = row.length >= 4 && row[3] !== null ? row[3] : undefined;
                const attempts = row.length >= 5 && row[4] !== null ? row[4] : undefined;
                if (probeAt !== undefined && !validDeadline(probeAt))
                    throw new Error('Invalid state');
                if (attempts !== undefined && (!Number.isSafeInteger(attempts) || attempts < 0))
                    throw new Error('Invalid state');
                parsed.push({ model: row[0], until: row[1], egress, probeAt, attempts });
            }
            this.waits = new Map();
            this.overflowUntil = data.overflowUntil;
            for (const wait of parsed)
                this.adopt(wait.model, wait.until, wait.egress, wait.attempts ?? 1, wait.probeAt);
            return true;
        }
        catch (error) {
            if (error.code === 'ENOENT')
                exists = false;
            else
                this.logger.warn('retry', 'request-wait state unreadable; ignoring it instead of recovering from logs');
            this.waits = new Map();
            this.overflowUntil = 0;
            // Only a missing file justifies recovery: an existing but unreadable file is
            // evidence the user (or a corruption) changed it deliberately, and rebuilding
            // waits from the log would undo a clear.
            this.recoverFromLogs = !exists;
            return false;
        }
    }
    fileSignature() {
        try {
            const stat = fs.statSync(this.file);
            return `${stat.mtimeMs}:${stat.size}`;
        }
        catch {
            return 'absent';
        }
    }
    /** Pick up an external edit (a manual clear, another instance) without a restart. */
    reloadIfChanged() {
        if (this.fileSignature() === this.signature)
            return;
        this.load();
    }
    persist() {
        const dir = path.dirname(this.file);
        const temporary = path.join(dir, `.request-waits-${randomUUID()}.tmp`);
        try {
            fs.mkdirSync(dir, { recursive: true });
            const waits = [...this.waits.values()].map((wait) => [wait.model, wait.until, wait.egress ?? null, wait.probeAt, wait.attempts]);
            fs.writeFileSync(temporary, JSON.stringify({ version: 3, waits, overflowUntil: this.overflowUntil }) + '\n', { flag: 'wx' });
            // Both paths are resolved in the single plugin-owned state directory.
            if (path.dirname(path.resolve(temporary)) !== dir || path.dirname(this.file) !== dir)
                throw new Error('Unexpected state target');
            fs.renameSync(temporary, this.file);
            this.signature = this.fileSignature();
        }
        catch {
            this.logger.warn('retry', 'could not persist request waits; active in-memory waits remain enforced');
            // Do not delete any computed path after a failed state write.
        }
    }
}

/**
 * Zero, past dates and malformed hints return undefined. Positive decimal ms
 * take precedence over seconds/HTTP-date. Date-based waits use
 * the valid server Date when present (avoiding local clock skew). No local
 * backoff cap applies. Overflow saturates at MAX_SAFE_INTEGER - max(0, now),
 * leaving room for a safe local deadline; timer consumers must chunk long waits.
 */
export declare function retryAfterMs(response: Pick<Response, 'headers'>, now?: number): number | undefined;

import { LlmError } from '@deepseek-ai/dsh-llm';
export interface HttpDiagnostics {
    status: number;
    reason: string;
    upstreamType?: string;
    retryAfterMs?: number;
    requestId?: string;
}
/** Same bound used by OpenCode v2.3.0 ModelRetry for request-scoped provider hints. */
export declare const MAX_PROVIDER_RETRY_AFTER_MS: number;
/** Only diagnostics, never message/failure/body, may be copied into logs. */
export declare class UpstreamHttpError extends LlmError {
    readonly diagnostics: HttpDiagnostics;
    constructor(message: string, code: string, diagnostics: HttpDiagnostics);
}
export declare function httpError(response: Response, options?: {
    minimumRetryAfterMs?: number;
    now?: number;
}): Promise<UpstreamHttpError>;

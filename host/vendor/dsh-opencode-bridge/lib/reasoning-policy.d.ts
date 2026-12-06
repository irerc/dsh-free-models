import { z } from 'zod';
import type { Context } from '@deepseek-ai/cordis';
import type { GenerateOptions } from '@deepseek-ai/dsh-llm';
import type { SessionEvent } from '@deepseek-ai/dsh-session';
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection';
export declare const REASONING_PROJECTION_KEY: "opencodeBridgeCompletedReasoning";
export interface ReasoningRecord {
    id: string;
    hash: string;
}
export interface CompletedReasoningState {
    activeTurn: number;
    pending: ReasoningRecord[];
    tools: string[];
    finalReply: boolean;
    unsafe: boolean;
    completed: ReasoningRecord[];
}
declare module '@deepseek-ai/dsh-session-projection' {
    interface SessionProjectionStateMap {
        opencodeBridgeCompletedReasoning: CompletedReasoningState;
    }
}
export declare const completedReasoningStateSchema: z.ZodObject<{
    activeTurn: z.ZodNumber;
    pending: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        hash: z.ZodString;
    }, z.core.$strict>>;
    tools: z.ZodArray<z.ZodString>;
    finalReply: z.ZodBoolean;
    unsafe: z.ZodBoolean;
    completed: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        hash: z.ZodString;
    }, z.core.$strict>>;
}, z.core.$strict>;
export declare function initialCompletedReasoningState(): CompletedReasoningState;
/** Fingerprints only supplied reasoning blocks; never store text in projection state. */
export declare function reasoningFingerprint(content: GenerateOptions['messages'][number]['content']): string | undefined;
/** Conservative canonical-log fold: never infer turns from user/message or wire roles. */
export declare function reduceCompletedReasoning(state: CompletedReasoningState, event: SessionEvent): CompletedReasoningState;
export declare const completedReasoningProjection: ProjectionDefinition<typeof REASONING_PROJECTION_KEY, CompletedReasoningState>;
export declare function registerReasoningProjection(ctx: Context): () => void;
/** Undefined means no reliable evidence; callers must keep complete history. */
export declare function completedReasoningForRequest(ctx: Context, options: GenerateOptions): readonly ReasoningRecord[] | undefined;
export interface ReasoningProjectionResult {
    messages: GenerateOptions['messages'];
    trimmedMessages: number;
    trimmedCharacters: number;
}
/** A request-only projection; session events, tool blocks and private replay state are untouched. */
export declare function trimCompletedReasoning(messages: GenerateOptions['messages'], records?: readonly ReasoningRecord[]): ReasoningProjectionResult;

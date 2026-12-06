import type { Context } from '@deepseek-ai/cordis';
import type { ContentBlock } from '@deepseek-ai/dsh-llm';
export declare const CONTEXT_RPC_NAMESPACE = "opencode-bridge-context";
export interface ContextPreferenceView {
    trimCompletedReasoning: boolean;
    writable: boolean;
    revision?: number;
}
export declare function validContextWrite(value: unknown): value is {
    trimCompletedReasoning: boolean;
};
/** Uses only DSH's volatile Config/settings API; never writes profile files itself. */
export declare class ContextPreferencesService {
    private readonly ctx;
    private readonly current;
    private writes;
    constructor(ctx: Context, current: () => boolean);
    currentTrim(): boolean;
    private descriptor;
    read(): ContextPreferenceView;
    write(payload: unknown): Promise<ContextPreferenceView>;
}
export declare function createContextPreferenceTool(service: ContextPreferencesService): {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            action: {
                type: string;
                enum: string[];
                description: string;
            };
            trimCompletedReasoning: {
                type: string;
                description: string;
            };
        };
        required: string[];
        additionalProperties: boolean;
    };
    output: {
        schema: {
            type: string;
            properties: {
                trimCompletedReasoning: {
                    type: string;
                };
                writable: {
                    type: string;
                };
                revision: {
                    type: string;
                };
            };
            required: string[];
            additionalProperties: boolean;
        };
        render: (_args: unknown, value: unknown) => ContentBlock[];
    };
    execute: (args: unknown) => Promise<ContextPreferenceView>;
};
export declare function registerContextAccess(ctx: Context, service: ContextPreferencesService): () => void;

/** Content-free, bounded facts about the exact serialized request. Never retain input objects in the result. */
export declare const REQUEST_DIAGNOSTICS_VERSION = 1;
export type DiagnosticFacts = Record<string, string | number | boolean>;
export interface WireDiagnosticInput {
    endpoint: string;
    headers: Readonly<Record<string, string>>;
    serializedBody: string;
    configuredTransport: boolean;
}
export interface WireDiagnostics {
    request: DiagnosticFacts;
    tools: DiagnosticFacts;
}
export declare function summarizeWireRequest(input: WireDiagnosticInput): WireDiagnostics;

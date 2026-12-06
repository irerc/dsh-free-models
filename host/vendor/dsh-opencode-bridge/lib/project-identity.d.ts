export declare function normalizeGitRemote(remote: string): string | undefined;
export declare function gitRemoteIdentity(remote: string): string | undefined;
export declare function directoryIdentity(directory: string): string | undefined;
/**
 * Best-effort official project id for a working directory. Returns `undefined`
 * when nothing verifiable applies, so callers fall back to their configured id.
 */
export declare function projectIdentityFor(directory: string | undefined): string | undefined;
export declare const PROJECT_ID_GLOBAL = "global";

/**
 * Bun-shaped transports for the free-tier gateway.
 *
 * The official client runs on Bun, and the gateway's free lane distinguishes
 * that transport from Node's. Node's own TLS cannot express the shape (the
 * ClientHello is OpenSSL-ordered and lacks the post-quantum key share), so this
 * module delegates the handshake to `wreq-js` (Rust + BoringSSL), configured
 * against a capture of the real client.
 *
 * Verified offline and against the live gateway:
 *  - 17 cipher suites, identical to the capture
 *  - 12 extensions in the captured order
 *  - HTTP/1.1 only, which is what the client itself offers
 *  - streaming SSE arrives incrementally
 *
 * If the module or its native binding is unavailable, callers fall back to the
 * plain fetch path; this layer never becomes a hard dependency for correctness.
 */
export interface BunTransportOptions {
    /** Request timeout in milliseconds. */
    timeoutMs: number;
    /** Explicit proxy URL (`http://`, `socks5://`, …); undefined uses the proxy pool. */
    proxy?: string;
}
export declare const BUN_CIPHER_LIST: string;
/**
 * The `emulation.tlsOptions` block that reproduces the captured handshake.
 *
 * `curvesList` drops the extra `MLKEM768` group the default profile offers:
 * the captured client advertises `X25519MLKEM768, X25519, P-256, P-384` only,
 * and a deep extension diff showed the extra group as the one remaining
 * supported_groups difference.
 *
 * Exported so tests can assert the shape without loading the native module.
 */
export declare const BUN_TLS_EMULATION: {
    tlsOptions: {
        alpnProtocols: readonly ["HTTP1"];
        greaseEnabled: boolean;
        enableEchGrease: boolean;
        alpsProtocols: readonly [];
        enableOcspStapling: boolean;
        enableSignedCertTimestamps: boolean;
        cipherList: string;
        curvesList: string;
        sigalgsList: string;
        extensionPermutation: number[];
        permuteExtensions: boolean;
    };
};
/** True when the Bun-shaped transport is available on this machine. */
export declare function bunTransportAvailable(): Promise<boolean>;
/**
 * A `fetch`-compatible function that performs the Bun-shaped handshake.
 *
 * Holds one persistent `wreq` Transport, so TCP/TLS connections are pooled
 * across requests exactly as the official client pools them. Verified locally:
 * three sequential requests share one socket with a persistent transport and
 * three sockets without it.
 *
 * A pooled connection is only returned to the pool once its response body has
 * been fully read, which the streaming caller does by consuming the body.
 *
 * Throws when the module is unavailable so callers can fall back.
 */
export declare function createBunFetch(options: BunTransportOptions): Promise<typeof fetch>;

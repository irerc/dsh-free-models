/** A per-proxy undici connector. No global dispatcher or TLS policy changes. */
import { Agent } from 'undici';
import { type ConnectionOptions } from 'node:tls';
export interface SocksDispatcherOptions {
    /** Total deadline covering DNS, TCP, SOCKS negotiation and TLS. */
    connectTimeoutMs?: number;
    /** Optional trust roots for embedding/tests; certificate verification stays enabled. */
    ca?: ConnectionOptions['ca'];
}
/**
 * `socks5`/`socks4` resolve destination names locally. `socks5h`, `socks4a`,
 * and the `socks` alias send the name to the proxy. HTTPS is TLS over the tunnel,
 * checked against the ORIGINAL destination hostname, not the proxy or DNS result.
 */
export declare function createSocksDispatcher(proxyUrl: string, options?: SocksDispatcherOptions): {
    dispatcher: Agent;
    /** Destroy in-progress negotiations as well as established pooled sockets. */
    close(): Promise<void>;
};

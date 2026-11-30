/** A proxy serving, until it is closed. */
export interface Proxy {
    /** Stops serving and ends every connection, resolving once the server has closed. */
    close(): Promise<void>;
}
/** Serves SOCKS5 on the Unix socket at the path, resolving once it listens. */
export declare function proxy(path: string): Promise<Proxy>;

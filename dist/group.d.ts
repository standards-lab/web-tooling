/**
 * Whether any process of the group is alive, a zombie not counting: a zombie is dead, though it
 * counts toward the group until its parent reaps it, as the group's leader does until the event
 * loop runs again. Linux's /proc gives each process's state and group; elsewhere, on macOS, /bin/ps
 * does, by its path, whatever PATH holds.
 */
export declare function alive(group: number): boolean;
/** Sends the group the signal, SIGKILL by default, when any of it is left. */
export declare function kill(group: number, signal?: NodeJS.Signals): void;
/**
 * Resolves once no process of the group is alive, or once the timeout, in ms, passes, to whether
 * the group is gone.
 */
export declare function ended(group: number, timeout: number): Promise<boolean>;

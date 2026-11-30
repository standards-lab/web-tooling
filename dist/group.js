// A process group's liveness and its ending, which browser.ts and process.ts share: each starts
// its command as the leader of a group of its own, which every process the command starts joins,
// so ending the group ends them all.
// See docs/internals.md
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
/**
 * Whether any process of the group is alive, a zombie not counting: a zombie is dead, though it
 * counts toward the group until its parent reaps it, as the group's leader does until the event
 * loop runs again. Linux's /proc gives each process's state and group; elsewhere, on macOS, /bin/ps
 * does, by its path, whatever PATH holds.
 */
export function alive(group) {
    if (existsSync("/proc/self/stat")) {
        for (const entry of readdirSync("/proc")) {
            if (!/^\d+$/.test(entry))
                continue;
            let stat;
            try {
                stat = readFileSync(`/proc/${entry}/stat`, "utf8");
            }
            catch {
                continue;
            }
            const afterCommand = stat.slice(stat.lastIndexOf(")") + 2);
            const [state, , pgrp] = afterCommand.split(" ");
            if (Number(pgrp) === group && state !== "Z" && state !== "X")
                return true;
        }
        return false;
    }
    const listed = spawnSync("/bin/ps", ["-A", "-o", "pgid=,stat="], { encoding: "utf8" });
    if (listed.status !== 0) {
        throw new Error(`ps couldn't list the processes: ${listed.error?.message ?? listed.stderr}`);
    }
    return listed.stdout.split("\n").some((row) => {
        const [pgid, state] = row.trim().split(/\s+/);
        return Number(pgid) === group && state !== undefined && !/^[ZX]/.test(state);
    });
}
/** Sends the group the signal, SIGKILL by default, when any of it is left. */
export function kill(group, signal = "SIGKILL") {
    try {
        process.kill(-group, signal);
    }
    catch { }
}
/**
 * Resolves once no process of the group is alive, or once the timeout, in ms, passes, to whether
 * the group is gone.
 */
export async function ended(group, timeout) {
    const deadline = performance.now() + timeout;
    while (alive(group)) {
        if (performance.now() >= deadline)
            return false;
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return true;
}

// The process helper: a command that serves an app, started in a process group of its own, ready
// once a URL answers 2xx over HTTP, and stopped by ending the whole group, so a server it starts
// as a grandchild ends with it; and freePort.
// See docs/internals.md
import { spawn } from "node:child_process";
import { get as httpGet } from "node:http";
import { get as httpsGet } from "node:https";
import { createServer } from "node:net";
import { constants } from "node:os";
import { ended, kill } from "./group.js";
const KEPT_OUTPUT_CHARS = 64 * 1024;
const READY_POLL_MS = 100;
const READY_ASK_MS = 1000;
const liveGroups = new Set();
const killLiveGroups = () => {
    for (const group of liveGroups)
        kill(group);
};
const ENDING_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"];
const reraiseAfterEnding = (signal) => {
    if (process.listenerCount(signal) > 1)
        return;
    killLiveGroups();
    releaseCaller();
    process.kill(process.pid, signal);
};
function endGroupsWithCaller() {
    if (liveGroups.size > 0)
        return;
    process.on("exit", killLiveGroups);
    for (const signal of ENDING_SIGNALS)
        process.on(signal, reraiseAfterEnding);
}
function releaseCaller() {
    process.off("exit", killLiveGroups);
    for (const signal of ENDING_SIGNALS)
        process.off(signal, reraiseAfterEnding);
}
function answers(url) {
    const get = url.startsWith("https:") ? httpsGet : httpGet;
    return new Promise((resolve) => {
        const request = get(url, { agent: false, timeout: READY_ASK_MS }, (response) => {
            response.resume();
            const status = response.statusCode ?? 0;
            resolve(status >= 200 && status < 300);
        });
        request.once("timeout", () => request.destroy());
        request.once("error", () => resolve(false));
    });
}
/**
 * Starts the command with its args in a process group of its own, resolving once the options'
 * ready URL answers 2xx over HTTP, to the Started handle. It rejects, its message carrying the
 * command's output, when the command exits first, or when the timeout passes, which ends the
 * group; and when the command cannot start. A group the caller never stops is sent SIGKILL as
 * the caller exits, or as a signal it doesn't listen for ends it.
 */
export async function start(command, args, { ready, cwd, env = {}, timeout = 30_000, drain = 5_000 }) {
    const childEnv = { ...process.env, ...env };
    for (const [name, value] of Object.entries(childEnv)) {
        if (value === undefined)
            delete childEnv[name];
    }
    const child = spawn(command, args, {
        cwd,
        env: childEnv,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
    });
    const name = [command, ...args].join(" ");
    let log = "";
    const record = (chunk) => (log = (log + chunk).slice(-KEPT_OUTPUT_CHARS));
    child.stdout.setEncoding("utf8").on("data", record);
    child.stderr.setEncoding("utf8").on("data", record);
    const output = () => log;
    const outputTail = () => log.trim() === "" ? "; it wrote no output" : `; its output:\n${log.trimEnd()}`;
    const exited = new Promise((resolve) => child.once("exit", (code, signal) => resolve(code ?? 128 + (signal ? constants.signals[signal] : 0))));
    let done;
    exited.then((code) => (done = code));
    const started = await new Promise((resolve) => {
        child.once("spawn", () => resolve(child.pid));
        child.once("error", (error) => resolve(error));
    });
    if (started instanceof Error)
        throw new Error(`${name} didn't start: ${started.message}`);
    const group = started;
    endGroupsWithCaller();
    liveGroups.add(group);
    let stopping;
    const stop = () => (stopping ??= (async () => {
        kill(group, "SIGTERM");
        if (!(await ended(group, drain))) {
            kill(group);
            await ended(group, drain);
        }
        const code = await exited;
        liveGroups.delete(group);
        if (liveGroups.size === 0)
            releaseCaller();
        return code;
    })());
    const deadline = performance.now() + timeout;
    for (;;) {
        if (await answers(ready))
            return { pid: group, output, stop };
        if (done !== undefined) {
            await stop();
            throw new Error(`${name} exited with code ${done} before ${ready} answered${outputTail()}`);
        }
        if (performance.now() >= deadline) {
            await stop();
            throw new Error(`${name} wasn't ready at ${ready} within ${timeout} ms${outputTail()}`);
        }
        await Promise.race([new Promise((resolve) => setTimeout(resolve, READY_POLL_MS)), exited]);
    }
}
/** Resolves to a loopback port that no one listens on, as the system gives a listen on port 0. */
export function freePort() {
    return new Promise((resolve, reject) => {
        const server = createServer();
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
            const { port } = server.address();
            server.close(() => resolve(port));
        });
    });
}

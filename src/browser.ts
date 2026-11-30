// The browser driver: the browser BROWSER_EXECUTABLE names, over the DevTools Protocol on a pipe,
// with no package between, its pages, and the waits a test makes on a page. On Linux the browser
// runs in a network namespace of its own and reaches the caller's loopback, and nothing else,
// through a proxy; on macOS it runs in the caller's network.
// See docs/internals.md

/* eslint-disable @typescript-eslint/no-explicit-any -- The protocol's results and a page's values
   are JSON whose shape only the caller knows, any as JSON.parse's are, for the caller to type. */

import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { fileURLToPath } from "node:url";

import { alive, ended, kill } from "./group.ts";
import { proxy } from "./proxy.ts";
import type { Proxy } from "./proxy.ts";

/** A browser launch started, until it is closed. */
export interface Browser {
  /** Opens the URL in a new page, resolving to the page once its load event fires. */
  open(url: string): Promise<Page>;
  /** Ends the browser, by Browser.close or after 5 s by a signal, and removes its profile. */
  close(): Promise<void>;
}

/** A page of a browser: 1280×720, en-US, UTC, its scrollbars shown. */
export interface Page {
  /** Loads the URL, resolving once its load event fires. */
  goto(url: string): Promise<void>;
  /** Sends the page one protocol command, resolving to its result. */
  cdp(method: string, params?: Record<string, unknown>): Promise<any>;
  /** Calls the listener with each of the page's events of the method, replacing any before it. */
  on(method: string, listener: (params: any) => void): void;
  /** The expression's value, awaited when it is a promise, as JSON. */
  evaluate(expression: string): Promise<any>;
  /** Closes the page. */
  close(): Promise<void>;
}

const settings = { lang: "en-US", tz: "UTC", width: 1280, height: 720 };

const GROUP_ENDING_MS = 2000;

const NAMESPACE = ["--user", "--map-root-user", "--net", "--"];

const RELAY = fileURLToPath(new URL("./relay.js", import.meta.url));

function requireNamespace(): void {
  const made = spawnSync("unshare", [...NAMESPACE, "ip", "link", "set", "lo", "up"], {
    encoding: "utf8",
  });
  const said = (made.stderr ?? "").trim();
  if ((made.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
    throw new Error(
      "launch runs the browser in a network namespace of its own, which needs util-linux's " +
        "unshare, and finds none on PATH; install util-linux",
    );
  }
  if (made.error) throw new Error(`launch couldn't run unshare: ${made.error.message}`);
  if (made.status === 0) return;
  if (/failed to execute ip\b/.test(said)) {
    throw new Error(
      "launch brings up the loopback of the browser's network namespace with iproute2's ip, " +
        "and finds none on PATH; install iproute2",
    );
  }
  if (said.startsWith("unshare:")) {
    throw new Error(
      `launch couldn't make the browser's network namespace, as user namespaces are refused ` +
        `(${said}); allow unprivileged user namespaces, on Ubuntu with ` +
        "sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0",
    );
  }
  throw new Error(
    `launch couldn't bring up the loopback of the browser's network namespace (ip: ${said})`,
  );
}

const SUPPORTED = ["linux", "darwin"] as const;

function requirePlatform(): (typeof SUPPORTED)[number] {
  const platform = SUPPORTED.find((supported) => supported === process.platform);
  if (!platform) {
    throw new Error(
      `launch doesn't run on ${process.platform}; web-tooling supports Linux and macOS`,
    );
  }
  return platform;
}

const PROFILE_PREFIX = "browser-pipe.";

const SOCKET = "proxy.sock";

const SOCKET_PATH_LIMIT = 107;

function requireSocketPath(): void {
  const path = join(tmpdir(), `${PROFILE_PREFIX}XXXXXX`, SOCKET);
  const length = Buffer.byteLength(path);
  if (length > SOCKET_PATH_LIMIT) {
    throw new Error(
      `launch serves the browser's proxy on a Unix socket in its profile under TMPDIR, ${path}, ` +
        `${length} bytes, past the ${SOCKET_PATH_LIMIT} a Unix socket's path may have; set TMPDIR ` +
        "to a shorter directory",
    );
  }
}

/**
 * Launches the browser BROWSER_EXECUTABLE names, resolving once the protocol answers. On Linux it
 * runs in a network namespace of its own, a new user and network namespace with only its loopback
 * up, and reaches the caller's loopback, any port, over a SOCKS5 proxy, and no other address. On
 * macOS, which has no network namespaces, it runs in the caller's network, resolving only the
 * loopback names. Rejects, before it starts anything, on any other platform, when
 * BROWSER_EXECUTABLE is unset, or, on Linux, when the namespace can't be made or TMPDIR is too
 * long a path for the proxy's Unix socket, naming what is missing.
 */
export async function launch(): Promise<Browser> {
  const platform = requirePlatform();
  const executable = process.env.BROWSER_EXECUTABLE;
  if (!executable) {
    throw new Error(
      "BROWSER_EXECUTABLE names no browser; set it to a Chrome or chrome-headless-shell executable",
    );
  }
  if (platform === "linux") {
    requireNamespace();
    requireSocketPath();
  }
  const profile = mkdtempSync(join(tmpdir(), PROFILE_PREFIX));
  const flags = [
    "--headless",
    "--no-sandbox",
    "--remote-debugging-pipe",
    `--user-data-dir=${profile}`,
    `--lang=${settings.lang}`,
    "--no-first-run",
    "--disable-background-networking",
    "--disable-component-update",
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost",
    "about:blank",
  ];
  let proxied: Proxy | undefined;
  let command = executable;
  let args = flags;
  if (platform === "linux") {
    const socket = join(profile, SOCKET);
    try {
      proxied = await proxy(socket);
    } catch (error) {
      rmSync(profile, { recursive: true, force: true });
      throw error;
    }
    command = "unshare";
    args = [
      ...NAMESPACE,
      "sh",
      "-c",
      'ip link set lo up && exec "$0" "$@"',
      process.execPath,
      RELAY,
      socket,
      executable,
      ...flags,
    ];
  }
  const child = spawn(command, args, {
    detached: true,
    stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"],
    env: { ...process.env, TZ: settings.tz, TMPDIR: profile },
  });
  const errors = child.stdio[2] as Readable;
  const commands = child.stdio[3] as Writable;
  const replies = child.stdio[4] as Readable;
  let log = "";
  errors.setEncoding("utf8");
  errors.on("data", (chunk: string) => (log = (log + chunk).slice(-2000)));

  let next = 0;
  const waiting = new Map<
    number,
    { resolve: (result: any) => void; reject: (error: Error) => void }
  >();
  const listeners = new Map<string, (params: any) => void>();
  const exited = new Promise((resolve) => {
    child.once("exit", resolve);
    child.once("error", (error) => {
      log = error.message;
      resolve(undefined);
    });
  });
  let gone = false;
  const fail = () => {
    gone = true;
    const last = log.trim().split("\n").at(-1);
    for (const { reject } of waiting.values()) reject(new Error(`Chromium exited: ${last}`));
    waiting.clear();
  };
  exited.then(fail);
  commands.on("error", fail);
  replies.on("error", fail);

  let buffer = "";
  replies.setEncoding("utf8");
  replies.on("data", (chunk: string) => {
    buffer += chunk;
    for (let end = buffer.indexOf("\0"); end >= 0; end = buffer.indexOf("\0")) {
      const message = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      if (message.id === undefined) {
        listeners.get(`${message.sessionId}:${message.method}`)?.(message.params);
        continue;
      }
      const pending = waiting.get(message.id);
      waiting.delete(message.id);
      if (message.error) pending?.reject(new Error(`${message.error.message} (CDP)`));
      else pending?.resolve(message.result);
    }
  });

  const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string) =>
    new Promise<any>((resolve, reject) => {
      const id = ++next;
      waiting.set(id, { resolve, reject });
      if (gone) return fail();
      commands.write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
    });

  const on = (sessionId: string, method: string, listener: (params: any) => void) => {
    listeners.set(`${sessionId}:${method}`, listener);
  };

  const group = child.pid;

  const orphan = () => {
    if (group !== undefined) {
      kill(group);
      const pause = new Int32Array(new SharedArrayBuffer(4));
      const deadline = performance.now() + GROUP_ENDING_MS;
      while (alive(group) && performance.now() < deadline) Atomics.wait(pause, 0, 0, 10);
    }
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {}
  };
  process.once("exit", orphan);

  const close = async () => {
    process.off("exit", orphan);
    if (!gone) {
      send("Browser.close").catch(() => {});
      const timer = setTimeout(() => child.kill(), 5000);
      await exited;
      clearTimeout(timer);
    }
    if (group !== undefined) {
      kill(group);
      await ended(group, GROUP_ENDING_MS);
    }
    await proxied?.close();
    rmSync(profile, { recursive: true, force: true });
  };

  try {
    await send("Browser.getVersion");
  } catch (error) {
    await close();
    throw error;
  }

  async function open(url: string): Promise<Page> {
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const cdp: Page["cdp"] = (method, params) => send(method, params, sessionId);
    await cdp("Page.enable");
    const { width, height } = settings;
    await cdp("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: "light" }],
    });
    await cdp("Emulation.setScrollbarsHidden", { hidden: false });

    const goto: Page["goto"] = async (url) => {
      const loaded = new Promise((resolve) => on(sessionId, "Page.loadEventFired", resolve));
      const { errorText } = await cdp("Page.navigate", { url });
      if (errorText) throw new Error(`${url}: ${errorText}`);
      await loaded;
    };
    await goto(url);

    return {
      goto,
      cdp,
      on: (method, listener) => on(sessionId, method, listener),
      async evaluate(expression) {
        const { result, exceptionDetails } = await cdp("Runtime.evaluate", {
          expression,
          awaitPromise: true,
          returnByValue: true,
        });
        if (exceptionDetails) {
          throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        }
        return result.value;
      },
      close: async () => {
        await send("Target.closeTarget", { targetId });
      },
    };
  }

  return { open, close };
}

/**
 * Resolves once the expression is truthy in the page, to its value, polling inside the page every
 * 25 ms; rejects naming the expression and the timeout, 10 s by default, once it passes, or with
 * the error the expression throws.
 */
export function until(page: Page, expression: string, timeout = 10_000): Promise<any> {
  return page.evaluate(`new Promise((resolve, reject) => {
    const deadline = performance.now() + ${timeout};
    const poll = () => {
      try {
        const value = (${expression});
        if (value) resolve(value);
        else if (performance.now() > deadline) reject(new Error(${JSON.stringify(`not within ${timeout} ms: ${expression}`)}));
        else setTimeout(poll, 25);
      } catch (error) {
        reject(error);
      }
    };
    poll();
  })`);
}

/** An expression that resolves once the page's fonts are ready and two frames have painted. */
export const SETTLED: string = `document.fonts.ready.then(() => new Promise((resolve) =>
  requestAnimationFrame(() => requestAnimationFrame(resolve))))`;

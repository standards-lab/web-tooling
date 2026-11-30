// The probe of the browser's isolation, run as root of a user and network namespace of its own,
// its loopback up: it serves a page that imports MODULES modules, holds each module's response,
// and once Chrome has as many in flight as it opens connections to one host, adds a dummy link
// and an address in its namespace, then removes them, and releases the responses HOLD_MS after;
// it exits 1 when fewer are in flight IN_FLIGHT_MS after the page is served.
// It prints, as JSON, the page's modules or the error its import rejected with, and the error
// text of each request that failed.

import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { launch } from "@standards-lab/web-tooling/browser.js";

const MODULES = 12;
const CONNECTIONS_PER_HOST = 6;
const HOLD_MS = 1000;
const IN_FLIGHT_MS = 10_000;

const changeTheNetwork = () => {
  for (const args of [
    ["link", "add", "probe0", "type", "dummy"],
    ["addr", "add", "10.9.9.9/32", "dev", "probe0"],
    ["link", "set", "probe0", "up"],
    ["addr", "del", "10.9.9.9/32", "dev", "probe0"],
    ["link", "del", "probe0"],
  ]) {
    execFileSync("ip", args);
  }
};

let held = 0;
let stalled: NodeJS.Timeout | undefined;
let release = () => {};
const released = new Promise<void>((resolve) => (release = resolve));
const server = createServer(async (request, response) => {
  if (request.url === "/") {
    stalled = setTimeout(() => {
      console.error(`the probe: fewer than ${CONNECTIONS_PER_HOST} requests in flight`);
      process.exit(1);
    }, IN_FLIGHT_MS);
    response.writeHead(200, { "content-type": "text/html" });
    response.end(`<script type="module">
      window.loaded = Promise.all(Array.from({ length: ${MODULES} }, (_, i) => import("/m" + i + ".js")))
        .then((modules) => modules.map((module) => module.name));
    </script>`);
    return;
  }
  if (++held === CONNECTIONS_PER_HOST) {
    clearTimeout(stalled);
    changeTheNetwork();
    setTimeout(release, HOLD_MS);
  }
  await released;
  response.writeHead(200, { "content-type": "text/javascript" });
  response.end(`export const name = ${JSON.stringify(request.url)};`);
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const { port } = server.address() as AddressInfo;

const browser = await launch();
try {
  const tab = await browser.open("about:blank");
  await tab.cdp("Network.enable");
  const failed: string[] = [];
  tab.on("Network.loadingFailed", ({ errorText }: { errorText: string }) => failed.push(errorText));
  await tab.goto(`http://127.0.0.1:${port}/`);
  let modules: unknown;
  try {
    modules = await tab.evaluate("window.loaded");
  } catch (error) {
    modules = (error as Error).message;
  }
  console.log(JSON.stringify({ modules, failed }));
  await tab.close();
} finally {
  await browser.close();
  server.close();
}

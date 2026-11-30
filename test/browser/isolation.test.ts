import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { IncomingMessage, Server } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { launch } from "@standards-lab/web-tooling/browser.js";
import { linuxOnly } from "../support/platform.ts";

const probe = join(import.meta.dirname, "fixtures/isolation/probe.ts");

async function listen(server: Server, host: string): Promise<number> {
  server.listen(0, host);
  await once(server, "listening");
  return (server.address() as AddressInfo).port;
}

function greet(request: IncomingMessage, socket: Socket): void {
  const accept = createHash("sha1")
    .update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest("base64");
  const text = Buffer.from("over the socket");
  socket.write(
    "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
  socket.write(Buffer.concat([Buffer.from([0x81, text.length]), text]));
}

function outsideAddress(): string | undefined {
  return Object.values(networkInterfaces())
    .flat()
    .find((address) => address && address.family === "IPv4" && !address.internal)?.address;
}

describe("the browser's network namespace", { skip: linuxOnly }, () => {
  test("a link or address change in the caller's namespace aborts none of a page's requests", async () => {
    const child = spawn(
      "unshare",
      [
        "--user",
        "--map-root-user",
        "--net",
        "--",
        "sh",
        "-c",
        'ip link set lo up && exec "$0" "$@"',
        process.execPath,
        probe,
      ],
      { cwd: import.meta.dirname, stdio: ["ignore", "pipe", "inherit"] },
    );
    let stdout = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => (stdout += chunk));
    const [code] = await once(child, "exit");
    assert.equal(code, 0);
    const { modules, failed } = JSON.parse(stdout);
    assert.deepEqual(failed, []);
    assert.deepEqual(
      modules,
      Array.from({ length: 12 }, (_, i) => `/m${i}.js`),
    );
  });
});

describe("the caller's loopback", () => {
  test("a page reaches each of the caller's loopback servers, over HTTP and WebSockets", async () => {
    const first = createServer((_request, response) =>
      response.writeHead(200, { "content-type": "text/html" }).end("<title>first</title>"),
    );
    const second = createServer((_request, response) =>
      response.writeHead(200, { "content-type": "text/html" }).end("<title>second</title>"),
    );
    second.on("upgrade", greet);
    const browser = await launch();
    try {
      const firstPort = await listen(first, "127.0.0.1");
      const secondPort = await listen(second, "127.0.0.1");
      const tab = await browser.open(`http://127.0.0.1:${firstPort}/`);
      try {
        assert.equal(await tab.evaluate("document.title"), "first");
        assert.equal(
          await tab.evaluate(`new Promise((resolve, reject) => {
            const socket = new WebSocket("ws://127.0.0.1:${secondPort}/");
            socket.onmessage = (event) => resolve(event.data);
            socket.onerror = () => reject(new Error("the WebSocket failed"));
          })`),
          "over the socket",
        );
        await tab.goto(`http://localhost:${secondPort}/`);
        assert.equal(await tab.evaluate("document.title"), "second");
      } finally {
        await tab.close();
      }
    } finally {
      await browser.close();
      first.close();
      second.close();
    }
  });

  test("a page reaches no address but the loopback", { skip: linuxOnly }, async () => {
    let reachedOutside = 0;
    const outside = createServer((_request, response) => response.end());
    outside.on("connection", () => reachedOutside++);
    const address = outsideAddress();
    assert.ok(address, "the machine has no address but loopback to try");
    const browser = await launch();
    try {
      const outsidePort = await listen(outside, "0.0.0.0");
      const tab = await browser.open("about:blank");
      try {
        await assert.rejects(
          tab.goto(`http://${address}:${outsidePort}/`),
          /ERR_SOCKS_CONNECTION_FAILED/,
        );
        assert.equal(reachedOutside, 0, `the browser reached ${address}`);
      } finally {
        await tab.close();
      }
    } finally {
      await browser.close();
      outside.close();
    }
  });
});

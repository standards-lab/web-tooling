// The caller's side of the browser's proxy: a SOCKS5 server on a Unix socket that connects each
// CONNECT to its target on the caller's loopback, 127.0.0.0/8, ::1, or localhost, and refuses
// every other target.
// See docs/internals.md

import { BlockList, createConnection, createServer, isIPv4, isIPv6 } from "node:net";
import type { Socket } from "node:net";

/** A proxy serving, until it is closed. */
export interface Proxy {
  /** Stops serving and ends every connection, resolving once the server has closed. */
  close(): Promise<void>;
}

const VERSION = 5;
const NO_AUTHENTICATION = 0;
const NO_ACCEPTABLE_METHOD = 0xff;
const CONNECT = 1;
const IPV4 = 1;
const DOMAIN = 3;
const IPV6 = 4;
const SUCCEEDED = 0;
const GENERAL_FAILURE = 1;
const NOT_ALLOWED = 2;
const REFUSED = 5;
const COMMAND_NOT_SUPPORTED = 7;
const ADDRESS_NOT_SUPPORTED = 8;

const reply = (code: number): Buffer => Buffer.from([VERSION, code, 0, IPV4, 0, 0, 0, 0, 0, 0]);

const LOOPBACK = new BlockList();
LOOPBACK.addSubnet("127.0.0.0", 8, "ipv4");
LOOPBACK.addAddress("::1", "ipv6");

function loopback(host: string): boolean {
  if (isIPv4(host)) return LOOPBACK.check(host, "ipv4");
  if (isIPv6(host)) return LOOPBACK.check(host, "ipv6");
  return host.toLowerCase() === "localhost";
}

function ipv6(bytes: Buffer): string {
  const groups: string[] = [];
  for (let at = 0; at < 16; at += 2) groups.push(bytes.readUInt16BE(at).toString(16));
  return groups.join(":");
}

type Request = { host: string; port: number; rest: Buffer } | { refuse: number } | undefined;

function greeting(buffer: Buffer): { methods: number[]; rest: Buffer } | undefined {
  if (buffer.length < 2 || buffer.length < 2 + buffer[1]) return undefined;
  return { methods: [...buffer.subarray(2, 2 + buffer[1])], rest: buffer.subarray(2 + buffer[1]) };
}

function request(buffer: Buffer): Request {
  if (buffer.length < 5) return undefined;
  if (buffer[0] !== VERSION || buffer[1] !== CONNECT) return { refuse: COMMAND_NOT_SUPPORTED };
  let host: string;
  let end: number;
  switch (buffer[3]) {
    case IPV4:
      end = 4 + 4 + 2;
      if (buffer.length < end) return undefined;
      host = [...buffer.subarray(4, 8)].join(".");
      break;
    case DOMAIN:
      end = 5 + buffer[4] + 2;
      if (buffer.length < end) return undefined;
      host = buffer
        .subarray(5, 5 + buffer[4])
        .toString("latin1")
        .replace(/^\[(.*)\]$/, "$1");
      break;
    case IPV6:
      end = 4 + 16 + 2;
      if (buffer.length < end) return undefined;
      host = ipv6(buffer.subarray(4, 20));
      break;
    default:
      return { refuse: ADDRESS_NOT_SUPPORTED };
  }
  return { host, port: buffer.readUInt16BE(end - 2), rest: buffer.subarray(end) };
}

function negotiate(client: Socket): void {
  let buffer: Buffer = Buffer.alloc(0);
  let greeted = false;
  const refuse = (code: number) => client.resume().end(reply(code));
  const read = (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    if (!greeted) {
      const hello = greeting(buffer);
      if (!hello) return;
      if (buffer[0] !== VERSION || !hello.methods.includes(NO_AUTHENTICATION)) {
        client.off("data", read);
        client.end(Buffer.from([VERSION, NO_ACCEPTABLE_METHOD]));
        return;
      }
      greeted = true;
      buffer = hello.rest;
      client.write(Buffer.from([VERSION, NO_AUTHENTICATION]));
    }
    const asked = request(buffer);
    if (!asked) return;
    client.off("data", read);
    if ("refuse" in asked) return refuse(asked.refuse);
    if (!loopback(asked.host)) return refuse(NOT_ALLOWED);
    client.pause();
    const target = createConnection({ host: asked.host, port: asked.port });
    let connected = false;
    target.once("connect", () => {
      connected = true;
      client.write(reply(SUCCEEDED));
      target.write(asked.rest);
      client.pipe(target).pipe(client);
    });
    target.on("error", (error: NodeJS.ErrnoException) => {
      if (!connected) refuse(error.code === "ECONNREFUSED" ? REFUSED : GENERAL_FAILURE);
      else client.destroy();
    });
    client.on("error", () => target.destroy());
    client.on("close", () => target.destroy());
  };
  client.on("data", read);
  client.on("error", () => {});
}

/** Serves SOCKS5 on the Unix socket at the path, resolving once it listens. */
export async function proxy(path: string): Promise<Proxy> {
  const clients = new Set<Socket>();
  const server = createServer((client) => {
    clients.add(client);
    client.on("close", () => clients.delete(client));
    negotiate(client);
  });
  await new Promise<void>((resolve, reject) => {
    server.on("error", reject);
    server.listen(path, resolve);
  });
  return {
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        for (const client of clients) client.destroy();
      }),
  };
}

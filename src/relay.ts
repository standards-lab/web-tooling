// The relay launch() runs inside the browser's network namespace: `node relay.js <socket>
// <executable> [args...]` listens on a free port of the namespace's loopback, carries each
// connection to it over the Unix socket <socket> names, and runs the executable with the args and
// that port as its SOCKS5 proxy, loopback included. The executable inherits its stdin, stdout,
// stderr, and fds 3 and 4; the relay exits as the executable does, with its status, 1 if a signal
// ended it.
// See docs/internals.md

import { spawn } from "node:child_process";
import { createConnection, createServer } from "node:net";
import type { AddressInfo, Socket } from "node:net";

const [socket, executable, ...args] = process.argv.slice(2);

function carry(connection: Socket): void {
  const caller = createConnection(socket);
  connection.pipe(caller).pipe(connection);
  connection.on("error", () => caller.destroy());
  caller.on("error", () => connection.destroy());
}

const relay = createServer(carry);
relay.on("error", (error) => {
  console.error(`relay: ${error.message}`);
  process.exit(1);
});
relay.listen(0, "127.0.0.1", () => {
  const { port } = relay.address() as AddressInfo;
  const browser = spawn(
    executable,
    [...args, `--proxy-server=socks5://127.0.0.1:${port}`, "--proxy-bypass-list=<-loopback>"],
    { stdio: ["inherit", "inherit", "inherit", 3, 4] },
  );
  browser.on("error", (error) => {
    console.error(`relay: ${executable}: ${error.message}`);
    process.exit(1);
  });
  browser.on("exit", (code) => process.exit(code ?? 1));
});

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";

import { fonts, useDejaVu } from "@standards-lab/web-tooling/fonts.js";
import { fontsLinuxOnly } from "../support/platform.ts";
import { fontSuite } from "./fonts-suite.ts";

describe("useDejaVu", () => {
  test(
    "an unset DEJAVU_FONTS throws, saying so, and leaves the machine's fonts",
    { skip: fontsLinuxOnly },
    () => {
      const saved = process.env.DEJAVU_FONTS;
      const config = process.env.FONTCONFIG_FILE;
      delete process.env.DEJAVU_FONTS;
      try {
        assert.throws(() => useDejaVu(), /DEJAVU_FONTS names no DejaVu fonts/);
        assert.equal(fonts().name, "the machine's fonts");
        assert.equal(fonts().families, undefined);
        assert.equal(process.env.FONTCONFIG_FILE, config);
      } finally {
        if (saved !== undefined) process.env.DEJAVU_FONTS = saved;
      }
    },
  );
});

describe("the font module off Linux", () => {
  test("useDejaVu and fonts throw, naming the platform, and write nothing", async () => {
    const scratch = mkdtempSync(join(tmpdir(), "fonts-test."));
    try {
      const script = `
        Object.defineProperty(process, "platform", { value: "darwin" });
        const { fonts, useDejaVu } = await import("@standards-lab/web-tooling/fonts.js");
        for (const call of [useDejaVu, fonts]) {
          try {
            call();
            console.log(call.name, "returned");
          } catch (error) {
            console.log(call.name, error.message);
          }
        }
        console.log("FONTCONFIG_FILE", process.env.FONTCONFIG_FILE ?? "unset");
      `;
      const env: Record<string, string | undefined> = { ...process.env, TMPDIR: scratch };
      delete env.FONTCONFIG_FILE;
      const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
        cwd: import.meta.dirname,
        env,
        stdio: ["ignore", "pipe", "inherit"],
      });
      let stdout = "";
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk) => (stdout += chunk));
      const [code] = await once(child, "exit");
      assert.equal(code, 0);
      const why =
        "the font module doesn't run on darwin: font pinning and the font list need fontconfig, " +
        "which Chrome reads only on Linux";
      assert.equal(stdout, `useDejaVu ${why}\nfonts ${why}\nFONTCONFIG_FILE unset\n`);
      assert.deepEqual(readdirSync(scratch), [], "useDejaVu wrote a scratch directory");
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});

fontSuite("the machine's fonts");

// The platform a test runs on: the skip reason a Linux-only test takes elsewhere, naming the
// platform, or false on Linux.

const elsewhere = (what: string): string | false =>
  process.platform === "linux" ? false : `${what} is Linux's, and this is ${process.platform}`;

/** False on Linux; elsewhere, the reason a test of Linux's network namespace skips. */
export const linuxOnly: string | false = elsewhere("the browser's network namespace");

/** False on Linux; elsewhere, the reason a test of the font module skips. */
export const fontsLinuxOnly: string | false = elsewhere("the font module, through fontconfig,");

// The platform a test runs on: the skip reason a Linux-only test takes elsewhere, naming the
// platform, or false on Linux.

/** False on Linux; elsewhere, the reason a test of Linux's network namespace skips. */
export const linuxOnly: string | false =
  process.platform === "linux"
    ? false
    : `the browser's network namespace is Linux's, and this is ${process.platform}`;

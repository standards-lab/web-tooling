# Changelog

All notable changes to `@standards-lab/web-tooling` are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the package adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- The repository's tooling takes marathon 0.27.0, Node 26.15.0, pnpm 12.29.0, ShellCheck 0.12.0,
  chrome-headless-shell 159.0.8154.59, `@types/node` 26.6.12, globals 17.15.0, Prettier 3.10.2,
  typescript-eslint 8.75.0, and jdx/mise-action v5.6.0.
- `pnpm-lock.yaml` takes cross-spawn 7.1.2 and minimatch 11.0.12, which clear the advisories
  published against 7.0.6 and 11.0.9. Only ESLint's tooling depends on either package, so neither
  reaches a consumer.

### Fixed

- The repository's `mise run currency` reads the DejaVu pin from `mise.toml`, so it gives the same
  report with `MISE_ENV=agent` set as without. Under `MISE_ENV=agent` it had read the agent
  profile, which has no DejaVu pin, and failed.

## [0.2.1] - 2026-11-30

### Added

- macOS support, but for the font module, `./fonts.js`, which stays Linux-only: `useDejaVu()` and
  `fonts()` throw on any other platform, naming it, since Chrome reads fontconfig only on Linux.
  `launch()` chooses how to run the browser by platform: on Linux in its own network namespace,
  as in 0.2.0; on macOS, which has no network namespaces, directly, in the machine's network,
  resolving only the loopback names, where a network change (Wi-Fi, a VPN) can still abort a
  page's requests with `ERR_NETWORK_CHANGED`. On any other platform it rejects, naming the
  platform, before it starts anything.
- The pins take chrome-headless-shell and the DejaVu fonts for `macos-arm64` and `macos-x64`, and
  CI runs the install and the check on macOS too.

### Changed

- A process group's liveness, which `close()`, the exit listener, and `start()`'s `stop()` wait
  on, comes from `/bin/ps`, by its path, where there is no `/proc`, still counting no zombie.
- `web-screenshots --output browser` opens the gallery with `open` on macOS.
- `launch()` rejects with the spawn's error, its profile removed, when `BROWSER_EXECUTABLE` can't
  be started.

## [0.2.0] - 2026-11-30

### Changed

- `launch()` runs the browser in a user and network namespace of its own, with only its loopback
  up, so a link or address change on the machine (a Docker bridge, Wi-Fi, a VPN) no longer aborts
  a page's requests with `ERR_NETWORK_CHANGED`. The browser reaches the caller's loopback servers,
  any port, HTTP and WebSockets, through a SOCKS5 proxy over a Unix socket in its profile, and is
  refused every other address, which it reports as `ERR_SOCKS_CONNECTION_FAILED` where it
  reported `ERR_NAME_NOT_RESOLVED`. The machine now needs util-linux's `unshare`, iproute2's `ip`,
  and unprivileged user namespaces; `launch()` rejects, naming what is missing, before it starts
  anything, and never starts the browser without the namespace.

- The repository's tooling takes marathon 0.25.0, chrome-headless-shell 158.0.8127.88,
  `@types/node` 26.6.11, ESLint 10.16.0, and jdx/mise-action v5.4.0.
- The repository's tasks take the agent-separation layout: `check` is a file task in `mise-tasks/`
  that runs the step scripts in `scripts/check/` in order, stopping at the first failure; the
  `lint`, `types`, `test`, and `preflight` tasks are gone, and under `MISE_ENV=agent`, which the
  Claude settings set, `mise.agent.toml` adds a `check:<step>` task for each step. `.gitignore`
  lists `.agent/state/` in place of `.claude/briefs/`, and the tools check `.agent/`.

## [0.1.0] - 2026-11-18

### Added

- The tooling package, seeded by copy from spike-html-apps-tooling v0.3.0 (d77877b), with its
  font set from spike-html-go-wasm (f026de3). It has no runtime dependency; its sources are
  TypeScript, which tsc builds into `dist/`, each module's `.js` with its `.d.ts`.
- `./browser.js`: `launch()` starts the browser `BROWSER_EXECUTABLE` names over the DevTools
  Protocol on a pipe, headless, with no sandbox, in en-US and UTC, resolving only `127.0.0.1` and
  `localhost`. Its temporary profile is removed on `close()`, or when the process exits without
  it, once the browser's processes are gone. Each page is 1280×720 with its scrollbars shown and
  offers `goto`, `cdp`, `on`, `evaluate`, and `close`. `until(page, expression, timeout)` polls
  inside the page until the expression is truthy, 10 s by default, and `SETTLED` resolves once
  the page's fonts are ready and two frames have painted.
- `./server.js`: `serve(options)` serves a `root` directory's `.html`, `.js`, and `.css` files on
  a free loopback port with `cache-control: no-store`, never a file outside the root. `deps`
  serves named packages, with their pnpm store siblings, under `/deps/<name>/`, `shell` names the
  page sent for any extensionless path, and `handler` is offered every request first.
- `./process.js`: `start(command, args, options)` runs a command in a process group of its own and
  resolves once `options.ready` answers 2xx over HTTP; its `stop()` ends the whole group, a server
  a task runner starts as a grandchild included. `freePort()` resolves to a free loopback port.
- `./screenshots.js` and the bin `web-screenshots <description> [flags]`: it captures the pages a
  description module exports, typed as `Description`, in each profile the flags choose, in light
  and dark, from a static server or a start function for any other server. Each capture reaches
  its focus state with real Tab presses, and a full-page capture is cut into tiles of at most
  1200 px. It shows the captures in the terminal with kitty's `kitten icat`, writes them to a
  directory, or opens a gallery in the browser, and `--help` lists the description's pages and
  facets.
- `./fonts.js`: `useDejaVu()` chooses a pinned DejaVu font set for a test file's browser, a
  test-only fontconfig showing only the six faces of Ubuntu's fonts-dejavu-core, with every
  generic family resolved to DejaVu. The faces come from the `dejavu-fonts-ttf` 2.37 archive
  `DEJAVU_FONTS` names, which a consumer pins as this repository's `http:dejavu-fonts` does.
  `fonts()` names the set the process draws in.
- Releases by tag: each `v<version>` tag marks a pack commit on main's merge commit, whose tree is
  the pack, the build included, and its GitHub release carries the tarball.

[0.2.1]: https://github.com/standards-lab/web-tooling/releases/tag/v0.2.1
[0.2.0]: https://github.com/standards-lab/web-tooling/releases/tag/v0.2.0
[0.1.0]: https://github.com/standards-lab/web-tooling/releases/tag/v0.1.0

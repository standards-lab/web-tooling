#!/usr/bin/env bash
# The check's browser step: the browser tier on dist/ in the pinned chrome-headless-shell, each
# file in the machine's fonts or the pinned DejaVu set, which DEJAVU_FONTS names. It reads dist/,
# so the build runs first.
set -euo pipefail
cd "$(dirname "$0")/../.."
scripts/preflight.sh browser
BROWSER_EXECUTABLE=$(mise which chrome-headless-shell) DEJAVU_FONTS=$(mise where http:dejavu-fonts) \
  node --test 'test/browser/*.test.ts'

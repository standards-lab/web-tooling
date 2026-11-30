#!/usr/bin/env bash
# The check's unit step: the unit tier on dist/ under node --test, a pack of the build included. It
# reads dist/, so the build runs first.
set -euo pipefail
cd "$(dirname "$0")/../.."
scripts/preflight.sh
node --test 'test/unit/*.test.ts'

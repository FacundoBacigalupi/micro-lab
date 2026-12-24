#!/bin/sh
# Installs what is missing, builds and opens Micro Lab. On macOS you can double click start.command.
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 22.12 or later is needed (22, 24, or 26 and up): https://nodejs.org"
  exit 1
fi
node scripts/check-node.cjs || exit 1
exec node scripts/start.mjs "$@"

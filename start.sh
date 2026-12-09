#!/usr/bin/env sh
# Linux / macOS / Raspberry Pi launcher. Any options are passed to the server,
# e.g.  ./start.sh --port 9000 --lan
cd "$(dirname "$0")" || exit 1
command -v node >/dev/null 2>&1 || { echo "Node.js 18+ is needed: https://nodejs.org/"; exit 1; }
[ -d node_modules ] || npm install --omit=dev || exit 1
exec node server/server.js "$@"

#!/usr/bin/env bash
# Run the Logos node web UI in the foreground: serves the built UI and proxies /api to the node.
#   HOST      bind address (default: this box's Tailscale IPv4, else 127.0.0.1)
#   PORT      default 8090
#   NODE_API  node HTTP API (default http://127.0.0.1:8080)
#   WRITE     unset = read-only (default): the page can look, not act. WRITE=1 lets it
#             send funds, start/stop mining and claim.
# The UI has NO login. Binding all interfaces must be a deliberate choice: set HOST=0.0.0.0
# only on a trusted network, and never with WRITE=1.
set -euo pipefail
DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
if [ -z "${HOST:-}" ]; then
  HOST="$(tailscale ip -4 2>/dev/null | head -1 || true)"
  HOST="${HOST:-127.0.0.1}"
fi
# serve.py reads WRITE from the environment itself; exported so it always gets there.
export WRITE="${WRITE:-}"
exec python3 "$DIR/serve.py" --dist "$DIR/dist" --node "${NODE_API:-http://127.0.0.1:8080}" \
  --host "$HOST" --port "${PORT:-8090}"

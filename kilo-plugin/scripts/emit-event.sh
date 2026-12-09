#!/usr/bin/env bash
# emit-event.sh - Send events to conductor or viewer
# Usage: emit-event.sh <type> [args...]
# Types: navigate <url>, reload, close, agent <session_id> <agent_json>, event <session_id> <kind> <agent_json> <extra_json>

set -euo pipefail

TYPE="${1:-}"
CONDUCTOR_URL="${KILO_SWARM_CONDUCTOR:-http://127.0.0.1:7778}"
VIEWER_WS="${KILO_SWARM_VIEWER_WS:-ws://127.0.0.1:7779/ctrl}"

case "${TYPE}" in
  navigate)
    URL="${2:-}"
    if [[ -z "${URL}" ]]; then
      echo "Usage: $0 navigate <url>" >&2
      exit 1
    fi
    # Send via WebSocket to viewer
    node -e "
      const WebSocket = require('ws');
      const ws = new WebSocket('${VIEWER_WS}');
      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'navigate', url: '${URL}' }));
        setTimeout(() => process.exit(0), 100);
      });
      ws.on('error', () => process.exit(1));
      setTimeout(() => process.exit(1), 3000);
    " 2>/dev/null || true
    ;;
  reload)
    node -e "
      const WebSocket = require('ws');
      const ws = new WebSocket('${VIEWER_WS}');
      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'reload' }));
        setTimeout(() => process.exit(0), 100);
      });
      ws.on('error', () => process.exit(1));
      setTimeout(() => process.exit(1), 3000);
    " 2>/dev/null || true
    ;;
  close)
    node -e "
      const WebSocket = require('ws');
      const ws = new WebSocket('${VIEWER_WS}');
      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'close' }));
        setTimeout(() => process.exit(0), 100);
      });
      ws.on('error', () => process.exit(1));
      setTimeout(() => process.exit(1), 3000);
    " 2>/dev/null || true
    ;;
  agent)
    SESSION_ID="${2:-default}"
    AGENT_JSON="${3:-}"
    curl -s -X POST "${CONDUCTOR_URL}/api/agent" \
      -H 'content-type: application/json' \
      -d "{\"session_id\":\"${SESSION_ID}\",${AGENT_JSON}}" >/dev/null || true
    ;;
  event)
    SESSION_ID="${2:-default}"
    KIND="${3:-custom}"
    AGENT_JSON="${4:-{\"id\":\"main\",\"type\":\"main\",\"label\":\"main\"}}"
    EXTRA_JSON="${5:-{}}"
    curl -s -X POST "${CONDUCTOR_URL}/api/event" \
      -H 'content-type: application/json' \
      -d "{\"session_id\":\"${SESSION_ID}\",\"kind\":\"${KIND}\",\"agent\":${AGENT_JSON},\"extra\":${EXTRA_JSON}}" >/dev/null || true
    ;;
  *)
    echo "Unknown type: ${TYPE}" >&2
    echo "Types: navigate, reload, close, agent, event" >&2
    exit 1
    ;;
esac

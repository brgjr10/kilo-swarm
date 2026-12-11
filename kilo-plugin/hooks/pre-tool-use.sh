#!/usr/bin/env bash
# pre-tool-use.sh - Called before a tool is executed
# Args: $1=session_id $2=tool_name $3=call_id $4=args_json

set -euo pipefail

SESSION_ID="${1:-default}"
TOOL="${2:-unknown}"
CALL_ID="${3:-}"
ARGS_JSON="${4:-}"
[[ -n "$ARGS_JSON" ]] || ARGS_JSON='{}'

CONDUCTOR_URL="${KILO_SWARM_CONDUCTOR:-http://127.0.0.1:7778}"

# Send tool.pre event to conductor
curl -s -X POST "${CONDUCTOR_URL}/api/event" \
  -H 'content-type: application/json' \
  -d "{\"session_id\":\"${SESSION_ID}\",\"kind\":\"tool.pre\",\"agent\":{\"id\":\"main\",\"type\":\"main\",\"label\":\"main\"},\"extra\":{\"tool\":\"${TOOL}\",\"call_id\":\"${CALL_ID}\",\"args\":${ARGS_JSON}}}" >/dev/null || true

echo "kilo-swarm: Tool ${TOOL} (${CALL_ID}) starting"

#!/usr/bin/env bash
# post-tool-use.sh - Called after a tool completes
# Args: $1=session_id $2=tool_name $3=call_id $4=title $5=output

set -euo pipefail

SESSION_ID="${1:-default}"
TOOL="${2:-unknown}"
CALL_ID="${3:-}"
TITLE="${4:-}"
OUTPUT="${5:-}"

CONDUCTOR_URL="${KILO_SWARM_CONDUCTOR:-http://127.0.0.1:7778}"

# Use node for proper JSON string encoding (handles newlines, tabs, unicode, control chars)
HOOK_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TITLE_ESC=$("${HOOK_DIR}/json-encode.js" "${TITLE}")
OUTPUT_ESC=$("${HOOK_DIR}/json-encode.js" "${OUTPUT}")

# Send tool.post event to conductor
curl -s -X POST "${CONDUCTOR_URL}/api/event" \
  -H 'content-type: application/json' \
  -d "{\"session_id\":\"${SESSION_ID}\",\"kind\":\"tool.post\",\"agent\":{\"id\":\"main\",\"type\":\"main\",\"label\":\"main\"},\"extra\":{\"tool\":\"${TOOL}\",\"call_id\":\"${CALL_ID}\",\"title\":${TITLE_ESC},\"output\":${OUTPUT_ESC}}}" >/dev/null || true

echo "kilo-swarm: Tool ${TOOL} (${CALL_ID}) completed - ${TITLE}"

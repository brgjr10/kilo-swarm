#!/usr/bin/env bash
# emit-event.sh - Send events to conductor or viewer
# Usage: emit-event.sh <type> [args...]
# Types: navigate <url>, reload, close, agent <session_id> <agent_json>, event <session_id> <kind> <agent_json> <extra_json>

set -euo pipefail

TYPE="${1:-}"
CONDUCTOR_URL="${KILO_SWARM_CONDUCTOR:-http://127.0.0.1:7778}"
VIEWER_WS="${KILO_SWARM_VIEWER_WS:-ws://127.0.0.1:7779/ctrl}"
SCRIPT_DIR="$(dirname "$0")"

# Default values for event command (avoiding brace expansion conflicts)
DEFAULT_AGENT_JSON='{"id":"main","type":"main","label":"main"}'
DEFAULT_EXTRA_JSON='{}'

# Helper: merge JSON with jq, fallback to bash string manipulation
json_merge() {
    local jq_available=0
    if command -v jq >/dev/null 2>&1; then
        jq_available=1
    fi
    
    if [[ $jq_available -eq 1 ]]; then
        jq -n "$@"
    else
        # Bash fallback: manually construct JSON
        # This is a simplified fallback for the specific cases we need
        local session_id="$1"
        local kind="$2"
        local agent_json="$3"
        local extra_json="$4"
        
        # Remove outer braces from agent_json and extra_json if present
        agent_json="${agent_json#\{}"
        agent_json="${agent_json%\}}"
        extra_json="${extra_json#\{}"
        extra_json="${extra_json%\}}"
        
        # Build the JSON manually
        printf '{"session_id":"%s","kind":"%s","agent":{%s},"extra":{%s}}' \
            "$session_id" "$kind" "$agent_json" "$extra_json"
    fi
}

case "${TYPE}" in
  navigate)
    URL="${2:-}"
    if [[ -z "${URL}" ]]; then
      echo "Usage: $0 navigate <url>" >&2
      exit 1
    fi
    # Send via WebSocket to viewer using ws-client.mjs
    node "${SCRIPT_DIR}/ws-client.mjs" --url "${VIEWER_WS}" --type navigate --payload "{\"url\":\"${URL}\"}" 2>/dev/null || true
    ;;
  reload)
    node "${SCRIPT_DIR}/ws-client.mjs" --url "${VIEWER_WS}" --type reload 2>/dev/null || true
    ;;
  close)
    node "${SCRIPT_DIR}/ws-client.mjs" --url "${VIEWER_WS}" --type close 2>/dev/null || true
    ;;
  agent)
    SESSION_ID="${2:-default}"
    AGENT_JSON="${3:-}"
    if command -v jq >/dev/null 2>&1; then
        PAYLOAD=$(jq -n --arg sid "$SESSION_ID" --argjson agent "$AGENT_JSON" '{session_id: $sid} + $agent')
    else
        # Bash fallback: AGENT_JSON should already be a complete object
        # We need to merge {session_id: "..."} with the agent object
        AGENT_JSON="${AGENT_JSON#\{}"
        AGENT_JSON="${AGENT_JSON%\}}"
        PAYLOAD="{\"session_id\":\"${SESSION_ID}\",${AGENT_JSON}}"
    fi
    curl -s -X POST "${CONDUCTOR_URL}/api/agent" \
      -H 'content-type: application/json' \
      -d "$PAYLOAD" >/dev/null || true
    ;;
  event)
    SESSION_ID="${2:-default}"
    KIND="${3:-custom}"
    AGENT_JSON="${4:-$DEFAULT_AGENT_JSON}"
    EXTRA_JSON="${5:-$DEFAULT_EXTRA_JSON}"
    if command -v jq >/dev/null 2>&1; then
        PAYLOAD=$(jq -n --arg sid "$SESSION_ID" --arg kind "$KIND" --argjson agent "$AGENT_JSON" --argjson extra "$EXTRA_JSON" '{session_id: $sid, kind: $kind, agent: $agent, extra: $extra}')
    else
        # Bash fallback: manually construct
        AGENT_JSON="${AGENT_JSON#\{}"
        AGENT_JSON="${AGENT_JSON%\}}"
        EXTRA_JSON="${EXTRA_JSON#\{}"
        EXTRA_JSON="${EXTRA_JSON%\}}"
        PAYLOAD="{\"session_id\":\"${SESSION_ID}\",\"kind\":\"${KIND}\",\"agent\":{${AGENT_JSON}},\"extra\":{${EXTRA_JSON}}}"
    fi
    curl -s -X POST "${CONDUCTOR_URL}/api/event" \
      -H 'content-type: application/json' \
      -d "$PAYLOAD" >/dev/null || true
    ;;
  *)
    echo "Unknown type: ${TYPE}" >&2
    echo "Types: navigate, reload, close, agent, event" >&2
    exit 1
    ;;
esac

#!/usr/bin/env bash
# subagent-stop.sh - Called when a subagent stops or session ends
# Args: $1=session_id

set -euo pipefail

SESSION_ID="${1:-default}"

CONDUCTOR_URL="${KILO_SWARM_CONDUCTOR:-http://127.0.0.1:7778}"

# Send session.end event
curl -s -X POST "${CONDUCTOR_URL}/api/event" \
  -H 'content-type: application/json' \
  -d "{\"session_id\":\"${SESSION_ID}\",\"kind\":\"session.end\",\"agent\":{\"id\":\"main\",\"type\":\"main\",\"label\":\"main\"}}" >/dev/null || true

echo "kilo-swarm: Session ${SESSION_ID} ended"

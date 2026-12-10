#!/usr/bin/env bash
# subagent-stop.sh - Called when a subagent stops or session ends
# Args: $1=session_id, $2=agent_id (optional)

set -euo pipefail

SESSION_ID="${1:-default}"
AGENT_ID="${2:-}"

CONDUCTOR_URL="${KILO_SWARM_CONDUCTOR:-http://127.0.0.1:7778}"

# If agent_id provided, send agent.stop event for that specific agent
if [[ -n "${AGENT_ID}" ]]; then
  curl -s -X POST "${CONDUCTOR_URL}/api/agent" \
    -H 'content-type: application/json' \
    -d "{\"agent_id\":\"${AGENT_ID}\",\"kind\":\"agent.stop\"}" >/dev/null || true
  
  curl -s -X POST "${CONDUCTOR_URL}/api/event" \
    -H 'content-type: application/json' \
    -d "{\"session_id\":\"${SESSION_ID}\",\"kind\":\"agent.stop\",\"agent\":{\"id\":\"${AGENT_ID}\",\"type\":\"subagent\",\"label\":\"${AGENT_ID}\"}}" >/dev/null || true
fi

# Send session.end event (always)
curl -s -X POST "${CONDUCTOR_URL}/api/event" \
  -H 'content-type: application/json' \
  -d "{\"session_id\":\"${SESSION_ID}\",\"kind\":\"session.end\",\"agent\":{\"id\":\"main\",\"type\":\"main\",\"label\":\"main\"}}" >/dev/null || true

echo "kilo-swarm: Session ${SESSION_ID} ended"

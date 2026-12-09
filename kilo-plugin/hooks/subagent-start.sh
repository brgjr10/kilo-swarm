#!/usr/bin/env bash
# subagent-start.sh - Called when a subagent starts
# Args: $1=session_id $2=agent_name $3=model_id

set -euo pipefail

SESSION_ID="${1:-default}"
AGENT_NAME="${2:-subagent}"
MODEL_ID="${3:-}"

CONDUCTOR_URL="${KILO_SWARM_CONDUCTOR:-http://127.0.0.1:7778}"

# Register subagent with conductor
curl -s -X POST "${CONDUCTOR_URL}/api/agent" \
  -H 'content-type: application/json' \
  -d "{\"session_id\":\"${SESSION_ID}\",\"agent_id\":\"${AGENT_NAME}\",\"type\":\"subagent\",\"label\":\"${AGENT_NAME}\",\"parent\":\"main\"}" >/dev/null || true

# Send agent.start event
curl -s -X POST "${CONDUCTOR_URL}/api/event" \
  -H 'content-type: application/json' \
  -d "{\"session_id\":\"${SESSION_ID}\",\"kind\":\"agent.start\",\"agent\":{\"id\":\"${AGENT_NAME}\",\"type\":\"subagent\",\"label\":\"${AGENT_NAME}\",\"parent\":\"main\"},\"extra\":{\"model\":\"${MODEL_ID}\"}}" >/dev/null || true

echo "kilo-swarm: Subagent ${AGENT_NAME} started (model: ${MODEL_ID})"

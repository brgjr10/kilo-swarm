#!/usr/bin/env bash
# session-start.sh - Called when a Kilo session starts
# Args: $1=session_id $2=project_directory

set -euo pipefail

SESSION_ID="${1:-default}"
PROJECT_DIR="${2:-$(pwd)}"

CONDUCTOR_URL="${KILO_SWARM_CONDUCTOR:-http://127.0.0.1:7778}"
VIEWER_WS="${KILO_SWARM_VIEWER_WS:-ws://127.0.0.1:7779/ctrl}"

# Notify conductor of new session
curl -s -X POST "${CONDUCTOR_URL}/api/agent" \
  -H 'content-type: application/json' \
  -d "{\"session_id\":\"${SESSION_ID}\",\"agent_id\":\"main\",\"type\":\"main\",\"label\":\"main\"}" >/dev/null || true

# Send session.start event
curl -s -X POST "${CONDUCTOR_URL}/api/event" \
  -H 'content-type: application/json' \
  -d "{\"session_id\":\"${SESSION_ID}\",\"kind\":\"session.start\",\"agent\":{\"id\":\"main\",\"type\":\"main\",\"label\":\"main\"}}" >/dev/null || true

# Auto-detect and navigate to dev server
DEV_URL=$(node "$(dirname "$0")/../scripts/detect-dev-server.js" "${PROJECT_DIR}" 2>/dev/null || true)
if [[ -n "${DEV_URL}" ]]; then
  # Send navigate command to viewer via WebSocket
  # Using a simple approach - we'll use the emit-event script
  "$(dirname "$0")/../scripts/emit-event.sh" navigate "${DEV_URL}" >/dev/null 2>&1 || true
fi

echo "kilo-swarm: Session ${SESSION_ID} started in ${PROJECT_DIR}"

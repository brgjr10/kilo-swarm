#!/usr/bin/env bash
# ensure-conductor.sh - Start the conductor if not running
# Args: $1=conductor_script $2=home_dir

set -euo pipefail

CONDUCTOR_SCRIPT="${1:-}"
HOME_DIR="${2:-}"

if [[ -z "${CONDUCTOR_SCRIPT}" || -z "${HOME_DIR}" ]]; then
  echo "Usage: $0 <conductor_script> <home_dir>" >&2
  exit 1
fi

PORT="${KILO_SWARM_PORT:-7778}"
CONDUCTOR_URL="http://127.0.0.1:${PORT}"

# Check if already healthy
for i in {1..3}; do
  if curl -sf "${CONDUCTOR_URL}/health" | grep -q '"ok":true'; then
    exit 0
  fi
  sleep 0.2
done

# Start conductor
mkdir -p "${HOME_DIR}"
chmod 700 "${HOME_DIR}"

LOG_FILE="${HOME_DIR}/conductor.log"
nohup node "${CONDUCTOR_SCRIPT}" >>"${LOG_FILE}" 2>&1 &
CONDUCTOR_PID=$!

# Wait for it to be healthy
for i in {1..30}; do
  if curl -sf "${CONDUCTOR_URL}/health" | grep -q '"ok":true'; then
    echo "${CONDUCTOR_PID}"
    exit 0
  fi
  sleep 0.1
done

echo "Conductor failed to start" >&2
exit 1

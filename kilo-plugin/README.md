# Kilo Swarm Plugin

Native Kilo plugin that integrates Kilo Swarm for real-time multi-agent visualization.

## Features

- **Auto-starts conductor** when Kilo session begins
- **Auto-opens viewer portal** at `http://127.0.0.1:7779`
- **Captures agent/tool events** and sends to conductor via API
- **Auto-navigates viewer** to project's dev server (detected from package.json or port scanning)
- **WebSocket control** of viewer at `ws://127.0.0.1:7779/ctrl`

## Installation

Add to your `.kilo/kilo.json`:

```json
{
  "plugin": ["file:///home/brgjr10/kilo-swarm/kilo-plugin"]
}
```

Or globally in `~/.config/kilo/kilo.json`:

```json
{
  "plugin": ["file:///home/brgjr10/kilo-swarm/kilo-plugin"]
}
```

## Architecture

```
┌─────────────────┐     ┌──────────────────┐     ┌──────────────────┐
│   Kilo CLI      │────▶│  kilo-swarm      │────▶│  Conductor       │
│   (hooks)       │     │  Plugin          │     │  :7778           │
└─────────────────┘     └──────────────────┘     └────────┬─────────┘
                                                          │
                              ┌───────────────────────────┘
                              ▼
                       ┌──────────────────┐
                       │  Viewer Portal   │
                       │  :7779           │
                       │  WS: /ctrl       │
                       └──────────────────┘
```

## Hooks

| Hook | Trigger | Action |
|------|---------|--------|
| `session-start` | Session begins | Start conductor, open viewer, navigate to dev server |
| `pre-tool-use` | Before tool exec | Send `tool.pre` event to conductor |
| `post-tool-use` | After tool exec | Send `tool.post` event to conductor |
| `subagent-start` | Subagent spawns | Register agent with conductor |
| `subagent-stop` | Subagent ends | Send `session.end` event |

## Scripts

| Script | Purpose |
|--------|---------|
| `ensure-conductor.sh` | Start conductor if not running |
| `emit-event.sh` | Send events to conductor/viewer |
| `detect-dev-server.js` | Find dev server URL from package.json or port scan |

## Configuration

Environment variables:

| Variable | Default | Description |
|----------|---------|-------------|
| `KILO_SWARM_PORT` | `7778` | Conductor port |
| `KILO_SWARM_HOME` | `~/.kilo-swarm` | Data directory |
| `KILO_SWARM_ORIGINS` | - | Extra CORS origins |
| `KILO_SWARM_SKIP_PORTS` | - | Comma-separated ports to skip |

## Conductor API

- `POST /api/agent` - Register/update agent
- `POST /api/event` - Send event
- `GET /health` - Health check
- `GET /stream` - SSE event stream

## Viewer Control WebSocket

Connect to `ws://127.0.0.1:7779/ctrl` and send:

```json
{ "type": "navigate", "url": "http://localhost:5173" }
{ "type": "reload" }
{ "type": "close" }
{ "type": "ping", "id": "123" }
```

## Development

```bash
# Test dev server detection
node scripts/detect-dev-server.js

# Test conductor
node ../conductor/conductor.mjs

# Test viewer
node ../cli/kilo-swarm.mjs viewer
```

## License

MIT

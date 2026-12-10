# Kilo Swarm

**Live cursor visualization for Kilo agents.** See every agent as a cursor on your running app — multiplayer-style debugging for AI coding workflows.

Based on [Liveswarm](https://github.com/liveswarm/liveswarm), adapted for Kilo with a zero-dependency Node 22 conductor, SSE streaming, and a WebSocket-controlled viewer portal.


![Kilo Swarm Demo](docs/demo-video/demo.gif)

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│                         Kilo Swarm System                           │
├─────────────────────────────────────────────────────────────────────┤
│                                                                     │
│  ┌─────────────┐    ┌──────────────────┐    ┌──────────────────┐   │
│  │ Kilo Plugin │───▶│  Conductor       │◀───│  Browser Overlay │   │
│  │ (hooks)     │    │  (SSE server)    │    │  (injectable)    │   │
│  └─────────────┘    └────────┬─────────┘    └────────┬─────────┘   │
│                              │                       │             │
│                              ▼                       │             │
│                    ┌──────────────────┐              │             │
│                    │  Viewer Portal   │──────────────┘             │
│                    │  (WebSocket ctrl)│              │             │
│                    └────────┬─────────┘              │             │
│                             │                        │             │
│                    ┌────────▼────────┐               │             │
│                    │  Your Dev Server │◀─────────────┘             │
│                    │  (proxied via    │                              │
│                    │   kilo-swarm     │                              │
│                    │   watch)         │                              │
│                    └──────────────────┘                              │
│                                                                     │
└─────────────────────────────────────────────────────────────────────┘
```

### Components

| Component | Location | Description |
|-----------|----------|-------------|
| **Conductor** | `conductor/conductor.mjs` | Zero-dependency Node 22 HTTP/SSE server. Receives agent events, broadcasts via SSE, serves overlay.js |
| **Overlay** | `overlay/overlay.js` | Shadow-DOM overlay injected into any page. Renders animated cursors, labels, trails, tethers, HUD. Zero deps, ~480 lines |
| **Viewer** | `viewer/portal.html` | Standalone HTML portal. Embeds your app in iframe, injects overlay, provides WebSocket remote control |
| **CLI** | `cli/kilo-swarm.mjs` | `watch` (proxy + auto-detect), `viewer` (portal), `doctor` (health checks) |
| **Kilo Plugin** | `kilo-plugin/` | Native Kilo integration via hooks: session-start, pre/post-tool-use, subagent-start/stop |

### Data Flow

1. **Kilo plugin hooks** fire on session start, tool use, subagent spawn
2. **Hooks/scripts** POST to Conductor `/api/agent` and `/api/event`
3. **Conductor** broadcasts via SSE `/stream` to all connected clients
4. **Overlay** (injected via viewer or manually) receives SSE, renders cursors
5. **Viewer portal** provides WebSocket `/ctrl` for remote navigate/reload/close

---

## Quick Start

### Option 1: Kilo Plugin (Recommended)

Add to your Kilo project's `.kilo/plugins.json`:

```json
{
  "plugins": [
    { "path": "/home/brgjr10/kilo-swarm/kilo-plugin" }
  ]
}
```

Or install globally (see [Kilo Plugin Installation](#kilo-plugin-installation) below).

**Then just run Kilo normally** — the plugin auto-starts the conductor, opens the viewer, detects your dev server, and injects cursors.

### Option 2: CLI (Standalone)

```bash
# From the kilo-swarm directory
./kilo-swarm watch        # Auto-detects dev server, starts proxy, opens viewer
./kilo-swarm watch --url http://localhost:5173  # Explicit URL
./kilo-swarm viewer       # Standalone viewer portal only
./kilo-swarm doctor       # Health check (Node, conductor port)
./kilo-swarm help         # Full usage
```

### Option 3: Manual (Development)

```bash
# Terminal 1: Start conductor
node conductor/conductor.mjs

# Terminal 2: Start viewer portal
node cli/kilo-swarm.mjs viewer --no-open

# Terminal 3: Your dev server (e.g., Vite)
npm run dev

# Open http://127.0.0.1:7779 in browser
```

---

## Project Structure

```
kilo-swarm/
├── kilo-swarm                    # CLI entry point (symlink to cli/kilo-swarm.mjs)
├── conductor/
│   └── conductor.mjs             # SSE server (port 7778 default)
├── overlay/
│   └── overlay.js                # Browser cursor overlay (injectable)
├── cli/
│   ├── kilo-swarm.mjs            # Main CLI (watch, viewer, doctor)
│   └── proxy.mjs                 # Dev server proxy with overlay injection
├── viewer/
│   ├── portal.html               # Standalone viewer (iframe + WS control)
│   └── icons/                    # App icons (16-128px)
├── kilo-plugin/                  # Native Kilo plugin
│   ├── index.js                  # Plugin entry (hooks: session, tool, chat)
│   ├── plugin.json               # Plugin manifest + hook declarations
│   ├── package.json              # Dependencies (ws for WebSocket)
│   ├── hooks/
│   │   ├── session-start.sh      # Registers main agent, navigates viewer
│   │   ├── pre-tool-use.sh       # tool.pre event
│   │   ├── post-tool-use.sh      # tool.post event
│   │   ├── subagent-start.sh     # Registers subagent cursor
│   │   └── subagent-stop.sh      # session.end event
│   └── scripts/
│       ├── ensure-conductor.sh   # Starts conductor if needed
│       ├── emit-event.sh         # CLI for navigate/reload/close/agent/event
│       └── detect-dev-server.js  # Scans ports 4200-8888 for dev servers
├── kilo-swarm-watch-gui          # (Future) GUI launcher
└── README.md
```

---

## Conductor API

Base URL: `http://127.0.0.1:7778` (configurable via `KILO_SWARM_PORT`)

### `GET /health`
Health check. Returns:
```json
{
  "ok": true,
  "version": "0.1.0",
  "pid": 12345,
  "clients": 2,
  "agents": 3,
  "events": 147
}
```

### `GET /stream`
Server-Sent Events stream. Event type: `swarm`. Each event:
```json
{
  "v": 1,
  "seq": 42,
  "ts": 1700000000123,
  "session": "my-session",
  "kind": "tool.post",
  "agent": { "id": "agent-1", "type": "subagent", "label": "Code Writer", "parent": "main" },
  "extra": { "tool": "Write", "file": "src/main.ts" }
}
```
**Hello event** (sent on connect):
```json
{
  "v": 1,
  "seq": 0,
  "ts": 1700000000123,
  "session": "my-session",
  "kind": "hello",
  "agent": { "id": "main", "type": "main", "label": "main", "parent": null },
  "agents": [...],
  "replay": false
}
```

### `GET /overlay.js`
Serves the browser overlay script. Cache-Control: no-cache.

### `POST /api/agent`
Register or update an agent. Body:
```json
{
  "session_id": "my-session",
  "agent_id": "agent-1",
  "agent_type": "subagent",
  "label": "Code Writer",
  "parent": "main",
  "kind": "agent.start",
  "summary": "Started writing feature"
}
```
- `session_id` (optional, default: "default")
- `agent_id` (required)
- `agent_type`: "main" | "subagent" | "worker" | custom
- `label`: Display name
- `parent`: Parent agent_id (for hierarchy)
- `kind`: Event kind to emit ("agent.start", "agent.update", etc.)
- `summary`: Optional description

### `POST /api/event`
Send a generic event. Body:
```json
{
  "session_id": "my-session",
  "agent_id": "agent-1",
  "kind": "tool.post",
  "extra": { "tool": "Write", "file": "src/main.ts", "call_id": "abc123" }
}
```
- `session_id` (optional, default: "default")
- `agent_id` (required)
- `kind`: Event type string
- `extra`: Arbitrary JSON payload

### CORS / Origin Policy
- Local origins always allowed: `http://localhost:*`, `http://127.0.0.1:*`, `file://`
- Extra origins via `KILO_SWARM_ORIGINS` (comma-separated, e.g. `https://myapp.local,https://preview.example.com`)
- Non-local origins without explicit allow → 403

---

## Viewer WebSocket

The viewer portal (`viewer/portal.html` served on port 7779) exposes a WebSocket at `ws://127.0.0.1:7779/ctrl` for remote control.

### Protocol
- Text frames with JSON payloads
- Ping/Pong handled automatically (opcode 0x9/0xA)
- Close frame (0x8) acknowledged

### Commands (Client → Server)

```json
{ "type": "navigate", "url": "http://localhost:5173" }
{ "type": "reload" }
{ "type": "close" }
{ "type": "ping", "id": "optional-correlation-id" }
```

### Events (Server → Client)

```json
{ "type": "pong", "id": "correlation-id-from-ping" }
```

### Example Usage
```bash
# Navigate viewer to a URL
node -e "
const WebSocket = require('ws');
const ws = new WebSocket('ws://127.0.0.1:7779/ctrl');
ws.on('open', () => {
  ws.send(JSON.stringify({ type: 'navigate', url: 'http://localhost:5173' }));
  setTimeout(() => process.exit(0), 200);
});
"
```

Or use the helper script:
```bash
kilo-swarm/kilo-plugin/scripts/emit-event.sh navigate http://localhost:5173
```

---

## CLI Commands

### `kilo-swarm watch [options]`
Start dev server proxy with overlay injection, auto-open viewer.

| Option | Description |
|--------|-------------|
| `--url URL` | Explicit dev server URL (e.g. `http://localhost:5173`) |
| `--port N` | Proxy port (default: auto-assigned) |
| `--no-open` | Don't open browser |

**Behavior:**
1. Ensures conductor is running (starts if needed)
2. Auto-detects dev server on common ports (4200, 4321, 5173-5180, 8000, 8888)
3. Starts HTTP proxy that injects `<script src="http://127.0.0.1:7778/overlay.js">`
4. Opens viewer portal pointing at proxy URL
5. Runs Kilo agents — every agent appears as a cursor on the proxied page

### `kilo-swarm viewer [options]`
Start standalone viewer portal (no proxy).

| Option | Description |
|--------|-------------|
| `--port N` | Viewer port (default: 7779) |
| `--no-open` | Don't open browser |

**Behavior:**
1. Ensures conductor is running
2. Serves `viewer/portal.html` with WebSocket `/ctrl`
3. Connects to conductor SSE, injects overlay into iframe
4. Accepts remote navigate/reload/close via WebSocket

### `kilo-swarm doctor`
Health check. Verifies:
- Node ≥ 20 (22 recommended)
- Conductor port availability
- Conductor health endpoint

Exit code: 0 = ready, 1 = issues found.

### `kilo-swarm help`
Shows full usage.

---

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `KILO_SWARM_PORT` | `7778` | Conductor HTTP/SSE port |
| `KILO_SWARM_HOME` | `~/.kilo-swarm` | Data directory (logs, state) |
| `KILO_SWARM_ORIGINS` | `""` | Extra allowed origins for CORS (comma-separated) |
| `KILO_SWARM_IDLE_MIN` | `120` | Conductor idle timeout (minutes) before auto-exit |
| `KILO_SWARM` | `""` | Set to `off` to disable conductor entirely |
| `KILO_SWARM_SKIP_PORTS` | `""` | Ports to skip during dev server detection (comma-separated) |
| `KILO_SWARM_CONDUCTOR` | `http://127.0.0.1:7778` | Override conductor URL (hooks/scripts) |
| `KILO_SWARM_VIEWER_WS` | `ws://127.0.0.1:7779/ctrl` | Override viewer WebSocket URL |

---

## Kilo Plugin Installation

### Local Project (per-repo)

Create `.kilo/plugins.json` in your project root:
```json
{
  "plugins": [
    { "path": "/home/brgjr10/kilo-swarm/kilo-plugin" }
  ]
}
```

### Global (all projects)

```bash
# Symlink into Kilo's global plugin directory
mkdir -p ~/.kilo/plugins
ln -s /home/brgjr10/kilo-swarm/kilo-plugin ~/.kilo/plugins/kilo-swarm
```

### Verify Installation

```bash
kilo plugin list
# Should show: kilo-swarm  0.1.0  /path/to/kilo-swarm/kilo-plugin
```

### Plugin Hooks

| Hook | Trigger | Action |
|------|---------|--------|
| `session-start` | Kilo session begins | Register main agent, start conductor/viewer, navigate to dev server |
| `pre-tool-use` | Before any tool executes | Send `tool.pre` event |
| `post-tool-use` | After tool completes | Send `tool.post` event with output |
| `chat.message` | Subagent speaks | Register subagent cursor, send `agent.start` |

---

## Desktop Integration

### Viewer App Entry

A `.desktop` file is installed to `~/.local/share/applications/kilo-swarm-viewer.desktop`:

```ini
[Desktop Entry]
Name=Kilo Swarm Viewer
Comment=Live multi-agent cursor viewer for Kilo
Exec=/home/brgjr10/kilo-swarm/kilo-swarm viewer
Icon=/home/brgjr10/kilo-swarm/viewer/icons/icon128.png
Terminal=false
Type=Application
Categories=Development;
StartupNotify=true
```

**Access from app launcher** → Search "Kilo Swarm Viewer".

### Auto-start Conductor (Optional)

Add to your shell profile (`~/.bashrc`, `~/.zshrc`, etc.):
```bash
# Start conductor in background on login
if ! curl -sf http://127.0.0.1:7778/health >/dev/null; then
  nohup node /home/brgjr10/kilo-swarm/conductor/conductor.mjs > ~/.kilo-swarm/conductor.log 2>&1 &
fi
```

---

## Development

### Prerequisites

- Node.js 20+ (22 recommended)
- No npm dependencies for core (conductor, overlay, CLI)
- `ws` package only for plugin (`cd kilo-plugin && npm install`)

### Running from Source

```bash
# Conductor
node conductor/conductor.mjs

# CLI
node cli/kilo-swarm.mjs watch

# Viewer
node cli/kilo-swarm.mjs viewer

# Plugin (in a Kilo project with plugin installed)
kilo run
```

### Testing the Overlay

Open any page in browser, paste in DevTools console:
```javascript
const s = document.createElement('script');
s.src = 'http://127.0.0.1:7778/overlay.js';
document.head.appendChild(s);

// Simulate events
window.KiloSwarm.ingest({
  v: 1, seq: 1, ts: Date.now(), session: 'test',
  kind: 'agent.start',
  agent: { id: 'test-agent', type: 'subagent', label: 'Test Agent', parent: 'main' }
});
```

### Adding Event Types

1. **Conductor**: Add handling in `handleApi()` for new `/api/*` endpoints
2. **Overlay**: Extend `handleEvent()` switch for new `ev.kind` values
3. **Plugin hooks**: Create new hook scripts in `kilo-plugin/hooks/`

### Debugging

```bash
# Conductor logs
tail -f ~/.kilo-swarm/conductor.log

# CLI verbose
KILO_SWARM_DEBUG=1 kilo-swarm watch

# Overlay debug (in browser console)
window.KiloSwarm  // Access internal state
```

### Port Conflicts

Default ports:
- Conductor: 7778
- Viewer: 7779
- Proxy: Auto-assigned

Change via `KILO_SWARM_PORT` (affects conductor + CLI defaults).

---

## License

MIT — Adapted from Liveswarm for Kilo.

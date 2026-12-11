import { spawn } from 'node:child_process';
import { realpathSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN_DIR = resolve(fileURLToPath(new URL('.', import.meta.url)));
const HOOKS_DIR = resolve(PLUGIN_DIR, 'hooks');
const SCRIPTS_DIR = resolve(PLUGIN_DIR, 'scripts');

const { startStaticServer } = await import(resolve(SCRIPTS_DIR, 'static-server.mjs'));

const CONDUCTOR_URL = 'http://127.0.0.1:7778';
const VIEWER_WS = 'ws://127.0.0.1:7779/ctrl';

// Kilo's own top-level agents. Anything else is treated as a subagent.
const PRIMARY_AGENTS = new Set(['main', 'code', 'plan', 'ask', 'debug', 'architect', 'orchestrator']);

const EDIT_TOOLS = /^(edit|write|multiedit|patch|apply_patch)$/i;
const SHELL_TOOLS = /^(bash|shell)$/i;
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'target', 'vendor', '__pycache__']);

function filesOf(args, base) {
  const named = [args?.filePath, args?.path, args?.file_path].filter(f => typeof f === 'string');
  const patched = [...String(args?.patchText ?? '').matchAll(/^\*\*\* (?:Add|Update) File: (.+)$/gm)].map(m => m[1].trim());
  return [...named, ...patched].map(f => resolve(base, f));
}

// Shell commands do not name the files they write, so look for the newest one changed since `since`.
function newestSince(root, since) {
  let best = null, left = 4000;
  const walk = (dir, depth) => {
    let entries = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (left-- <= 0) return;
      if (e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue;
      const p = resolve(dir, e.name);
      if (e.isDirectory()) { if (depth < 6) walk(p, depth + 1); }
      else if (!e.name.endsWith('.log')) {
        try { const t = statSync(p).mtimeMs; if (t >= since && (!best || t > best.t)) best = { p, t }; } catch {}
      }
    }
  };
  if (resolve(root) !== homedir() && resolve(root) !== '/') walk(root, 0);
  return best?.p;
}

let viewerProcess = null;
let viewerWs = null;
let sessionId = 'default';
let staticServer = null;
let staticServerUrl = null;
let lastEdit = 0;
const startedAt = new Map();

function log(...args) {
  console.error('[kilo-swarm]', new Date().toISOString(), ...args);
}

// A plugin failure should be logged, never break the chat or a tool call.
async function safe(label, fn) {
  try {
    await fn();
  } catch (e) {
    log(`${label} failed:`, e?.message ?? e);
  }
}

// Resolves on 'exit' rather than 'close', so a script that leaves a background
// process running cannot hang the caller. Works under both Bun and Node.
function runScript(script, args = [], env = {}, { timeout = 5000 } = {}) {
  return new Promise((done, fail) => {
    const child = spawn('bash', [script, ...args.map(a => String(a ?? ''))], {
      cwd: PLUGIN_DIR,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'ignore', 'pipe'],
      timeout,
    });
    let stderr = '';
    child.stderr.on('data', d => { stderr = (stderr + d).slice(-2000); });
    child.on('error', fail);
    child.on('exit', (code, signal) => {
      setTimeout(() => {
        child.stderr.destroy();
        if (code === 0) done();
        else fail(new Error(stderr.trim() || `exit ${code ?? signal}`));
      }, 20);
    });
  });
}

const hook = (name, args) => safe(name, () => runScript(resolve(HOOKS_DIR, name), args));

async function conductorHealthy(ms) {
  try {
    const res = await fetch(`${CONDUCTOR_URL}/health`, { signal: AbortSignal.timeout(ms) });
    return res.ok && (await res.json()).ok === true;
  } catch {
    return false;
  }
}

async function ensureConductor() {
  if (await conductorHealthy(2000)) return;
  const conductorScript = resolve(PLUGIN_DIR, '..', 'conductor', 'conductor.mjs');
  const home = process.env.KILO_SWARM_HOME || resolve(homedir(), '.kilo-swarm');
  await safe('ensure-conductor.sh', () =>
    runScript(resolve(SCRIPTS_DIR, 'ensure-conductor.sh'), [conductorScript, home]));
  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 100));
    if (await conductorHealthy(800)) return;
  }
  throw new Error('Conductor failed to start');
}

async function openViewer() {
  const viewerScript = resolve(PLUGIN_DIR, '..', 'cli', 'kilo-swarm.mjs');
  viewerProcess = spawn('node', [viewerScript, 'viewer', ...(process.env.KILO_SWARM_NO_OPEN ? ['--no-open'] : [])], {
    cwd: PLUGIN_DIR,
    stdio: 'ignore',
  });
  viewerProcess.on('error', e => log('viewer spawn failed:', e.message));
  viewerProcess.unref();

  await new Promise(r => setTimeout(r, 1000));

  await new Promise((done, fail) => {
    const ws = new WebSocket(VIEWER_WS);
    const timer = setTimeout(() => fail(new Error('Viewer WS timeout')), 5000);
    viewerWs = ws;
    ws.onopen = () => { clearTimeout(timer); done(); };
    ws.onerror = () => { clearTimeout(timer); fail(new Error('Viewer WS failed')); };
  });
}

async function showProject(projectDir) {
  const { detectDevServer } = await import(resolve(SCRIPTS_DIR, 'detect-dev-server.mjs'));
  let url = null;
  await safe('detectDevServer', async () => { url = await detectDevServer(projectDir); });
  if (!url) {
    // Skip root, but allow home directory if it's the project
    const real = realpathSync(projectDir);
    if (real === '/') {
      log('Not starting a static server for root');
      return;
    }
    // Use static-server.mjs module directly like the CLI viewer does
    try {
      const result = await startStaticServer(projectDir, 8080);
      staticServerUrl = result.url;
      staticServer = { close: result.close };
      log('Static server started at:', staticServerUrl);
      url = staticServerUrl;
    } catch (e) {
      log('Static server failed to start:', e.message);
    }
  }
  if (viewerWs?.readyState === WebSocket.OPEN) {
    viewerWs.send(JSON.stringify({ type: 'navigate', url }));
  }
}

function openInViewer(file) {
  if (file && viewerWs?.readyState === WebSocket.OPEN) viewerWs.send(JSON.stringify({ type: 'open', file }));
}

function post(path, body) {
  return safe(`POST ${path}`, () => fetch(`${CONDUCTOR_URL}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session_id: sessionId, ...body }),
    signal: AbortSignal.timeout(2000),
  }));
}

const mainAgent = { id: 'main', type: 'main', label: 'main' };
const agentBySession = new Map();
const actor = (sessionID) => agentBySession.get(sessionID) ?? mainAgent;

export default async function kiloSwarmPlugin({ directory, worktree }) {
  log('Initializing kilo-swarm plugin', { directory, worktree });

  await safe('startup', async () => {
    await ensureConductor();
    await openViewer();
    await showProject(directory);
  });

  return {
    async event({ event }) {
      if (event.type !== 'session.created') return;
      sessionId = event.properties?.info?.id ?? event.properties?.sessionID ?? 'default';
      await hook('session-start.sh', [sessionId, directory]);
    },

    // (input, output): the arguments are on output before a tool runs.
    async 'tool.execute.before'({ tool, sessionID, callID }, output) {
      const args = output?.args;
      await post('/api/event', { kind: 'tool.pre', agent: actor(sessionID), extra: { tool, callID, args } });
      startedAt.set(callID, Date.now());
    },

    // (input, output): the result is on output after a tool runs.
    async 'tool.execute.after'({ tool, sessionID, callID, args }, output) {
      await safe('follow', async () => {
        const since = startedAt.get(callID);
        startedAt.delete(callID);
        if (EDIT_TOOLS.test(tool)) {
          lastEdit = Date.now();
          openInViewer(filesOf(args, directory).at(-1));
        } else if (SHELL_TOOLS.test(tool) && since) {
          const file = newestSince(directory, since - 20);
          if (file) { lastEdit = Date.now(); openInViewer(file); }
        } else if (tool === 'read' && process.env.KILO_SWARM_FOLLOW !== 'edits' && Date.now() - lastEdit > 5000) {
          // Edits stay on screen for a moment before a read can replace them.
          openInViewer(filesOf(args, directory)[0]);
        }
      });
      await post('/api/event', { kind: 'tool.post', agent: actor(sessionID), extra: { tool, callID, args, output } });
    },

    async 'chat.message'({ sessionID, agent }) {
      if (!agent || PRIMARY_AGENTS.has(agent)) return;
      agentBySession.set(sessionID, { id: agent, type: 'subagent', label: agent, parent: 'main' });
      await post('/api/agent', { kind: 'agent.start', agent_id: agent, agent_type: 'subagent', label: agent, parent: 'main' });
    },

    async dispose() {
      await hook('subagent-stop.sh', [sessionId]);
      await safe('dispose', async () => {
        viewerWs?.close();
        viewerProcess?.kill();
        await staticServer?.close?.();
        staticServer = staticServerUrl = null;
      });
    },
  };
}

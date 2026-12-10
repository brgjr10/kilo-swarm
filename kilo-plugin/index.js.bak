import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const PLUGIN_DIR = resolve(__dirname);
const HOOKS_DIR = resolve(PLUGIN_DIR, 'hooks');
const SCRIPTS_DIR = resolve(PLUGIN_DIR, 'scripts');

const CONDUCTOR_URL = 'http://127.0.0.1:7778';
const VIEWER_WS = 'ws://127.0.0.1:7779/ctrl';

let conductorProcess = null;
let viewerProcess = null;
let viewerWs = null;
let sessionId = 'default';

function log(...args) {
  console.error('[kilo-swarm]', new Date().toISOString(), ...args);
}

async function runScript(script, args = [], env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn('bash', [script, ...args], {
      cwd: PLUGIN_DIR,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', d => stdout += d);
    child.stderr.on('data', d => stderr += d);
    child.on('close', code => {
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(stderr.trim() || `exit ${code}`));
    });
    child.on('error', reject);
  });
}

async function ensureConductor() {
  try {
    const res = await fetch(`${CONDUCTOR_URL}/health`, { signal: AbortSignal.timeout(2000) });
    if (res.ok && (await res.json()).ok === true) return true;
  } catch {}
  
  const conductorScript = resolve(PLUGIN_DIR, '..', 'conductor', 'conductor.mjs');
  const home = process.env.KILO_SWARM_HOME || resolve(process.env.HOME || '/tmp', '.kilo-swarm');
  
  await runScript(resolve(SCRIPTS_DIR, 'ensure-conductor.sh'), [conductorScript, home]);
  
  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 100));
    try {
      const res = await fetch(`${CONDUCTOR_URL}/health`, { signal: AbortSignal.timeout(800) });
      if (res.ok && (await res.json()).ok === true) return true;
    } catch {}
  }
  throw new Error('Conductor failed to start');
}

async function openViewer() {
  const viewerScript = resolve(PLUGIN_DIR, '..', 'cli', 'kilo-swarm.mjs');
  viewerProcess = spawn('node', [viewerScript, 'viewer', '--no-open'], {
    cwd: PLUGIN_DIR,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true
  });
  viewerProcess.unref();
  
  await new Promise(r => setTimeout(r, 1000));
  
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(VIEWER_WS);
    viewerWs = ws;
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error('Viewer WS failed'));
    setTimeout(() => reject(new Error('Viewer WS timeout')), 5000);
  });
}

async function navigateViewer(url) {
  if (!viewerWs || viewerWs.readyState !== WebSocket.OPEN) return;
  viewerWs.send(JSON.stringify({ type: 'navigate', url }));
}

async function detectDevServer() {
  try {
    const result = await runScript('node', [resolve(SCRIPTS_DIR, 'detect-dev-server.js')]);
    return result;
  } catch {
    return null;
  }
}

function sendEvent(kind, agent, extra = {}) {
  const payload = {
    session_id: sessionId,
    kind,
    agent,
    extra
  };
  return fetch(`${CONDUCTOR_URL}/api/event`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload)
  }).catch(e => log('event send failed:', e.message));
}

function sendAgentUpdate(agent) {
  const payload = {
    session_id: sessionId,
    ...agent
  };
  return fetch(`${CONDUCTOR_URL}/api/agent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload)
  }).catch(e => log('agent update failed:', e.message));
}

export default async function kiloSwarmPlugin(input, options = {}) {
  const { client, project, directory, worktree, serverUrl, $ } = input;
  
  log('Initializing kilo-swarm plugin', { directory, worktree });
  
  try {
    await ensureConductor();
    await openViewer();
    
    const devUrl = await detectDevServer();
    if (devUrl) {
      await navigateViewer(devUrl);
    }
  } catch (e) {
    log('Startup error:', e.message);
  }
  
  return {
    async event({ event }) {
      if (event.type === 'session.start') {
        sessionId = event.sessionId || 'default';
        log('Session started:', sessionId);
        await runScript(resolve(HOOKS_DIR, 'session-start.sh'), [sessionId, directory]);
      }
    },
    
    async 'tool.execute.before'({ tool, sessionID, callID, args, output }) {
      await runScript(resolve(HOOKS_DIR, 'pre-tool-use.sh'), [sessionID, tool, callID, JSON.stringify(args)]);
      await sendEvent('tool.pre', { id: 'main', type: 'main', label: 'main' }, { tool, callID, args });
    },
    
    async 'tool.execute.after'({ tool, sessionID, callID, args, output }) {
      await runScript(resolve(HOOKS_DIR, 'post-tool-use.sh'), [sessionID, tool, callID, output.title, output.output]);
      await sendEvent('tool.post', { id: 'main', type: 'main', label: 'main' }, { tool, callID, args, output });
    },
    
    async 'chat.message'({ sessionID, agent, model, messageID, variant, message, parts }) {
      if (agent && agent !== 'main') {
        await runScript(resolve(HOOKS_DIR, 'subagent-start.sh'), [sessionID, agent, model?.modelID || '']);
        await sendAgentUpdate({ agent_id: agent, agent_type: 'subagent', label: agent, parent: 'main' });
      }
    },
    
    async dispose() {
      log('Disposing kilo-swarm plugin');
      if (viewerWs) viewerWs.close();
      if (viewerProcess) viewerProcess.kill();
      await runScript(resolve(HOOKS_DIR, 'subagent-stop.sh'), [sessionId]);
    }
  };
}

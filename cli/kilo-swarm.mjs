#!/usr/bin/env node
// Kilo Swarm CLI.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startProxy } from './proxy.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(HERE, '..');
const HOME = process.env.KILO_SWARM_HOME || path.join(os.homedir(), '.kilo-swarm');
const CPORT = Number(process.env.KILO_SWARM_PORT) || 7778;
const CONDUCTOR = `http://127.0.0.1:${CPORT}`;
const STATE = path.join(HOME, `proxy-${process.pid}.json`);
const VERSION = '0.1.0';

const out = (...a) => console.log(...a);
const err = (...a) => console.error(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const wantsHelp = (argv) => argv.includes('--help') || argv.includes('-h');
const cmdHelp = (name) => {
  const lines = HELP.split('\n'), i = lines.findIndex((l) => l.startsWith(`  ${name} `));
  let j = i + 1; while (j < lines.length && /^ {10,}/.test(lines[j])) j++;
  out(`kilo-swarm ${name}\n\n${lines.slice(i, j).join('\n')}`); return 0;
};
class Usage extends Error {}
const usage = (m) => { throw new Usage(m); };

function parse(argv, spec, { rest = false } = {}) {
  const o = {}, extra = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) usage(`unexpected argument "${a}"`);
    const [k, inline] = a.slice(2).split(/=(.*)/s);
    const t = spec[k];
    if (!t) { if (rest) { extra.push(a); if (argv[i + 1] && !argv[i + 1].startsWith('--')) extra.push(argv[++i]); continue; } usage(`unknown option ${a}`); }
    if (t === 'bool') { o[k] = true; continue; }
    const v = inline ?? argv[++i];
    if (v === undefined || v === '' || (v.startsWith('--') && inline === undefined)) usage(`--${k} needs a value`);
    if (t === 'int') { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 65535) usage(`--${k} must be a port number (1-65535), got "${v}"`); o[k] = n; } else o[k] = v;
  }
  return { o, extra };
}

function portTaken(port) {
  return new Promise((resolve) => { const s = net.connect({ host: '127.0.0.1', port }); s.once('connect', () => { s.destroy(); resolve(true); }); s.once('error', () => resolve(false)); s.setTimeout(800, () => { s.destroy(); resolve(false); }); });
}
async function healthy(port = CPORT) {
  try { const r = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(800) }); return r.ok && (await r.json()).ok === true; } catch { return false; }
}
async function ensureConductor() {
  if (await healthy()) return true;
  const cond = path.join(PLUGIN, 'conductor/conductor.mjs');
  if (fs.existsSync(cond)) {
    fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
    const log = fs.openSync(path.join(HOME, 'conductor.log'), 'a');
    spawn(process.execPath, [cond], { detached: true, stdio: ['ignore', log, log], env: process.env }).unref();
  }
  for (let i = 0; i < 30; i++) { if (await healthy()) return true; await sleep(100); }
  return false;
}
function openBrowser(url) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  try { const c = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsVerbatimArguments: process.platform === 'win32' }); c.on('error', () => out(`(could not open a browser; open ${url} yourself)`)); c.unref(); } catch { out(`(open ${url} in your browser)`); }
}
function waitForExit(cleanup) {
  return new Promise((resolve) => {
    let n = 0;
    const stop = async () => { if (n++) process.exit(130); setTimeout(() => process.exit(0), 1500).unref(); await cleanup(); resolve(); };
    process.on('SIGINT', stop); process.on('SIGTERM', stop);
  });
}

const DEV_PORTS = [4200, 4321, 5173, 5174, 5175, 5176, 5177, 5178, 5179, 5180, 8000, 8888];
const MARKERS = [[/\/@vite\/client/, 'Vite', 100], [/\/_next\//, 'Next.js', 100], [/astro-dev-toolbar|\/@id\/astro|data-astro-cid/i, 'Astro', 100], [/webpack-dev-server|__webpack_hmr|sockjs-node/, 'webpack', 90], [/livereload|browser-sync/i, 'live-reload server', 50]];

async function probePort(port) {
  for (const host of ['127.0.0.1', 'localhost']) {
    const alive = await new Promise((r) => { const s = net.connect({ port, host, timeout: 400 }); s.once('connect', () => { s.destroy(); r(true); }); s.once('error', () => r(false)); s.once('timeout', () => { s.destroy(); r(false); }); });
    if (!alive) continue;
    try {
      const r = await fetch(`http://${host}:${port}/`, { headers: { accept: 'text/html' }, redirect: 'manual', signal: AbortSignal.timeout(5000) });
      const body = (await r.text()).slice(0, 300000);
      const html = /text\/html/i.test(r.headers.get('content-type') || '');
      const ok = r.status === 200 && html, soft = (r.status >= 300 && r.status < 500) || (r.status === 200 && !html);
      if (ok || soft) {
        const m = ok || html ? MARKERS.find(([re]) => re.test(body)) : null;
        const hdr = [...r.headers.keys()].join(' ');
        const m2 = m || (/x-powered-by/.test(hdr) && /next\.js/i.test(r.headers.get('x-powered-by') || '') ? [0, 'Next.js', 80] : null);
        return { port, host, url: `http://${host}:${port}`, kind: m2 ? m2[1] : 'static / other', score: (m2 ? m2[2] : 0) - (ok ? 0 : 20) };
      }
    } catch { /* try next host */ }
  }
  return null;
}
async function findDevServer() {
  const skip = new Set([CPORT, ...(process.env.KILO_SWARM_SKIP_PORTS || '').split(',').map(Number).filter(Boolean)]);
  const ports = DEV_PORTS.filter((p) => !skip.has(p));
  const found = (await Promise.all(ports.map(probePort))).filter(Boolean);
  found.forEach((f) => { f.rank = ports.indexOf(f.port); });
  found.sort((a, b) => b.score - a.score || a.rank - b.rank);
  return found;
}

async function watch(argv) {
  if (wantsHelp(argv)) return cmdHelp('watch');
  const { o } = parse(argv, { url: 'str', port: 'int', 'no-open': 'bool' });
  if (!(await ensureConductor())) { err((await portTaken(CPORT)) ? `port ${CPORT} is used by another program, so Kilo Swarm cannot start. Run kilo-swarm doctor for the fix.` : `could not start the conductor on port ${CPORT} (see ${path.join(HOME, 'conductor.log')}). Run kilo-swarm doctor for details.`); return 1; }
  let upstream = o.url;
  if (upstream) {
    if (!/^https?:\/\//i.test(upstream)) upstream = 'http://' + upstream;
    try { new URL(upstream); } catch { usage(`--url is not a valid URL: ${o.url}`); }
  } else {
    const found = await findDevServer();
    if (!found.length) { err('No dev server found on 127.0.0.1/localhost (tried ports 4200, 4321, 5173-5180, 8000, 8888).\nStart your app, or pass its address: kilo-swarm watch --url http://localhost:PORT'); return 1; }
    if (found.length > 1) { out('Found:'); found.forEach((f, i) => out(`  ${i === 0 ? '*' : ' '} ${f.url}  ${f.kind}`)); }
    upstream = found[0].url;
    if (found.length > 1) out(`Using ${upstream} (override with --url).`);
  }
  const startPath = (() => { try { const u = new URL(upstream); const p = u.pathname + u.search + u.hash; return p === '/' ? '' : p; } catch { return ''; } })();
  let proxy;
  try { proxy = await startProxy({ upstream, conductor: CONDUCTOR, port: o.port, onNotice: (m) => out(`note: ${m}`) }); }
  catch (e) { err(e.code === 'EADDRINUSE' ? `port ${o.port} is already in use.` : `cannot start the proxy: ${e.message}`); return 1; }
  try { fs.mkdirSync(HOME, { recursive: true, mode: 0o700 }); fs.writeFileSync(STATE, JSON.stringify({ pid: process.pid, url: proxy.url, upstream, port: proxy.port })); } catch { /* record falls back to --url */ }
  out(`Watching ${upstream} at ${proxy.url}`);
  out('Run Kilo agents in your project: every agent shows up as a cursor on this page. Ctrl-C to stop.');
  if (!o['no-open']) openBrowser(proxy.url.replace(/\/$/, '') + (startPath || '/'));
  await waitForExit(async () => {
    try { fs.writeFileSync(STATE, '{}'); } catch {}
    await proxy.close();
  });
  return 0;
}

function runningProxyUrl() {
  let best = null;
  try {
    for (const f of fs.readdirSync(HOME)) {
      if (!/^proxy(-\d+)?\.json$/.test(f)) continue;
      try { const st = fs.statSync(path.join(HOME, f)); const s = JSON.parse(fs.readFileSync(path.join(HOME, f), 'utf8')); if (s.pid) { process.kill(s.pid, 0); if (!best || st.mtimeMs > best.t) best = { t: st.mtimeMs, url: s.url }; } } catch { /* stale */ }
    }
  } catch { /* none */ }
  return best && best.url;
}

async function doctor() {
  let bad = false;
  const row = (ok, name, detail, hint) => { out(`  ${ok === true ? '[ok]  ' : ok === 'warn' ? '[warn]' : '[FAIL]'} ${name.padEnd(10)} ${detail}`); if (hint) out(`         -> ${hint}`); };
  out(`Kilo Swarm ${VERSION}  (plugin: ${PLUGIN})\n`);
  const major = Number(process.versions.node.split('.')[0]);
  row(major >= 20, 'node', `v${process.versions.node}`, major >= 20 ? null : 'Node 20+ required (22 recommended)'); if (major < 20) bad = true;
  const up = await healthy();
  const taken = !up && (await portTaken(CPORT));
  if (taken) bad = true;
  row(up ? true : taken ? false : 'warn', 'conductor', up ? `running on ${CONDUCTOR}` : taken ? `port ${CPORT} is used by another program` : `not running on port ${CPORT} (starts automatically with watch)`,
    taken ? `Kilo Swarm needs that port. Quit that program, or pick a free port: export KILO_SWARM_PORT=7787 in your shell profile.` : null);
  out(bad ? '\nSomething required is missing (see above).' : '\nReady. Try: kilo-swarm watch');
  return bad ? 1 : 0;
}

async function viewer(argv) {
  if (wantsHelp(argv)) return cmdHelp('viewer');
  const { o } = parse(argv, { 'no-open': 'bool', port: 'int' });
  if (!(await ensureConductor())) { err(`could not start the conductor on port ${CPORT}. Run kilo-swarm doctor for details.`); return 1; }
  const viewerPort = o.port || 7779;
  const viewerDir = path.join(PLUGIN, 'viewer');
  
  const server = http.createServer((req, res) => {
    let p = req.url.split('?')[0];
    if (p === '/' || p === '/index.html') p = '/portal.html';
    const file = path.join(viewerDir, p);
    if (path.relative(viewerDir, file).startsWith('..')) { res.writeHead(403).end('forbidden'); return; }
    fs.readFile(file, (e, buf) => {
      if (e) { res.writeHead(404).end('not found'); return; }
      const ext = path.extname(file).toLowerCase();
      const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.ico': 'image/x-icon' };
      res.writeHead(200, { 'content-type': types[ext] || 'application/octet-stream', 'cache-control': 'no-cache' });
      res.end(buf);
    });
  });
  
// WebSocket for remote control
  const wsClients = new Map();

  function createWsFrame(payload, opcode = 0x1) {
    const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
    const len = data.length;
    let header;
    if (len < 126) {
      header = Buffer.alloc(2);
      header[0] = 0x80 | opcode;
      header[1] = len;
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode;
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    return Buffer.concat([header, data]);
  }

  function parseWsFrame(buf) {
    const frames = [];
    let offset = 0;
    while (offset < buf.length) {
      if (buf.length - offset < 2) break;
      const fin = (buf[offset] & 0x80) !== 0;
      const opcode = buf[offset] & 0x0f;
      const masked = (buf[offset + 1] & 0x80) !== 0;
      let payloadLen = buf[offset + 1] & 0x7f;
      let headerLen = 2;
      if (payloadLen === 126) {
        if (buf.length - offset < 4) break;
        payloadLen = buf.readUInt16BE(offset + 2);
        headerLen = 4;
      } else if (payloadLen === 127) {
        if (buf.length - offset < 10) break;
        payloadLen = Number(buf.readBigUInt64BE(offset + 2));
        headerLen = 10;
      }
      if (masked) headerLen += 4;
      if (buf.length - offset < headerLen + payloadLen) break;
      const maskKey = masked ? buf.subarray(headerLen - 4, headerLen) : null;
      const payload = buf.subarray(headerLen, headerLen + payloadLen);
      if (masked && maskKey) {
        for (let i = 0; i < payload.length; i++) {
          payload[i] ^= maskKey[i % 4];
        }
      }
      frames.push({ fin, opcode, payload });
      offset += headerLen + payloadLen;
    }
    return { frames, consumed: offset };
  }

  server.on('upgrade', (req, socket, head) => {
    if (req.url !== '/ctrl') { socket.destroy(); return; }
    const key = req.headers['sec-websocket-key'];
    const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
    
    const clientId = crypto.randomUUID();
    const client = { id: clientId, socket, buffer: Buffer.alloc(0), alive: true };
    wsClients.set(clientId, client);
    
    socket.on('close', () => {
      client.alive = false;
      wsClients.delete(clientId);
    });
    socket.on('error', () => {
      client.alive = false;
      wsClients.delete(clientId);
    });
    socket.on('data', (chunk) => {
      client.buffer = Buffer.concat([client.buffer, chunk]);
      while (client.buffer.length >= 2) {
        const { frames, consumed } = parseWsFrame(client.buffer);
        if (consumed === 0) break;
        client.buffer = client.buffer.subarray(consumed);
        for (const frame of frames) {
          if (frame.opcode === 0x8) {
            socket.write(createWsFrame(Buffer.alloc(0), 0x8));
            socket.destroy();
            return;
          }
          if (frame.opcode === 0x9) {
            socket.write(createWsFrame(frame.payload, 0xA));
            continue;
          }
          if (frame.opcode === 0x1 || frame.opcode === 0x2) {
            try {
              const cmd = JSON.parse(frame.payload.toString());
              handleCtrlCmd(cmd, client);
            } catch (e) {}
          }
        }
      }
    });
  });
  
  function handleCtrlCmd(cmd, client) {
    switch (cmd.type) {
      case 'navigate':
        broadcastCtrl({ type: 'navigate', url: cmd.url });
        break;
      case 'reload':
        broadcastCtrl({ type: 'reload' });
        break;
      case 'close':
        broadcastCtrl({ type: 'close' });
        break;
      case 'ping':
        sendToClient(client, { type: 'pong', id: cmd.id });
        break;
    }
  }
  
  function sendToClient(client, msg) {
    if (!client.alive) return;
    const frame = createWsFrame(JSON.stringify(msg));
    try { client.socket.write(frame); } catch { client.alive = false; }
  }
  
  function broadcastCtrl(msg) {
    const frame = createWsFrame(JSON.stringify(msg));
    for (const client of wsClients.values()) {
      if (client.alive) {
        try { client.socket.write(frame); } catch { client.alive = false; }
      }
    }
    wsClients.forEach((c, id) => { if (!c.alive) wsClients.delete(id); });
  }
  
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(viewerPort, '127.0.0.1', resolve);
  });
  
  const url = `http://127.0.0.1:${viewerPort}/`;
  out(`Kilo Swarm Viewer: ${url}`);
  out(`Control WS: ws://127.0.0.1:${viewerPort}/ctrl`);
  if (!o['no-open']) openBrowser(url);
  out('Press Ctrl-C to stop viewer (conductor keeps running in background).');
  
  // Keep process alive - waitForExit only handles SIGINT/SIGTERM
  await new Promise((resolve) => {
    const stop = async () => {
      await server.close();
      resolve();
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
  });
  return 0;
}

const HELP = `Kilo Swarm ${VERSION}: every agent is a cursor on your live app.

Usage: kilo-swarm <command> [options]

  watch    [--url URL] [--port N] [--no-open]  Show live Kilo agents as cursors on your running dev server
                                              (any framework). Finds the server itself, or pass --url.
  viewer   [--no-open]                        Open the standalone viewer portal (connects to conductor)
  doctor                                      Check Node, conductor.
  help                                        This text.

Environment: KILO_SWARM_PORT (conductor, default 7777), KILO_SWARM_HOME (default ~/.kilo-swarm), KILO_SWARM=off,
KILO_SWARM_ORIGINS (extra page origins allowed to read the live feed, comma-separated; local pages always are).
Exit codes: 0 ok, 1 error, 2 bad usage.`;

process.on('uncaughtException', (e) => { err(`kilo-swarm: unexpected error: ${e && e.message ? e.message : e}`); process.exit(1); });
const [cmd, ...rest] = process.argv.slice(2);
const cmds = { watch, viewer, doctor: () => (rest.length ? usage('doctor takes no options') : doctor()), help: async () => { out(HELP); return 0; } };
try {
  if (!cmd || cmd === '--help' || cmd === '-h') { out(HELP); process.exit(cmd ? 0 : 2); }
  if (!cmds[cmd]) usage(`unknown command "${cmd}"`);
  process.exit((await cmds[cmd](rest)) ?? 0);
} catch (e) {
  if (e instanceof Usage) { err(`kilo-swarm: ${e.message}\nRun "kilo-swarm help" for usage.`); process.exit(2); }
  err(`kilo-swarm: ${e && e.message ? e.message : e}`); process.exit(1);
}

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
import { startFileView } from './fileview.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(HERE, '..');
const HOME = process.env.KILO_SWARM_HOME || path.join(os.homedir(), '.kilo-swarm');
const CPORT = Number(process.env.KILO_SWARM_PORT) || 7778;
const CONDUCTOR = `http://127.0.0.1:${CPORT}`;
const STATE = path.join(HOME, `proxy-${process.pid}.json`);
const VERSION = '0.1.0';

const HELP = `
Usage: kilo-swarm <command> [options]

Commands:
  watch [--url URL] [--port N] [--no-open]   Watch a dev server and inject Kilo cursors
  viewer [--no-open] [--port N]               Open the Swarm Viewer portal
  doctor                                       Check requirements and show status
  help                                        Show this help

Environment variables:
  KILO_SWARM_PORT (default 7778)    Conductor HTTP port
  KILO_SWARM_HOME                   Data directory (default ~/.kilo-swarm)
  KILO_SWARM=off                    Disable Swarm entirely
  KILO_SWARM_ORIGINS                Comma-separated extra allowed origins for CORS
  KILO_SWARM_IDLE_MIN               Minutes before idle proxy shuts down (default 5)
  KILO_SWARM_SKIP_PORTS             Comma-separated ports to skip when auto-detecting dev server
  KILO_SWARM_CONDUCTOR              Override conductor URL (for tests)
  KILO_SWARM_VIEWER_WS              Override viewer WebSocket URL

Exit codes:
  0  ok
  1  error
  2  bad usage
`;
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
  if (await healthy()) return { ok: true };
  const taken = await portTaken(CPORT);
  if (taken) return { ok: false, reason: "port-taken" };
  const cond = path.join(PLUGIN, "conductor/conductor.mjs");
  if (fs.existsSync(cond)) {
    fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
    const log = fs.openSync(path.join(HOME, "conductor.log"), "a");
    spawn(process.execPath, [cond], { detached: true, stdio: ["ignore", log, log], env: process.env }).unref();
  }
  for (let i = 0; i < 30; i++) { if (await healthy()) return { ok: true }; await sleep(100); }
  return { ok: false, reason: "start-failed" };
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
  const conductor = await ensureConductor();
  if (!conductor.ok) { err(conductor.reason === "port-taken" ? `port ${CPORT} is used by another program, so Kilo Swarm cannot start. Run kilo-swarm doctor for the fix.` : `could not start the conductor on port ${CPORT} (see ${path.join(HOME, "conductor.log")}). Run kilo-swarm doctor for details.`); return 1; }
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
    try { fs.unlinkSync(STATE); } catch {}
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
  const conductor = await ensureConductor();
  if (!conductor.ok) { err(conductor.reason === "port-taken" ? `port ${CPORT} is used by another program, so Kilo Swarm cannot start. Run kilo-swarm doctor for the fix.` : `could not start the conductor on port ${CPORT}. Run kilo-swarm doctor for details.`); return 1; }
  const viewerPort = o.port || 7779;
  const viewerDir = path.join(PLUGIN, 'viewer');
  const staticServers = new Map();
  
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
      if (p === "/portal.html") {
        buf = buf.toString().replace("{{VIEWER_WS}}", `ws://127.0.0.1:${viewerPort}/ctrl`);
      }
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
    // Other web pages must not be able to drive the viewer.
    const from = req.headers.origin;
    if (from && from !== `http://127.0.0.1:${viewerPort}` && from !== `http://localhost:${viewerPort}`) { socket.destroy(); return; }
    const key = req.headers['sec-websocket-key'];
    const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
    
    const clientId = crypto.randomUUID();
    const client = { id: clientId, socket, buffer: Buffer.alloc(0), alive: true };
    wsClients.set(clientId, client);
    sendToClient(client, { type: 'follow', on: follow });
    if (lastNav) sendToClient(client, lastNav);
    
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
  
  const { startStaticServer } = await import(pathToFileURL(path.join(PLUGIN, 'kilo-plugin/scripts/static-server.mjs')).href);
  
  // Every app is shown through a proxy, which is what injects the overlay.
  const proxies = new Map();
  let lastNav = null; // replayed to tabs that connect later
  let appUrl = null; // the project's own app, shown when file following is off
  let follow = true;
  let fileView = null;

  async function openFile(file) {
    if (!follow) return;
    fileView ??= startFileView();
    const url = (await fileView).urlFor(file);
    if (url && url !== lastNav?.source) await navigateTo(url); // an open file reloads itself
  }

  async function navigateTo(raw) {
    const u = new URL(raw);
    if (!proxies.has(u.origin)) {
      const p = startProxy({ upstream: u.origin, conductor: CONDUCTOR, onNotice: (m) => out(`note: ${m}`) });
      p.catch(() => proxies.delete(u.origin));
      proxies.set(u.origin, p);
    }
    const proxy = await proxies.get(u.origin);
    lastNav = { type: 'navigate', source: raw, url: proxy.url.replace(/\/$/, '') + u.pathname + u.search + u.hash };
    broadcastCtrl(lastNav);
  }

  async function handleCtrlCmd(cmd, client) {
    switch (cmd.type) {
      case 'open':
        if (typeof cmd.file === 'string') await openFile(cmd.file).catch((e) => console.error('[viewer] Cannot show', cmd.file, e.message));
        break;
      case 'follow':
        follow = !!cmd.on;
        broadcastCtrl({ type: 'follow', on: follow });
        if (!follow && appUrl) await navigateTo(appUrl).catch(() => {});
        break;
      case 'navigate':
        if (cmd.dir) {
          let serverInfo = staticServers.get(cmd.dir);
          if (!serverInfo) {
            const startPromise = (async () => {
              try {
                const result = await startStaticServer(cmd.dir, 8080);
                return { url: result.url, close: result.close };
              } catch (e) {
                staticServers.delete(cmd.dir);
                throw e;
              }
            })();
            serverInfo = { promise: startPromise, close: null };
            staticServers.set(cmd.dir, serverInfo);
            try {
              const result = await startPromise;
              serverInfo.close = result.close;
            } catch (e) {
              staticServers.delete(cmd.dir);
              throw e;
            }
          } else if (!serverInfo.close) {
            try {
              const result = await serverInfo.promise;
              serverInfo.close = result.close;
            } catch (e) {
              staticServers.delete(cmd.dir);
              throw e;
            }
          }
          
          try {
            const { url } = await serverInfo.promise;
            appUrl = url;
            await navigateTo(url);
          } catch (e) {
            console.error('[viewer] Failed to start static server:', e);
            sendToClient(client, { type: 'error', message: `Failed to start static server: ${e.message}` });
          }
        } else if (cmd.url) {
          appUrl = cmd.url;
          await navigateTo(cmd.url).catch((e) => console.error('[viewer] Cannot open', cmd.url, e.message));
        }
        break;
      case 'reload':
        broadcastCtrl({ type: 'reload' });
        break;
      case 'close':
        lastNav = null;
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
  
  async function cleanup() {
    console.error('[viewer] Cleaning up...');
    for (const [dir, serverInfo] of staticServers) {
      try {
        if (serverInfo.close) {
          await serverInfo.close();
          console.error(`[viewer] Closed static server for ${dir}`);
        } else if (serverInfo.promise) {
          try {
            const result = await serverInfo.promise;
            if (result.close) await result.close();
          } catch {}
        }
      } catch (e) {
        console.error(`[viewer] Error closing static server for ${dir}:`, e);
      }
    }
    staticServers.clear();
    if (fileView) await fileView.then((f) => f.close()).catch(() => {});
    for (const p of proxies.values()) await p.then((x) => x.close()).catch(() => {});
    
    for (const client of wsClients.values()) {
      if (client.alive && !client.socket.destroyed) {
        client.socket.write(createWsFrame(Buffer.alloc(0), 0x8));
        client.socket.destroy();
      }
    }
    wsClients.clear();
    
    await new Promise((resolve) => server.close(resolve));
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
  
  console.error('[viewer] Server listening, waiting for signals...');
  let stopped = false;
  let interval;
  await new Promise((resolve) => {
    const stop = async (signal) => {
      if (stopped) return;
      stopped = true;
      console.error('[viewer] Stopping...', signal ? ` (signal: ${signal})` : '');
      if (interval) clearInterval(interval);
      await cleanup();
      resolve();
    };
    process.on('SIGINT', () => stop('SIGINT'));
    process.on('SIGTERM', () => stop('SIGTERM'));
    process.on('SIGHUP', () => stop('SIGHUP'));
    process.on('unhandledRejection', (reason) => {
      console.error('[viewer] Unhandled rejection:', reason);
    });
    process.on('uncaughtException', (err) => {
      console.error('[viewer] Uncaught exception:', err);
    });
    interval = setInterval(() => console.error('[viewer] Still alive...'), 5000);
    process.on('exit', () => { if (interval) clearInterval(interval); });
  });
  return 0;
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || wantsHelp(argv)) { out(HELP.trim()); return 0; }
  const [cmd, ...args] = argv;
  try {
    switch (cmd) {
      case 'watch': return await watch(args);
      case 'viewer': return await viewer(args);
      case 'doctor': return await doctor(args);
      case 'help': return args[0] ? cmdHelp(args[0]) : (out(HELP.trim()), 0);
      default: usage(`unknown command "${cmd}"`);
    }
  } catch (e) {
    if (e instanceof Usage) { err(e.message); return 2; }
    throw e;
  }
}

main().then((code) => process.exit(code ?? 0)).catch((e) => { err(e.stack || e); process.exit(1); });

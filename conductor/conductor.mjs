#!/usr/bin/env node
// Kilo Swarm Conductor: zero-dependency Node 22 server for multi-agent cursor visualization.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VERSION = '0.1.0';
const HOME = process.env.KILO_SWARM_HOME || path.join(os.homedir(), '.kilo-swarm');
const PORT = Number(process.env.KILO_SWARM_PORT || 7778);
const OVERLAY = path.join(HERE, '..', 'overlay', 'overlay.js');

if (process.env.KILO_SWARM === 'off') process.exit(0);

fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
try { fs.chmodSync(HOME, 0o700); } catch {}

const log = (...a) => console.error(new Date().toISOString(), ...a);

// ---------------------------------------------------------------- state
let seq = 0;
let eventCount = 0;
let lastActivity = Date.now();
let lastSession = '';
const clients = new Set();
const sessions = new Map(); // id -> { agents: Map }

function sess(id) {
  let s = sessions.get(id);
  if (!s) {
    s = { agents: new Map() };
    s.agents.set('main', { id: 'main', type: 'main', label: 'main', parent: null });
    sessions.set(id, s);
    if (sessions.size > 50) sessions.delete(sessions.keys().next().value);
  }
  return s;
}

function actorOf(s, p) {
  const id = p.agent_id || 'main';
  let a = s.agents.get(id);
  if (!a) {
    a = { id, type: p.agent_type || 'agent', label: p.label || p.agent_type || id, parent: p.parent || 'main' };
    s.agents.set(id, a);
  }
  a.seen = Date.now();
  return a;
}
const pub = (a) => ({ id: a.id, type: a.type, label: a.label, parent: a.parent });

function emit(session, kind, agent, extra = {}) {
  const ev = { v: 1, seq: ++seq, ts: Date.now(), session, kind, agent: { ...agent }, ...extra };
  eventCount++; lastActivity = Date.now();
  broadcast(ev);
}

function broadcast(ev) {
  const data = `event: swarm\ndata: ${JSON.stringify(ev)}\n\n`;
  for (const res of clients) { try { res.write(data); } catch { clients.delete(res); } }
}

// ---------------------------------------------------------------- HTTP handlers
const health = () => ({ ok: true, version: VERSION, pid: process.pid, clients: clients.size, agents: [...sessions.values()].reduce((n, s) => n + s.agents.size - 1, 0), events: eventCount });
const STALE_MS = 30 * 60 * 1000;
function allAgents() {
  const out = [{ id: 'main', type: 'main', label: 'main', parent: null }];
  for (const s of sessions.values()) for (const a of s.agents.values()) if (a.id !== 'main' && Date.now() - (a.seen || 0) < STALE_MS) out.push(pub(a));
  return out;
}

const PUBLIC = { 'access-control-allow-origin': '*' };
const EXTRA_ORIGINS = new Set((process.env.KILO_SWARM_ORIGINS || '').split(',').map((o) => o.trim().replace(/\/+$/, '').toLowerCase()).filter(Boolean));
function localOrigin(origin) {
  if (EXTRA_ORIGINS.has(origin)) return true;
  try {
    const u = new URL(origin);
    if (u.protocol === 'file:') return true;
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h.endsWith('.localhost');
  } catch { return false; }
}
function corsFor(req) {
  const origin = String(req.headers.origin || '').toLowerCase();
  if (!origin) return {};
  if (!localOrigin(origin)) return null;
  return { 'access-control-allow-origin': origin, vary: 'Origin', 'access-control-allow-methods': 'GET, OPTIONS', 'access-control-allow-headers': 'cache-control, last-event-id' };
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > limit) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function handleApi(req, res) {
  const url = (req.url || '').split('?')[0];
  const cors = corsFor(req);
  if (!cors) { res.writeHead(403, { 'content-type': 'text/plain' }); return res.end('Kilo Swarm only serves local pages. Set KILO_SWARM_ORIGINS to allow another origin.'); }
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  if (req.method !== 'GET' && req.method !== 'POST') { res.writeHead(405, cors); return res.end(); }

  if (url === '/overlay.js' && req.method === 'GET') {
    fs.readFile(OVERLAY, (err, buf) => {
      if (err) { res.writeHead(404, PUBLIC); return res.end('overlay.js not found'); }
      res.writeHead(200, { ...PUBLIC, 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' });
      res.end(buf);
    });
    return;
  }

  if (url === '/health') {
    res.writeHead(200, { ...cors, 'content-type': 'application/json', 'cache-control': 'no-cache' });
    return res.end(JSON.stringify(health()));
  }

  if (url === '/stream') {
    res.writeHead(200, { ...cors, 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.write('retry: 1500\n\n');
    const hello = { v: 1, seq, ts: Date.now(), session: lastSession, kind: 'hello', agent: { id: 'main', type: 'main', label: 'main', parent: null }, agents: allAgents() };
    res.write(`event: swarm\ndata: ${JSON.stringify(hello)}\n\n`);
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }

  if (url === '/api/agent' && req.method === 'POST') {
    readBody(req).then(body => {
      try {
        const p = JSON.parse(body);
        const session = p.session_id || 'default';
        lastSession = session;
        const s = sess(session);
        const a = actorOf(s, p);
        emit(session, p.kind || 'agent.update', pub(a), { summary: p.summary });
        res.writeHead(200, { ...cors, 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      } catch (e) {
        res.writeHead(400, { ...cors, 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
    }).catch(() => { res.writeHead(413); res.end(); });
    return;
  }

  if (url === '/api/event' && req.method === 'POST') {
    readBody(req).then(body => {
      try {
        const p = JSON.parse(body);
        const session = p.session_id || 'default';
        lastSession = session;
        const s = sess(session);
        const a = actorOf(s, p);
        emit(session, p.kind, pub(a), p.extra || {});
        res.writeHead(200, { ...cors, 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      } catch (e) {
        res.writeHead(400, { ...cors, 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
    }).catch(() => { res.writeHead(413); res.end(); });
    return;
  }

  res.writeHead(404, cors); res.end();
}

setInterval(() => { for (const r of clients) { try { r.write(': ping\n\n'); } catch { clients.delete(r); } } }, 15000).unref?.();

// Exit on its own when nobody needs it
const IDLE_MS = Number(process.env.KILO_SWARM_IDLE_MIN || 120) * 60000;
setInterval(() => {
  if (clients.size) lastActivity = Date.now();
  if (!fs.existsSync(OVERLAY)) { log('overlay missing: exiting'); process.exit(0); }
  if (Date.now() - lastActivity > IDLE_MS) { log(`idle for ${IDLE_MS / 60000} min: exiting`); process.exit(0); }
}, 60000).unref?.();

for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => process.exit(0));
process.on('uncaughtException', (e) => { log('uncaught', e.stack || e.message); });

async function main() {
  const tcp = http.createServer(handleApi);
  await new Promise((resolve) => {
    tcp.once('error', async (e) => {
      if (e.code === 'EADDRINUSE') {
        log(`port ${PORT} is held by another program; set KILO_SWARM_PORT to a free port.`);
        process.exit(0);
      }
      log('tcp error', e.message); process.exit(1);
    });
    tcp.listen(PORT, '127.0.0.1', resolve);
  });
  log(`kilo-swarm conductor ${VERSION} pid ${process.pid} tcp 127.0.0.1:${PORT}`);
}
main().catch((e) => { log('fatal', e.stack || e.message); process.exit(1); });
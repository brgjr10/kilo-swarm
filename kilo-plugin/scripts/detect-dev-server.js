#!/usr/bin/env node
// detect-dev-server.js - Detect running dev server from package.json or common ports

import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_DIR = process.cwd();

const DEV_PORTS = [4200, 4321, 5173, 5174, 5175, 5176, 5177, 5178, 5179, 5180, 8000, 8888];
const SKIP_PORTS = new Set([7778, 7779, ...(process.env.KILO_SWARM_SKIP_PORTS || '').split(',').map(Number).filter(Boolean)]);

const MARKERS = [
  [/@vite\/client/, 'Vite', 100],
  [/_next\//, 'Next.js', 100],
  [/astro-dev-toolbar|\/@id\/astro|data-astro-cid/i, 'Astro', 100],
  [/webpack-dev-server|__webpack_hmr|sockjs-node/, 'webpack', 90],
  [/livereload|browser-sync/i, 'live-reload server', 50],
];

function checkPort(port, host) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host, timeout: 400 });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
    socket.once('timeout', () => { socket.destroy(); resolve(false); });
  });
}

async function probePort(port) {
  for (const host of ['127.0.0.1', 'localhost']) {
    const alive = await checkPort(port, host);
    if (!alive) continue;
    
    try {
      const res = await fetch(`http://${host}:${port}/`, {
        headers: { accept: 'text/html' },
        redirect: 'manual',
        signal: AbortSignal.timeout(5000)
      });
      const body = (await res.text()).slice(0, 300000);
      const html = /text\/html/i.test(res.headers.get('content-type') || '');
      const ok = res.status === 200 && html;
      const soft = (res.status >= 300 && res.status < 500) || (res.status === 200 && !html);
      
      if (ok || soft) {
        const marker = ok || html ? MARKERS.find(([re]) => re.test(body)) : null;
        const hdr = [...res.headers.keys()].join(' ');
        const marker2 = marker || (/x-powered-by/.test(hdr) && /next\.js/i.test(res.headers.get('x-powered-by') || '') ? [0, 'Next.js', 80] : null);
        
        return {
          port,
          host,
          url: `http://${host}:${port}`,
          kind: marker2 ? marker2[1] : 'static / other',
          score: (marker2 ? marker2[2] : 0) - (ok ? 0 : 20)
        };
      }
    } catch {
      // Try next host
    }
  }
  return null;
}

async function detectFromPackageJson() {
  const pkgPath = path.join(PROJECT_DIR, 'package.json');
  if (!fs.existsSync(pkgPath)) return null;
  
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    const scripts = pkg.scripts || {};
    
    // Check common dev script patterns
    const devScripts = ['dev', 'start', 'serve', 'preview'];
    for (const script of devScripts) {
      const cmd = scripts[script];
      if (cmd && typeof cmd === 'string') {
        // Try to extract port from command
        const portMatch = cmd.match(/(?:--port|-p)\s+(\d+)|:(\d+)/);
        if (portMatch) {
          const port = Number(portMatch[1] || portMatch[2]);
          if (!SKIP_PORTS.has(port)) {
            const result = await probePort(port);
            if (result) return result.url;
          }
        }
      }
    }
  } catch {
    // Ignore parse errors
  }
  return null;
}

async function main() {
  // First try package.json detection
  const pkgUrl = await detectFromPackageJson();
  if (pkgUrl) {
    console.log(pkgUrl);
    return;
  }
  
  // Fall back to port scanning
  const ports = DEV_PORTS.filter(p => !SKIP_PORTS.has(p));
  const found = (await Promise.all(ports.map(probePort))).filter(Boolean);
  
  if (!found.length) {
    process.exit(1);
  }
  
  found.forEach((f) => { f.rank = ports.indexOf(f.port); });
  found.sort((a, b) => b.score - a.score || a.rank - b.rank);
  
  console.log(found[0].url);
}

main().catch(() => process.exit(1));

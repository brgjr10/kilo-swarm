import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { existsSync } from 'node:fs';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

// Permissive CSP for development: allows iframe embedding, inline scripts/styles for overlays
const CSP_HEADER = [
  "default-src 'self' * data: blob:",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' * data: blob:",
  "style-src 'self' 'unsafe-inline' * data:",
  "img-src * data: blob:",
  "font-src * data:",
  "connect-src *",
  "frame-src *",
  "frame-ancestors *",
  "object-src 'none'",
  "base-uri *",
  "form-action *",
].join('; ');

async function serveFile(res, filePath) {
  try {
    const content = await readFile(filePath);
    const ext = extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Content-Security-Policy': CSP_HEADER,
    });
    res.end(content);
  } catch (e) {
    if (e.code === 'ENOENT') {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
    } else {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Internal server error');
    }
  }
}

export function createStaticServer(projectDir, port) {
  const server = createServer(async (req, res) => {
    try {
      let urlPath = new URL(req.url, `http://localhost:${port}`).pathname;
      if (urlPath === '/') urlPath = '/index.html';
      
      const filePath = resolve(projectDir, '.' + urlPath);
      
      if (!filePath.startsWith(resolve(projectDir))) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        return res.end('Forbidden');
      }
      
      if (urlPath === '/index.html' && !existsSync(filePath)) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><head><title>Kilo Swarm</title></head><body style="font-family:system-ui;padding:40px"><h2>No page to show yet</h2><p>This folder has no index.html. Start your dev server, then enter its folder or restart Kilo.</p></body>');
      } else if (existsSync(filePath)) {
        await serveFile(res, filePath);
      } else {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not found');
      }
    } catch (e) {
      console.error('[kilo-swarm] Request error:', e);
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Internal server error');
    }
  });

  server.on('error', (e) => console.error('[kilo-swarm] Server error:', e));

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const url = `http://127.0.0.1:${port}`;
      console.error(`[kilo-swarm] Static server started at ${url}`);
      resolve({ url, close: () => new Promise(r => server.close(r)) });
    });
  });
}

export async function startStaticServer(projectDir, startPort = 8080) {
  for (let port = startPort; port < startPort + 20; port++) {
    try {
      const result = await createStaticServer(projectDir, port);
      return result;
    } catch (e) {
      if (e.code === 'EADDRINUSE') continue;
      throw e;
    }
  }
  throw new Error(`Could not start static server on ports ${startPort}-${startPort + 19}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const projectDir = process.argv[2] || process.cwd();
  const port = parseInt(process.argv[3]) || 8080;
  const result = await startStaticServer(projectDir, port);
  console.error(`Serving ${projectDir} at ${result.url}`);
  process.on('SIGINT', () => process.exit(0));
  process.on('SIGTERM', () => process.exit(0));
  // Keep process alive
  setInterval(() => {}, 1000);
}

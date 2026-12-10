#!/usr/bin/env node

import { WebSocket } from 'ws';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const args = process.argv.slice(2);
const options = {};

for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg.startsWith('--')) {
    const key = arg.slice(2);
    const next = args[i + 1];
    if (next && !next.startsWith('--')) {
      options[key] = next;
      i++;
    } else {
      options[key] = true;
    }
  }
}

const { url, type, payload } = options;

if (!url || !type) {
  console.error('Usage: ws-client.mjs --url <WebSocket URL> --type <navigate|reload|close> [--payload <JSON>]');
  process.exit(1);
}

let message;
try {
  if (payload) {
    message = JSON.parse(payload);
  } else {
    switch (type) {
      case 'navigate':
        message = { type: 'navigate', url: '' };
        break;
      case 'reload':
        message = { type: 'reload' };
        break;
      case 'close':
        message = { type: 'close' };
        break;
      default:
        console.error(`Unknown type: ${type}`);
        process.exit(1);
    }
  }
} catch (e) {
  console.error('Invalid JSON payload:', e.message);
  process.exit(1);
}

const ws = new WebSocket(url);

const timeout = setTimeout(() => {
  ws.close();
  process.exit(1);
}, 3000);

ws.on('open', () => {
  ws.send(JSON.stringify(message));
});

ws.on('close', () => {
  clearTimeout(timeout);
  process.exit(0);
});

ws.on('error', () => {
  clearTimeout(timeout);
  process.exit(1);
});

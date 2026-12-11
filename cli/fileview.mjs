// Renders the files agents are working on (HTML, Markdown, code, images) and reloads them on change.
// Binds 127.0.0.1 only, and serves only the folders of files that an agent has opened.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const TYPES = { '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.pdf': 'application/pdf', '.woff2': 'font/woff2', '.woff': 'font/woff' };
const SECRET = /(^|\/)(\.env[^/]*|\.npmrc|\.netrc|id_(rsa|ed25519|ecdsa)[^/]*|[^/]*\.(pem|key|p12|pfx)|[^/]*(secret|credential|token)[^/]*\.(json|ya?ml|txt|toml)|\.ssh\/.*|\.git\/.*)$/i;
const MAX = 2 * 1024 * 1024;

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const enc = (f) => f.split('/').map(encodeURIComponent).join('/');
const mtime = (f) => { try { return String(fs.statSync(f).mtimeMs); } catch { return 'gone'; } };
const reloader = (f) => `<script>(function(){var m=${JSON.stringify(mtime(f))};setInterval(function(){fetch('/mtime?f=${encodeURIComponent(f)}').then(function(r){return r.text()}).then(function(n){if(n!==m&&n!=='gone')location.reload()}).catch(function(){})},700)})()</script>`;

const inline = (s) => esc(s)
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
  .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, a, u) => (/^(javascript|data):/i.test(u) ? m : `<img alt="${a}" src="${u}">`))
  .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, t, u) => (/^(javascript|data):/i.test(u) ? m : `<a href="${u}">${t}</a>`));

function markdown(src) {
  const lines = src.replace(/\r/g, '').split('\n');
  const out = [];
  let list = null;
  const endList = () => { if (list) out.push(`</${list}>`); list = null; };
  const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => inline(c.trim()));
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    let m;
    if (/^\s*```/.test(l)) {
      endList();
      const code = [];
      while (++i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i]);
      out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
    } else if ((m = l.match(/^(#{1,6})\s+(.*)/))) {
      endList(); out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`);
    } else if (l.includes('|') && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1] || '')) {
      endList();
      out.push(`<table><tr>${cells(l).map((c) => `<th>${c}</th>`).join('')}</tr>`);
      i++;
      while (lines[i + 1]?.includes('|')) out.push(`<tr>${cells(lines[++i]).map((c) => `<td>${c}</td>`).join('')}</tr>`);
      out.push('</table>');
    } else if ((m = l.match(/^\s*([-*+]|\d+\.)\s+(.*)/))) {
      const kind = /\d/.test(m[1]) ? 'ol' : 'ul';
      if (list !== kind) { endList(); out.push(`<${kind}>`); list = kind; }
      out.push(`<li>${inline(m[2])}</li>`);
    } else if (/^>\s?/.test(l)) {
      endList(); out.push(`<blockquote>${inline(l.replace(/^>\s?/, ''))}</blockquote>`);
    } else if (/^\s*(---|\*\*\*)\s*$/.test(l)) {
      endList(); out.push('<hr>');
    } else {
      endList(); if (l.trim()) out.push(`<p>${inline(l)}</p>`);
    }
  }
  endList();
  return out.join('\n');
}

const CSS = 'body{margin:0;background:#0f1017;color:#e8e6df;font:15px/1.6 system-ui,sans-serif}header{position:sticky;top:0;background:#191a24;padding:8px 20px;font:12px ui-monospace,monospace;color:#a9a4b8}main{padding:20px 32px 120px}a{color:#8fb4ff}img{max-width:100%}pre{background:#191a24;padding:12px;border-radius:6px;overflow:auto}code{font-family:ui-monospace,monospace}table{border-collapse:collapse}td,th{border:1px solid #34354a;padding:4px 10px}.src{padding:12px 0 120px;font:13px/1.55 ui-monospace,monospace}.src div{white-space:pre-wrap;word-break:break-word;padding-left:64px;text-indent:-56px}.src i{display:inline-block;width:40px;margin-right:16px;text-align:right;color:#5d5f78;font-style:normal;text-indent:0}.src .new{background:#16392b}';

export async function startFileView(startPort = 8200) {
  const roots = new Set();
  const seen = new Map(); // file -> { text, from, to }
  const allowed = (f) => {
    try {
      const real = fs.realpathSync(f);
      return !SECRET.test(real) && [...roots].some((r) => real.startsWith(r + path.sep)) && fs.statSync(real).isFile();
    } catch { return false; }
  };

  function changed(file, text) {
    const prev = seen.get(file);
    if (prev && prev.text === text) return prev;
    const next = { text, from: 0, to: 0 };
    if (prev) {
      const a = prev.text.split('\n'), b = text.split('\n');
      let s = 0; while (s < b.length && a[s] === b[s]) s++;
      let e = 0; while (e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
      next.from = s; next.to = b.length - e;
    }
    seen.set(file, next);
    return next;
  }

  function page(file) {
    const ext = path.extname(file).toLowerCase();
    let body;
    if (/^\.(png|jpe?g|gif|webp|svg)$/.test(ext)) body = `<main><img src="/raw${enc(file)}?v=${mtime(file)}"></main>`;
    else {
      const buf = fs.statSync(file).size > MAX ? null : fs.readFileSync(file);
      if (!buf || buf.subarray(0, 8000).includes(0)) body = '<main><p>This file is binary or too large to show.</p></main>';
      else if (ext === '.md' || ext === '.markdown') body = `<main>${markdown(buf.toString())}</main>`;
      else {
        const { from, to } = changed(file, buf.toString());
        body = `<div class="src">${buf.toString().split('\n').map((l, i) => `<div${i >= from && i < to ? ' class="new"' : ''}><i>${i + 1}</i>${esc(l)}</div>`).join('')}</div><script>var n=document.querySelector('.new');if(n)n.scrollIntoView({block:'center'})</script>`;
      }
    }
    return `<!doctype html><html><head><meta charset="utf-8"><base href="/raw${enc(path.dirname(file))}/"><title>${esc(path.basename(file))}</title><style>${CSS}</style></head><body><header>${esc(file)}</header>${body}${reloader(file)}</body></html>`;
  }

  const server = http.createServer((req, res) => {
    const send = (code, type, body) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
    try {
      if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || '')) return send(403, 'text/plain', 'forbidden');
      const u = new URL(req.url, 'http://x');
      if (u.pathname === '/mtime') { const f = u.searchParams.get('f') || ''; return send(200, 'text/plain', allowed(f) ? mtime(f) : 'gone'); }
      const m = u.pathname.match(/^\/(view|raw)(\/.*)$/);
      const file = m && decodeURIComponent(m[2]);
      if (!m || !allowed(file)) return send(404, 'text/plain', 'Not found');
      if (m[1] === 'view') return send(200, 'text/html; charset=utf-8', page(file));
      const ext = path.extname(file).toLowerCase();
      if (ext === '.html' || ext === '.htm') return send(200, 'text/html; charset=utf-8', fs.readFileSync(file, 'utf8') + reloader(file));
      return send(200, TYPES[ext] || 'text/plain; charset=utf-8', fs.readFileSync(file));
    } catch (e) { send(500, 'text/plain', e.message); }
  });

  let port = startPort;
  for (;; port++) {
    try {
      await new Promise((ok, fail) => { server.once('error', fail); server.listen(port, '127.0.0.1', () => { server.off('error', fail); ok(); }); });
      break;
    } catch (e) { if (e.code !== 'EADDRINUSE' || port > startPort + 20) throw e; }
  }

  return {
    // Returns the URL that shows this file, or null when it should not be shown.
    urlFor(file) {
      let real;
      try { real = fs.realpathSync(file); if (!fs.statSync(real).isFile()) return null; } catch { return null; }
      if (SECRET.test(real)) return null;
      roots.add(path.dirname(real));
      const kind = /\.html?$/i.test(real) ? 'raw' : 'view';
      return `http://127.0.0.1:${port}/${kind}${enc(real)}`;
    },
    close: () => new Promise((r) => { server.close(r); server.closeAllConnections?.(); }),
  };
}

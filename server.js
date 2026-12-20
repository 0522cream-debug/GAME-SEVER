const http = require('http'), fs = require('fs'), path = require('path');
const PORT = process.env.PORT || 3000;
const FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const MAXBODY = 1024 * 1024;
let db = {}, seq = Date.now(), dirty = false;
try { db = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) { db = {}; }

function prune(v) {
  if (v === null || v === undefined) return undefined;
  if (Array.isArray(v)) { const o = {}; v.forEach((x, i) => { const p = prune(x); if (p !== undefined) o[i] = p; }); return Object.keys(o).length ? o : undefined; }
  if (typeof v === 'object') { const o = {}; for (const k in v) { const p = prune(v[k]); if (p !== undefined) o[k] = p; } return Object.keys(o).length ? o : undefined; }
  return v;
}
function restore(v) {
  if (v && typeof v === 'object') {
    const ks = Object.keys(v), o = {}; ks.forEach(k => o[k] = restore(v[k]));
    const nums = ks.map(Number).sort((a, b) => a - b);
    if (ks.length && ks.every(k => /^\d+$/.test(k)) && nums.every((n, i) => n === i)) return nums.map(i => o[i]);
    return o;
  }
  return v;
}
const bad = s => s === '__proto__' || s === 'constructor' || s === 'prototype';
function walk(p, create) { let n = db; for (const s of p) { if (n[s] === undefined || typeof n[s] !== 'object') { if (!create) return undefined; n[s] = {}; } n = n[s]; } return n; }
function cleanup(p) { for (let i = p.length; i > 0; i--) { const par = walk(p.slice(0, i - 1), false), k = p[i - 1]; if (par && par[k] && typeof par[k] === 'object' && !Object.keys(par[k]).length) delete par[k]; else break; } }
function save() { if (!dirty) return; dirty = false; const t = FILE + '.tmp'; fs.writeFile(t, JSON.stringify(db), e => { if (e) { dirty = true; console.error('save', e.message); return; } fs.rename(t, FILE, () => {}); }); }
setInterval(save, 2000);
['SIGTERM', 'SIGINT'].forEach(s => process.on(s, () => { try { fs.writeFileSync(FILE, JSON.stringify(db)); } catch (e) {} process.exit(0); }));

http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,PUT,POST,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/' || u.pathname === '/health') { res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.end('arena server ok'); return; }
  const p = decodeURIComponent(u.pathname).replace(/^\/|\.json$/g, '').split('/').filter(Boolean);
  if (p.some(bad)) { res.writeHead(400); res.end('bad path'); return; }
  let body = '', size = 0, dead = false;
  req.on('data', c => { size += c.length; if (size > MAXBODY) { dead = true; res.writeHead(413); res.end('too large'); req.destroy(); } else body += c; });
  req.on('end', () => {
    if (dead) return;
    res.setHeader('Content-Type', 'application/json');
    try {
      if (req.method === 'GET') { let n = db; for (const s of p) n = n && typeof n === 'object' ? n[s] : undefined; res.end(JSON.stringify(n === undefined ? null : restore(n))); return; }
      if (!p.length) { res.writeHead(400); res.end('{"error":"path required"}'); return; }
      if (req.method === 'DELETE') { const par = walk(p.slice(0, -1), false); if (par) { delete par[p[p.length - 1]]; cleanup(p.slice(0, -1)); dirty = true; } res.end('null'); return; }
      const val = prune(JSON.parse(body || 'null'));
      if (req.method === 'PUT') {
        const par = walk(p.slice(0, -1), true), k = p[p.length - 1];
        if (val === undefined) { delete par[k]; cleanup(p.slice(0, -1)); } else par[k] = val;
        dirty = true; res.end(JSON.stringify(val === undefined ? null : val)); return;
      }
      if (req.method === 'POST') { const par = walk(p, true); const id = '-N' + (++seq).toString(36); par[id] = val === undefined ? {} : val; dirty = true; res.end(JSON.stringify({ name: id })); return; }
      if (req.method === 'PATCH') { const par = walk(p, true); if (val) for (const k in val) { if (!bad(k)) par[k] = val[k]; } dirty = true; res.end(JSON.stringify(val || {})); return; }
      res.writeHead(405); res.end('{}');
    } catch (e) { res.writeHead(400); res.end(JSON.stringify({ error: 'bad request' })); }
  });
}).listen(PORT, () => console.log('arena server on ' + PORT));

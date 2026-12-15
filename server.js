// 念园 server — zero dependencies (Node >= 22.13, built-in node:sqlite).
// Serves the same page as the claude.ai version, plus a small shim that gives it
// the runtime it expects (window.claude.use('db' | 'user' | 'room')) over HTTP + SSE.
// No accounts: each browser keeps a random id + secret key in localStorage.
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'nianyuan.db');
const PAGE_PATH = path.join(__dirname, 'claude-ai', 'nianyuan.html');
const SHIM_PATH = path.join(__dirname, 'public', 'claude-shim.js');

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec(`PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS docs (col TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (col, id));
CREATE INDEX IF NOT EXISTS docs_col_created ON docs (col, created_at);
CREATE TABLE IF NOT EXISTS users (uid TEXT PRIMARY KEY, key_hash TEXT NOT NULL, created_at INTEGER NOT NULL);`);

const q = {
  get: db.prepare('SELECT data FROM docs WHERE col = ? AND id = ?'),
  put: db.prepare('INSERT INTO docs (col, id, data, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (col, id) DO UPDATE SET data = excluded.data'),
  del: db.prepare('DELETE FROM docs WHERE col = ? AND id = ?'),
  recent: db.prepare('SELECT id, data FROM docs WHERE col = ? ORDER BY created_at DESC LIMIT ?'),
  user: db.prepare('SELECT key_hash FROM users WHERE uid = ?'),
  addUser: db.prepare('INSERT INTO users (uid, key_hash, created_at) VALUES (?, ?, ?)'),
};

// How many of each collection the page loads (matches its own queries).
const LIMITS = { gardens: 500, memorials: 1000, tributes: 1000, lanterns: 200 };
const KINDS = new Set(['flower', 'candle', 'incense', 'sweep', 'message']);
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const UID_RE = /^u_[A-Za-z0-9]{16,40}$/;

const getDoc = (col, id) => { const r = q.get.get(col, id); return r ? JSON.parse(r.data) : null; };
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const ip = req => String(req.headers['fly-client-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

// ---------- rate limiting ----------
const buckets = new Map();
function limited(key, max, windowMs) {
  const now = Date.now(); let b = buckets.get(key);
  if (!b || now - b.t > windowMs) { b = { t: now, n: 0 }; buckets.set(key, b); }
  return ++b.n > max;
}
setInterval(() => { const now = Date.now(); for (const [k, b] of buckets) if (now - b.t > 3600e3) buckets.delete(k); }, 600e3).unref();

// ---------- identity ----------
function auth(req) {
  const uid = String(req.headers['x-uid'] || ''), key = String(req.headers['x-key'] || '');
  if (!UID_RE.test(uid) || key.length < 20 || key.length > 100) return null;
  const row = q.user.get(uid);
  if (row) return crypto.timingSafeEqual(Buffer.from(row.key_hash), Buffer.from(sha(key))) ? uid : null;
  if (limited('newuser:' + ip(req), 30, 3600e3)) return null;
  q.addUser.run(uid, sha(key), Date.now());
  return uid;
}

// ---------- validation ----------
const str = (v, max) => (v == null ? '' : String(v)).slice(0, max);
function clean(col, d) {
  const pick = fields => { const o = {}; for (const [k, n] of fields) if (k in d) o[k] = str(d[k], n); return o; };
  switch (col) {
    case 'gardens': {
      const o = pick([['name', 40], ['motto', 80]]);
      if ('decor' in d) o.decor = (Array.isArray(d.decor) ? d.decor : []).slice(0, 60)
        .map(x => ({ t: str(x && x.t, 20), x: Math.round(Number(x && x.x) || 0) }));
      return o;
    }
    case 'memorials': return pick([['name', 40], ['born', 20], ['died', 20], ['epitaph', 120], ['place', 80], ['story', 2000], ['from', 40], ['gardenId', 40]]);
    case 'tributes': return pick([['memorialId', 40], ['gardenId', 40], ['kind', 10], ['text', 300], ['from', 20]]);
    case 'lanterns': return pick([['text', 40], ['from', 20]]);
  }
  return {};
}
const ownsGarden = (uid, gid) => { const g = gid && getDoc('gardens', gid); return !!g && g.createdBy === uid; };

// Returns an error code, or null when the write is allowed; fills out.doc with what to store.
function check(uid, op, col, id, data, out) {
  const cur = getDoc(col, id);
  if (op === 'delete') {
    if (!cur) return null;
    if (col === 'gardens') return cur.createdBy === uid ? null : 'not_granted';
    if (col === 'memorials') return cur.createdBy === uid || ownsGarden(uid, cur.gardenId) ? null : 'not_granted';
    if (col === 'tributes') return cur.by === uid || ownsGarden(uid, cur.gardenId) ? null : 'not_granted';
    if (col === 'lanterns') return cur.by === uid ? null : 'not_granted';
  }
  const d = clean(col, data && typeof data === 'object' ? data : {});
  if (op === 'set') {
    if (cur) return 'not_granted'; // documents are created once, then updated
    const now = Date.now();
    if (col === 'gardens') { if (!d.name) return 'invalid_argument'; out.doc = Object.assign({ motto: '', decor: [] }, d, { createdBy: uid, createdAt: now }); }
    if (col === 'memorials') {
      if (!d.name) return 'invalid_argument';
      if (!ownsGarden(uid, d.gardenId)) return 'not_granted';
      out.doc = Object.assign(d, { createdBy: uid, createdAt: now });
    }
    if (col === 'tributes') {
      if (!KINDS.has(d.kind)) return 'invalid_argument';
      const m = getDoc('memorials', d.memorialId); if (!m) return 'invalid_argument';
      if (d.kind === 'message' && !d.text) return 'invalid_argument';
      out.doc = Object.assign(d, { gardenId: m.gardenId, by: uid, createdAt: now });
    }
    if (col === 'lanterns') { if (!d.text) return 'invalid_argument'; out.doc = Object.assign(d, { by: uid, createdAt: now }); }
    return null;
  }
  if (op === 'update') {
    if (!cur) return 'not_found';
    if (col === 'gardens') {
      if (cur.createdBy !== uid) return 'not_granted';
      if ('name' in d && !d.name) return 'invalid_argument';
      out.doc = Object.assign(cur, d); return null;
    }
    if (col === 'memorials') {
      if (cur.createdBy !== uid) return 'not_granted';
      if ('gardenId' in d && d.gardenId !== cur.gardenId && !ownsGarden(uid, d.gardenId)) return 'not_granted';
      if ('name' in d && !d.name) return 'invalid_argument';
      out.doc = Object.assign(cur, d); return null;
    }
    if (col === 'tributes') { // only moving a tribute to another garden of yours
      if (!(cur.by === uid || ownsGarden(uid, cur.gardenId))) return 'not_granted';
      if (!ownsGarden(uid, d.gardenId)) return 'not_granted';
      out.doc = Object.assign(cur, { gardenId: d.gardenId }); return null;
    }
    return 'not_granted';
  }
  return 'invalid_argument';
}

// ---------- live connections (SSE) ----------
const conns = new Map(); // cid -> { res, uid, rooms: Map(room -> presence or null) }
function send(c, ev, data) { try { c.res.write(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`); } catch (e) {} }
function broadcast(ev, data) { for (const c of conns.values()) send(c, ev, data); }

function peersOf(room) {
  const peers = [];
  for (const [cid, c] of conns) { const p = c.rooms.get(room); if (p != null) peers.push({ cid, by: c.uid, presence: p }); }
  return peers;
}
const roomTimers = new Map();
function pushRoom(room) { // throttled to ~4 updates/s per room
  if (roomTimers.has(room)) return;
  roomTimers.set(room, setTimeout(() => {
    roomTimers.delete(room); const peers = peersOf(room);
    for (const c of conns.values()) if (c.rooms.has(room)) send(c, 'peers', { room, peers });
  }, 250));
}

function stream(req, res, url) {
  if (conns.size > 5000) { res.writeHead(503); return res.end(); }
  const uid = String(url.searchParams.get('uid') || '');
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  const cid = crypto.randomBytes(9).toString('base64url');
  const c = { res, uid: UID_RE.test(uid) ? uid : '', rooms: new Map([['lobby', null]]) };
  conns.set(cid, c);
  const snap = {};
  for (const col of Object.keys(LIMITS)) snap[col] = q.recent.all(col, LIMITS[col]).map(r => Object.assign(JSON.parse(r.data), { id: r.id }));
  send(c, 'hello', { cid, snap });
  send(c, 'peers', { room: 'lobby', peers: peersOf('lobby') });
  const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch (e) {} }, 25e3);
  req.on('close', () => { clearInterval(ping); conns.delete(cid); for (const room of c.rooms.keys()) pushRoom(room); });
}

// ---------- HTTP ----------
function body(req, max = 16384) {
  return new Promise((ok, no) => {
    let n = 0; const chunks = [];
    req.on('data', ch => { n += ch.length; if (n > max) { no(new Error('too big')); req.destroy(); } else chunks.push(ch); });
    req.on('end', () => { try { ok(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (e) { no(e); } });
    req.on('error', no);
  });
}
const json = (res, status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };

async function api(req, res, url) {
  if (url.pathname === '/api/stream' && req.method === 'GET') return stream(req, res, url);
  if (req.method !== 'POST') return json(res, 405, { code: 'invalid_argument' });
  const uid = auth(req);
  if (!uid) return json(res, 403, { code: 'not_granted' });
  let b; try { b = await body(req); } catch (e) { return json(res, 400, { code: 'invalid_argument' }); }
  if (!b || typeof b !== 'object') return json(res, 400, { code: 'invalid_argument' });

  if (url.pathname === '/api/write') {
    if (limited('w:' + uid, 40, 60e3) || limited('wip:' + ip(req), 120, 60e3)) return json(res, 429, { code: 'resource_exhausted' });
    const { op, col, id } = b;
    if (!(col in LIMITS) || !ID_RE.test(String(id || '')) || !['set', 'update', 'delete'].includes(op)) return json(res, 400, { code: 'invalid_argument' });
    const out = {}; const err = check(uid, op, col, id, b.data, out);
    if (err) return json(res, err === 'not_found' ? 404 : err === 'invalid_argument' ? 400 : 403, { code: err });
    if (op === 'delete') { q.del.run(col, id); broadcast('change', { col, id, data: null }); }
    else {
      const text = JSON.stringify(out.doc); if (text.length > 12000) return json(res, 400, { code: 'invalid_argument' });
      q.put.run(col, id, text, out.doc.createdAt || Date.now()); broadcast('change', { col, id, data: out.doc });
    }
    return json(res, 200, { ok: true });
  }

  if (url.pathname === '/api/room') {
    if (limited('p:' + uid, 900, 60e3)) return json(res, 429, { code: 'resource_exhausted' });
    const c = conns.get(String(b.cid || '')); const room = String(b.room || '');
    if (!c || c.uid !== uid || !/^(lobby|g-[A-Za-z0-9_-]{1,40})$/.test(room)) return json(res, 400, { code: 'invalid_argument' });
    if (b.action === 'leave') { if (room === 'lobby') c.rooms.set(room, null); else c.rooms.delete(room); }
    else if (b.action === 'join') { if (!c.rooms.has(room)) c.rooms.set(room, null); send(c, 'peers', { room, peers: peersOf(room) }); }
    else if (b.action === 'presence') {
      const s = JSON.stringify(b.presence == null ? null : b.presence);
      if (s.length > 600) return json(res, 400, { code: 'invalid_argument' });
      c.rooms.set(room, JSON.parse(s));
    } else return json(res, 400, { code: 'invalid_argument' });
    pushRoom(room);
    return json(res, 200, { ok: true });
  }
  return json(res, 404, { code: 'not_found' });
}

function page() {
  const html = fs.readFileSync(PAGE_PATH, 'utf8');
  return '<!doctype html>\n<html lang="zh">\n<head>\n<meta charset="utf-8">\n'
    + '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n'
    + '<meta name="description" content="念园：一条思念河，两岸都是想念的人。为逝去的亲人立一块碑，常回来看看。">\n'
    + '<meta name="theme-color" content="#0b1018">\n'
    + '<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 32 32%22%3E%3Crect width=%2232%22 height=%2232%22 rx=%226%22 fill=%22%230b1018%22/%3E%3Ccircle cx=%2216%22 cy=%2216%22 r=%227%22 fill=%22%23f2b35b%22/%3E%3C/svg%3E">\n'
    + '<script src="/claude-shim.js"></script>\n'
    + html.replace(/\s*$/, '') + '\n</html>\n';
}
const pageCache = { at: 0, html: '' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (url.pathname === '/claude-shim.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(fs.readFileSync(SHIM_PATH));
    }
    if (url.pathname === '/healthz') { res.writeHead(200); return res.end('ok'); }
    if (url.pathname === '/' || url.pathname === '/index.html') {
      if (Date.now() - pageCache.at > 5000) { pageCache.html = page(); pageCache.at = Date.now(); }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' });
      return res.end(pageCache.html);
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not found');
  } catch (e) {
    console.error(e); if (!res.headersSent) json(res, 500, { code: 'internal' }); else res.end();
  }
});
server.listen(PORT, HOST, () => console.log(`念园 listening on http://${HOST}:${PORT}`));

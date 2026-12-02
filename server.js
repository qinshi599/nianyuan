// 念园 server: a tiny zero-dependency Node.js app (Node 22.13+).
// Serves the static site from ./public and a JSON API backed by SQLite.
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT) || 3000;
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'nianyuan.db');
const PUBLIC = path.join(__dirname, 'public');

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS memorials (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    born TEXT, died TEXT, epitaph TEXT, place TEXT, story TEXT, from_name TEXT,
    edit_key_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS tributes (
    id TEXT PRIMARY KEY,
    memorial_id TEXT NOT NULL REFERENCES memorials(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('flower','candle','incense','message')),
    text TEXT, from_name TEXT,
    edit_key_hash TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS tributes_by_memorial ON tributes(memorial_id, created_at);
`);
db.exec('PRAGMA foreign_keys = ON');

const newId = () => Date.now().toString(36) + crypto.randomBytes(4).toString('hex');
const newKey = () => crypto.randomBytes(18).toString('base64url');
const hash = (k) => crypto.createHash('sha256').update(String(k)).digest('hex');
const clip = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

// Simple per-IP rate limit for writes: 30 writes per minute.
const hits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < 60000);
  arr.push(now);
  hits.set(ip, arr);
  return arr.length > 30;
}

const DAY = 86400000, HOUR = 3600000;
function tally(memorialId) {
  const now = Date.now();
  const q = (sql, ...a) => db.prepare(sql).get(...a).n;
  return {
    flowers: q("SELECT COUNT(*) n FROM tributes WHERE memorial_id=? AND kind='flower'", memorialId),
    candles: q("SELECT COUNT(*) n FROM tributes WHERE memorial_id=? AND kind='candle'", memorialId),
    candlesLit: q("SELECT COUNT(*) n FROM tributes WHERE memorial_id=? AND kind='candle' AND created_at>?", memorialId, now - DAY),
    incenseLit: q("SELECT COUNT(*) n FROM tributes WHERE memorial_id=? AND kind='incense' AND created_at>?", memorialId, now - HOUR),
    messages: q("SELECT COUNT(*) n FROM tributes WHERE memorial_id=? AND kind='message'", memorialId),
  };
}
const publicMemorial = (m) => ({
  id: m.id, name: m.name, born: m.born, died: m.died, epitaph: m.epitaph,
  place: m.place, story: m.story, from: m.from_name, createdAt: m.created_at, tally: tally(m.id),
});

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 64 * 1024) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

async function api(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api','memorials',id?,'tributes'?,tid?]
  const method = req.method;
  const ip = req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress;
  if (method !== 'GET' && rateLimited(ip)) return send(res, 429, { error: '操作太频繁了，稍等一会儿再试' });

  if (parts[1] !== 'memorials') return send(res, 404, { error: 'not found' });
  const id = parts[2];

  // GET /api/memorials?q=
  if (!id && method === 'GET') {
    const q = clip(url.searchParams.get('q') || '', 60);
    const rows = q
      ? db.prepare("SELECT * FROM memorials WHERE name LIKE ?1 OR epitaph LIKE ?1 OR place LIKE ?1 OR story LIKE ?1 ORDER BY created_at DESC LIMIT 500").all('%' + q + '%')
      : db.prepare('SELECT * FROM memorials ORDER BY created_at DESC LIMIT 500').all();
    return send(res, 200, rows.map(publicMemorial));
  }
  // POST /api/memorials
  if (!id && method === 'POST') {
    const b = await readJson(req);
    const name = clip(b.name, 30);
    if (!name) return send(res, 400, { error: '请写下TA的名字' });
    const m = { id: newId(), key: newKey() };
    db.prepare(`INSERT INTO memorials (id,name,born,died,epitaph,place,story,from_name,edit_key_hash,created_at)
                VALUES (?,?,?,?,?,?,?,?,?,?)`).run(
      m.id, name, clip(b.born, 12), clip(b.died, 12), clip(b.epitaph, 60), clip(b.place, 60),
      clip(b.story, 4000), clip(b.from, 40), hash(m.key), Date.now());
    return send(res, 201, { id: m.id, editKey: m.key });
  }

  const memorial = id && db.prepare('SELECT * FROM memorials WHERE id=?').get(id);
  if (!memorial) return send(res, 404, { error: '没有找到这座纪念碑' });

  // GET /api/memorials/:id  (with tributes)
  if (parts.length === 3 && method === 'GET') {
    const msgs = db.prepare("SELECT id,text,from_name,created_at FROM tributes WHERE memorial_id=? AND kind='message' ORDER BY created_at DESC LIMIT 500").all(id);
    return send(res, 200, { ...publicMemorial(memorial), messages: msgs.map((t) => ({ id: t.id, text: t.text, from: t.from_name, createdAt: t.created_at })) });
  }
  // DELETE /api/memorials/:id   header X-Edit-Key
  if (parts.length === 3 && method === 'DELETE') {
    if (hash(req.headers['x-edit-key'] || '') !== memorial.edit_key_hash) return send(res, 403, { error: '只有立碑人可以移除这座纪念碑' });
    db.prepare('DELETE FROM tributes WHERE memorial_id=?').run(id);
    db.prepare('DELETE FROM memorials WHERE id=?').run(id);
    return send(res, 200, { ok: true });
  }
  // POST /api/memorials/:id/tributes
  if (parts[3] === 'tributes' && parts.length === 4 && method === 'POST') {
    const b = await readJson(req);
    const kind = b.kind;
    if (!['flower', 'candle', 'incense', 'message'].includes(kind)) return send(res, 400, { error: 'unknown kind' });
    const text = kind === 'message' ? clip(b.text, 1000) : null;
    if (kind === 'message' && !text) return send(res, 400, { error: '请写下想说的话' });
    const t = { id: newId(), key: newKey() };
    db.prepare('INSERT INTO tributes (id,memorial_id,kind,text,from_name,edit_key_hash,created_at) VALUES (?,?,?,?,?,?,?)')
      .run(t.id, id, kind, text, kind === 'message' ? clip(b.from, 40) : null, hash(t.key), Date.now());
    return send(res, 201, { id: t.id, editKey: t.key, tally: tally(id) });
  }
  // DELETE /api/memorials/:id/tributes/:tid   (the message author, or the memorial's creator)
  if (parts[3] === 'tributes' && parts.length === 5 && method === 'DELETE') {
    const t = db.prepare('SELECT * FROM tributes WHERE id=? AND memorial_id=?').get(parts[4], id);
    if (!t) return send(res, 404, { error: 'not found' });
    const k = hash(req.headers['x-edit-key'] || '');
    if (k !== t.edit_key_hash && k !== memorial.edit_key_hash) return send(res, 403, { error: '只有留言人或立碑人可以删除' });
    db.prepare('DELETE FROM tributes WHERE id=?').run(t.id);
    return send(res, 200, { ok: true });
  }
  return send(res, 405, { error: 'method not allowed' });
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
function serveStatic(req, res, url) {
  let p = path.normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
  if (!p) p = 'index.html';
  const file = path.join(PUBLIC, p);
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) {
      // single-page app: fall back to index.html
      return fs.readFile(path.join(PUBLIC, 'index.html'), (e2, idx) => {
        if (e2) { res.writeHead(404); return res.end('not found'); }
        res.writeHead(200, { 'Content-Type': TYPES['.html'] }); res.end(idx);
      });
    }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(buf);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    serveStatic(req, res, url);
  } catch (e) {
    console.error(e);
    send(res, 400, { error: '请求无法处理' });
  }
});
server.listen(PORT, () => console.log(`念园 running at http://localhost:${PORT}`));
module.exports = server;

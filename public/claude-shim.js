// Gives the 念园 page the runtime it expects on claude.ai — window.claude.use('db' | 'user' | 'room') —
// backed by this site's own server. No accounts: a random id + secret key per browser.
(function () {
  'use strict';
  function store(k, make) {
    var v = null; try { v = localStorage.getItem(k); } catch (e) {}
    if (!v) { v = make(); try { localStorage.setItem(k, v); } catch (e) {} }
    return v;
  }
  function rnd(n) { var a = new Uint8Array(n); crypto.getRandomValues(a); var s = ''; for (var i = 0; i < n; i++) s += 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'[a[i] % 62]; return s; }
  var UID = store('ny-uid', function () { return 'u_' + rnd(22); });
  var KEY = store('ny-key', function () { return rnd(40); });

  var data = { gardens: new Map(), memorials: new Map(), tributes: new Map(), lanterns: new Map() };
  var synced = false, cid = null;
  var queries = [];             // { col, field, dir, limit, cb }
  var rooms = {};               // room -> { presence, listeners: Set, joined }
  var lastPeers = {};

  function err(code) { var e = new Error(code); e.code = code; return e; }
  function post(path, body) {
    return fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Uid': UID, 'X-Key': KEY }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw err(j.code || 'unavailable'); return j; }); },
        function () { throw err('unavailable'); });
  }

  // ---------- db ----------
  function run(qr) {
    var arr = Array.from(data[qr.col].entries()).map(function (e) { return { id: e[0], d: e[1] }; });
    if (qr.field) arr.sort(function (a, b) { var x = a.d[qr.field], y = b.d[qr.field]; var c = x < y ? -1 : x > y ? 1 : 0; return qr.dir === 'desc' ? -c : c; });
    if (qr.limit) arr = arr.slice(0, qr.limit);
    var docs = arr.map(function (x) { return { id: x.id, data: function () { return JSON.parse(JSON.stringify(x.d)); } }; });
    try { qr.cb({ docs: docs, metadata: { fromCache: !synced } }); } catch (e) { console.error(e); }
  }
  function notify(col) { queries.forEach(function (qr) { if (!col || qr.col === col) run(qr); }); }
  function query(col, field, dir, limit) {
    return {
      orderBy: function (f, d) { return query(col, f, d || 'asc', limit); },
      limit: function (n) { return query(col, field, dir, n); },
      onSnapshot: function (cb) {
        var qr = { col: col, field: field, dir: dir, limit: limit, cb: cb }; queries.push(qr);
        if (synced) run(qr);
        return function () { queries = queries.filter(function (x) { return x !== qr; }); };
      }
    };
  }
  function docRef(p) {
    var parts = String(p).split('/'), col = parts[0], id = parts[1];
    function write(op, d) {
      if (!(col in data)) return Promise.reject(err('invalid_argument'));
      return post('/api/write', { op: op, col: col, id: id, data: d });
    }
    return {
      set: function (d) { return write('set', d); },
      update: function (d) { return write('update', d); },
      delete: function () { return write('delete'); }
    };
  }
  var dbApi = { collection: function (c) { return query(c, null, 'asc', 0); }, doc: docRef };

  // ---------- user ----------
  var userApi = {
    id: function () { return Promise.resolve(UID); },
    isOwner: function () { return Promise.resolve(false); },
    can: function () { return Promise.resolve(true); },
    profiles: function () { return Promise.resolve({}); }
  };

  // ---------- room ----------
  function emitPeers(room) {
    var r = rooms[room]; if (!r) return;
    var peers = (lastPeers[room] || []).map(function (p) { return { by: p.by, presence: p.presence, isMe: p.by === UID, sameTab: p.cid === cid }; });
    r.listeners.forEach(function (fn) { try { fn({ peers: peers }); } catch (e) { console.error(e); } });
  }
  function roomCall(room, action, presence) {
    if (!cid) return Promise.resolve();
    return post('/api/room', { cid: cid, room: room, action: action, presence: presence });
  }
  function handle(room) {
    rooms[room] = rooms[room] || { presence: null, listeners: new Set(), joined: true };
    var r = rooms[room];
    return {
      presence: function (p) { r.presence = p; return roomCall(room, 'presence', p).catch(function () {}); },
      onPeers: function (fn) { r.listeners.add(fn); if (lastPeers[room]) emitPeers(room); return function () { r.listeners.delete(fn); }; },
      leave: function () { r.joined = false; r.listeners.clear(); delete rooms[room]; delete lastPeers[room]; return roomCall(room, 'leave').catch(function () {}); }
    };
  }
  var lobby = handle('lobby');
  var roomApi = {
    presence: lobby.presence, onPeers: lobby.onPeers,
    join: function (name) { var h = handle(name); return roomCall(name, 'join').catch(function () {}).then(function () { return h; }); }
  };

  // ---------- live stream ----------
  function connect() {
    var es = new EventSource('/api/stream?uid=' + encodeURIComponent(UID));
    es.addEventListener('hello', function (ev) {
      var m = JSON.parse(ev.data); cid = m.cid;
      Object.keys(data).forEach(function (col) { data[col] = new Map((m.snap[col] || []).map(function (d) { var id = d.id; delete d.id; return [id, d]; })); });
      synced = true; notify();
      Object.keys(rooms).forEach(function (room) {   // re-establish rooms after a reconnect
        var r = rooms[room];
        (room === 'lobby' ? Promise.resolve() : roomCall(room, 'join')).then(function () { if (r.presence != null) roomCall(room, 'presence', r.presence); }).catch(function () {});
      });
    });
    es.addEventListener('change', function (ev) {
      var m = JSON.parse(ev.data); if (!data[m.col]) return;
      if (m.data) data[m.col].set(m.id, m.data); else data[m.col].delete(m.id);
      notify(m.col);
    });
    es.addEventListener('peers', function (ev) { var m = JSON.parse(ev.data); lastPeers[m.room] = m.peers; emitPeers(m.room); });
  }
  connect();

  var apis = { db: dbApi, user: userApi, room: roomApi };
  window.claude = { use: function (name) { return Promise.resolve(apis[name] || null); } };
})();

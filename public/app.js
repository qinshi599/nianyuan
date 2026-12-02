/* 念园 — a side-scrolling night garden.
 * Walk with ← → (or the on-screen pad / tap the ground), stand by a stone and press E to pay respects.
 * Offerings left by anyone stay in front of the stone for everyone to see. */
(function () {
'use strict';

/* ================= data ================= */
const S = {
  memorials: [], loaded: false, error: false,
  open: null,            // memorial id whose panel is open
  detail: null,          // fetched detail for open memorial
  confirmDel: null,
  cooldown: {},
};
async function api(method, url, body, editKey) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (editKey) headers['X-Edit-Key'] = editKey;
  const r = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || '没有保存成功，请稍后再试');
  return data;
}
function keys() { try { return JSON.parse(localStorage.getItem('nianyuan-keys') || '{}'); } catch (e) { return {}; } }
function saveKey(id, k) { try { const a = keys(); a[id] = k; localStorage.setItem('nianyuan-keys', JSON.stringify(a)); } catch (e) {} }
function lsGet(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

async function loadList() {
  try {
    const list = await api('GET', '/api/memorials');
    S.memorials = list.slice().reverse(); // oldest first along the path; new stones appear at the far end
    S.loaded = true; S.error = false;
    layout();
  } catch (e) { S.error = true; }
}

/* ================= text helpers ================= */
function yearOf(s) { const m = String(s || '').match(/(\d{3,4})/); return m ? +m[1] : null; }
function fullDate(s) { const m = String(s || '').match(/^(\d{4})[-./年](\d{1,2})[-./月](\d{1,2})/); return m ? { y: +m[1], m: +m[2], d: +m[3] } : null; }
function lifespan(m) {
  const b = yearOf(m.born), d = yearOf(m.died);
  let s = (m.born || '?') + ' — ' + (m.died || '?');
  if (b && d && d >= b) s += ' · 享年 ' + (d - b) + ' 岁';
  return s;
}
function ago(ts) {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return '刚刚';
  if (s < 3600) return Math.floor(s / 60) + ' 分钟前';
  if (s < 86400) return Math.floor(s / 3600) + ' 小时前';
  if (s < 172800) return '昨天';
  const d = new Date(ts); return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日';
}
const QINGMING = { 2026: '04-05', 2027: '04-05', 2028: '04-04', 2029: '04-04', 2030: '04-05', 2031: '04-05', 2032: '04-04' };
function daysTo(mo, d) {
  const now = new Date(), today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let t = new Date(now.getFullYear(), mo - 1, d); if (t < today) t = new Date(now.getFullYear() + 1, mo - 1, d);
  return { days: Math.round((t - today) / 86400000), year: t.getFullYear() };
}
function seasonLine() {
  const y = new Date().getFullYear();
  for (const yy of [y, y + 1]) {
    const [mo, d] = (QINGMING[yy] || '04-05').split('-').map(Number);
    const r = daysTo(mo, d);
    if (r.year === yy) return r.days === 0 ? '今天是清明' : '距 ' + yy + ' 年清明 ' + r.days + ' 天';
  }
  return '';
}
document.getElementById('season').textContent = seasonLine();

/* ================= canvas & world ================= */
const cv = document.getElementById('world');
const ctx = cv.getContext('2d');
let W = 0, H = 0, DPR = 1, U = 1, GY = 0; // U = sprite scale, GY = ground line
function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth; H = window.innerHeight;
  cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  U = Math.max(0.62, Math.min(1.25, H / 760));
  GY = Math.round(H * 0.74);
  layout();
}
window.addEventListener('resize', resize);

const GATE_X = 260;
const FIRST = 640;
let SPACING = 280;
let PLOT_X = 900, WORLD_W = 1600;
function stoneX(i) { return FIRST + i * SPACING * U; }
function layout() {
  PLOT_X = stoneX(S.memorials.length);
  WORLD_W = PLOT_X + 260 * U;
}

/* deterministic randomness so the scenery is the same for everyone */
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const R = rng(20261202);
const STARS = Array.from({ length: 220 }, () => ({ x: R(), y: R() * 0.62, r: R() * 1.2 + 0.2, p: R() * 6.28 }));
const FAR = Array.from({ length: 40 }, (_, i) => ({ x: i * 160, h: 0.16 + R() * 0.14 }));
const MID = Array.from({ length: 60 }, (_, i) => ({ x: i * 110, h: 0.07 + R() * 0.09 }));
const TREES = Array.from({ length: 80 }, (_, i) => ({ x: i * 150 + R() * 90, h: 0.55 + R() * 0.6, w: 0.8 + R() * 0.5, kind: R() < 0.72 ? 'cypress' : 'pine' }));
const GRASS = Array.from({ length: 420 }, (_, i) => ({ x: i * 13 + R() * 8, h: 6 + R() * 14, lean: R() * 6 - 3 }));
const fireflies = Array.from({ length: 26 }, () => ({ x: R() * 3000, y: 0.35 + R() * 0.35, p: R() * 6.28, s: 0.3 + R() * 0.7 }));
const particles = [];  // smoke, sparkles, petals

/* ================= player ================= */
const P = { x: 120, vx: 0, face: 1, target: null, walkT: 0, kneel: 0 };
const input = { left: false, right: false };
let camX = 0;
let near = null; // {type:'stone', m, x} | {type:'plot', x} | {type:'gate'}
let fade = 0, fadeTo = null; // teleport fade
let rising = null; // {id, t}
let started = false;

/* ================= audio ================= */
const Snd = {
  ctx: null, on: lsGet('nianyuan-sound') !== 'off', wind: null,
  init() {
    if (this.ctx) return;
    try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; }
    // wind: filtered noise, very quiet
    const len = this.ctx.sampleRate * 3, buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate), d = buf.getChannelData(0);
    let last = 0; for (let i = 0; i < len; i++) { last = (last + (Math.random() * 2 - 1) * 0.02) * 0.995; d[i] = last; }
    const src = this.ctx.createBufferSource(); src.buffer = buf; src.loop = true;
    const f = this.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 500;
    const g = this.ctx.createGain(); g.gain.value = this.on ? 0.5 : 0;
    src.connect(f).connect(g).connect(this.ctx.destination); src.start();
    this.wind = g;
  },
  set(on) { this.on = on; lsSet('nianyuan-sound', on ? 'on' : 'off'); if (this.wind) this.wind.gain.value = on ? 0.5 : 0; },
  bell(freq = 660, dur = 3.2, vol = 0.18) {
    if (!this.ctx || !this.on) return;
    const t = this.ctx.currentTime;
    [1, 2.76, 5.4].forEach((m, i) => {
      const o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = 'sine'; o.frequency.value = freq * m;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol / (i + 1.5), t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur / (i + 1));
      o.connect(g).connect(this.ctx.destination); o.start(t); o.stop(t + dur);
    });
  },
  step() {
    if (!this.ctx || !this.on) return;
    const t = this.ctx.currentTime, o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = 'triangle'; o.frequency.value = 90 + Math.random() * 30;
    g.gain.setValueAtTime(0.025, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
    o.connect(g).connect(this.ctx.destination); o.start(t); o.stop(t + 0.1);
  }
};
const btnSound = document.getElementById('btn-sound');
function syncSoundBtn() { btnSound.textContent = Snd.on ? '声音 开' : '声音 关'; }
syncSoundBtn();
btnSound.addEventListener('click', () => { Snd.init(); Snd.set(!Snd.on); syncSoundBtn(); });

/* ================= drawing ================= */
function drawSky(t) {
  const g = ctx.createLinearGradient(0, 0, 0, GY);
  g.addColorStop(0, '#070b14'); g.addColorStop(0.55, '#101a2b'); g.addColorStop(1, '#1f2e3d');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, GY + 2);
  for (const s of STARS) {
    const a = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 0.0012 + s.p));
    ctx.fillStyle = `rgba(230,236,245,${a * 0.8})`;
    const x = ((s.x * W * 1.6 - camX * 0.03) % (W * 1.6) + W * 1.6) % (W * 1.6);
    ctx.fillRect(x, s.y * H, s.r, s.r);
  }
  // moon
  const mx = W * 0.78 - camX * 0.02, my = H * 0.17, mr = 26 * U + 8;
  const halo = ctx.createRadialGradient(mx, my, mr * 0.6, mx, my, mr * 5);
  halo.addColorStop(0, 'rgba(240,232,210,.18)'); halo.addColorStop(1, 'rgba(240,232,210,0)');
  ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(mx, my, mr * 5, 0, 7); ctx.fill();
  ctx.fillStyle = '#efe7d3'; ctx.beginPath(); ctx.arc(mx, my, mr, 0, 7); ctx.fill();
  ctx.fillStyle = 'rgba(16,26,43,.18)'; ctx.beginPath(); ctx.arc(mx - mr * 0.3, my - mr * 0.2, mr * 0.22, 0, 7); ctx.arc(mx + mr * 0.25, my + mr * 0.3, mr * 0.15, 0, 7); ctx.fill();
}
function ridge(layer, par, baseY, color, step) {
  ctx.fillStyle = color; ctx.beginPath();
  const off = camX * par, span = layer.length * step;
  ctx.moveTo(0, GY + 2);
  for (let x = -step; x <= W + step; x += step / 2) {
    const wx = ((x + off) % span + span) % span;
    const i = Math.floor(wx / step), f = (wx % step) / step;
    const a = layer[i % layer.length].h, b = layer[(i + 1) % layer.length].h;
    const h = a + (b - a) * (0.5 - Math.cos(f * Math.PI) / 2);
    ctx.lineTo(x, baseY - h * H);
  }
  ctx.lineTo(W + step, GY + 2); ctx.closePath(); ctx.fill();
}
function drawMist(y, alpha) {
  const g = ctx.createLinearGradient(0, y - 40 * U, 0, y + 30 * U);
  g.addColorStop(0, 'rgba(160,180,200,0)'); g.addColorStop(0.6, `rgba(160,180,200,${alpha})`); g.addColorStop(1, 'rgba(160,180,200,0)');
  ctx.fillStyle = g; ctx.fillRect(0, y - 40 * U, W, 70 * U);
}
function drawTrees() {
  const par = 0.7, span = TREES.length * 150;
  for (const tr of TREES) {
    let x = ((tr.x - camX * par) % span + span) % span - 100;
    if (x < -120 || x > W + 120) continue;
    const h = tr.h * 200 * U, w = tr.w * 26 * U, base = GY - 6 * U;
    ctx.fillStyle = '#0e1820';
    if (tr.kind === 'cypress') {
      ctx.beginPath(); ctx.moveTo(x, base - h);
      ctx.quadraticCurveTo(x + w, base - h * 0.55, x + w * 0.55, base);
      ctx.lineTo(x - w * 0.55, base); ctx.quadraticCurveTo(x - w, base - h * 0.55, x, base - h); ctx.fill();
    } else {
      ctx.fillRect(x - 2 * U, base - h * 0.8, 4 * U, h * 0.8);
      for (let k = 0; k < 4; k++) {
        const yy = base - h * (0.35 + k * 0.17), ww = w * (2.1 - k * 0.4);
        ctx.beginPath(); ctx.ellipse(x + (k % 2 ? 6 : -6) * U, yy, ww, 9 * U, 0, 0, 7); ctx.fill();
      }
    }
  }
}
function drawGround() {
  const g = ctx.createLinearGradient(0, GY, 0, H);
  g.addColorStop(0, '#202c27'); g.addColorStop(1, '#0c1211');
  ctx.fillStyle = g; ctx.fillRect(0, GY, W, H - GY);
  // flagstone path
  ctx.fillStyle = 'rgba(120,130,125,.10)';
  const pw = 46 * U, start = Math.floor(camX / pw) * pw;
  for (let x = start - pw; x < camX + W + pw; x += pw) {
    const sx = x - camX, j = Math.sin(x * 0.37) * 3 * U;
    ctx.beginPath(); ctx.ellipse(sx, GY + 22 * U + j, pw * 0.42, 7 * U, 0, 0, 7); ctx.fill();
  }
}
function drawGrass(front) {
  const span = GRASS.length * 13, par = front ? 1.25 : 1;
  ctx.strokeStyle = front ? '#070b0a' : '#1d2a24'; ctx.lineWidth = front ? 2 : 1.2;
  ctx.beginPath();
  for (const gr of GRASS) {
    const x = ((gr.x - camX * par) % span + span) % span - 20;
    if (x < -20 || x > W + 20) continue;
    const y = front ? H + 4 : GY + 2, h = gr.h * U * (front ? 2.4 : 1);
    ctx.moveTo(x, y); ctx.quadraticCurveTo(x + gr.lean * U, y - h * 0.6, x + gr.lean * 1.8 * U, y - h);
  }
  ctx.stroke();
}
function glow(x, y, r, color, a) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color.replace('A', a)); g.addColorStop(1, color.replace('A', 0));
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
}

function drawGate(t) {
  const x = GATE_X * 1 - camX, base = GY + 4 * U;
  if (x < -300 || x > W + 300) return;
  const w = 200 * U, h = 190 * U;
  ctx.fillStyle = '#121a20';
  // pillars
  ctx.fillRect(x - w / 2, base - h, 14 * U, h); ctx.fillRect(x + w / 2 - 14 * U, base - h, 14 * U, h);
  // beams & roof
  ctx.fillRect(x - w / 2 - 10 * U, base - h + 10 * U, w + 20 * U, 10 * U);
  ctx.beginPath();
  ctx.moveTo(x - w / 2 - 34 * U, base - h - 4 * U); ctx.quadraticCurveTo(x, base - h - 20 * U, x + w / 2 + 34 * U, base - h - 4 * U);
  ctx.lineTo(x + w / 2 + 10 * U, base - h - 26 * U); ctx.lineTo(x - w / 2 - 10 * U, base - h - 26 * U); ctx.closePath(); ctx.fill();
  // plaque
  const pw = 74 * U, ph = 30 * U;
  ctx.fillStyle = '#2a1d14'; ctx.fillRect(x - pw / 2, base - h + 24 * U, pw, ph);
  ctx.strokeStyle = '#8c6a3d'; ctx.lineWidth = 1.5; ctx.strokeRect(x - pw / 2 + 3, base - h + 24 * U + 3, pw - 6, ph - 6);
  ctx.fillStyle = '#e6c48a'; ctx.font = `900 ${17 * U}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('念 园', x, base - h + 24 * U + ph / 2 + 1);
  // lanterns
  for (const lx of [x - w / 2 + 7 * U, x + w / 2 - 7 * U]) {
    const ly = base - h + 46 * U + Math.sin(t * 0.002 + lx) * 1.5;
    ctx.strokeStyle = '#121a20'; ctx.beginPath(); ctx.moveTo(lx, base - h + 20 * U); ctx.lineTo(lx, ly - 10 * U); ctx.stroke();
    ctx.fillStyle = '#b8402c'; ctx.beginPath(); ctx.ellipse(lx, ly, 9 * U, 12 * U, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#e8b04f'; ctx.fillRect(lx - 5 * U, ly + 11 * U, 10 * U, 3 * U);
    ctx.globalCompositeOperation = 'lighter'; glow(lx, ly, 70 * U, 'rgba(242,140,70,A)', 0.28); ctx.globalCompositeOperation = 'source-over';
  }
}

const FONT = '"Noto Serif SC","Songti SC","STSong",serif';
function stoneShape(x, base, w, h) {
  ctx.beginPath();
  ctx.moveTo(x - w / 2, base);
  ctx.lineTo(x - w / 2, base - h + w * 0.42);
  ctx.quadraticCurveTo(x - w / 2, base - h, x, base - h);
  ctx.quadraticCurveTo(x + w / 2, base - h, x + w / 2, base - h + w * 0.42);
  ctx.lineTo(x + w / 2, base); ctx.closePath();
}
function drawStone(m, wx, t, highlight) {
  const x = wx - camX; if (x < -150 || x > W + 150) return;
  const base = GY + 6 * U, w = 78 * U, h = 128 * U;
  let lift = 0;
  if (rising && rising.id === m.id) {
    const p = Math.min(1, (t - rising.t) / 1600); lift = (1 - p * p * (3 - 2 * p)) * (h + 20 * U);
    if (p >= 1) rising = null;
    if (Math.random() < 0.5) particles.push({ k: 'dust', x: wx + (Math.random() - 0.5) * w, y: base, vx: (Math.random() - 0.5) * 20, vy: -10 - Math.random() * 20, life: 1 });
  }
  ctx.save();
  ctx.beginPath(); ctx.rect(x - w, 0, w * 2, base + 1); ctx.clip();
  ctx.translate(0, lift);
  // shadow plinth
  ctx.fillStyle = '#2b3330'; ctx.fillRect(x - w / 2 - 10 * U, base - 12 * U, w + 20 * U, 12 * U);
  // stone body
  const g = ctx.createLinearGradient(x - w / 2, 0, x + w / 2, 0);
  g.addColorStop(0, highlight ? '#8d9590' : '#6c7470'); g.addColorStop(0.45, highlight ? '#a9b0aa' : '#858c87'); g.addColorStop(1, highlight ? '#6f7772' : '#555c58');
  stoneShape(x, base - 12 * U, w, h); ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = 'rgba(20,24,22,.6)'; ctx.lineWidth = 1; ctx.stroke();
  // inscription panel
  ctx.fillStyle = 'rgba(30,34,32,.18)';
  ctx.fillRect(x - w * 0.3, base - 12 * U - h + 30 * U, w * 0.6, h - 44 * U);
  // name, written top to bottom like a real headstone
  const chars = [...m.name].slice(0, 8), area = h - 52 * U;
  const fs = Math.min(18 * U, area / chars.length * 0.92);
  ctx.fillStyle = '#e9e2cf'; ctx.font = `600 ${fs}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const top = base - 12 * U - h + 36 * U + (area - fs * chars.length * 1.05) / 2;
  chars.forEach((c, i) => ctx.fillText(c, x, top + fs * 1.05 * (i + 0.5)));
  // years on plinth
  const yb = yearOf(m.born), yd = yearOf(m.died);
  if (yb || yd) { ctx.fillStyle = 'rgba(220,214,196,.75)'; ctx.font = `${9 * U}px ${FONT}`; ctx.fillText((yb || '?') + ' — ' + (yd || '?'), x, base - 6 * U); }
  ctx.restore();
  if (lift > 0) return;

  // offerings in front of the stone
  const tl = m.tally || {};
  const fy = base + 10 * U;
  // flowers to the right
  const nf = Math.min(tl.flowers || 0, 7);
  for (let i = 0; i < nf; i++) drawFlower(x + 18 * U + i * 7 * U, fy + (i % 2) * 3 * U, i);
  // incense burner centre
  ctx.fillStyle = '#3b2f24'; ctx.beginPath(); ctx.ellipse(x, fy + 2 * U, 10 * U, 4 * U, 0, 0, 7); ctx.fill();
  ctx.fillRect(x - 9 * U, fy - 4 * U, 18 * U, 6 * U);
  if (tl.incenseLit) {
    for (let k = -1; k <= 1; k++) {
      ctx.strokeStyle = '#8a3a26'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(x + k * 3 * U, fy - 4 * U); ctx.lineTo(x + k * 4 * U, fy - 20 * U); ctx.stroke();
      ctx.fillStyle = '#ff9a4a'; ctx.fillRect(x + k * 4 * U - 1, fy - 21 * U, 2, 2);
    }
    if (Math.random() < 0.12) particles.push({ k: 'smoke', x: wx + (Math.random() - 0.5) * 6 * U, y: fy - 22 * U, vx: 0, vy: -12, life: 1, ph: Math.random() * 6 });
  }
  // candles to the left
  const nc = Math.min(tl.candlesLit || 0, 6);
  for (let i = 0; i < nc; i++) drawCandle(x - 18 * U - i * 8 * U, fy + (i % 2) * 2 * U, t, i);
  if (nc) { ctx.globalCompositeOperation = 'lighter'; glow(x - 22 * U, fy - 30 * U, (70 + nc * 14) * U, 'rgba(242,170,80,A)', 0.16 + nc * 0.03); ctx.globalCompositeOperation = 'source-over'; }

  if (highlight) {
    ctx.globalCompositeOperation = 'lighter'; glow(x, base - h * 0.5, 120 * U, 'rgba(242,190,120,A)', 0.12); ctx.globalCompositeOperation = 'source-over';
  }
}
function drawCandle(x, y, t, i) {
  ctx.fillStyle = '#e8dfca'; ctx.fillRect(x - 2.5 * U, y - 14 * U, 5 * U, 14 * U);
  const f = 1 + Math.sin(t * 0.012 + i * 1.7) * 0.12 + Math.sin(t * 0.031 + i) * 0.06;
  ctx.fillStyle = '#ffd88a'; ctx.beginPath(); ctx.ellipse(x, y - 18 * U, 2.4 * U, 4.5 * U * f, 0, 0, 7); ctx.fill();
  ctx.fillStyle = '#fff6dc'; ctx.beginPath(); ctx.ellipse(x, y - 17 * U, 1 * U, 2 * U * f, 0, 0, 7); ctx.fill();
  ctx.globalCompositeOperation = 'lighter'; glow(x, y - 18 * U, 18 * U, 'rgba(255,190,90,A)', 0.5); ctx.globalCompositeOperation = 'source-over';
}
function drawFlower(x, y, i) {
  ctx.strokeStyle = '#3d5a45'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + (i % 2 ? 2 : -2) * U, y - 16 * U); ctx.stroke();
  const cx = x + (i % 2 ? 2 : -2) * U, cy = y - 18 * U;
  ctx.fillStyle = i % 3 === 2 ? '#f0d36b' : '#f2efe6'; // white and yellow chrysanthemums
  for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; ctx.beginPath(); ctx.ellipse(cx + Math.cos(a) * 3 * U, cy + Math.sin(a) * 3 * U, 2.6 * U, 1.2 * U, a, 0, 7); ctx.fill(); }
  ctx.fillStyle = '#c9a23a'; ctx.beginPath(); ctx.arc(cx, cy, 1.4 * U, 0, 7); ctx.fill();
}
function drawPlot(t, highlight) {
  const x = PLOT_X - camX; if (x < -200 || x > W + 200) return;
  const base = GY + 6 * U;
  // a mound of fresh earth and a wooden sign
  ctx.fillStyle = '#2a2a22'; ctx.beginPath(); ctx.ellipse(x, base, 56 * U, 10 * U, 0, Math.PI, 0); ctx.fill();
  ctx.fillStyle = '#4a3523'; ctx.fillRect(x + 40 * U, base - 64 * U, 5 * U, 64 * U);
  ctx.fillStyle = highlight ? '#c9a77a' : '#8f7552'; ctx.fillRect(x + 14 * U, base - 72 * U, 58 * U, 26 * U);
  ctx.fillStyle = '#2a1d14'; ctx.font = `600 ${11 * U}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('在此立碑', x + 43 * U, base - 59 * U);
  if (highlight) { ctx.globalCompositeOperation = 'lighter'; glow(x, base - 40 * U, 110 * U, 'rgba(242,190,120,A)', 0.12); ctx.globalCompositeOperation = 'source-over'; }
}

function drawPlayer(t) {
  const x = P.x - camX, base = GY + 16 * U;
  const moving = Math.abs(P.vx) > 5;
  const bob = moving ? Math.abs(Math.sin(P.walkT * 9)) * 2.5 * U : Math.sin(t * 0.002) * 0.6 * U;
  const kneel = P.kneel; // 0..1
  const s = U, f = P.face;
  ctx.save(); ctx.translate(x, base - bob + kneel * 14 * s); ctx.scale(f, 1);
  // shadow
  ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.ellipse(0, bob + 2 - kneel * 14 * s, 16 * s, 4 * s, 0, 0, 7); ctx.fill();
  // legs
  const sw = moving ? Math.sin(P.walkT * 9) * 6 * s : 0;
  ctx.strokeStyle = '#1b1f26'; ctx.lineWidth = 4 * s; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-2 * s, -20 * s); ctx.lineTo(-2 * s + sw, 0); ctx.moveTo(3 * s, -20 * s); ctx.lineTo(3 * s - sw, 0); ctx.stroke();
  // robe
  ctx.fillStyle = '#3d4a5c';
  ctx.beginPath(); ctx.moveTo(-9 * s, -46 * s); ctx.lineTo(9 * s, -46 * s); ctx.lineTo(12 * s, -14 * s); ctx.lineTo(-12 * s, -14 * s); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#2b3442'; ctx.fillRect(-11 * s, -24 * s, 22 * s, 3 * s);
  // head
  ctx.fillStyle = '#d9c3a5'; ctx.beginPath(); ctx.arc(1 * s, -54 * s, 7 * s, 0, 7); ctx.fill();
  ctx.fillStyle = '#16181d'; ctx.beginPath(); ctx.arc(0, -56 * s, 7.4 * s, Math.PI * 1.05, Math.PI * 2.05); ctx.fill();
  // arm holding the lantern pole
  ctx.strokeStyle = '#3d4a5c'; ctx.lineWidth = 4 * s;
  ctx.beginPath(); ctx.moveTo(4 * s, -42 * s); ctx.lineTo(13 * s, -30 * s); ctx.stroke();
  ctx.strokeStyle = '#5a3b22'; ctx.lineWidth = 1.6 * s;
  ctx.beginPath(); ctx.moveTo(13 * s, -30 * s); ctx.lineTo(24 * s, -50 * s); ctx.stroke();
  const sway = Math.sin(t * 0.004 + P.walkT * 4) * (moving ? 4 : 1.2) * s;
  const lx = 24 * s + sway, ly = -36 * s;
  ctx.strokeStyle = '#2a2a2a'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(24 * s, -50 * s); ctx.lineTo(lx, ly - 7 * s); ctx.stroke();
  ctx.fillStyle = '#f0c27a'; ctx.beginPath(); ctx.ellipse(lx, ly, 6 * s, 8 * s, 0, 0, 7); ctx.fill();
  ctx.fillStyle = '#7a2f20'; ctx.fillRect(lx - 4 * s, ly - 9 * s, 8 * s, 2 * s); ctx.fillRect(lx - 4 * s, ly + 7 * s, 8 * s, 2 * s);
  ctx.restore();
  // lantern light (world space)
  const gx = x + f * (24 * s + sway), gy = base - bob + kneel * 14 * s - 36 * s;
  ctx.globalCompositeOperation = 'lighter';
  glow(gx, gy, 190 * U, 'rgba(242,170,90,A)', 0.26);
  glow(gx, gy, 30 * U, 'rgba(255,215,150,A)', 0.5);
  ctx.globalCompositeOperation = 'source-over';
}

function drawFireflies(t) {
  ctx.globalCompositeOperation = 'lighter';
  for (const f of fireflies) {
    const span = 3000, x = ((f.x + Math.sin(t * 0.0004 * f.s + f.p) * 60 - camX * 0.9) % span + span) % span - 100;
    if (x < -20 || x > W + 20) continue;
    const y = f.y * H + Math.sin(t * 0.0011 * f.s + f.p * 2) * 24;
    const a = 0.5 + 0.5 * Math.sin(t * 0.003 * f.s + f.p);
    glow(x, y, 9, 'rgba(220,240,150,A)', a * 0.6);
    ctx.fillStyle = `rgba(240,255,190,${a})`; ctx.fillRect(x - 0.8, y - 0.8, 1.6, 1.6);
  }
  ctx.globalCompositeOperation = 'source-over';
}
function stepParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt * (p.k === 'smoke' ? 0.28 : p.k === 'spark' ? 0.9 : 0.8);
    if (p.life <= 0) { particles.splice(i, 1); continue; }
    p.x += (p.vx + (p.k === 'smoke' ? Math.sin((1 - p.life) * 6 + p.ph) * 8 : 0)) * dt;
    p.y += p.vy * dt * U;
    if (p.k === 'spark') p.vy += 4 * dt;
  }
}
function drawParticles() {
  for (const p of particles) {
    const x = p.x - camX;
    if (p.k === 'smoke') { ctx.fillStyle = `rgba(200,205,210,${p.life * 0.18})`; ctx.beginPath(); ctx.arc(x, p.y, (1 - p.life) * 9 * U + 2, 0, 7); ctx.fill(); }
    else if (p.k === 'dust') { ctx.fillStyle = `rgba(120,110,90,${p.life * 0.5})`; ctx.fillRect(x, p.y, 2, 2); }
    else if (p.k === 'spark') { ctx.globalCompositeOperation = 'lighter'; glow(x, p.y, 8 * U, 'rgba(255,210,130,A)', p.life * 0.8); ctx.globalCompositeOperation = 'source-over'; }
    else if (p.k === 'text') {
      ctx.fillStyle = `rgba(239,230,210,${Math.min(1, p.life * 1.5)})`; ctx.font = `600 ${14 * U}px ${FONT}`; ctx.textAlign = 'center';
      ctx.fillText(p.text, x, p.y);
    }
  }
}
function drawMinimap() {
  if (!S.memorials.length) return;
  const y = H - 10 - (window.matchMedia('(pointer:coarse)').matches ? 104 : 0) - 0;
  const x0 = W * 0.25, x1 = W * 0.75, L = x1 - x0;
  ctx.strokeStyle = 'rgba(239,230,210,.18)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
  S.memorials.forEach((m, i) => {
    const px = x0 + (stoneX(i) / WORLD_W) * L;
    const lit = m.tally && m.tally.candlesLit;
    ctx.fillStyle = lit ? 'rgba(242,179,91,.9)' : 'rgba(239,230,210,.45)';
    ctx.fillRect(px - 1, y - 4, 2, 8);
  });
  const pp = x0 + (P.x / WORLD_W) * L;
  ctx.fillStyle = '#f2b35b'; ctx.beginPath(); ctx.arc(pp, y, 3.5, 0, 7); ctx.fill();
  minimapBox = { x0, x1, y };
}
let minimapBox = null;

/* ================= loop ================= */
let last = performance.now(), stepAcc = 0;
const hintEl = document.getElementById('hint'), padAct = document.getElementById('pad-act');
function frame(t) {
  const dt = Math.min(0.05, (t - last) / 1000); last = t;
  update(dt, t); render(t);
  requestAnimationFrame(frame);
}
function update(dt, t) {
  const panelOpen = !panel.hidden;
  let dir = 0;
  if (!panelOpen && started && P.kneel === 0) {
    if (input.left) dir -= 1;
    if (input.right) dir += 1;
    if (!dir && P.target != null) {
      const d = P.target - P.x;
      if (Math.abs(d) < 6) { P.target = null; if (pendingOpen) { const po = pendingOpen; pendingOpen = null; interact(po); } }
      else dir = Math.sign(d);
    }
    if (input.left || input.right) { P.target = null; pendingOpen = null; }
  }
  const speed = 190 * U;
  P.vx += ((dir * speed) - P.vx) * Math.min(1, dt * 10);
  P.x = Math.max(60, Math.min(PLOT_X + 50 * U, P.x + P.vx * dt));
  if (dir) P.face = dir;
  if (Math.abs(P.vx) > 5) { P.walkT += dt; stepAcc += dt; if (stepAcc > 0.36) { stepAcc = 0; Snd.step(); } }
  if (P.kneelT) { P.kneelT -= dt; P.kneel = Math.min(1, P.kneel + dt * 4); if (P.kneelT <= 0) P.kneelT = 0; }
  else P.kneel = Math.max(0, P.kneel - dt * 3);

  const targetCam = Math.max(0, Math.min(WORLD_W - W, P.x - W * 0.42));
  camX += (targetCam - camX) * Math.min(1, dt * 4);
  if (WORLD_W < W) camX = (WORLD_W - W) / 2;

  // what is the player standing next to?
  near = null;
  const reach = 70 * U;
  S.memorials.forEach((m, i) => { const sx = stoneX(i); if (Math.abs(P.x - sx) < reach && (!near || Math.abs(P.x - sx) < Math.abs(P.x - near.x))) near = { type: 'stone', m, x: sx }; });
  if (!near && Math.abs(P.x - PLOT_X) < reach + 20 * U) near = { type: 'plot', x: PLOT_X };
  if (!near && Math.abs(P.x - GATE_X) < 120 * U) near = { type: 'gate', x: GATE_X };

  let hint = '';
  if (!started) hint = '';
  else if (near && near.type === 'stone') hint = coarse() ? '点「祭拜」看看 ' + near.m.name : '按 E 祭拜 · ' + near.m.name;
  else if (near && near.type === 'plot') hint = coarse() ? '点「祭拜」在此立碑' : '按 E 在此立一座碑';
  else if (near && near.type === 'gate') hint = S.memorials.length ? '园中共有 ' + S.memorials.length + ' 座碑，向右走进去' : '园中还很安静，向右走，为TA立下第一座碑';
  else if (S.error) hint = '暂时连不上园子，请检查网络';
  if (hintEl.textContent !== hint) hintEl.textContent = hint;
  hintEl.style.opacity = panelOpen ? 0 : 1;
  padAct.classList.toggle('on', !!near && near.type !== 'gate');

  if (fadeTo != null) {
    fade = Math.min(1, fade + dt * 3);
    if (fade >= 1) { P.x = fadeTo; P.target = null; camX = Math.max(0, Math.min(WORLD_W - W, P.x - W * 0.42)); fadeTo = null; }
  } else fade = Math.max(0, fade - dt * 2);
  stepParticles(dt);
}
function render(t) {
  ctx.clearRect(0, 0, W, H);
  drawSky(t);
  ridge(FAR, 0.12, GY - 40 * U, '#16212e', 160);
  drawMist(GY - 70 * U, 0.10);
  ridge(MID, 0.35, GY - 6 * U, '#121b22', 110);
  drawTrees();
  drawMist(GY, 0.08);
  drawGround();
  drawGrass(false);
  drawGate(t);
  S.memorials.forEach((m, i) => drawStone(m, stoneX(i), t, near && near.type === 'stone' && near.m.id === m.id));
  drawPlot(t, near && near.type === 'plot');
  drawPlayer(t);
  drawParticles();
  drawFireflies(t);
  drawGrass(true);
  // vignette
  const v = ctx.createRadialGradient(W / 2, H * 0.55, Math.min(W, H) * 0.35, W / 2, H * 0.55, Math.max(W, H) * 0.8);
  v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,.42)');
  ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
  drawMinimap();
  if (fade > 0) { ctx.fillStyle = `rgba(5,8,12,${fade})`; ctx.fillRect(0, 0, W, H); }
}
function coarse() { return window.matchMedia('(pointer:coarse)').matches; }

/* ================= input ================= */
const KEY_L = ['ArrowLeft', 'a', 'A'], KEY_R = ['ArrowRight', 'd', 'D'];
window.addEventListener('keydown', e => {
  if (e.target.closest && e.target.closest('input,textarea')) { if (e.key === 'Escape') closePanel(); return; }
  if (!started && (e.key === 'Enter' || e.key === ' ' || KEY_R.includes(e.key))) { start(); return; }
  if (e.key === 'Escape') { closePanel(); return; }
  if (!panel.hidden) return;
  if (KEY_L.includes(e.key)) { input.left = true; e.preventDefault(); }
  if (KEY_R.includes(e.key)) { input.right = true; e.preventDefault(); }
  if (e.key === 'e' || e.key === 'E' || e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowUp') { e.preventDefault(); if (near) interact(near); }
  if (e.key === 'f' || e.key === 'F') openFind();
  if (e.key === 'm' || e.key === 'M') { Snd.init(); Snd.set(!Snd.on); syncSoundBtn(); }
});
window.addEventListener('keyup', e => {
  if (KEY_L.includes(e.key)) input.left = false;
  if (KEY_R.includes(e.key)) input.right = false;
});
window.addEventListener('blur', () => { input.left = input.right = false; });

function hold(el, key) {
  const on = e => { e.preventDefault(); if (!started) start(); input[key] = true; };
  const off = () => { input[key] = false; };
  el.addEventListener('pointerdown', on); el.addEventListener('pointerup', off); el.addEventListener('pointerleave', off); el.addEventListener('pointercancel', off);
}
hold(document.getElementById('pad-left'), 'left');
hold(document.getElementById('pad-right'), 'right');
padAct.addEventListener('click', () => { if (near) interact(near); });

let pendingOpen = null;
cv.addEventListener('click', e => {
  if (!started) { start(); return; }
  const mx = e.clientX, my = e.clientY;
  if (minimapBox && Math.abs(my - minimapBox.y) < 14 && mx >= minimapBox.x0 - 6 && mx <= minimapBox.x1 + 6) {
    const p = (mx - minimapBox.x0) / (minimapBox.x1 - minimapBox.x0);
    teleport(Math.max(60, Math.min(WORLD_W - 60, p * WORLD_W))); return;
  }
  const wx = mx + camX;
  // tapped a stone? walk to it, then open
  let hit = null;
  S.memorials.forEach((m, i) => { const sx = stoneX(i); if (Math.abs(wx - sx) < 50 * U && my > GY - 150 * U && my < GY + 40 * U) hit = { type: 'stone', m, x: sx }; });
  if (!hit && Math.abs(wx - PLOT_X) < 70 * U && my > GY - 90 * U && my < GY + 40 * U) hit = { type: 'plot', x: PLOT_X };
  if (hit) { P.target = hit.x - 40 * U * Math.sign(hit.x - P.x || 1); pendingOpen = hit; if (Math.abs(P.target - P.x) < 10) { P.target = null; pendingOpen = null; interact(hit); } }
  else { P.target = Math.max(60, Math.min(WORLD_W - 60, wx)); pendingOpen = null; }
});

function teleport(x) { fadeTo = x; }

/* ================= interactions ================= */
function interact(n) {
  if (!n || n.type === 'gate') return;
  P.face = Math.sign(n.x - P.x) || P.face;
  if (n.type === 'plot') return openCreate();
  openMemorial(n.m.id);
}

/* ---------- panel ---------- */
const panel = document.getElementById('panel'), body = document.getElementById('panel-body');
document.getElementById('panel-close').addEventListener('click', closePanel);
panel.addEventListener('click', e => { if (e.target === panel) closePanel(); });
function openPanel(nodes) { body.replaceChildren(...nodes); panel.hidden = false; input.left = input.right = false; }
function closePanel() { panel.hidden = true; S.open = null; S.detail = null; S.confirmDel = null; cv.focus && cv.focus(); }

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) for (const k in attrs) {
    const v = attrs[k]; if (v == null || v === false) continue;
    if (k === 'class') el.className = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) { if (c == null || c === false) continue; el.append(c.nodeType ? c : document.createTextNode(String(c))); }
  return el;
}
function svg(markup) { const t = document.createElement('template'); t.innerHTML = markup.trim(); return t.content.firstChild; }
const ICON = {
  flower: () => svg('<svg viewBox="0 0 28 28" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="14" cy="9" r="2.4"/><path d="M14 6.5c-1-3.5 1-5 0-5M16.5 9c3.5-1 5 1 5 0M11.5 9c-3.5-1-5 1-5 0M14 11.5c1 2.5 3.5 2.5 2.5 4M14 11.5c-1 2.5-3.5 2.5-2.5 4"/><path d="M14 12v14M14 21c3-1.5 4-4 5.5-4"/></g></svg>'),
  candle: () => svg('<svg viewBox="0 0 28 28" aria-hidden="true"><path d="M14 2c2.2 2.8 2.8 4.4 2.8 5.8a2.8 2.8 0 0 1-5.6 0c0-1.4.6-3 2.8-5.8z" fill="#c9772b"/><rect x="10.5" y="12" width="7" height="14" rx=".8" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>'),
  incense: () => svg('<svg viewBox="0 0 28 28" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.4"><path d="M10 10v11M14 8v13M18 10v11"/><path d="M5 21h18l-2 5H7z"/><path d="M14 5c-1.5-1.5 1.5-3 0-4.5" opacity=".6"/></g></svg>'),
};

async function openMemorial(id) {
  S.open = id;
  const m = S.memorials.find(x => x.id === id);
  if (!m) return;
  S.detail = Object.assign({ messages: null }, m);
  renderMemorial();
  try { S.detail = await api('GET', '/api/memorials/' + encodeURIComponent(id)); Object.assign(m, { tally: S.detail.tally }); if (S.open === id) renderMemorial(); }
  catch (e) { if (S.open === id) { S.detail.messages = []; renderMemorial(); } }
}
function renderMemorial() {
  const m = S.detail; if (!m) return;
  const t = m.tally || {}, myKeys = keys(), canManage = !!myKeys[m.id];
  const fd = fullDate(m.died);
  let jiri = null;
  if (fd) { const r = daysTo(fd.m, fd.d); jiri = r.days === 0 ? '今天是TA的忌日' : '忌日 ' + fd.m + ' 月 ' + fd.d + ' 日，还有 ' + r.days + ' 天'; }
  const bits = [];
  if (t.flowers) bits.push(t.flowers + ' 束鲜花');
  if (t.candlesLit) bits.push('此刻 ' + t.candlesLit + ' 支蜡烛燃着');
  if (t.incenseLit) bits.push('一炷香正燃');
  const draft = document.getElementById('msg-text'); const keep = draft ? draft.value : '';
  openPanel([
    h('div', { class: 'mem' },
      h('div', { class: 'seal', id: 'panel-title' }, m.name),
      h('div', { class: 'stack' },
        h('div', { class: 'yrs' }, lifespan(m)),
        m.epitaph ? h('div', { class: 'ep' }, m.epitaph) : null,
        h('div', { class: 'meta-line' }, [m.place ? '安葬于 ' + m.place : null, jiri].filter(Boolean).join(' · ') || null),
        h('div', { class: 'offers' },
          h('button', { class: 'offer', onclick: () => offer(m, 'flower') }, ICON.flower(), '献一束花', h('small', null, '共 ' + (t.flowers || 0) + ' 束')),
          h('button', { class: 'offer', onclick: () => offer(m, 'candle') }, ICON.candle(), '点一支烛', h('small', null, '燃 24 小时')),
          h('button', { class: 'offer', onclick: () => offer(m, 'incense') }, ICON.incense(), '上一炷香', h('small', null, '燃 1 小时'))),
        h('div', { class: 'stat' }, bits.length ? bits.join(' · ') : '还没有人来过，做第一个来看TA的人吧'))),
    h('div', { class: 'sec' },
      h('h3', null, '关于TA'),
      h('div', { class: 'story' }, m.story || '还没有写下TA的故事。'),
      h('div', { class: 'meta-line' }, (m.from ? m.from + ' 立碑' : '立碑') + ' · ' + ago(m.createdAt)),
      canManage ? h('div', null, delControl('m:' + m.id, '移除这座碑', () => removeMemorial(m))) : null),
    h('div', { class: 'sec' },
      h('h3', null, '想对TA说的话'),
      h('form', { class: 'stack', onsubmit: e => { e.preventDefault(); sendMsg(m); } },
        h('textarea', { id: 'msg-text', rows: '3', maxlength: '1000', placeholder: '写下你想对TA说的话……', required: true }),
        h('div', { class: 'row' },
          h('input', { class: 'tx', id: 'msg-from', maxlength: '40', placeholder: '署名，例如：孙女 小雨', value: lsGet('nianyuan-from') }),
          h('button', { class: 'btn', type: 'submit' }, '留下这句话'))),
      m.messages == null ? h('p', { class: 'meta-line' }, '正在取来留言……')
        : m.messages.length ? h('div', { class: 'msgs' }, m.messages.map(x => h('div', { class: 'msg' },
          h('div', { class: 't' }, x.text),
          h('div', { class: 'f' }, h('span', null, (x.from || '一位来访者') + ' · ' + ago(x.createdAt)),
            (myKeys[x.id] || canManage) ? delControl('t:' + x.id, '删除', () => removeMessage(m, x)) : null))))
          : h('p', { class: 'meta-line' }, '还没有留言。'))
  ]);
  const d = document.getElementById('msg-text'); if (d && keep) d.value = keep;
}
function delControl(key, label, fn) {
  if (S.confirmDel === key) return h('span', { class: 'confirm' }, '确定要' + label + '吗？',
    h('button', { class: 'link danger', onclick: () => { S.confirmDel = null; fn(); } }, '确定'),
    h('button', { class: 'link', onclick: () => { S.confirmDel = null; renderMemorial(); } }, '取消'));
  return h('button', { class: 'link danger', onclick: () => { S.confirmDel = key; renderMemorial(); } }, label);
}

const OFFER_TEXT = { flower: '你献上了一束花', candle: '你为TA点亮了一支蜡烛', incense: '你为TA上了一炷香' };
async function offer(m, kind) {
  const key = m.id + kind;
  if (S.cooldown[key] && Date.now() - S.cooldown[key] < 4000) { toast('心意已经送到了'); return; }
  S.cooldown[key] = Date.now();
  closePanel();
  P.kneelT = 1.4; // kneel and offer
  const idx = S.memorials.findIndex(x => x.id === m.id), sx = stoneX(idx);
  P.face = Math.sign(sx - P.x) || 1;
  try {
    const r = await api('POST', '/api/memorials/' + m.id + '/tributes', { kind });
    const live = S.memorials.find(x => x.id === m.id); if (live) live.tally = r.tally;
    Snd.bell(kind === 'incense' ? 523 : kind === 'candle' ? 659 : 784);
    for (let i = 0; i < 14; i++) particles.push({ k: 'spark', x: sx + (Math.random() - 0.5) * 60 * U, y: GY - Math.random() * 30 * U, vx: (Math.random() - 0.5) * 20, vy: -20 - Math.random() * 30, life: 1 });
    particles.push({ k: 'text', text: OFFER_TEXT[kind], x: sx, y: GY - 160 * U, vx: 0, vy: -8, life: 1.6 });
  } catch (e) { toast(e.message); }
}
async function sendMsg(m) {
  const ta = document.getElementById('msg-text'), fr = document.getElementById('msg-from');
  const text = ta.value.trim(); if (!text) return;
  const from = fr.value.trim(); lsSet('nianyuan-from', from);
  try {
    const r = await api('POST', '/api/memorials/' + m.id + '/tributes', { kind: 'message', text, from });
    saveKey(r.id, r.editKey); ta.value = '';
    Snd.bell(880, 2.4, 0.1);
    await openMemorial(m.id); toast('你的话已经留下');
  } catch (e) { toast(e.message); }
}
async function removeMessage(m, x) {
  try { await api('DELETE', '/api/memorials/' + m.id + '/tributes/' + x.id, null, keys()[x.id] || keys()[m.id]); await openMemorial(m.id); toast('已删除'); }
  catch (e) { toast(e.message); }
}
async function removeMemorial(m) {
  try { await api('DELETE', '/api/memorials/' + m.id, null, keys()[m.id]); closePanel(); await loadList(); toast('这座碑已移除'); }
  catch (e) { toast(e.message); }
}

/* ---------- create ---------- */
function openCreate() {
  openPanel([
    h('form', { class: 'form', onsubmit: e => { e.preventDefault(); createMemorial(); } },
      h('h2', { id: 'panel-title' }, '为TA立一座碑'),
      h('p', { class: 'lead' }, '碑会立在这片空地上。立好之后，把念园的链接发给家人和朋友，大家随时都能来看TA。'),
      h('label', null, 'TA的名字', h('input', { class: 'tx', id: 'f-name', required: true, maxlength: '30', placeholder: '例如：陈秀英' })),
      h('div', { class: 'two' },
        h('label', null, '生于', h('input', { class: 'tx', id: 'f-born', maxlength: '12', placeholder: '1938 或 1938-05-12' })),
        h('label', null, '卒于', h('input', { class: 'tx', id: 'f-died', maxlength: '12', placeholder: '2021 或 2021-03-02' }))),
      h('label', null, h('span', null, '墓志铭 ', h('small', null, '一句话')), h('input', { class: 'tx', id: 'f-epitaph', maxlength: '60', placeholder: '例如：一生勤劳，爱花，爱我们。' })),
      h('label', null, h('span', null, 'TA长眠的地方 ', h('small', null, '现实中的墓地所在')), h('input', { class: 'tx', id: 'f-place', maxlength: '60', placeholder: '例如：福建泉州 清源山' })),
      h('label', null, h('span', null, '关于TA ', h('small', null, '生平、往事、你记得的样子')), h('textarea', { id: 'f-story', rows: '5', maxlength: '4000', placeholder: 'TA年轻时……' })),
      h('label', null, h('span', null, '立碑人 ', h('small', null, '你与TA的关系')), h('input', { class: 'tx', id: 'f-from', maxlength: '40', placeholder: '例如：孙女 小雨', value: lsGet('nianyuan-from') })),
      h('div', { class: 'err', id: 'f-err' }),
      h('div', { class: 'row' }, h('button', { class: 'btn', type: 'submit', id: 'f-submit' }, '立碑'), h('button', { class: 'link', type: 'button', onclick: closePanel }, '再想想')))
  ]);
  setTimeout(() => { const n = document.getElementById('f-name'); n && n.focus(); }, 50);
}
async function createMemorial() {
  const v = id => document.getElementById(id).value.trim();
  const err = document.getElementById('f-err');
  const b = { name: v('f-name'), born: v('f-born'), died: v('f-died'), epitaph: v('f-epitaph'), place: v('f-place'), story: v('f-story'), from: v('f-from') };
  if (!b.name) { err.textContent = '请写下TA的名字。'; return; }
  if (yearOf(b.born) && yearOf(b.died) && yearOf(b.died) < yearOf(b.born)) { err.textContent = '卒年早于生年，请检查一下。'; return; }
  const btn = document.getElementById('f-submit'); btn.disabled = true; btn.textContent = '正在立碑……';
  lsSet('nianyuan-from', b.from);
  try {
    const r = await api('POST', '/api/memorials', b);
    saveKey(r.id, r.editKey);
    closePanel();
    await loadList();
    rising = { id: r.id, t: performance.now() };
    P.x = stoneX(S.memorials.length - 1) - 90 * U; P.face = 1;
    Snd.bell(392, 4.5, 0.2);
    toast('碑已立好：' + b.name);
  } catch (e) { btn.disabled = false; btn.textContent = '立碑'; err.textContent = e.message; }
}

/* ---------- find ---------- */
document.getElementById('btn-find').addEventListener('click', () => { if (!started) start(); openFind(); });
function openFind() {
  const list = h('div', { class: 'find-list' });
  const fill = q => {
    const items = S.memorials.map((m, i) => ({ m, i })).filter(({ m }) => !q || (m.name + (m.epitaph || '') + (m.place || '')).includes(q));
    list.replaceChildren(...(items.length ? items.map(({ m, i }) => h('button', { class: 'find-item', onclick: () => { closePanel(); teleport(stoneX(i) - 60 * U); } },
      h('b', null, m.name), h('span', null, lifespan(m) + (m.place ? ' · ' + m.place : ''))))
      : [h('p', { class: 'meta-line' }, S.memorials.length ? '没有找到。' : '园中还没有碑。走到小路尽头，可以立下第一座。')]));
  };
  openPanel([
    h('h2', { id: 'panel-title' }, '寻人'),
    h('p', { class: 'lead' }, '输入名字、墓志铭或地点，选中后会带你走到碑前。'),
    h('input', { class: 'tx', id: 'find-q', type: 'search', placeholder: '例如：陈秀英', oninput: e => fill(e.target.value.trim()) }),
    list,
    S.memorials.length ? h('button', { class: 'link', onclick: () => { closePanel(); teleport(PLOT_X - 60 * U); } }, '去小路尽头立一座新碑') : null
  ]);
  fill('');
  setTimeout(() => { const q = document.getElementById('find-q'); q && q.focus(); }, 50);
}

/* ---------- toast ---------- */
const toastEl = document.getElementById('toast'); let toastTimer = 0;
function toast(t) { toastEl.textContent = t; toastEl.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => toastEl.hidden = true, 2400); }

/* ---------- start ---------- */
const intro = document.getElementById('intro');
document.getElementById('btn-start').addEventListener('click', start);
function start() {
  if (started) return;
  started = true; intro.classList.add('gone'); Snd.init();
  setTimeout(() => intro.remove(), 1000);
}

resize();
loadList();
setInterval(() => { if (panel.hidden) loadList(); }, 30000);
requestAnimationFrame(frame);
})();

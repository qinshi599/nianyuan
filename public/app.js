(function () {
'use strict';
const app = document.getElementById('app');
const S = { memorials: [], current: null, loaded: false, error: false, q: '', confirmDel: null, cooldown: {} };

/* ---------- helpers ---------- */
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) for (const k in attrs) {
    const v = attrs[k];
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) { if (c == null || c === false) continue; el.append(c.nodeType ? c : document.createTextNode(String(c))); }
  return el;
}
function svg(markup) { const t = document.createElement('template'); t.innerHTML = markup.trim(); return t.content.firstChild; }
const ICON = {
  flower: () => svg('<svg class="ico" viewBox="0 0 20 20" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="10" cy="7" r="2"/><path d="M10 5c-1-3 1-4 0-4s1 1 0 4M12 7c3-1 4 1 4 0s-1 1-4 0M8 7c-3-1-4 1-4 0s1 1 4 0M10 9c1 2 3 2 2 3M10 9c-1 2-3 2-2 3"/><path d="M10 9v10M10 15c2-1 3-3 4-3"/></g></svg>'),
  candle: () => svg('<svg class="ico" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 1.5c1.6 2 2 3.2 2 4.2a2 2 0 0 1-4 0c0-1 .4-2.2 2-4.2z" fill="currentColor"/><rect x="7.5" y="9" width="5" height="10" rx=".6" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>'),
  incense: () => svg('<svg class="ico" viewBox="0 0 20 20" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.3"><path d="M7 7v8M10 6v9M13 7v8"/><path d="M4 15h12l-1.5 4h-9z"/><path d="M10 4c-1-1 1-2 0-3" opacity=".6"/></g></svg>'),
  msg: () => svg('<svg class="ico" viewBox="0 0 20 20" aria-hidden="true"><path d="M3 4h14v9H8l-4 3v-3H3z" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>')
};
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
  if (s < 86400 * 2) return '昨天';
  const d = new Date(ts); return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日';
}
function toast(t) { const el = h('div', { class: 'toast', role: 'status' }, t); document.body.append(el); setTimeout(() => el.remove(), 2200); }

/* edit keys: proof that this browser created a memorial or message, so it can remove it later */
function keys() { try { return JSON.parse(localStorage.getItem('nianyuan-keys') || '{}'); } catch (e) { return {}; } }
function saveKey(id, k) { try { const all = keys(); all[id] = k; localStorage.setItem('nianyuan-keys', JSON.stringify(all)); } catch (e) {} }
function lsGet(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

async function api(method, url, body, editKey) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (editKey) headers['X-Edit-Key'] = editKey;
  const r = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || '没有保存成功，请稍后再试');
  return data;
}

/* ---------- 清明 and 忌日 ---------- */
const QINGMING = { 2026: '04-05', 2027: '04-05', 2028: '04-04', 2029: '04-04', 2030: '04-05', 2031: '04-05', 2032: '04-04' };
function daysTo(mo, d) {
  const now = new Date(); const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let t = new Date(now.getFullYear(), mo - 1, d); if (t < today) t = new Date(now.getFullYear() + 1, mo - 1, d);
  return { days: Math.round((t - today) / 86400000), year: t.getFullYear() };
}
function seasonLine() {
  const y = new Date().getFullYear();
  for (const yy of [y, y + 1]) {
    const [mo, d] = (QINGMING[yy] || '04-05').split('-').map(Number);
    const r = daysTo(mo, d);
    if (r.year === yy) return r.days === 0 ? '今天是清明' : '距离 ' + yy + ' 年清明还有 ' + r.days + ' 天';
  }
  return '';
}
document.getElementById('season').textContent = seasonLine();

/* ---------- data ---------- */
async function loadList() {
  try { S.memorials = await api('GET', '/api/memorials'); S.loaded = true; S.error = false; }
  catch (e) { S.error = true; }
}
async function loadOne(id) {
  try { S.current = await api('GET', '/api/memorials/' + encodeURIComponent(id)); S.error = false; }
  catch (e) { S.current = { missing: true, id }; }
}

/* ---------- routing ---------- */
async function route() {
  const hsh = location.hash.replace('#', '');
  if (hsh === 'new') return renderNew();
  if (hsh.startsWith('m-')) {
    const id = hsh.slice(2);
    if (!S.current || S.current.id !== id) { S.current = null; renderMemorial(id); }
    await loadOne(id);
    return renderMemorial(id);
  }
  renderHome();
  await loadList();
  renderHome();
}
window.addEventListener('hashchange', () => { S.confirmDel = null; route(); window.scrollTo(0, 0); });

/* ---------- views ---------- */
function notes() {
  return S.error ? [h('div', { class: 'note' }, '暂时连不上园子，请检查网络后刷新页面。')] : [];
}

function renderHome() {
  const qs = S.q.trim();
  const list = S.memorials.filter(m => !qs || (m.name + (m.epitaph || '') + (m.place || '') + (m.story || '')).includes(qs));
  const field = list.length
    ? h('div', { class: 'field' }, list.map(stoneCard))
    : (S.memorials.length
      ? h('div', { class: 'empty' }, h('p', null, '没有找到与“' + qs + '”相关的纪念碑。'))
      : h('div', { class: 'empty' },
        h('h3', null, S.loaded ? '园中还很安静' : '园门正在打开'),
        h('p', null, '为你想念的人立下第一座碑：写下名字、生卒年、一句想对TA说的话，和TA长眠的地方。之后，亲友们无论身在何处，都可以来这里献一束花、点一支烛。'),
        h('button', { class: 'btn', onclick: () => location.hash = 'new' }, '立一座纪念碑')));
  app.replaceChildren(
    h('section', { class: 'intro' },
      h('h1', null, '他们长眠在天南海北，', h('br'), '思念可以在这里相聚。'),
      h('p', null, '远方的墓地很难常去。念园给每一位逝去的人留一块碑，亲友们随时来看看TA，献花、点烛、上香，留下想说的话。')),
    ...notes(),
    h('div', { class: 'bar' },
      h('input', {
        class: 'search', id: 'q', type: 'search', placeholder: '寻找一个名字、一句话或一个地方', value: S.q, 'aria-label': '搜索纪念碑',
        oninput: e => { S.q = e.target.value; renderHome(); const q = document.getElementById('q'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
      }),
      h('button', { class: 'btn', onclick: () => location.hash = 'new' }, '立一座纪念碑')),
    field
  );
}

function stoneCard(m) {
  const t = m.tally;
  const go = () => location.hash = 'm-' + m.id;
  return h('article', {
    class: 'stone', tabindex: '0', role: 'link', 'aria-label': '看看 ' + m.name,
    onclick: go, onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } }
  },
    t.candlesLit ? h('span', { class: 'lit', title: '此刻有 ' + t.candlesLit + ' 支蜡烛燃着' }, h('span', { class: 'flame' })) : null,
    h('div', { class: 'nm' }, m.name),
    h('div', { class: 'yr' }, lifespan(m)),
    h('div', { class: 'ep' }, m.epitaph || ''),
    h('div', { class: 'meta' },
      h('span', { title: '鲜花' }, ICON.flower(), t.flowers),
      h('span', { title: '蜡烛' }, ICON.candle(), t.candles),
      h('span', { title: '留言' }, ICON.msg(), t.messages))
  );
}

function renderMemorial(id) {
  const m = S.current;
  const back = h('div', { class: 'back' }, h('a', { href: '#', class: 'link' }, '← 回到园中'));
  if (!m || m.missing) {
    app.replaceChildren(back, ...notes(),
      h('div', { class: 'empty' }, h('p', null, m && m.missing ? '没有找到这座纪念碑，它可能已经被移除。' : '正在寻找这座纪念碑……')));
    return;
  }
  const t = m.tally;
  const myKeys = keys();
  const canManage = !!myKeys[m.id];

  const flowers = h('div', { class: 'flowers' }, Array.from({ length: Math.min(t.flowers, 14) }, () => h('span', { style: 'color:var(--leaf)' }, ICON.flower())));
  const candles = Array.from({ length: Math.min(t.candlesLit, 9) }, () => h('span', { class: 'candle' }, h('span', { class: 'flame' }), h('i')));
  const incense = t.incenseLit ? h('span', { class: 'candle', title: '香正燃着' }, h('span', { class: 'smoke' }), h('span', { class: 'stick' })) : null;
  const statBits = [];
  if (t.flowers) statBits.push(t.flowers + ' 束鲜花');
  if (t.candlesLit) statBits.push('此刻 ' + t.candlesLit + ' 支蜡烛燃着');
  if (t.incenseLit) statBits.push('一炷香正燃');
  const fd = fullDate(m.died);
  let jiri = null;
  if (fd) { const r = daysTo(fd.m, fd.d); jiri = r.days === 0 ? '今天是TA的忌日' : '忌日 ' + fd.m + ' 月 ' + fd.d + ' 日 · 还有 ' + r.days + ' 天'; }

  app.replaceChildren(
    back, ...notes(),
    h('div', { class: 'memorial' },
      h('div', null,
        h('div', { class: 'bigstone' },
          h('div', { class: 'nm' }, m.name),
          h('div', { class: 'yr' }, lifespan(m)),
          m.epitaph ? h('div', { class: 'ep' }, m.epitaph) : null,
          m.place ? h('div', { class: 'pl' }, '安葬于 ' + m.place) : null,
          jiri ? h('div', { class: 'pl' }, jiri) : null),
        h('div', { class: 'altar' },
          h('div', { class: 'offer-row', 'aria-hidden': 'true' }, candles, incense, flowers),
          h('div', { class: 'altar-stat' }, statBits.length ? statBits.join(' · ') : '还没有人来过，做第一个来看TA的人吧'),
          h('div', { class: 'acts' },
            h('button', { class: 'act', onclick: () => offer(m, 'flower') }, ICON.flower(), '献一束花'),
            h('button', { class: 'act', onclick: () => offer(m, 'candle') }, ICON.candle(), '点一支烛'),
            h('button', { class: 'act', onclick: () => offer(m, 'incense') }, ICON.incense(), '上一炷香')))),
      h('div', { class: 'story' },
        h('h2', null, '关于TA'),
        h('div', { class: 'txt' }, m.story || '还没有写下TA的故事。'),
        h('div', { class: 'by' }, (m.from ? m.from + ' 立碑' : '立碑') + ' · ' + ago(m.createdAt)),
        canManage ? h('div', { style: 'margin-top:10px' }, delControl('m:' + m.id, '移除这座纪念碑', () => removeMemorial(m))) : null,
        h('section', { class: 'section' },
          h('h2', null, '想对TA说的话'),
          h('form', { class: 'msgform', onsubmit: e => { e.preventDefault(); sendMsg(m); } },
            h('textarea', { id: 'msg-text', rows: '3', maxlength: '1000', placeholder: '写下你想对TA说的话……', required: true }),
            h('div', { class: 'row' },
              h('input', { class: 'tx', id: 'msg-from', maxlength: '40', placeholder: '署名，例如：孙女 小雨', value: lsGet('nianyuan-from') }),
              h('button', { class: 'btn', type: 'submit' }, '留下这句话'))),
          m.messages.length ? h('div', { class: 'msgs' }, m.messages.map(x => h('div', { class: 'msg' },
            h('div', { class: 't' }, x.text),
            h('div', { class: 'f' }, h('span', null, (x.from || '一位来访者') + ' · ' + ago(x.createdAt)),
              (myKeys[x.id] || canManage) ? delControl('t:' + x.id, '删除', () => removeMessage(m, x)) : null))))
            : h('p', { style: 'color:var(--ink-3);margin:0' }, '还没有留言。')
        )
      )
    )
  );
}

function delControl(key, label, fn) {
  if (S.confirmDel === key) {
    return h('span', { class: 'confirm' }, '确定要' + label + '吗？',
      h('button', { class: 'link danger', onclick: () => { S.confirmDel = null; fn(); } }, '确定'),
      h('button', { class: 'link', onclick: () => { S.confirmDel = null; rerender(); } }, '取消'));
  }
  return h('button', { class: 'link danger', onclick: () => { S.confirmDel = key; rerender(); } }, label);
}
function rerender() {
  const draft = document.getElementById('msg-text'); const keep = draft ? draft.value : '';
  if (S.current && location.hash === '#m-' + S.current.id) renderMemorial(S.current.id); else renderHome();
  const d = document.getElementById('msg-text'); if (d && keep) d.value = keep;
}

function renderNew() {
  app.replaceChildren(
    h('div', { class: 'back' }, h('a', { href: '#', class: 'link' }, '← 回到园中')),
    h('form', { class: 'form', onsubmit: e => { e.preventDefault(); createMemorial(); } },
      h('h1', null, '为TA立一座碑'),
      h('p', { style: 'margin:0;color:var(--ink-2)' }, '立好之后，把这座碑的链接发给家人和朋友，大家都可以来看TA。'),
      h('label', null, 'TA的名字', h('input', { class: 'tx', id: 'f-name', required: true, maxlength: '30', placeholder: '例如：陈秀英' })),
      h('div', { class: 'two' },
        h('label', null, '生于', h('input', { class: 'tx', id: 'f-born', maxlength: '12', placeholder: '1938 或 1938-05-12' })),
        h('label', null, '卒于', h('input', { class: 'tx', id: 'f-died', maxlength: '12', placeholder: '2021 或 2021-03-02' }))),
      h('label', null, h('span', null, '墓志铭 ', h('small', null, '一句话，会刻在碑上')), h('input', { class: 'tx', id: 'f-epitaph', maxlength: '60', placeholder: '例如：一生勤劳，爱花，爱我们。' })),
      h('label', null, h('span', null, 'TA长眠的地方 ', h('small', null, '现实中的墓地所在')), h('input', { class: 'tx', id: 'f-place', maxlength: '60', placeholder: '例如：福建泉州 清源山' })),
      h('label', null, h('span', null, '关于TA ', h('small', null, '生平、往事、你记得的样子')), h('textarea', { id: 'f-story', rows: '6', maxlength: '4000', placeholder: 'TA年轻时……' })),
      h('label', null, h('span', null, '立碑人 ', h('small', null, '你与TA的关系')), h('input', { class: 'tx', id: 'f-from', maxlength: '40', placeholder: '例如：孙女 小雨', value: lsGet('nianyuan-from') })),
      h('div', { class: 'err', id: 'f-err' }),
      h('div', { class: 'row' }, h('button', { class: 'btn', type: 'submit', id: 'f-submit' }, '立碑'), h('a', { href: '#', class: 'link' }, '取消')))
  );
}

/* ---------- actions ---------- */
async function createMemorial() {
  const v = id => document.getElementById(id).value.trim();
  const err = document.getElementById('f-err');
  const body = { name: v('f-name'), born: v('f-born'), died: v('f-died'), epitaph: v('f-epitaph'), place: v('f-place'), story: v('f-story'), from: v('f-from') };
  if (!body.name) { err.textContent = '请写下TA的名字。'; return; }
  if (yearOf(body.born) && yearOf(body.died) && yearOf(body.died) < yearOf(body.born)) { err.textContent = '卒年早于生年，请检查一下。'; return; }
  const btn = document.getElementById('f-submit'); btn.disabled = true; btn.textContent = '正在立碑……';
  lsSet('nianyuan-from', body.from);
  try {
    const r = await api('POST', '/api/memorials', body);
    saveKey(r.id, r.editKey);
    location.hash = 'm-' + r.id; toast('碑已立好');
  } catch (e) { btn.disabled = false; btn.textContent = '立碑'; err.textContent = e.message; }
}

const OFFER_TEXT = { flower: '你献上了一束花', candle: '你为TA点亮了一支蜡烛', incense: '你为TA上了一炷香' };
async function offer(m, kind) {
  const key = m.id + kind;
  if (S.cooldown[key] && Date.now() - S.cooldown[key] < 4000) { toast('心意已经送到了'); return; }
  S.cooldown[key] = Date.now();
  try {
    const r = await api('POST', '/api/memorials/' + m.id + '/tributes', { kind });
    m.tally = r.tally; rerender(); toast(OFFER_TEXT[kind]);
  } catch (e) { toast(e.message); }
}
async function sendMsg(m) {
  const ta = document.getElementById('msg-text'), fr = document.getElementById('msg-from');
  const text = ta.value.trim(); if (!text) return;
  const from = fr.value.trim(); lsSet('nianyuan-from', from);
  try {
    const r = await api('POST', '/api/memorials/' + m.id + '/tributes', { kind: 'message', text, from });
    saveKey(r.id, r.editKey); ta.value = '';
    await loadOne(m.id); renderMemorial(m.id); toast('你的话已经留下');
  } catch (e) { toast(e.message); }
}
async function removeMessage(m, x) {
  try {
    await api('DELETE', '/api/memorials/' + m.id + '/tributes/' + x.id, null, keys()[x.id] || keys()[m.id]);
    await loadOne(m.id); renderMemorial(m.id); toast('已删除');
  } catch (e) { toast(e.message); }
}
async function removeMemorial(m) {
  try { await api('DELETE', '/api/memorials/' + m.id, null, keys()[m.id]); location.hash = ''; toast('纪念碑已移除'); }
  catch (e) { toast(e.message); }
}

/* refresh quietly every 30 s so new flowers and candles appear; skip while someone is typing */
setInterval(async () => {
  const a = document.activeElement;
  if (location.hash === '#new' || (a && /^(msg-|q$)/.test(a.id) && a.value)) return;
  const hsh = location.hash.replace('#', '');
  if (hsh.startsWith('m-')) { await loadOne(hsh.slice(2)); } else { await loadList(); }
  rerender();
}, 30000);

route();
})();

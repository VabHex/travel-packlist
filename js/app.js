/* Travel packlist v1.2.0: checklist UI. Sync code lives in sync.js. */
'use strict';
(() => {
const VERSION = '1.2.0';
const LS = {guest: 'travel-packlist.guest', profile: 'travel-packlist.profile', key: 'travel-packlist.key', ui: 'travel-packlist.ui'};
const TINT = {doc: 'green', shirt: 'amber', shoe: 'teal', run: 'orange', bottle: 'rose', aid: 'red', plug: 'blue', plane: 'violet', umbrella: 'slate', home: 'emerald', cam: 'indigo', tag: 'indigo'};
const ICON_NAMES = {doc: 'Documents', shirt: 'Clothing', shoe: 'Shoes', run: 'Sport', bottle: 'Toiletries', aid: 'First aid', plug: 'Electronics', plane: 'Flight', umbrella: 'Weather', home: 'Home', cam: 'Camera', tag: 'Other'};
// Generic starter list. [name, essential]
const STARTER = [
  ['Documents & money', 'doc', [['Passport or ID', 1], ['Travel insurance details', 1], ['Bank cards', 1], 'Some cash', 'Booking confirmations', ['Keys', 1]]],
  ['Clothing', 'shirt', ['Underwear', 'Socks', 'T-shirts', 'Trousers or shorts', 'Jumper', 'Jacket', 'Sleepwear', 'Hat']],
  ['Footwear', 'shoe', ['Walking shoes', 'Sandals']],
  ['Toiletries', 'bottle', ['Toothbrush', 'Toothpaste', 'Deodorant', 'Shampoo', 'Sunscreen', 'Hairbrush']],
  ['Health', 'aid', [['Regular medicines', 1], 'Small first-aid kit', 'Hand sanitiser']],
  ['Electronics', 'plug', [['Phone', 1], 'Phone charger', 'Travel adaptor', 'Power bank', 'Headphones']],
  ['Carry-on', 'plane', ['Water bottle', 'Snacks', 'Book or e-reader', 'Eye mask and ear plugs']],
  ['Before you leave', 'home', ['Empty the fridge', 'Take out the bins', 'Lock windows and doors']]
];
const Sync = window.PackSync;
const FRAMED = window.top !== window.self;
const uid = () => Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
const now = () => Date.now();

function starter(trip) {
  const t = now(), cats = [], items = [];
  for (const [name, icon, list] of STARTER) {
    const id = uid(); cats.push({id, name, icon, o: cats.length, t});
    list.forEach((it, o) => { const [n, s] = Array.isArray(it) ? it : [it, 0]; items.push({id: uid(), cat: id, name: n, qty: 0, star: !!s, done: false, skip: false, o, t}); });
  }
  return {trip: trip || {name: 'My next trip', depart: '', t}, cats, items, del: {}};
}
const emptyList = () => ({trip: {name: 'My next trip', depart: '', t: 0}, cats: [], items: [], del: {}});
function lsGet(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
function lsDel(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } }
const validList = s => s && s.trip && Array.isArray(s.cats) && Array.isArray(s.items);
function fixList(s) { s.del = s.del && typeof s.del === 'object' ? s.del : {}; return normOrder(s); }
// Every category and item carries `o`, its position. Lists from v1.0.0 get positions from their array order.
const byO = (a, b) => a.o - b.o;
function normOrder(s) {
  s.cats.forEach((c, n) => { if (!Number.isFinite(c.o)) c.o = n; });
  s.items.forEach((i, n) => { if (!Number.isFinite(i.o)) i.o = n; });
  s.cats.sort(byO); s.items.sort(byO);
  return s;
}

// ---------- state ----------
let U = Object.assign({filter: 'all', collapsed: {}}, lsGet(LS.ui) || {});
let S, stored = true, mode = 'guest';
let cfg = null, sha = null, dirty = false, rev = 0, pushing = false, pulling = false, queued = false;
let pushTimer = 0, retryTimer = 0, lastSync = 0, syncErr = null;
const keyRec = () => lsGet(LS.key);

{
  const cache = lsGet(LS.profile);
  if (keyRec()) {
    mode = 'locked';
    if (cache && validList(cache.state)) { S = fixList(cache.state); sha = cache.sha || null; dirty = !!cache.dirty; lastSync = cache.synced || 0; }
    else S = emptyList();
  } else {
    const g = lsGet(LS.guest);
    S = validList(g) ? fixList(g) : starter();
  }
}
function saveUI() { lsSet(LS.ui, U); }
function persistProfile() { stored = lsSet(LS.profile, {state: S, sha, dirty, synced: lastSync}); }
function save() {
  rev++;
  if (mode === 'guest') stored = lsSet(LS.guest, S);
  else { dirty = true; persistProfile(); if (mode === 'on') schedulePush(); }
  renderSaved(); renderSyncPill();
}

// ---------- helpers ----------
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const ico = n => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const tint = c => 'k-' + (TINT[c.icon] || 'indigo');
const iconOf = c => (TINT[c.icon] ? c.icon : 'tag');
const catOf = id => S.cats.find(c => c.id === id);
const itemOf = id => S.items.find(i => i.id === id);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const pad = n => String(n).padStart(2, '0');
const RM = matchMedia('(prefers-reduced-motion: reduce)');
const fmtTime = ms => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fmtStamp = ms => { const d = new Date(ms); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${fmtTime(ms)}`; };
const setWidths = root => { for (const e of root.querySelectorAll('[data-w]')) e.style.width = e.dataset.w + '%'; };
let q = '', lastCols = 0, arrange = false;
const nextO = cat => S.items.reduce((m, i) => (i.cat === cat ? Math.max(m, i.o + 1) : m), 0);

function stats() {
  const per = {}; let done = 0, st = 0, sd = 0, total = 0, sk = 0, all = 0;
  for (const c of S.cats) per[c.id] = {n: 0, d: 0, s: 0};
  for (const i of S.items) {
    const p = per[i.cat]; if (!p) continue;
    all++;
    if (i.skip) { p.s++; sk++; continue; }          // "not needed" items don't count towards packing
    p.n++; total++; if (i.done) { p.d++; done++; }
    if (i.star) { st++; if (i.done) sd++; }
  }
  return {per, total, done, left: total - done, st, sd, sk, all};
}
function fmtDate(iso) { const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}`; }
function daysTo(iso) {
  const [y, m, d] = iso.split('-').map(Number), n = new Date();
  return Math.round((new Date(y, m - 1, d) - new Date(n.getFullYear(), n.getMonth(), n.getDate())) / 864e5);
}
function depText() {
  if (!S.trip.depart) return 'No departure date set';
  const d = daysTo(S.trip.depart);
  return d > 1 ? `${d} days to departure` : d === 1 ? 'Departs tomorrow' : d === 0 ? 'Departs today' : `Departed ${plural(-d, 'day')} ago`;
}

// ---------- rendering ----------
function syncView() {
  if (FRAMED) return ['off', 'Sync is off in an embedded page'];
  if (mode === 'guest') return ['off', 'Not synced'];
  if (mode === 'locked') return ['warn', dirty ? 'Locked, changes waiting' : 'Locked'];
  if (syncErr && !['offline', 'rate', 'conflict'].includes(syncErr.code)) return ['err', 'Sync problem'];
  if (syncErr) return ['warn', 'Offline, will retry'];
  if (pushing || pulling) return ['busy', 'Syncing…'];
  if (dirty) return ['busy', 'Saving soon'];
  return ['ok', lastSync ? `Synced ${fmtTime(lastSync)}` : 'Synced'];
}
function renderSyncPill() {
  const [cls, text] = syncView(), rec = keyRec(), who = mode !== 'guest' && rec && rec.label ? rec.label + ' · ' : '';
  const b = $('#syncbtn');
  b.className = 'sync s-' + cls;
  b.innerHTML = `<span class="sdot" aria-hidden="true"></span><span>${esc(who + text)}</span><span class="sr">. Open sync settings</span>`;
}
function renderHero() {
  const {total, done, left, st, sd, sk} = stats(), pct = total ? Math.round(done / total * 100) : 0;
  $('#trip').innerHTML = `${ico('cal')}<span>${esc(S.trip.name || 'My next trip')}${S.trip.depart ? ' · ' + fmtDate(S.trip.depart) : ''}</span><span class="sr">. Edit trip details</span>`;
  $('#count').innerHTML = `${done} / ${total}<small>items packed</small>`;
  const r = $('#ready'); r.classList.toggle('ok', total > 0 && !left);
  r.querySelector('b').textContent = !total ? 'Nothing on the list' : left ? `${pct}% ready` : 'All packed';
  r.querySelector('span').textContent = depText();
  const b = $('#bar'); b.setAttribute('aria-valuenow', pct); b.classList.toggle('full', total > 0 && !left);
  b.firstElementChild.style.width = pct + '%';
  $('#pills').innerHTML = (st ? `<span class="pill${sd === st ? ' ok' : ''}">${ico('star')}Essentials: <b>${sd} of ${st}</b> packed</span>` : '')
    + (sk ? `<span class="pill">${ico('ban')}<b>${sk}</b> not needed</span>` : '')
    + `<button type="button" class="pill" data-act="trip">${ico('cal')}${S.trip.depart ? `Departs <b>${fmtDate(S.trip.depart)}</b>` : 'Add departure date'}</button>`;
  renderSyncPill();
}
function renderChips() {
  const {per} = stats();
  $('#chips').innerHTML = S.cats.map(c => {
    const {n, d} = per[c.id], full = n > 0 && d === n;
    return `<button type="button" class="chip ${tint(c)}${full ? ' full' : ''}" data-act="jump" data-cat="${c.id}" data-fk="j:${c.id}" aria-label="${esc(c.name)}, ${d} of ${n} packed">
      <span class="ic">${ico(full ? 'check' : iconOf(c))}</span><span><b>${esc(c.name)}</b><small>${d} / ${n}</small></span></button>`;
  }).join('');
}
function row(i, pfx) {
  return `<li class="row${i.done ? ' done' : ''}${i.skip ? ' skip' : ''}"><label class="tick"><input type="checkbox" data-act="toggle" data-id="${i.id}" data-fk="${pfx}:${i.id}"${i.done ? ' checked' : ''}>`
    + `<span class="box" aria-hidden="true">${ico('check')}</span><span class="nm">${esc(i.name)}</span>`
    + (i.star ? `<span class="star" title="Essential">${ico('star')}<span class="sr">, essential</span></span>` : '')
    + (i.qty ? `<span class="qty"><span class="sr">quantity </span>×${i.qty}</span>` : '')
    + (i.skip ? '<span class="skiptag"><span class="sr">, </span>Not needed</span>' : '') + '</label>'
    + (pfx === 't' ? `<button type="button" class="ib${i.skip ? ' on' : ''}" data-act="skip" data-id="${i.id}" data-fk="s:${i.id}" aria-pressed="${!!i.skip}" aria-label="Not needed this trip: ${esc(i.name)}" title="Not needed this trip">${ico('ban')}</button>` : '')
    + (pfx === 't' ? `<button type="button" class="ib" data-act="edit" data-id="${i.id}" data-fk="e:${i.id}" aria-label="Edit ${esc(i.name)}">${ico('pencil')}</button>` : '') + '</li>';
}
function renderSeg() {
  const {all, done, left} = stats(), n = {all, todo: left, done};
  for (const b of document.querySelectorAll('#seg button')) {
    b.setAttribute('aria-pressed', b.dataset.f === U.filter);
    b.querySelector('.n').textContent = n[b.dataset.f];
  }
}
function renderList() {
  if (arrange) return renderArrange();
  const f = U.filter, ql = q.trim().toLowerCase(), {per} = stats(), cards = [];
  for (const c of S.cats) {
    const vis = S.items.filter(i => i.cat === c.id && (f === 'all' || (f === 'todo' ? !i.done && !i.skip : i.done)) && (!ql || i.name.toLowerCase().includes(ql)));
    if ((ql || f !== 'all') && !vis.length) continue;
    const {n, d, s: sk} = per[c.id], open = !U.collapsed[c.id] || !!ql, pct = n ? Math.round(d / n * 100) : 0;
    cards.push({w: (open ? n : 0) + 3, h: `<section class="card ${tint(c)}" id="c-${c.id}" aria-labelledby="h-${c.id}">
      <div class="ch"><h3><button type="button" class="ctog" data-act="collapse" data-cat="${c.id}" data-fk="c:${c.id}" aria-expanded="${open}" aria-controls="b-${c.id}">
        <span class="ic">${ico(iconOf(c))}</span><span class="tx"><span class="cn" id="h-${c.id}">${esc(c.name)}</span><span class="cc${n && d === n ? ' ok' : ''}">${n && d === n ? 'All packed' : `${d} of ${n} packed`}${sk ? ` · ${sk} not needed` : ''}</span></span>
        <span class="chev">${ico('chev')}</span></button></h3>
        <button type="button" class="ib" data-act="editcat" data-cat="${c.id}" data-fk="m:${c.id}" aria-label="Edit ${esc(c.name)} category">${ico('more')}</button></div>
      <div class="cbar" aria-hidden="true"><i data-w="${pct}"></i></div>
      <div id="b-${c.id}"${open ? '' : ' hidden'}>
        ${vis.length ? `<ul class="rows">${vis.map(i => row(i, 't')).join('')}</ul>` : ''}
        ${f !== 'done' && !ql ? `<form class="add" data-cat="${c.id}"><input data-fk="a:${c.id}" placeholder="Add to ${esc(c.name)}" aria-label="Add an item to ${esc(c.name)}" maxlength="120" enterkeyhint="done" autocomplete="off"><button aria-label="Add item to ${esc(c.name)}">${ico('plus')}</button></form>` : ''}
      </div></section>`});
  }
  const g = $('#cgrid'), want = g.clientWidth >= 700 ? 2 : 1, ncol = want === 2 && cards.length > 1 ? 2 : 1;
  const cols = Array.from({length: ncol}, () => ({w: 0, h: ''}));
  const shortest = () => cols.reduce((a, b) => (b.w < a.w ? b : a));
  for (const k of cards) { const t = shortest(); t.w += k.w; t.h += k.h; }
  const newCat = `<button type="button" class="newcat" data-act="newcat" data-fk="n:cat">${ico('plus')}Add category</button>`;
  if (f === 'all' && !ql && cards.length) shortest().h += newCat;
  let html = cards.length ? cols.map(c => `<div>${c.h}</div>`).join('') : '';
  lastCols = want;
  if (!html) {
    html = mode === 'locked' && !S.items.length ? `<div class="empty"><b>Your list is locked</b>Unlock sync to load your saved list.<br><button type="button" class="btn" data-act="sync">${ico('lock')}Unlock</button></div>`
      : ql ? `<div class="empty"><b>No items match "${esc(q.trim())}"</b>Try another word, or add it with the Add item button.</div>`
      : f === 'todo' && S.items.length ? `<div class="empty"><b>Nothing left to pack</b>Everything on the list is ticked off.</div>`
      : f === 'done' && S.items.length ? `<div class="empty"><b>Nothing packed yet</b>Ticked items will show here.</div>`
      : `<div class="empty"><b>Your list is empty</b>Add a category to start.</div>` + newCat;
  }
  g.style.setProperty('--cols', cards.length ? ncol : 1);
  g.innerHTML = html; setWidths(g);
  renderSeg();
}
// ---------- arrange mode: reorder categories and items ----------
function arow(i, k, n) {
  const nm = esc(i.name);
  return `<li class="row arow${i.done ? ' done' : ''}${i.skip ? ' skip' : ''}" data-sid="${i.id}">`
    + `<button type="button" class="ib grip" data-grip="item" data-id="${i.id}" data-fk="g:${i.id}" aria-label="Move ${nm}. Drag, or press the up and down arrow keys">${ico('grip')}</button>`
    + `<span class="nm">${nm}</span>`
    + `<button type="button" class="ib" data-act="mv" data-kind="item" data-id="${i.id}" data-dir="-1" data-fk="u:${i.id}" aria-label="Move ${nm} up"${k === 0 ? ' disabled' : ''}>${ico('up')}</button>`
    + `<button type="button" class="ib dn" data-act="mv" data-kind="item" data-id="${i.id}" data-dir="1" data-fk="d:${i.id}" aria-label="Move ${nm} down"${k === n - 1 ? ' disabled' : ''}>${ico('up')}</button></li>`;
}
function renderArrange() {
  const g = $('#cgrid');
  g.style.setProperty('--cols', 1);
  g.innerHTML = '<div class="arr" id="arrlist">' + S.cats.map((c, k) => {
    const its = S.items.filter(i => i.cat === c.id), open = !U.collapsed[c.id], nm = esc(c.name);
    return `<section class="card arrcard ${tint(c)}" id="c-${c.id}" data-sid="${c.id}" aria-labelledby="h-${c.id}">
      <div class="ch"><button type="button" class="ib grip" data-grip="cat" data-id="${c.id}" data-fk="g:${c.id}" aria-label="Move ${nm} category. Drag, or press the up and down arrow keys">${ico('grip')}</button>
        <h3><button type="button" class="ctog" data-act="collapse" data-cat="${c.id}" data-fk="c:${c.id}" aria-expanded="${open}" aria-controls="b-${c.id}">
          <span class="ic">${ico(iconOf(c))}</span><span class="tx"><span class="cn" id="h-${c.id}">${nm}</span><span class="cc">${plural(its.length, 'item')}</span></span><span class="chev">${ico('chev')}</span></button></h3>
        <button type="button" class="ib" data-act="mv" data-kind="cat" data-id="${c.id}" data-dir="-1" data-fk="u:${c.id}" aria-label="Move ${nm} up"${k === 0 ? ' disabled' : ''}>${ico('up')}</button>
        <button type="button" class="ib dn" data-act="mv" data-kind="cat" data-id="${c.id}" data-dir="1" data-fk="d:${c.id}" aria-label="Move ${nm} down"${k === S.cats.length - 1 ? ' disabled' : ''}>${ico('up')}</button></div>
      <div class="abody" id="b-${c.id}"${open ? '' : ' hidden'}>${its.length ? `<ul class="rows" data-cat="${c.id}">${its.map((i, j) => arow(i, j, its.length)).join('')}</ul>` : '<p class="anote">No items</p>'}</div>
    </section>`;
  }).join('') + '</div>';
  if (!S.cats.length) g.innerHTML = '<div class="empty"><b>Nothing to arrange</b>Add a category first.</div>';
  renderSeg();
}
function setOrder(list, ids) {
  const t = now(), pos = new Map(ids.map((id, n) => [id, n]));
  let changed = false;
  for (const x of list) if (pos.has(x.id) && x.o !== pos.get(x.id)) { x.o = pos.get(x.id); x.t = t; changed = true; }
  list.sort(byO);
  return changed;
}
function reorder(kind, ids) {
  const list = kind === 'cat' ? S.cats : S.items;
  if (setOrder(list, ids)) { save(); renderHero(); renderChips(); renderRemain(); }
}
function move(kind, id, dir) {
  const ref = kind === 'cat' ? null : itemOf(id);
  const ids = (kind === 'cat' ? S.cats : S.items.filter(i => ref && i.cat === ref.cat)).map(x => x.id);
  const k = ids.indexOf(id), j = k + dir;
  if (k < 0 || j < 0 || j >= ids.length) return false;
  [ids[k], ids[j]] = [ids[j], ids[k]];
  reorder(kind, ids);
  return true;
}
function setArrange(on) {
  arrange = on;
  $('#tools').hidden = on; $('#arrbar').hidden = !on; $('#addbtn').hidden = on;
  const b = $('#arrbtn'); b.setAttribute('aria-pressed', on); b.classList.toggle('on', on);
  renderList();
  if (on) $('#arrbar').scrollIntoView({block: 'nearest', behavior: RM.matches ? 'auto' : 'smooth'});
}
// Drag with mouse, pen or finger. The dragged entry stays put in the DOM (so the pointer stays
// captured) and its neighbours swap around it as the pointer crosses their midpoints.
let drag = null;
const sibling = (el, dir) => { let x = dir < 0 ? el.previousElementSibling : el.nextElementSibling; while (x && !x.dataset.sid) x = dir < 0 ? x.previousElementSibling : x.nextElementSibling; return x; };
const mid = x => { const r = x.getBoundingClientRect(); return r.top + r.height / 2; };
function placeDrag() {
  const {el, y} = drag;
  let p = sibling(el, -1), n = sibling(el, 1);
  while (p && y < mid(p)) { el.after(p); p = sibling(el, -1); }
  while (n && y > mid(n)) { el.before(n); n = sibling(el, 1); }
}
function endDrag() {
  if (!drag) return;
  const {el, box, kind, raf} = drag;
  cancelAnimationFrame(raf); drag = null;
  el.classList.remove('dragging'); box.classList.remove('catdrag'); document.body.classList.remove('dragging-on');
  reorder(kind, [...box.children].filter(x => x.dataset.sid).map(x => x.dataset.sid));
  keepFocus(renderList);
}
document.addEventListener('pointerdown', e => {
  const h = e.target.closest('[data-grip]');
  if (!h || !arrange || drag || e.button > 0) return;
  e.preventDefault();
  const el = h.closest('[data-sid]'), box = el.parentElement, kind = h.dataset.grip;
  if (kind === 'cat') {                     // fold item lists away while moving whole categories
    const before = el.getBoundingClientRect().top;
    box.classList.add('catdrag');
    window.scrollBy(0, el.getBoundingClientRect().top - before);
  }
  try { h.setPointerCapture(e.pointerId); } catch (err) { /* not supported */ }
  h.focus({preventScroll: true});
  el.classList.add('dragging'); document.body.classList.add('dragging-on');
  drag = {el, box, kind, y: e.clientY, y0: e.clientY, moved: false, pid: e.pointerId, raf: 0};
  const edge = 56, step = () => {             // once moving, scroll the page while holding near the top or bottom
    if (!drag) return;
    if (!drag.moved) { drag.raf = requestAnimationFrame(step); return; }
    const y = drag.y, dy = y < edge ? -Math.ceil((edge - y) / 5) : y > innerHeight - edge ? Math.ceil((y - innerHeight + edge) / 5) : 0;
    if (dy) { window.scrollBy(0, dy); placeDrag(); }
    drag.raf = requestAnimationFrame(step);
  };
  drag.raf = requestAnimationFrame(step);
});
document.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.pid) return;
  e.preventDefault(); drag.y = e.clientY;
  if (Math.abs(drag.y - drag.y0) > 4) drag.moved = true;
  placeDrag();
}, {passive: false});
document.addEventListener('pointerup', e => { if (drag && e.pointerId === drag.pid) endDrag(); });
document.addEventListener('pointercancel', e => { if (drag && e.pointerId === drag.pid) endDrag(); });
document.addEventListener('keydown', e => {
  const h = e.target.closest && e.target.closest('[data-grip]');
  if (!h || !arrange || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
  e.preventDefault();
  if (move(h.dataset.grip, h.dataset.id, e.key === 'ArrowUp' ? -1 : 1)) keepFocus(renderList);
});

function renderRemain() {
  const {left, total} = stats(), rc = $('#rcount');
  rc.textContent = left; rc.classList.toggle('ok', total > 0 && !left);
  const todo = S.items.filter(i => !i.done && !i.skip && catOf(i.cat)), ess = todo.filter(i => i.star);
  let html = '';
  if (!total) html = `<div class="rdone"><b>Nothing on the list yet</b>Add items and they will show here until packed.</div>`;
  else if (!left) html = `<div class="rdone k-green"><div class="ic">${ico('check')}</div><b>All packed</b>Have a great trip.</div>`;
  else {
    if (ess.length) html += `<div class="rgrp"><h3><span class="star-h">${ico('star')}</span>Essentials<span class="rn">${ess.length}</span></h3><ul class="rows">${ess.map(i => row(i, 'r')).join('')}</ul></div>`;
    for (const c of S.cats) {
      const its = todo.filter(i => i.cat === c.id && !i.star);
      if (its.length) html += `<div class="rgrp ${tint(c)}"><h3><span class="dot"></span>${esc(c.name)}<span class="rn">${its.length}</span></h3><ul class="rows">${its.map(i => row(i, 'r')).join('')}</ul></div>`;
    }
  }
  $('#rbody').innerHTML = html;
}
function renderBanner() {
  const {total, done, left, st, sd} = stats(), all = total > 0 && !left, el = st - sd;
  const n = $('#bnum'); n.classList.toggle('ok', all); n.innerHTML = all ? ico('check') : String(left);
  $('#btitle').textContent = all ? 'All packed' : !total ? 'List is empty' : (left === 1 ? 'item left' : 'items left');
  $('#bsub').textContent = `${done} of ${total} packed` + (el > 0 ? ` · ${plural(el, 'essential')} left` : '');
  const m = $('#bmini'); m.classList.toggle('full', all); m.firstElementChild.style.width = (total ? done / total * 100 : 0) + '%';
  $('#bbtn').setAttribute('aria-label', all ? 'All packed. View list' : `${left} ${left === 1 ? 'item' : 'items'} left to pack. View still to pack`);
}
function renderSaved() {
  const el = $('#saved');
  if (!stored) el.textContent = 'This browser is blocking storage, so changes will be lost when you close the page.';
  else if (mode === 'guest') el.textContent = 'Saved in this browser only. Turn on sync to use the same list on all your devices.';
  else if (mode === 'locked') el.textContent = 'Sync is locked. Changes are kept in this browser until you unlock.';
  else el.textContent = `Synced to your private repository${lastSync ? `, last at ${fmtStamp(lastSync)}` : ''}. A copy is kept in this browser for offline use.`;
  $('#resetbtn').hidden = mode !== 'guest';
}
function renderAll() { renderHero(); renderChips(); renderList(); renderRemain(); renderBanner(); renderSaved(); }

// keep keyboard focus on the same control (or its neighbour) across re-renders
function keepFocus(fn) {
  const a = document.activeElement, fk = a && a.dataset ? a.dataset.fk : null;
  let next = null;
  if (fk) { const li = a.closest('li'), sib = li && (li.nextElementSibling || li.previousElementSibling); next = sib && sib.querySelector('[data-fk]'); next = next && next.dataset.fk; }
  fn();
  if (fk) { const el = document.querySelector(`[data-fk="${fk}"]`) || (next && document.querySelector(`[data-fk="${next}"]`)); if (el && el !== document.activeElement) el.focus({preventScroll: true}); }
}

// ---------- toast and undo ----------
let undoSnap = null, tt = 0;
function toast(msg, snap) {
  const t = $('#toast'); undoSnap = snap || null;
  t.innerHTML = `<span>${esc(msg)}</span>` + (snap ? '<button type="button" data-act="undo">Undo</button>' : '');
  t.classList.add('show'); clearTimeout(tt);
  tt = setTimeout(() => { t.classList.remove('show'); undoSnap = null; }, snap ? 7000 : 3600);
}
const snapshot = () => JSON.stringify(S);
// Put an earlier copy back, marking everything that differs as changed now, so sync keeps it.
function restore(snapStr) {
  const old = JSON.parse(snapStr), t = now(), key = x => JSON.stringify({...x, t: 0});
  const cur = new Map([...S.items, ...S.cats].map(x => [x.id, key(x)]));
  const oldIds = new Set();
  for (const x of [...old.items, ...old.cats]) { oldIds.add(x.id); if (cur.get(x.id) !== key(x)) x.t = t; delete old.del[x.id]; }
  for (const x of [...S.items, ...S.cats]) if (!oldIds.has(x.id)) old.del[x.id] = t;
  for (const [k, v] of Object.entries(S.del)) if (!oldIds.has(k)) old.del[k] = Math.max(old.del[k] || 0, v);
  if (key(old.trip) !== key(S.trip)) old.trip.t = t;
  S = old;
}

// ---------- bottom sheet on narrow screens ----------
const WIDE = matchMedia('(min-width: 1024px)');
let sheet = false;
function syncSheet(focus) {
  const wide = WIDE.matches, r = $('#remain');
  if (wide) sheet = false;
  r.classList.toggle('open', sheet);
  r.inert = !wide && !sheet;
  if (wide) { r.removeAttribute('role'); r.removeAttribute('aria-modal'); } else { r.setAttribute('role', 'dialog'); r.setAttribute('aria-modal', 'true'); }
  $('#scrim').hidden = !sheet;
  for (const s of ['#hero', '#chips', '#listsec', '#foot', '#banner']) $(s).inert = sheet;
  document.documentElement.classList.toggle('lock', sheet);
  $('#bbtn').setAttribute('aria-expanded', sheet);
  if (focus === 'open') r.querySelector('.only-sheet').focus({preventScroll: true});
  if (focus === 'close') $('#bbtn').focus({preventScroll: true});
}
WIDE.addEventListener('change', () => syncSheet());

// ---------- dialogs ----------
const dlg = $('#dlg');
let dctx = null, retFk = null;
function openDlg(html, ctx) {
  if (!dlg.open) { const a = document.activeElement; retFk = a && a.dataset ? a.dataset.fk || (a.id ? '#' + a.id : null) : null; }
  dlg.innerHTML = `<form class="dform" method="dialog" novalidate>${html}</form>`; dctx = ctx || {};
  if (!dlg.open) dlg.showModal();
  const af = dlg.querySelector('[autofocus]'); if (af) af.focus();
}
function closeDlg() { if (dlg.open) dlg.close(); }
dlg.addEventListener('close', () => {
  dctx = null;
  const el = retFk && (retFk[0] === '#' ? $(retFk) : document.querySelector(`[data-fk="${retFk}"]`));
  if (el) el.focus({preventScroll: true});
});
// Runs a dialog action. Returning 'keep' leaves the dialog open (for example to show the next step).
function runAction(fn, arg) {
  const err = dlg.querySelector('.err');
  if (err) { err.hidden = true; err.textContent = ''; }
  let out;
  try { out = fn(arg); } catch (e) { return showErr(e); }
  if (out && typeof out.then === 'function') {
    const btns = [...dlg.querySelectorAll('button')], main = dlg.querySelector('button.btn:not(.ghost):not(.danger)[type=submit], button.btn.primary');
    const label = main && main.innerHTML;
    btns.forEach(b => { b.disabled = true; }); if (main) main.textContent = 'Working…';
    out.then(r => { if (r !== 'keep') closeDlg(); else if (dlg.open && main && document.contains(main)) { btns.forEach(b => { b.disabled = false; }); main.innerHTML = label; } },
      e => { btns.forEach(b => { b.disabled = false; }); if (main && document.contains(main)) main.innerHTML = label; showErr(e); });
  } else if (out !== 'keep') closeDlg();
}
function showErr(e) {
  const msg = (e && e.message) || String(e), err = dlg.open && dlg.querySelector('.err');
  if (err) { err.textContent = msg; err.hidden = false; } else toast(msg);
}
// Close on a backdrop click only when the press also started on the backdrop, so that
// selecting text in a field and releasing the mouse outside the dialog does not close it.
let downOnBackdrop = false;
dlg.addEventListener('pointerdown', e => { downOnBackdrop = e.target === dlg; });
dlg.addEventListener('click', e => {
  if (e.target === dlg) { if (downOnBackdrop) closeDlg(); downOnBackdrop = false; return; }
  const b = e.target.closest('[data-dact],[data-step]'); if (!b || !dctx) return;
  if (b.dataset.step) { const inp = dlg.querySelector('[name=qty]'); inp.value = Math.max(0, Math.min(99, (parseInt(inp.value, 10) || 0) + Number(b.dataset.step))) || ''; return; }
  const act = b.dataset.dact;
  if (act === 'cancel') return closeDlg();
  if (dctx[act]) runAction(dctx[act]);
});
dlg.addEventListener('submit', e => {
  e.preventDefault(); if (!dctx || !dctx.submit) return;
  const form = e.target;
  for (const el of form.querySelectorAll('[required]')) if (!String(el.value).trim()) { el.focus(); return showErr(new Error(`${el.closest('label').querySelector('span').textContent} is needed.`)); }
  runAction(dctx.submit, new FormData(form));
});
const actions = (okLabel, extra = '') => `<p class="err" role="alert" hidden></p><div class="dact">${extra}<span class="sp"></span><button type="button" class="btn ghost" data-dact="cancel">Cancel</button><button type="submit" class="btn">${okLabel}</button></div>`;

function openItem(id, catId) {
  if (!S.cats.length) { S.cats.push({id: uid(), name: 'General', icon: 'tag', o: 0, t: now()}); save(); renderAll(); }
  const it = id ? itemOf(id) : {name: '', qty: 0, star: false, cat: catId || S.cats[0].id};
  if (!it) return;
  const opts = S.cats.map(c => `<option value="${c.id}"${c.id === it.cat ? ' selected' : ''}>${esc(c.name)}</option>`).join('');
  openDlg(`<h2 id="dlgh">${id ? 'Edit item' : 'Add item'}</h2>
    <label class="fld"><span>Name</span><input name="name" required maxlength="120" value="${esc(it.name)}" autocomplete="off" ${id ? '' : 'autofocus'}></label>
    <div class="frow"><label class="fld"><span>Category</span><select name="cat">${opts}</select></label>
      <div class="fld"><span id="qlab">Quantity</span><div class="step"><button type="button" data-step="-1" aria-label="Decrease quantity">−</button><input name="qty" type="number" inputmode="numeric" min="0" max="99" value="${it.qty || ''}" placeholder="–" aria-labelledby="qlab"><button type="button" data-step="1" aria-label="Increase quantity">+</button></div></div></div>
    <label class="chk"><input type="checkbox" name="star"${it.star ? ' checked' : ''}><span>Essential<small>Essentials show first in Still to pack and get a star.</small></span></label>
    <label class="chk"><input type="checkbox" name="skip"${it.skip ? ' checked' : ''}><span>Not needed this trip<small>Leaves it on the list but out of the count. Uncheck everything clears it.</small></span></label>
    ${actions(id ? 'Save' : 'Add item', id ? '<button type="button" class="btn danger" data-dact="del">Delete</button>' : '')}`, {
    submit(fd) {
      const name = String(fd.get('name') || '').trim(), cat = String(fd.get('cat'));
      if (!catOf(cat)) throw new Error('That category no longer exists.');
      const v = {name, cat, qty: Math.max(0, Math.min(99, parseInt(fd.get('qty'), 10) || 0)), star: fd.has('star'), skip: fd.has('skip'), t: now()};
      if (v.skip) v.done = false;
      if (id) {
        const cur = itemOf(id); if (!cur) throw new Error('This item was deleted on another device.');
        if (cur.cat !== cat) v.o = nextO(cat);          // moved to another category: goes to its end
        Object.assign(cur, v); S.items.sort(byO);
      } else S.items.push({id: uid(), done: false, o: nextO(cat), ...v});
      save(); renderAll();
      if (!id) toast(`Added "${name}" to ${catOf(cat).name}`);
    },
    del() {
      const snap = snapshot(); S.items = S.items.filter(i => i.id !== id); S.del[id] = now(); save(); renderAll();
      toast(`Deleted "${it.name}"`, snap);
    }
  });
}
function openCat(id) {
  const c = id ? catOf(id) : {name: '', icon: 'tag'};
  if (!c) return;
  const n = id ? S.items.filter(i => i.cat === id).length : 0;
  const icons = Object.keys(TINT).map(k => `<label class="k-${TINT[k]}"><input type="radio" name="icon" value="${k}"${k === iconOf(c) ? ' checked' : ''} aria-label="${ICON_NAMES[k]}"><span class="ic">${ico(k)}</span></label>`).join('');
  const setAll = done => {
    const s = snapshot(), t = now();
    S.items.forEach(i => { if (i.cat === id && !i.skip && i.done !== done) { i.done = done; i.t = t; } });
    save(); renderAll(); toast(`${done ? 'Ticked' : 'Unticked'} everything in ${c.name}`, s);
  };
  openDlg(`<h2 id="dlgh">${id ? 'Edit category' : 'New category'}</h2>
    <label class="fld"><span>Name</span><input name="name" required maxlength="60" value="${esc(c.name)}" autocomplete="off" ${id ? '' : 'autofocus'}></label>
    <fieldset><legend>Icon</legend><div class="icons">${icons}</div></fieldset>
    ${id && n ? `<div class="quick"><button type="button" class="btn ghost" data-dact="packall">${ico('check')}Tick all ${n}</button><button type="button" class="btn ghost" data-dact="unpackall">Untick all</button></div>` : ''}
    ${actions(id ? 'Save' : 'Add category', id ? '<button type="button" class="btn danger" data-dact="del">Delete category</button>' : '')}`, {
    submit(fd) {
      const name = String(fd.get('name') || '').trim(), icon = String(fd.get('icon') || 'tag');
      if (id) { const cur = catOf(id); if (!cur) throw new Error('This category was deleted on another device.'); Object.assign(cur, {name, icon, t: now()}); save(); keepFocus(renderAll); return; }
      const nid = uid(); S.cats.push({id: nid, name, icon, o: S.cats.reduce((m, x) => Math.max(m, x.o + 1), 0), t: now()});
      if (U.filter !== 'all') { U.filter = 'all'; saveUI(); }
      save(); renderAll(); retFk = 'a:' + nid;
      const el = document.getElementById('c-' + nid); if (el) el.scrollIntoView({block: 'center', behavior: RM.matches ? 'auto' : 'smooth'});
    },
    packall() { setAll(true); },
    unpackall() { setAll(false); },
    del() {
      const s = snapshot(), t = now();
      for (const i of S.items) if (i.cat === id) S.del[i.id] = t;
      S.del[id] = t; S.cats = S.cats.filter(x => x.id !== id); S.items = S.items.filter(i => i.cat !== id); save(); renderAll();
      toast(`Deleted ${c.name}` + (n ? ` and its ${plural(n, 'item')}` : ''), s);
    }
  });
}
function openTrip() {
  openDlg(`<h2 id="dlgh">Trip details</h2>
    <label class="fld"><span>Trip name</span><input name="name" maxlength="60" value="${esc(S.trip.name)}" autocomplete="off" placeholder="For example, Lisbon and Porto"></label>
    <label class="fld"><span>Departure date</span><input name="depart" type="date" value="${esc(S.trip.depart)}"></label>
    ${actions('Save')}`, {
    submit(fd) { S.trip = {name: String(fd.get('name') || '').trim() || 'My next trip', depart: String(fd.get('depart') || ''), t: now()}; save(); renderHero(); }
  });
}
function confirmDlg(title, text, ok, fn) {
  openDlg(`<h2 id="dlgh">${esc(title)}</h2><p>${esc(text)}</p>${actions(esc(ok))}`, {submit: fn});
}

// ---------- sync: dialogs ----------
const PASS_HELP = 'At least 12 characters. Four or more random words work well.';
const remember = `<label class="chk"><input type="checkbox" name="remember"><span>Stay unlocked on this device<small>Skips the passphrase next time. Only tick this on your own devices.</small></span></label>`;
function openSync() {
  if (FRAMED) return toast('Open the page directly, not inside another site, to use sync.');
  if (!window.crypto || !crypto.subtle) return toast('Sync needs a secure (https) page.');
  if (mode === 'guest') return syncIntro();
  if (mode === 'locked') return syncUnlock();
  return syncStatus();
}
function syncIntro() {
  openDlg(`<h2 id="dlgh">Sync across devices</h2>
    <p>Sync keeps your list in a private GitHub repository that you own, so it is the same on your phone, tablet and computer. Nothing is sent anywhere else.</p>
    <p>You need an access key. You make it once from a GitHub token, keep it in your password manager, and use it with your passphrase on each device.</p>
    <div class="dact"><button type="button" class="btn ghost" data-dact="create">Create an access key</button><span class="sp"></span><button type="button" class="btn" data-dact="use">I have an access key</button></div>`,
  {create() { syncCreate(); return 'keep'; }, use() { syncUse(); return 'keep'; }});
}
function syncUse() {
  openDlg(`<h2 id="dlgh">Use your access key</h2>
    <label class="fld"><span>Access key</span><textarea name="key" required rows="3" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="TPK1." autofocus></textarea></label>
    <label class="fld"><span>Passphrase</span><input name="pass" type="password" required autocomplete="current-password"></label>
    ${remember}${actions('Unlock')}`, {
    async submit(fd) {
      const key = String(fd.get('key') || '').trim(), p = await Sync.openAccessKey(key, String(fd.get('pass') || ''));
      await connectNew(p, key, fd.has('remember'));
    }
  });
}
function syncCreate() {
  openDlg(`<h2 id="dlgh">Create an access key</h2>
    <p>First make a fine-grained GitHub token that can only reach your private data repository, with Contents set to Read and write. The README explains how.</p>
    <label class="fld"><span>GitHub token</span><input name="token" type="password" required autocomplete="off" spellcheck="false" placeholder="github_pat_…" autofocus></label>
    <label class="fld"><span>Private data repository</span><input name="repo" required autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="owner/repository-name"></label>
    <label class="fld"><span>Profile name</span><input name="profile" required maxlength="40" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="for example, alex"><small>Lowercase letters, numbers and hyphens. Saved as profiles/name.json. One profile per person.</small></label>
    <label class="fld"><span>Passphrase</span><input name="pass" type="password" required autocomplete="new-password"><small>${PASS_HELP}</small></label>
    <label class="fld"><span>Repeat passphrase</span><input name="pass2" type="password" required autocomplete="new-password"></label>
    ${remember}${actions('Create key')}`, {
    async submit(fd) {
      const token = String(fd.get('token') || '').trim(), repo = String(fd.get('repo') || '').trim().replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '');
      const profile = String(fd.get('profile') || '').trim().toLowerCase(), pass = String(fd.get('pass') || '');
      if (!/^github_pat_[A-Za-z0-9_]{20,}$/.test(token)) throw new Error('Use a fine-grained token (it starts with github_pat_). Classic tokens can reach all your repositories, so they are not accepted.');
      if (!Sync.REPO_RE.test(repo)) throw new Error('Write the repository as owner/name, for example alex/packlist-data.');
      if (!Sync.PROFILE_RE.test(profile)) throw new Error('Profile name: use lowercase letters, numbers and hyphens only.');
      if (pass.length < 12) throw new Error('The passphrase needs at least 12 characters.');
      if (pass !== String(fd.get('pass2') || '')) throw new Error('The two passphrases do not match.');
      const payload = {v: 1, token, repo, path: `profiles/${profile}.json`, branch: 'main', profile};
      const key = await Sync.makeAccessKey(payload, pass);
      await connectNew(payload, key, fd.has('remember'));
      syncShowKey(key, true);
      return 'keep';
    }
  });
}
function syncShowKey(key, fresh) {
  openDlg(`<h2 id="dlgh">${fresh ? 'Save your access key' : 'Your access key'}</h2>
    <p>Put this key in your password manager${fresh ? ' now' : ''}, next to your passphrase. To connect another device, open this page there, choose Sync, then I have an access key.</p>
    <p class="note">The key is encrypted with your passphrase. Keep them apart from anything public. Anyone with both can read and change your list.</p>
    <label class="fld"><span>Access key</span><textarea readonly rows="4" class="keybox" spellcheck="false">${esc(key)}</textarea></label>
    <p class="err" role="alert" hidden></p>
    <div class="dact"><button type="button" class="btn ghost" data-dact="copy">${ico('copy')}Copy key</button><span class="sp"></span><button type="button" class="btn" data-dact="cancel">Done</button></div>`,
  {copy() { return copyText(key, 'Access key copied').then(() => 'keep'); }});
}
function syncUnlock() {
  const rec = keyRec() || {};
  openDlg(`<h2 id="dlgh">Unlock sync</h2>
    <p>${rec.label ? `Profile <b>${esc(rec.label)}</b>. ` : ''}Enter your passphrase to sync this list.</p>
    <label class="fld"><span>Passphrase</span><input name="pass" type="password" required autocomplete="current-password" autofocus></label>
    ${remember}
    <p class="err" role="alert" hidden></p>
    <div class="dact"><button type="button" class="btn ghost" data-dact="forget">Forget this device</button><span class="sp"></span><button type="button" class="btn ghost" data-dact="cancel">Cancel</button><button type="submit" class="btn">Unlock</button></div>`, {
    async submit(fd) {
      const p = await Sync.openAccessKey(rec.key, String(fd.get('pass') || ''));
      try { await Sync.checkRepo(p); } catch (e) { if (e.code !== 'offline') throw e; }   // offline: unlock now, sync later
      if (fd.has('remember')) await Sync.rememberDevice(p);
      start(p);
      toast('Sync unlocked');
    },
    forget() { syncForget(); return 'keep'; }
  });
}
function syncStatus() {
  const rec = keyRec() || {};
  const status = syncErr ? esc(syncErr.message) : pushing || pulling ? 'Syncing now.' : dirty ? 'Changes will save in a moment.' : 'Up to date.';
  openDlg(`<h2 id="dlgh">Sync</h2>
    <dl class="dl"><dt>Profile</dt><dd>${esc(rec.label || cfg.profile || 'Unnamed')}</dd>
      <dt>Repository</dt><dd>${esc(cfg.repo)}</dd>
      <dt>Last synced</dt><dd>${lastSync ? fmtStamp(lastSync) : 'Not yet'}</dd>
      <dt>Status</dt><dd>${status}</dd></dl>
    <p class="err" role="alert" hidden></p>
    <div class="quick"><button type="button" class="btn ghost" data-dact="now">Sync now</button><button type="button" class="btn ghost" data-dact="showkey">Show access key</button></div>
    <div class="dact"><button type="button" class="btn ghost" data-dact="lock">${ico('lock')}Lock</button><button type="button" class="btn danger" data-dact="forget">Forget this device</button><span class="sp"></span><button type="button" class="btn" data-dact="cancel">Close</button></div>`, {
    async now() {
      await refresh(); if (dirty) await flush();
      if (syncErr) throw syncErr;
      toast('Synced'); return undefined;
    },
    showkey() { syncShowKey(rec.key, false); return 'keep'; },
    async lock() { if (dirty) await flush(); stop('locked'); toast('Sync locked. Your passphrase is needed to sync again.'); },
    forget() { syncForget(); return 'keep'; }
  });
}
function syncForget() {
  confirmDlg('Forget this device?', (dirty ? 'Some changes have not reached GitHub yet and will be lost. ' : '')
    + 'This removes the access key and the saved copy of your list from this browser. Your list stays in your repository.', 'Forget device', async () => {
    await Sync.forgetDevice(); lsDel(LS.key); lsDel(LS.profile);
    stop('guest');
    const g = lsGet(LS.guest); S = validList(g) ? fixList(g) : starter();
    sha = null; dirty = false; lastSync = 0;
    renderAll(); toast('This device is no longer connected');
  });
}
function copyText(text, done) {
  if (!navigator.clipboard) return Promise.reject(new Error('Copying is not available here. Select the text and copy it.'));
  return navigator.clipboard.writeText(text).then(() => toast(done), () => { throw new Error('The browser blocked copying. Select the text and copy it.'); });
}

// ---------- sync: engine ----------
async function connectNew(payload, key, keep) {
  await Sync.checkRepo(payload);
  const r = await Sync.pull(payload);
  lsSet(LS.key, {key, label: payload.profile || ''});
  if (keep) await Sync.rememberDevice(payload); else await Sync.forgetDevice();
  lsDel(LS.profile);
  if (r.doc) { S = normOrder(r.doc); sha = r.sha; dirty = false; lastSync = now(); }
  else { const t = now(); [...S.cats, ...S.items].forEach(x => { x.t = t; }); S.trip.t = t; S.del = {}; sha = null; dirty = true; }
  start(payload, true);
  renderAll();
  toast(r.doc ? `Loaded your ${payload.profile || ''} list`.replace('  ', ' ') : 'Started a new synced list from this one');
}
function start(payload, skipPull) {
  cfg = payload; mode = 'on'; syncErr = null;
  persistProfile(); renderAll();
  if (!skipPull) refresh(); else if (dirty) flush();
}
function stop(next) {
  clearTimeout(pushTimer); clearTimeout(retryTimer);
  cfg = null; mode = next; syncErr = null;
  if (next === 'locked') Sync.forgetDevice();
  renderAll();
}
function schedulePush(delay = 4000) { clearTimeout(pushTimer); pushTimer = setTimeout(() => flush(), delay); }
function retryLater() { clearTimeout(retryTimer); retryTimer = setTimeout(() => { if (mode === 'on') (dirty ? flush() : refresh()); }, 30000); }
function applyMerged(next) { S.trip = next.trip; S.cats = next.cats; S.items = next.items; S.del = next.del; keepFocus(renderAll); }
async function flush(keepalive) {
  clearTimeout(pushTimer);
  if (mode !== 'on' || !dirty) return;
  if (pushing || pulling) { queued = true; return; }
  pushing = true; renderSyncPill();
  const startRev = rev;
  try {
    for (let n = 0; ; n++) {
      const newSha = await Sync.push(cfg, S, sha, keepalive);
      if (newSha) { sha = newSha; break; }
      if (n >= 3) throw new Sync.SyncError('conflict', 'The list kept changing on another device. Will try again shortly.');
      const r = await Sync.pull(cfg);                   // someone else saved first: merge their copy
      if (r.doc) applyMerged(Sync.merge(S, r.doc));
      sha = r.sha;
    }
    dirty = rev !== startRev; lastSync = now(); syncErr = null;
  } catch (e) {
    syncErr = e; if (['offline', 'rate', 'conflict'].includes(e.code)) retryLater();
  }
  pushing = false; persistProfile(); renderSyncPill(); renderSaved();
  if (queued || (dirty && !syncErr)) { queued = false; schedulePush(1500); }
}
async function refresh() {
  if (mode !== 'on' || pushing || pulling) return;
  pulling = true; renderSyncPill();
  try {
    const r = await Sync.pull(cfg);
    if (!r.doc) { sha = null; dirty = true; }
    else if (r.sha !== sha || dirty) {
      const merged = Sync.merge(S, r.doc);
      if (!Sync.same(merged, r.doc)) dirty = true;
      sha = r.sha;
      if (!Sync.same(merged, S)) applyMerged(merged);
    }
    lastSync = now(); syncErr = null;
  } catch (e) {
    syncErr = e; if (['offline', 'rate'].includes(e.code)) retryLater();
  }
  pulling = false; persistProfile(); renderSyncPill(); renderSaved();
  if (dirty && !syncErr) schedulePush(500);
  if (queued) { queued = false; flush(); }
}
document.addEventListener('visibilitychange', () => {
  if (mode !== 'on') return;
  if (document.visibilityState === 'hidden') { if (dirty) flush(true); }
  else refresh();
});
setInterval(() => { if (mode === 'on' && document.visibilityState === 'visible' && !dirty) refresh(); }, 60000);

// ---------- misc actions ----------
function jumpTo(id) {
  const c = catOf(id); if (!c) return;
  let ch = false;
  if (U.collapsed[id]) { delete U.collapsed[id]; ch = true; }
  if (q) { q = ''; $('#q').value = ''; ch = true; }
  if (U.filter !== 'all' && !S.items.some(i => i.cat === id && (U.filter === 'todo' ? !i.done && !i.skip : i.done))) { U.filter = 'all'; ch = true; }
  if (ch) { saveUI(); renderList(); }
  const el = document.getElementById('c-' + id); if (!el) return;
  el.scrollIntoView({behavior: RM.matches ? 'auto' : 'smooth', block: 'start'});
  el.querySelector('.ctog').focus({preventScroll: true});
  el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
}
function copyRemaining() {
  const todo = S.items.filter(i => !i.done && !i.skip && catOf(i.cat));
  if (!todo.length) return toast('Nothing left to pack');
  let txt = `Still to pack (${todo.length})`;
  for (const c of S.cats) {
    const its = todo.filter(i => i.cat === c.id); if (!its.length) continue;
    txt += `\n\n${c.name}\n` + its.map(i => `- ${i.name}${i.qty ? ' ×' + i.qty : ''}${i.star ? ' (essential)' : ''}`).join('\n');
  }
  copyText(txt, 'Copied the still to pack list').catch(e => toast(e.message));
}

// ---------- events ----------
let later = 0;
document.addEventListener('change', e => {
  const t = e.target; if (t.dataset.act !== 'toggle') return;
  const i = itemOf(t.dataset.id); if (!i) return;
  i.done = t.checked; if (i.done) i.skip = false; i.t = now(); save();
  const fromRemain = t.dataset.fk.startsWith('r:'), li = t.closest('li');
  li.classList.toggle('done', i.done);
  renderHero(); renderChips(); renderBanner();
  const hides = !fromRemain && ((U.filter === 'todo' && i.done) || (U.filter === 'done' && !i.done));
  if (fromRemain || hides) {
    li.classList.add('leaving');
    if (fromRemain) keepFocus(renderList); else renderRemain();
    renderSeg();
    clearTimeout(later);
    later = setTimeout(() => keepFocus(() => { renderList(); renderRemain(); }), 550);
  } else keepFocus(() => { renderList(); renderRemain(); });
});
document.addEventListener('submit', e => {
  const f = e.target; if (!f.classList.contains('add')) return;
  e.preventDefault();
  const inp = f.querySelector('input'), name = inp.value.trim(); if (!name || !catOf(f.dataset.cat)) return;
  S.items.push({id: uid(), cat: f.dataset.cat, name: name.slice(0, 120), qty: 0, star: false, done: false, skip: false, o: nextO(f.dataset.cat), t: now()}); save();
  keepFocus(() => { renderList(); renderRemain(); renderHero(); renderChips(); renderBanner(); });
  toast(`Added "${name}"`);
});
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b || b.dataset.act === 'toggle' || dlg.contains(b)) return;
  const act = b.dataset.act, id = b.dataset.id, cat = b.dataset.cat;
  if (act === 'jump') jumpTo(cat);
  else if (act === 'collapse') { if (U.collapsed[cat]) delete U.collapsed[cat]; else U.collapsed[cat] = 1; saveUI(); keepFocus(renderList); }
  else if (act === 'editcat') openCat(cat);
  else if (act === 'newcat') openCat(null);
  else if (act === 'edit') openItem(id);
  else if (act === 'skip') {
    const i = itemOf(id); if (!i) return;
    const s = snapshot(); i.skip = !i.skip; if (i.skip) i.done = false; i.t = now(); save();
    keepFocus(renderAll);
    toast(i.skip ? `"${i.name}" marked not needed` : `"${i.name}" is needed again`, s);
  }
  else if (act === 'arrange') setArrange(!arrange);
  else if (act === 'mv') {
    const fk = b.dataset.fk, kind = b.dataset.kind;
    if (!move(kind, id, Number(b.dataset.dir))) return;
    renderList();
    const el = document.querySelector(`[data-fk="${fk}"]:not([disabled])`) || document.querySelector(`[data-fk="g:${id}"]`);
    if (el) { el.focus({preventScroll: true}); el.scrollIntoView({block: 'nearest'}); }
  }
  else if (act === 'foldall' || act === 'openall') {
    for (const c of S.cats) { if (act === 'foldall') U.collapsed[c.id] = 1; else delete U.collapsed[c.id]; }
    saveUI(); renderList();
  }
  else if (act === 'additem') openItem(null);
  else if (act === 'filter') { U.filter = b.dataset.f; saveUI(); keepFocus(renderList); }
  else if (act === 'trip') openTrip();
  else if (act === 'sync') openSync();
  else if (act === 'openremain') { sheet = true; syncSheet('open'); }
  else if (act === 'closeremain') { sheet = false; syncSheet('close'); }
  else if (act === 'copy') copyRemaining();
  else if (act === 'uncheckall') {
    if (!S.items.some(i => i.done || i.skip)) return toast('Nothing is ticked yet');
    const s = snapshot(), t = now(); S.items.forEach(i => { if (i.done || i.skip) { i.done = false; i.skip = false; i.t = t; } }); save(); renderAll();
    toast('Unticked every item and cleared not needed marks', s);
  }
  else if (act === 'reset') confirmDlg('Restore the starter list?', 'This replaces your categories and items with the starter list. Your trip name and date stay. You can undo straight after.', 'Restore', () => {
    const s = snapshot(); S = starter(S.trip); save(); renderAll(); toast('Starter list restored', s);
  });
  else if (act === 'undo' && undoSnap) {
    restore(undoSnap); undoSnap = null; save(); renderAll();
    $('#toast').classList.remove('show'); toast('Undone');
  }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && sheet && !dlg.open) { sheet = false; syncSheet('close'); } });
$('#q').addEventListener('input', e => { q = e.target.value; renderList(); });
$('#ver').textContent = 'v' + VERSION;

renderAll(); syncSheet();
const ro = new ResizeObserver(() => { if (($('#cgrid').clientWidth >= 700 ? 2 : 1) !== lastCols) keepFocus(renderList); });
ro.observe($('#cgrid'));
// Offline: keep the app's files on the device, and sync as soon as the connection returns.
if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
window.addEventListener('online', () => { if (mode === 'on') { syncErr = null; dirty ? flush() : refresh(); } });
// Reconnect a device that chose "stay unlocked".
if (mode === 'locked' && !FRAMED && window.crypto && crypto.subtle) {
  Sync.recallDevice().then(p => { if (p && mode === 'locked') start(p); });
}
})();

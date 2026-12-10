/* Travel packlist: access keys, device memory and GitHub storage.
   No third-party code. Uses only the browser's Web Crypto, IndexedDB and fetch. */
'use strict';
(() => {
  const API = 'https://api.github.com';
  const KEY_PREFIX = 'TPK1.';
  const KDF_ITERATIONS = 600000;            // PBKDF2-SHA256, OWASP 2023 guidance
  const enc = new TextEncoder(), dec = new TextDecoder();

  class SyncError extends Error {
    constructor(code, message) { super(message); this.code = code; }
  }

  // ---------- encoding helpers ----------
  function toB64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function fromB64(str) {
    const s = atob(String(str).replace(/\s+/g, ''));
    const b = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
    return b;
  }
  const toB64u = bytes => toB64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const fromB64u = str => fromB64(str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4));

  // ---------- access keys (token + location, encrypted with a passphrase) ----------
  const REPO_RE = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
  const PATH_RE = /^(?!.*\.\.)[A-Za-z0-9._\/-]{1,200}\.json$/;
  const PROFILE_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

  function checkPayload(p) {
    if (!p || typeof p !== 'object' || typeof p.token !== 'string' || p.token.length < 20 ||
        !REPO_RE.test(p.repo || '') || !PATH_RE.test(p.path || '') || !/^[A-Za-z0-9._\/-]{1,100}$/.test(p.branch || '')) {
      throw new SyncError('badkey', 'This access key is damaged or from an unknown version.');
    }
    return {v: 1, token: p.token, repo: p.repo, path: p.path, branch: p.branch, profile: String(p.profile || '').slice(0, 40)};
  }
  async function passKey(pass, salt) {
    const base = await crypto.subtle.importKey('raw', enc.encode(pass.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({name: 'PBKDF2', salt, iterations: KDF_ITERATIONS, hash: 'SHA-256'},
      base, {name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']);
  }
  async function makeAccessKey(payload, pass) {
    const p = checkPayload(payload);
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({name: 'AES-GCM', iv, additionalData: enc.encode(KEY_PREFIX)},
      await passKey(pass, salt), enc.encode(JSON.stringify(p))));
    const out = new Uint8Array(28 + ct.length);
    out.set(salt); out.set(iv, 16); out.set(ct, 28);
    return KEY_PREFIX + toB64u(out);
  }
  async function openAccessKey(key, pass) {
    const k = String(key || '').replace(/\s+/g, '');
    if (!k.startsWith(KEY_PREFIX)) throw new SyncError('badkey', 'That is not an access key. Access keys start with TPK1.');
    let raw;
    try { raw = fromB64u(k.slice(KEY_PREFIX.length)); } catch (e) { raw = null; }
    if (!raw || raw.length < 60) throw new SyncError('badkey', 'The access key looks cut short. Copy it again in full.');
    let text;
    try {
      const pt = await crypto.subtle.decrypt({name: 'AES-GCM', iv: raw.slice(16, 28), additionalData: enc.encode(KEY_PREFIX)},
        await passKey(pass, raw.slice(0, 16)), raw.slice(28));
      text = dec.decode(pt);
    } catch (e) {
      throw new SyncError('passphrase', 'Wrong passphrase, or the access key was not copied in full.');
    }
    let p;
    try { p = JSON.parse(text); } catch (e) { throw new SyncError('badkey', 'This access key is damaged.'); }
    return checkPayload(p);
  }

  // ---------- "stay unlocked on this device" ----------
  // The decrypted settings are re-encrypted with a random, non-extractable key that lives in
  // IndexedDB. Scripts can use that key but cannot export it, so a copied storage dump is useless.
  const DB_NAME = 'travel-packlist', STORE = 'keys';
  function idb(mode, fn) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open(DB_NAME, 1);
      open.onupgradeneeded = () => open.result.createObjectStore(STORE);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result, tx = db.transaction(STORE, mode), req = fn(tx.objectStore(STORE));
        tx.oncomplete = () => { db.close(); resolve(req ? req.result : undefined); };
        tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
      };
    });
  }
  async function rememberDevice(payload) {
    const key = await crypto.subtle.generateKey({name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({name: 'AES-GCM', iv}, key, enc.encode(JSON.stringify(checkPayload(payload))));
    await idb('readwrite', st => st.put({key, iv, ct}, 'device'));
  }
  async function recallDevice() {
    try {
      const rec = await idb('readonly', st => st.get('device'));
      if (!rec) return null;
      const pt = await crypto.subtle.decrypt({name: 'AES-GCM', iv: rec.iv}, rec.key, rec.ct);
      return checkPayload(JSON.parse(dec.decode(pt)));
    } catch (e) { return null; }
  }
  async function forgetDevice() {
    try { await idb('readwrite', st => st.delete('device')); } catch (e) { /* nothing stored */ }
  }

  // ---------- GitHub contents API ----------
  function fileUrl(cfg, withRef) {
    const path = cfg.path.split('/').map(encodeURIComponent).join('/');
    return `${API}/repos/${cfg.repo}/contents/${path}` + (withRef ? `?ref=${encodeURIComponent(cfg.branch)}` : '');
  }
  async function request(cfg, url, opt = {}) {
    const headers = {Accept: opt.accept || 'application/vnd.github+json', Authorization: 'Bearer ' + cfg.token};
    if (opt.body) headers['Content-Type'] = 'application/json';
    try {
      // no-cache: always revalidate with GitHub (unchanged answers come back as a free 304)
      return await fetch(url, {method: opt.method || 'GET', body: opt.body, headers, cache: 'no-cache',
        referrerPolicy: 'no-referrer', credentials: 'omit', keepalive: !!opt.keepalive});
    } catch (e) {
      throw new SyncError('offline', 'Could not reach GitHub. Changes are kept on this device and will sync later.');
    }
  }
  async function failure(res) {
    let msg = '';
    try { msg = (await res.json()).message || ''; } catch (e) { /* no body */ }
    if (res.status === 401) return new SyncError('auth', 'GitHub did not accept the token. It may have expired or been revoked. Make a new access key.');
    if (res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0')) {
      return new SyncError('rate', 'GitHub is limiting requests for a while. Sync will try again later.');
    }
    if (res.status === 403) return new SyncError('forbidden', 'The token is not allowed to do this. It needs Contents: Read and write on the data repository.');
    if (res.status === 404) return new SyncError('notfound', 'Repository or branch not found, or the token cannot see it.');
    return new SyncError('http', `GitHub answered ${res.status}${msg ? ': ' + msg : ''}.`);
  }

  async function pull(cfg) {
    const res = await request(cfg, fileUrl(cfg, true));
    if (res.status === 404) {
      const repo = await request(cfg, `${API}/repos/${cfg.repo}`);
      if (repo.ok) return {doc: null, sha: null};       // repository is fine, the profile file is new
      throw await failure(repo);
    }
    if (!res.ok) throw await failure(res);
    const meta = await res.json();
    if (Array.isArray(meta) || meta.type !== 'file') throw new SyncError('format', 'The profile path is a folder, not a file.');
    let text;
    if (meta.encoding === 'base64' && meta.content) text = dec.decode(fromB64(meta.content));
    else {
      const raw = await request(cfg, fileUrl(cfg, true), {accept: 'application/vnd.github.raw+json'});
      if (!raw.ok) throw await failure(raw);
      text = await raw.text();
    }
    let doc;
    try { doc = JSON.parse(text); } catch (e) { throw new SyncError('format', 'The saved list in the repository is not valid JSON.'); }
    return {doc: fromDoc(doc), sha: meta.sha};
  }
  // Returns the new file sha, or null when the file changed on GitHub since `sha` (a conflict).
  async function push(cfg, state, sha, keepalive) {
    const body = JSON.stringify({
      message: 'Update packing list',
      content: toB64(enc.encode(JSON.stringify(toDoc(state), null, 2) + '\n')),
      branch: cfg.branch,
      ...(sha ? {sha} : {})
    });
    const res = await request(cfg, fileUrl(cfg, false), {method: 'PUT', body, keepalive: keepalive && body.length < 60000});
    if (res.status === 409) return null;
    if (res.status === 422) {
      let msg = '';
      try { msg = (await res.clone().json()).message || ''; } catch (e) { /* ignore */ }
      if (/sha/i.test(msg)) return null;
    }
    if (!res.ok) throw await failure(res);
    return (await res.json()).content.sha;
  }

  // ---------- file format ----------
  const str = (v, max) => String(v == null ? '' : v).slice(0, max);
  const num = v => (Number.isFinite(+v) && +v > 0 ? Math.floor(+v) : 0);
  function toDoc(s) {
    return {
      format: 'travel-packlist', version: 1, updated: new Date().toISOString(),
      trip: {name: s.trip.name, depart: s.trip.depart, t: s.trip.t || 0},
      categories: s.cats.map((c, n) => ({id: c.id, name: c.name, icon: c.icon, o: Number.isFinite(c.o) ? c.o : n, t: c.t || 0})),
      items: s.items.map((i, n) => ({id: i.id, cat: i.cat, name: i.name, qty: i.qty || 0, star: !!i.star, done: !!i.done, skip: !!i.skip, o: Number.isFinite(i.o) ? i.o : n, t: i.t || 0})),
      deleted: s.del || {}
    };
  }
  function fromDoc(d) {
    if (!d || d.format !== 'travel-packlist') throw new SyncError('format', 'The file in the repository is not a Travel packlist file.');
    const ids = new Set();
    const id = v => { const x = str(v, 40); return /^[A-Za-z0-9_-]+$/.test(x) && !ids.has(x) ? (ids.add(x), x) : null; };
    const ord = (v, n) => (Number.isFinite(v) ? v : n);   // files from v1.0.0 have no order field
    const cats = (Array.isArray(d.categories) ? d.categories : []).map((c, n) => ({id: id(c.id), name: str(c.name, 60) || 'Untitled', icon: str(c.icon, 20) || 'tag', o: ord(c.o, n), t: num(c.t)})).filter(c => c.id);
    const catIds = new Set(cats.map(c => c.id));
    const items = (Array.isArray(d.items) ? d.items : []).map((i, n) => ({id: id(i.id), cat: str(i.cat, 40), name: str(i.name, 120) || 'Untitled',
      qty: Math.min(99, num(i.qty)), star: !!i.star, done: !!i.done, skip: !!i.skip, o: ord(i.o, n), t: num(i.t)})).filter(i => i.id && catIds.has(i.cat));
    const del = {};
    if (d.deleted && typeof d.deleted === 'object') for (const [k, v] of Object.entries(d.deleted)) if (/^[A-Za-z0-9_-]{1,40}$/.test(k)) del[k] = num(v);
    const trip = d.trip || {};
    return {trip: {name: str(trip.name, 60) || 'My next trip', depart: /^\d{4}-\d{2}-\d{2}$/.test(trip.depart || '') ? trip.depart : '', t: num(trip.t)}, cats, items, del};
  }

  // ---------- merging two copies of a list ----------
  // Each item and category carries `t`, the time it last changed. Deletions leave a tombstone
  // in `del`. The newer edit of each item wins, so ticks made on two devices both survive.
  const TOMBSTONE_DAYS = 120;
  function merge(local, remote) {
    const del = {...(remote.del || {})};
    for (const [k, v] of Object.entries(local.del || {})) del[k] = Math.max(del[k] || 0, v);
    const cutoff = Date.now() - TOMBSTONE_DAYS * 864e5;
    for (const k of Object.keys(del)) if (del[k] < cutoff) delete del[k];
    const list = (a, b) => {
      const inB = new Map(b.map(x => [x.id, x])), seen = new Set(), out = [];
      for (const x of a) {
        const y = inB.get(x.id), w = y && (y.t || 0) > (x.t || 0) ? y : x;
        seen.add(x.id);
        if (!(del[x.id] >= (w.t || 0))) out.push({...w});
      }
      for (const y of b) if (!seen.has(y.id) && !(del[y.id] >= (y.t || 0))) out.push({...y});
      return out;
    };
    // `o` is each entry's position; the newer edit carries it, so reordering syncs too
    const byO = (x, y) => (x.o || 0) - (y.o || 0);
    const cats = list(local.cats, remote.cats).sort(byO), catIds = new Set(cats.map(c => c.id));
    const items = list(local.items, remote.items).filter(i => catIds.has(i.cat)).sort(byO);
    const trip = (remote.trip.t || 0) > (local.trip.t || 0) ? {...remote.trip} : {...local.trip};
    return {trip, cats, items, del};
  }
  const byId = (x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0);
  const same = (a, b) => JSON.stringify([a.trip, [...a.cats].sort(byId), [...a.items].sort(byId)]) ===
    JSON.stringify([b.trip, [...b.cats].sort(byId), [...b.items].sort(byId)]);

  // The data repository must stay private: refuse to sync into a public one.
  async function checkRepo(cfg) {
    const res = await request(cfg, `${API}/repos/${cfg.repo}`);
    if (!res.ok) throw await failure(res);
    const info = await res.json();
    if (!info.private) throw new SyncError('public', `${cfg.repo} is public. Your list must live in a private repository, so sync is off until it is made private.`);
    return info;
  }

  window.PackSync = {SyncError, makeAccessKey, openAccessKey, rememberDevice, recallDevice, forgetDevice, checkRepo, pull, push, merge, same, PROFILE_RE, REPO_RE};
})();

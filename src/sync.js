'use strict';
// Sinkronisasi lewat Google Drive milik pengguna sendiri (folder khusus aplikasi, tidak terlihat di Drive).
//  - Tiap PC hanya menulis berkasnya sendiri (kina-sync-<perangkat>.json) dan membaca berkas PC lain,
//    jadi dua PC tidak pernah saling menimpa.
//  - Penggabungan per tugas, catatan, acara, dan warna: perubahan terakhir menang, hapusan diingat 180 hari.
//  - Yang disimpan di PC: token Google (dienkripsi Windows) dan daftar jejak perubahan, bukan salinan data.
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const LISTS = ['todos.json', 'projects.json', 'notes.json', 'events.json', 'calc-history.json'];
const PREFS_FILE = 'prefs';
const PREF_KEYS = ['theme.widget', 'theme.robot', 'theme.body', 'rgb.on', 'rgb.period', 'rgb.targets'];
const SAMPLE_IDS = new Set(['t-1', 't-2', 't-3', 'proj-work', 'proj-home', 'note-1']);
const CALC_MAX = 40;
const TOMBSTONE_MS = 180 * 86400000;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const LOGIN_TIMEOUT_MS = 5 * 60000;
const SCOPE_DRIVE = 'https://www.googleapis.com/auth/drive.appdata';
const PREFIX = 'kina-sync-';

const GOOGLE = {
  auth: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  drive: 'https://www.googleapis.com/drive/v3',
  upload: 'https://www.googleapis.com/upload/drive/v3'
};

// ---------- Penggabungan (tanpa jaringan, diuji tersendiri) ----------
function stable(v) {
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}
const hashOf = (v) => crypto.createHash('sha1').update(stable(v)).digest('hex').slice(0, 16);
const validItem = (it) => Boolean(it) && typeof it === 'object' && !Array.isArray(it) && typeof it.id === 'string' && it.id.length > 0 && it.id.length < 200;
const asList = (v) => (Array.isArray(v) ? v.filter(validItem) : []);
const newer = (a, b) => a.t > b.t || (a.t === b.t && a.h > b.h);
function ownTime(it) {
  for (const k of ['updated', 'completedAt', 'lastDone', 'created', 'date']) {
    const t = it[k] ? new Date(it[k]).getTime() : NaN;
    if (Number.isFinite(t)) return t;
  }
  return 1;
}

// Catat perubahan daftar next terhadap prev ke jejak entries. Hapusan hanya diakui bila barangnya memang ada di prev,
// supaya berkas yang hilang atau rusak tidak dibaca sebagai "semuanya dihapus".
function trackList(entries, prev, next, now) {
  let changed = false;
  const seen = new Set();
  for (const it of asList(next)) {
    seen.add(it.id);
    const h = hashOf(it);
    const e = entries[it.id];
    if (e && !e.del && e.h === h) continue;
    entries[it.id] = { t: Math.max(now, e ? e.t + 1 : 0), h };
    changed = true;
  }
  for (const it of asList(prev)) {
    const e = entries[it.id];
    if (seen.has(it.id) || (e && e.del)) continue;
    entries[it.id] = { t: Math.max(now, e ? e.t + 1 : 0), h: '', del: true };
    changed = true;
  }
  return changed;
}

// Gabungkan catatan PC lain ke daftar lokal. Kembalian: daftar baru dan perubahan yang diterapkan.
function mergeList(file, list, entries, remotes, first) {
  const best = new Map();
  for (const r of remotes) {
    for (const [id, x] of Object.entries(r || {})) {
      if (!x || !Number.isFinite(x.t) || (!x.del && (!validItem(x.v) || x.v.id !== id))) continue;
      const c = { t: x.t, h: x.del ? '' : hashOf(x.v), del: Boolean(x.del), v: x.v };
      const b = best.get(id);
      if (!b || newer(c, b)) best.set(id, c);
    }
  }
  let out = asList(list).slice();
  const changes = [];
  const extra = [];
  for (const [id, r] of best) {
    const e = entries[id];
    const at = out.findIndex((x) => x.id === id);
    const mine = at >= 0 ? out[at] : null;
    let take = !e || newer(r, e);
    if (first && mine && !r.del && e && e.h !== r.h) {
      // baru disambungkan dan isinya beda: yang di awan dipakai, catatan yang ada isinya disimpan sebagai salinan
      take = true;
      const text = String(mine.text || '').trim();
      if (file === 'notes.json' && text && text !== String(r.v.text || '').trim() && !/^Tulis apa saja di sini/.test(text)) {
        extra.push({ ...mine, id: 'note-' + Date.now() + '-' + crypto.randomBytes(3).toString('hex'), name: (mine.name || 'Catatan') + ' (dari PC ini)' });
      }
    }
    if (!take) continue;
    if (e && e.h === r.h && Boolean(e.del) === r.del) { entries[id] = { ...e, t: Math.max(e.t, r.t) }; continue; }
    changes.push({ id, before: mine ? hashOf(mine) : null, after: r.del ? null : r.v });
    entries[id] = r.del ? { t: r.t, h: '', del: true } : { t: r.t, h: r.h };
    if (r.del) { if (at >= 0) out.splice(at, 1); } else if (at >= 0) out[at] = r.v; else out.unshift(r.v);
  }
  for (const it of extra) {
    out.unshift(it);
    entries[it.id] = { t: Date.now(), h: hashOf(it) };
    changes.push({ id: it.id, before: null, after: it });
  }
  if (file === 'calc-history.json') {
    out.sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
    for (const it of out.slice(CALC_MAX)) { entries[it.id] = { t: Math.max(Date.now(), entries[it.id] ? entries[it.id].t + 1 : 0), h: '', del: true }; changes.push({ id: it.id, before: hashOf(it), after: null }); }
    out = out.slice(0, CALC_MAX);
  }
  return { list: out, changes };
}

// Panel menyimpan daftar yang belum memuat hasil sync terakhir: tempelkan lagi perubahan yang belum dilihatnya
function rebase(list, changes) {
  const out = asList(list).slice();
  for (const c of changes) {
    const at = out.findIndex((x) => x.id === c.id);
    const now = at >= 0 ? hashOf(out[at]) : null;
    if (now !== c.before) continue; // diubah juga di panel: ketikan pengguna menang
    if (!c.after) out.splice(at, 1);
    else if (at >= 0) out[at] = c.after;
    else out.unshift(c.after);
  }
  return out;
}

// ---------- Mesin sync ----------
function createSync(ctx) {
  const { dataDir, loadJSON, saveJSON, log, fetch, openExternal, crypt, client, getPrefs, prefDefaults = {}, applyPrefs, onApplied, onStatus, snapshot } = ctx;
  const G = { ...GOOGLE, ...(ctx.endpoints || {}) };
  const TOKEN_FILE = path.join(dataDir, 'google-account.bin');
  const configured = Boolean(client && client.client_id && client.client_secret);

  let account = null;   // { email, refresh }
  let access = null;    // { token, until }
  let state = null;     // { device, email, entries, files, sent, first, lastSync }
  let rev = 0;
  let applied = [];     // [{ rev, file, changes }]
  let running = null;
  let again = false;
  let saveTimer = null;
  let login = null;
  const status = { configured, email: '', phase: 'out', error: '', lastSync: 0 };

  function setStatus(patch) { Object.assign(status, patch); onStatus({ ...status }); }
  function saveState() { saveJSON('sync-state.json', state); }
  function freshState(email) {
    return { device: crypto.randomBytes(8).toString('hex'), email, entries: {}, files: {}, sent: '', first: true, lastSync: 0 };
  }

  function loadAccount() {
    try {
      const raw = JSON.parse(crypt.decrypt(fs.readFileSync(TOKEN_FILE)));
      if (raw && typeof raw.refresh === 'string' && raw.refresh) account = { email: String(raw.email || ''), refresh: raw.refresh };
    } catch { account = null; }
  }
  function storeAccount() {
    const tmp = TOKEN_FILE + '.tmp';
    fs.writeFileSync(tmp, crypt.encrypt(JSON.stringify(account)));
    fs.renameSync(tmp, TOKEN_FILE);
  }

  // ---------- Jejak perubahan lokal ----------
  // Warna bawaan bukan pilihan pengguna: tidak boleh menimpa warna yang sudah dipilih di PC lain
  const isDefaultPref = (id, value) => prefDefaults[id] !== undefined && stable(prefDefaults[id]) === stable(value);
  const chosen = (remote) => Object.fromEntries(Object.entries(remote || {}).filter(([id, x]) => !(x && x.t <= 1 && !x.del && x.v && isDefaultPref(id, x.v.value))));
  const entriesOf = (file) => (state.entries[file] = state.entries[file] || {});
  function prefItems() {
    const p = getPrefs();
    return PREF_KEYS.filter((k) => p[k] !== undefined).map((k) => ({ id: k, value: p[k] }));
  }
  function schedule(ms = 6000) {
    if (!account) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => sync().catch(() => {}), ms);
  }

  // Dipanggil untuk tiap penyimpanan dari panel. Mengembalikan daftar yang benar-benar harus disimpan.
  function onSave(file, data, seenRev) {
    if (!account || !state || !LISTS.includes(file) || !Array.isArray(data)) return { data, reload: false };
    const missed = applied.filter((a) => a.file === file && a.rev > (Number(seenRev) || 0)).flatMap((a) => a.changes);
    const next = missed.length ? rebase(data, missed) : data;
    if (trackList(entriesOf(file), loadJSON(file, null), next, Date.now())) { saveState(); schedule(); }
    return { data: next, reload: missed.length > 0 };
  }
  function onPref(key) {
    if (!account || !state || !PREF_KEYS.includes(key)) return;
    if (trackList(entriesOf(PREFS_FILE), [], prefItems(), Date.now())) { saveState(); schedule(); }
  }

  // Cocokkan jejak dengan isi berkas, saat aplikasi dibuka dan sebelum tiap putaran. Yang hilang tidak dianggap
  // dihapus: jejaknya dilepas supaya diambil lagi dari Drive. Isi yang berganti di luar panel:
  //  - Player sengaja mengimpor atau memulihkan cadangan (state.restored): isi itu dianggap perubahan terbaru.
  //  - berkas rusak lalu jatuh ke cadangan lama: isi itu dianggap lama, jadi yang di Drive menang.
  function scanAll() {
    const now = Date.now();
    for (const file of [...LISTS, PREFS_FILE]) {
      const list = file === PREFS_FILE ? prefItems() : asList(loadJSON(file, null));
      const entries = entriesOf(file);
      if (state.first) {
        for (const it of list) {
          if (entries[it.id]) continue;
          const t = file === PREFS_FILE ? (isDefaultPref(it.id, it.value) ? 0 : 1) : SAMPLE_IDS.has(it.id) ? 1 : Math.min(now, ownTime(it));
          entries[it.id] = { t, h: hashOf(it) };
        }
        continue;
      }
      const have = new Set(list.map((x) => x.id));
      for (const [id, e] of Object.entries(entries)) if (!e.del && !have.has(id)) { delete entries[id]; state.files = {}; state.recover = true; }
      if (state.restored) { trackList(entries, [], list, now); continue; }
      for (const it of list) {
        const e = entries[it.id], h = hashOf(it);
        if (e && !e.del && e.h === h) continue;
        entries[it.id] = { t: file === PREFS_FILE ? now : 1, h };
        if (file !== PREFS_FILE) { state.files = {}; state.recover = true; }
      }
    }
    state.restored = false;
    saveState();
  }
  // Dipanggil sesudah impor atau pemulihan cadangan, sebelum aplikasi dibuka ulang
  function dataReplaced() {
    if (!state) return;
    state.restored = true;
    saveState();
  }

  // ---------- Google ----------
  async function form(url, body) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() });
    const j = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, j };
  }
  function needLogin(message) {
    access = null;
    const e = new Error(message);
    e.login = true;
    return e;
  }
  async function token() {
    if (access && access.until > Date.now()) return access.token;
    const r = await form(G.token, { client_id: client.client_id, client_secret: client.client_secret, refresh_token: account.refresh, grant_type: 'refresh_token' });
    if (!r.ok) {
      if (r.j.error === 'invalid_grant') throw needLogin('Masuk lagi: izin Google sudah berakhir atau dicabut');
      throw new Error('Google menjawab ' + r.status);
    }
    access = { token: r.j.access_token, until: Date.now() + (Number(r.j.expires_in) || 3600) * 1000 - 60000 };
    return access.token;
  }
  async function drive(url, opt = {}, retry = true) {
    const r = await fetch(url, { ...opt, headers: { ...(opt.headers || {}), Authorization: 'Bearer ' + (await token()) } });
    if (r.status === 401 && retry) { access = null; return drive(url, opt, false); }
    if (r.status === 403) {
      const t = await r.text().catch(() => '');
      if (/insufficient|scope/i.test(t)) throw needLogin('Izin Google Drive belum diberikan. Masuk lagi dan centang izinnya');
      if (/storageQuota/i.test(t)) throw new Error('Google Drive penuh');
      throw new Error('Google Drive menolak (403)');
    }
    if (!r.ok) throw new Error('Google Drive menjawab ' + r.status);
    return r;
  }
  async function listFiles() {
    const out = [];
    let page = '';
    do {
      const q = new URLSearchParams({ spaces: 'appDataFolder', pageSize: '100', fields: 'nextPageToken,files(id,name,modifiedTime,size)' });
      if (page) q.set('pageToken', page);
      const j = await (await drive(G.drive + '/files?' + q)).json();
      out.push(...(j.files || []));
      page = j.nextPageToken || '';
    } while (page && out.length < 1000);
    return out.filter((f) => typeof f.name === 'string' && f.name.startsWith(PREFIX));
  }

  // ---------- Satu putaran ----------
  function payload() {
    const files = {};
    const limit = Date.now() - TOMBSTONE_MS;
    for (const file of [...LISTS, PREFS_FILE]) {
      const list = file === PREFS_FILE ? prefItems() : asList(loadJSON(file, null));
      const entries = entriesOf(file);
      const by = new Map(list.map((x) => [x.id, x]));
      files[file] = {};
      for (const [id, e] of Object.entries(entries)) {
        if (e.del) { if (e.t < limit) delete entries[id]; else files[file][id] = { t: e.t, del: true }; }
        else if (by.has(id)) files[file][id] = { t: e.t, v: by.get(id) };
      }
    }
    return { format: 'kina-sync', version: 1, files };
  }

  async function round() {
    const st = state;
    const live = () => { if (state !== st) throw new Error('Sinkronisasi dihentikan'); }; // akun dilepas atau diganti di tengah jalan
    const all = await listFiles();
    live();
    if (!state.first) scanAll();
    const ownName = PREFIX + state.device + '.json';
    // berkas PC ini sendiri ikut dibaca hanya bila ada data lokal yang hilang
    const others = all.filter((f) => (state.recover || f.name !== ownName) && Number(f.size || 0) <= MAX_FILE_BYTES);
    const fresh = others.filter((f) => state.files[f.id] !== f.modifiedTime);
    const got = [];
    for (const f of fresh) {
      const text = await (await drive(G.drive + '/files/' + encodeURIComponent(f.id) + '?alt=media')).text();
      live();
      try {
        const j = JSON.parse(text);
        if (j && j.format === 'kina-sync' && j.version === 1 && j.files && typeof j.files === 'object') got.push([f, j.files]);
      } catch { log('Sync: berkas ' + f.name + ' tidak terbaca, dilewati'); }
    }
    const first = state.first;
    if ((first || state.recover) && got.length) snapshot('sebelum-sync');

    // mulai dari sini tanpa menunggu jaringan, jadi tidak ada penyimpanan panel yang menyela di tengah
    const touched = [];
    for (const file of LISTS) {
      const r = mergeList(file, loadJSON(file, null), entriesOf(file), got.map(([, x]) => x[file]), first);
      if (!r.changes.length) continue;
      if (!saveJSON(file, r.list)) throw new Error('Data tidak bisa disimpan di PC ini');
      applied.push({ rev: ++rev, file, changes: r.changes });
      touched.push(file);
    }
    const p = mergeList(PREFS_FILE, prefItems(), entriesOf(PREFS_FILE), got.map(([, x]) => chosen(x[PREFS_FILE])), first);
    const newPrefs = {};
    for (const c of p.changes) if (c.after && PREF_KEYS.includes(c.id)) newPrefs[c.id] = c.after.value;
    if (Object.keys(newPrefs).length) applyPrefs(newPrefs);
    if (applied.length > 60) applied = applied.slice(-60);
    for (const [f] of got) state.files[f.id] = f.modifiedTime;
    const alive = new Set(all.map((f) => f.id));
    for (const id of Object.keys(state.files)) if (!alive.has(id)) delete state.files[id];
    delete state.files[(all.find((f) => f.name === ownName) || {}).id];
    state.first = false;
    state.recover = false;
    saveState();
    if (touched.length) onApplied(rev, touched);

    const body = JSON.stringify(payload());
    const sum = crypto.createHash('sha1').update(body).digest('hex');
    const mine = all.find((f) => f.name === ownName);
    if (sum !== state.sent || !mine) {
      if (mine) await drive(G.upload + '/files/' + encodeURIComponent(mine.id) + '?uploadType=media', { method: 'PATCH', headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body });
      else {
        const b = 'kina' + crypto.randomBytes(12).toString('hex');
        const meta = JSON.stringify({ name: ownName, parents: ['appDataFolder'], mimeType: 'application/json' });
        await drive(G.upload + '/files?uploadType=multipart', {
          method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + b },
          body: `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${body}\r\n--${b}--`
        });
      }
      live();
      state.sent = sum;
    }
    state.lastSync = Date.now();
    saveState();
  }

  function sync() {
    if (!account || !state) return Promise.resolve(false);
    if (running) { again = true; return running; }
    clearTimeout(saveTimer);
    setStatus({ phase: 'syncing', error: '' });
    const who = account;
    running = round().then(() => {
      if (account === who) setStatus({ phase: 'ok', error: '', lastSync: state.lastSync });
      return true;
    }).catch((err) => {
      if (account !== who) return false; // keluar di tengah jalan
      const net = !err.login && /fetch failed|net::|ENOTFOUND|ECONN|ETIMEDOUT|network/i.test(String(err.message) + String((err.cause && err.cause.code) || ''));
      setStatus({ phase: err.login ? 'relogin' : 'error', error: net ? 'Tidak ada koneksi. Dicoba lagi otomatis' : err.message });
      if (!net) log('Sync gagal: ' + err.message);
      return false;
    }).finally(() => {
      running = null;
      if (again) { again = false; schedule(500); }
    });
    return running;
  }

  // ---------- Masuk dan keluar ----------
  const page = (title, text) => `<!doctype html><html lang="id"><meta charset="utf-8"><title>Kina Pro</title><body style="margin:0;height:100vh;display:grid;place-items:center;background:#1c1c1e;color:#fff;font:16px 'Segoe UI',sans-serif"><div style="text-align:center"><h2>${title}</h2><p style="color:#aaa">${text}</p></div>`;

  function cancelLogin(message) {
    if (!login) return;
    const l = login;
    login = null;
    clearTimeout(l.timer);
    try { l.server.close(); } catch { /* sudah tertutup */ }
    setStatus({ phase: account ? 'ok' : 'out', error: message || '' });
  }

  async function finishLogin(code, l) {
    const r = await form(G.token, { client_id: client.client_id, client_secret: client.client_secret, code, code_verifier: l.verifier, redirect_uri: l.redirect, grant_type: 'authorization_code' });
    if (!r.ok || !r.j.refresh_token) throw new Error('Google tidak memberi izin masuk (' + (r.j.error || r.status) + ')');
    if (!String(r.j.scope || '').split(' ').includes(SCOPE_DRIVE)) throw new Error('Izin Google Drive belum dicentang. Masuk lagi dan centang izinnya');
    let email = '';
    try { email = String(JSON.parse(Buffer.from(String(r.j.id_token).split('.')[1], 'base64url').toString('utf8')).email || ''); } catch { /* tanpa email pun tetap bisa sync */ }
    account = { email, refresh: r.j.refresh_token };
    access = { token: r.j.access_token, until: Date.now() + (Number(r.j.expires_in) || 3600) * 1000 - 60000 };
    storeAccount();
    if (!state || state.email !== email) state = freshState(email); // akun lain: mulai jejak baru
    scanAll();
    setStatus({ email, phase: 'ok', error: '' });
    log('Sync: akun Google tersambung');
  }

  function startLogin() {
    if (!configured) return Promise.resolve({ ok: false, error: 'Login Google belum diaktifkan di versi ini' });
    if (!crypt.available()) return Promise.resolve({ ok: false, error: 'Windows tidak bisa menyimpan izin masuk dengan aman di PC ini' });
    cancelLogin();
    return new Promise((resolve) => {
      const l = { verifier: crypto.randomBytes(48).toString('base64url'), state: crypto.randomBytes(24).toString('base64url') };
      l.server = http.createServer((req, res) => {
        const u = new URL(req.url, 'http://127.0.0.1');
        const reply = (status_, title, text) => { res.writeHead(status_, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close' }); res.end(page(title, text)); };
        if (login !== l || u.pathname !== '/' || u.searchParams.get('state') !== l.state) return reply(404, 'Tidak ada apa-apa di sini', 'Buka lagi dari Kina Pro.');
        login = null; // kode hanya dipakai sekali
        clearTimeout(l.timer);
        const code = u.searchParams.get('code');
        const done = (ok, error) => { try { l.server.close(); } catch { /* sudah tertutup */ } resolve({ ok, error }); };
        if (!code) {
          reply(200, 'Batal masuk', 'Boleh tutup halaman ini.');
          setStatus({ phase: account ? 'ok' : 'out', error: 'Masuk dibatalkan' });
          return done(false, 'Masuk dibatalkan');
        }
        finishLogin(code, l).then(() => {
          reply(200, 'Kina Pro sudah tersambung', 'Boleh tutup halaman ini dan kembali ke Kina.');
          done(true);
          sync();
        }).catch((err) => {
          log('Login Google gagal: ' + err.message);
          const text = /fetch failed|net::/i.test(err.message) ? 'Tidak ada koneksi internet' : err.message;
          reply(200, 'Belum berhasil masuk', text.replace(/[<>&]/g, ''));
          setStatus({ phase: account ? 'ok' : 'out', error: text });
          done(false, text);
        });
      });
      l.server.on('error', (err) => { if (login === l) cancelLogin('Tidak bisa membuka jalur masuk (' + err.code + ')'); resolve({ ok: false, error: 'Tidak bisa membuka jalur masuk' }); });
      l.server.on('close', () => { if (!login) resolve({ ok: Boolean(account) }); });
      l.server.listen(0, '127.0.0.1', () => {
        l.redirect = 'http://127.0.0.1:' + l.server.address().port;
        l.timer = setTimeout(() => { if (login === l) cancelLogin('Waktu masuk habis. Coba lagi'); }, LOGIN_TIMEOUT_MS);
        login = l;
        setStatus({ phase: 'login', error: '' });
        openExternal(G.auth + '?' + new URLSearchParams({
          client_id: client.client_id, redirect_uri: l.redirect, response_type: 'code', scope: 'openid email ' + SCOPE_DRIVE,
          code_challenge: crypto.createHash('sha256').update(l.verifier).digest('base64url'), code_challenge_method: 'S256',
          state: l.state, access_type: 'offline', prompt: 'consent select_account'
        }));
      });
    });
  }

  async function logout() {
    cancelLogin();
    clearTimeout(saveTimer);
    const old = account;
    account = null;
    access = null;
    state = null;
    applied = [];
    for (const f of [TOKEN_FILE, path.join(dataDir, 'sync-state.json'), path.join(dataDir, 'sync-state.json.bak')]) { try { fs.rmSync(f, { force: true }); } catch { /* abaikan */ } }
    setStatus({ email: '', phase: 'out', error: '', lastSync: 0 });
    log('Sync: akun Google dilepas dari PC ini');
    // Izin di Google sengaja tidak dicabut: mencabutnya juga memutus PC lain yang memakai akun yang sama
    return { ok: Boolean(old) };
  }

  function start() {
    if (!configured) return;
    loadAccount();
    if (!account) return;
    state = loadJSON('sync-state.json', null);
    if (!state || state.email !== account.email || typeof state.device !== 'string' || !state.entries) state = freshState(account.email);
    state.files = state.files || {};
    scanAll();
    setStatus({ email: account.email, phase: 'ok', lastSync: state.lastSync || 0 });
    schedule(12000);
  }

  return {
    start, sync, dataReplaced, startLogin, cancelLogin, logout, onSave, onPref,
    status: () => ({ ...status }), rev: () => rev,
    // panel dibuka, PC bangun, atau berkala: cukup bila sudah agak lama
    nudge(minAge = 60000) { if (account && status.phase !== 'relogin' && Date.now() - (status.lastSync || 0) > minAge) sync(); }
  };
}

module.exports = { createSync, trackList, mergeList, rebase, hashOf, LISTS, PREF_KEYS };

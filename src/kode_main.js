// Halaman Kode: kode verifikasi 2 langkah (TOTP, RFC 6238).
// Kunci rahasia tidak pernah dikirim ke halaman panel; panel hanya menerima kode 6-8 angka.
// Di disk: AES-256-GCM dengan kunci turunan PIN, lalu dibungkus enkripsi Windows (safeStorage).
// Berkas kode.bin sengaja tidak ikut sinkronisasi, cadangan, maupun ekspor.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MIN_PIN = 6;
const IDLE_MS = 2 * 60 * 1000;
const MAX_ACCOUNTS = 50;
const MAX_IMPORT_BYTES = 256 * 1024;
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Decode(text) {
  const clean = String(text).toUpperCase().replace(/[\s=-]/g, '');
  if (!clean || /[^A-Z2-7]/.test(clean)) return null;
  const out = [];
  let bits = 0;
  let value = 0;
  for (const ch of clean) {
    value = ((value << 5) | B32.indexOf(ch)) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >>> bits) & 0xff);
    }
  }
  return out.length ? Buffer.from(out) : null;
}

function base32Encode(buf) {
  let out = '';
  let bits = 0;
  let value = 0;
  for (const b of buf) {
    value = ((value << 8) | b) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += B32[(value >>> bits) & 31];
    }
  }
  if (bits) out += B32[(value << (5 - bits)) & 31];
  return out;
}

function totp(key, ms, digits = 6, period = 30, algorithm = 'sha1') {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(ms / 1000 / period)));
  const h = crypto.createHmac(algorithm, key).update(counter).digest();
  const o = h[h.length - 1] & 0x0f;
  const n = (h.readUInt32BE(o) & 0x7fffffff) % (10 ** digits);
  return String(n).padStart(digits, '0');
}

// Satu baris otpauth://totp/Penerbit:akun?secret=...  (format authenticator.txt)
function parseLine(line) {
  let url;
  try { url = new URL(line.trim()); } catch { return null; }
  if (url.protocol !== 'otpauth:' || url.host.toLowerCase() !== 'totp') return null;
  const q = url.searchParams;
  const secret = (q.get('secret') || '').toUpperCase().replace(/[\s=-]/g, '');
  if (!base32Decode(secret)) return null;
  let label = '';
  try { label = decodeURIComponent(url.pathname.replace(/^\//, '')); } catch { label = url.pathname.slice(1); }
  const colon = label.indexOf(':');
  const issuer = (q.get('issuer') || (colon >= 0 ? label.slice(0, colon) : '')).trim();
  const account = (colon >= 0 ? label.slice(colon + 1) : label).trim();
  const digits = Number(q.get('digits')) === 8 ? 8 : 6;
  const p = Number(q.get('period'));
  const period = p >= 10 && p <= 120 ? p : 30;
  const algorithm = String(q.get('algorithm') || 'SHA1').toLowerCase().replace('-', '');
  if (!['sha1', 'sha256', 'sha512'].includes(algorithm)) return null;
  return { issuer: issuer.slice(0, 60), account: account.slice(0, 80), secret, digits, period, algorithm };
}

function parseText(text) {
  const found = [];
  let skipped = 0;
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.trim()) continue;
    const a = parseLine(line);
    if (a) found.push(a); else skipped++;
  }
  return { found, skipped };
}

// Protobuf seperlunya: [nomor, isi] dengan isi angka (varint) atau Buffer
function readProto(buf) {
  const out = [];
  let i = 0;
  const varint = () => {
    let v = 0;
    for (let n = 0; n < 10; n++) {
      if (i >= buf.length) throw new Error('terpotong');
      const b = buf[i++];
      v += (b & 0x7f) * 2 ** (7 * n);
      if (b < 0x80) return v;
    }
    throw new Error('varint rusak');
  };
  while (i < buf.length) {
    const tag = varint();
    const type = tag % 8;
    const no = Math.floor(tag / 8);
    if (type === 0) out.push([no, varint()]);
    else if (type === 2) {
      const len = varint();
      if (i + len > buf.length) throw new Error('terpotong');
      out.push([no, buf.subarray(i, i + len)]);
      i += len;
    } else throw new Error('jenis tidak dikenal');
  }
  return out;
}

// QR "Transfer accounts" Google Authenticator: otpauth-migration://offline?data=<protobuf base64>
function parseMigration(text) {
  let fields;
  try {
    const url = new URL(text.trim());
    if (url.protocol !== 'otpauth-migration:') return null;
    fields = readProto(Buffer.from((url.searchParams.get('data') || '').replace(/ /g, '+'), 'base64'));
  } catch { return null; }
  const found = [];
  let skipped = 0;
  for (const [no, body] of fields) {
    if (no !== 1 || !Buffer.isBuffer(body)) continue;
    let p;
    try { p = Object.fromEntries(readProto(body)); } catch { skipped++; continue; }
    const algorithm = { 0: 'sha1', 1: 'sha1', 2: 'sha256', 3: 'sha512' }[p[4] || 0];
    // jenis 1 = HOTP (berbasis hitungan), tidak didukung halaman ini
    if (!Buffer.isBuffer(p[1]) || !p[1].length || !algorithm || p[6] === 1) { skipped++; continue; }
    const str = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : '');
    const name = str(p[2]);
    const colon = name.indexOf(':');
    found.push({
      issuer: (str(p[3]) || (colon >= 0 ? name.slice(0, colon) : '')).trim().slice(0, 60),
      account: (colon >= 0 ? name.slice(colon + 1) : name).trim().slice(0, 80),
      secret: base32Encode(p[1]), digits: p[5] === 2 ? 8 : 6, period: 30, algorithm
    });
  }
  const num = (n) => { const f = fields.find(([no, v]) => no === n && typeof v === 'number'); return f ? f[1] : 0; };
  return { found, skipped, total: Math.max(1, num(3)), index: num(4) + 1 };
}

// Isi satu QR: akun tunggal atau ekspor Google Authenticator. null = bukan QR authenticator
function parseQr(text) {
  const t = String(text).slice(0, 8192);
  if (/^otpauth-migration:/i.test(t.trim())) return parseMigration(t);
  if (!/^otpauth:/i.test(t.trim())) return null;
  const a = parseLine(t);
  return { found: a ? [a] : [], skipped: a ? 0 : 1, total: 1, index: 1 };
}

function createKode({ ipcMain, dataDir, clipboard, safeStorage, pickFile, confirm, hello, log }) {
  const file = path.join(dataDir, 'kode.bin');
  // Kunci brankas yang dibungkus tanda tangan Windows Hello; PIN tetap jadi jalan cadangan
  const helloFile = path.join(dataDir, 'kode-hello.bin');
  let lockGen = 0;
  let helloBusy = false;
  let key = null;      // kunci turunan PIN, hanya ada selama terbuka
  let salt = null;
  let accounts = [];
  let idleTimer = null;
  let clipTimer = null;
  let fails = 0;
  let waitUntil = 0;

  const derive = (pin, s) => new Promise((res, rej) => crypto.scrypt(String(pin), s, 32, SCRYPT, (e, k) => (e ? rej(e) : res(k))));

  function lock() {
    lockGen++;
    clearTimeout(idleTimer);
    if (key) key.fill(0);
    key = null;
    accounts = [];
  }
  function touch() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(lock, IDLE_MS);
  }

  function write() {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([c.update(JSON.stringify(accounts), 'utf8'), c.final()]);
    const box = JSON.stringify({ v: 1, salt: salt.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, safeStorage.encryptString(box));
    fs.renameSync(tmp, file);
  }

  const readBox = () => JSON.parse(safeStorage.decryptString(fs.readFileSync(file)));

  function view(a) {
    return { id: a.id, issuer: a.issuer, account: a.account, period: a.period };
  }

  function codes() {
    if (!key) return { locked: true };
    const now = Date.now();
    return {
      items: accounts.map((a) => ({
        ...view(a),
        code: totp(base32Decode(a.secret), now, a.digits, a.period, a.algorithm),
        left: a.period - (Math.floor(now / 1000) % a.period)
      }))
    };
  }

  ipcMain.handle('kode:state', () => ({
    available: safeStorage.isEncryptionAvailable(),
    hasPin: fs.existsSync(file),
    open: Boolean(key)
  }));

  ipcMain.handle('kode:setup', async (_e, pin) => {
    if (fs.existsSync(file) || !safeStorage.isEncryptionAvailable()) return { ok: false };
    if (String(pin || '').length < MIN_PIN) return { ok: false, error: `PIN minimal ${MIN_PIN} karakter` };
    await dropHello(); // sisa dari brankas lama tidak berlaku lagi
    salt = crypto.randomBytes(16);
    key = await derive(pin, salt);
    accounts = [];
    write();
    touch();
    return { ok: true };
  });

  ipcMain.handle('kode:unlock', async (_e, pin) => {
    if (Date.now() < waitUntil) return { ok: false, error: `Tunggu ${Math.ceil((waitUntil - Date.now()) / 1000)} detik` };
    let box;
    try {
      box = readBox();
    } catch (err) {
      log('Kode: berkas tidak bisa dibaca: ' + err.message);
      return { ok: false, error: 'Berkas kode tidak bisa dibaca di akun Windows ini' };
    }
    const s = Buffer.from(box.salt, 'base64');
    const k = await derive(pin, s);
    try {
      const d = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(box.iv, 'base64'));
      d.setAuthTag(Buffer.from(box.tag, 'base64'));
      accounts = JSON.parse(Buffer.concat([d.update(Buffer.from(box.data, 'base64')), d.final()]).toString('utf8'));
    } catch {
      // salah PIN: makin sering salah, makin lama menunggu
      fails++;
      if (fails >= 5) waitUntil = Date.now() + Math.min(300, 15 * (fails - 4)) * 1000;
      return { ok: false, error: 'PIN salah' };
    }
    fails = 0;
    key = k;
    salt = s;
    touch();
    return { ok: true };
  });

  const readHello = () => {
    try { return JSON.parse(safeStorage.decryptString(fs.readFileSync(helloFile))); } catch { return null; }
  };
  async function dropHello() {
    const h = readHello();
    try { fs.rmSync(helloFile, { force: true }); } catch (err) { log('Kode: gagal menghapus data Hello: ' + err.message); }
    if (h) await hello.remove(h.name);
  }
  const wrapKey = (signature) => crypto.createHash('sha256').update(signature).digest();
  const HELLO_MESSAGE = {
    UserCanceled: 'Windows Hello dibatalkan',
    UserPrefersPassword: 'Windows Hello dibatalkan',
    SecurityDeviceLocked: 'Windows Hello sedang terkunci. Pakai PIN Kina',
    NotFound: 'Kunci Windows Hello tidak ada lagi. Buka dengan PIN, lalu aktifkan ulang'
  };
  const helloError = (status) => HELLO_MESSAGE[status] || 'Windows Hello gagal. Pakai PIN Kina';
  // satu permintaan Hello dalam satu waktu
  async function once(fn) {
    if (helloBusy) return { ok: false, error: 'Jendela Windows Hello masih terbuka' };
    helloBusy = true;
    try { return await fn(); } finally { helloBusy = false; }
  }

  ipcMain.handle('kode:hello-state', async () => ({ supported: await hello.supported(), enabled: fs.existsSync(helloFile) }));

  ipcMain.handle('kode:hello-enable', () => once(async () => {
    if (!key) return { ok: false, error: 'Buka dulu dengan PIN' };
    clearTimeout(idleTimer);
    const gen = lockGen;
    const name = 'KinaProKode-' + crypto.randomBytes(8).toString('hex');
    const challenge = crypto.randomBytes(32);
    const r = await hello.create(name, challenge);
    if (gen !== lockGen || !key) { if (r.status === 'Success') await hello.remove(name); return { ok: false, error: 'Halaman sudah terkunci, coba lagi' }; }
    touch();
    if (r.status !== 'Success' || !r.signature) {
      await hello.remove(name); // kunci bisa sudah terlanjur dibuat sebelum gagal
      return { ok: false, error: helloError(r.status) };
    }
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', wrapKey(r.signature), iv);
    const data = Buffer.concat([c.update(key), c.final()]);
    const box = { name, challenge: challenge.toString('base64'), salt: salt.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') };
    fs.writeFileSync(helloFile, safeStorage.encryptString(JSON.stringify(box)));
    return { ok: true };
  }));

  ipcMain.handle('kode:hello-unlock', () => once(async () => {
    const h = readHello();
    if (!h) return { ok: false, error: 'Windows Hello belum diaktifkan' };
    const gen = lockGen;
    const r = await hello.sign(h.name, Buffer.from(h.challenge, 'base64'));
    if (r.status !== 'Success' || !r.signature) return { ok: false, error: helloError(r.status) };
    // halaman sempat ditinggalkan selagi menunggu wajah: tetap terkunci
    if (gen !== lockGen) return { ok: false };
    try {
      const d = crypto.createDecipheriv('aes-256-gcm', wrapKey(r.signature), Buffer.from(h.iv, 'base64'));
      d.setAuthTag(Buffer.from(h.tag, 'base64'));
      const k = Buffer.concat([d.update(Buffer.from(h.data, 'base64')), d.final()]);
      const box = readBox();
      if (box.salt !== h.salt) throw new Error('brankas sudah diganti');
      const v = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(box.iv, 'base64'));
      v.setAuthTag(Buffer.from(box.tag, 'base64'));
      accounts = JSON.parse(Buffer.concat([v.update(Buffer.from(box.data, 'base64')), v.final()]).toString('utf8'));
      key = k;
      salt = Buffer.from(box.salt, 'base64');
    } catch (err) {
      log('Kode: buka dengan Hello gagal: ' + err.message);
      return { ok: false, error: 'Windows Hello tidak cocok lagi. Buka dengan PIN, lalu aktifkan ulang' };
    }
    fails = 0;
    waitUntil = 0;
    touch();
    return { ok: true };
  }));

  ipcMain.handle('kode:hello-disable', async () => {
    if (!key) return false;
    await dropHello();
    touch();
    return true;
  });

  ipcMain.handle('kode:lock', () => { lock(); return true; });
  // Dipanggil tiap detik oleh halaman; tidak memperpanjang waktu kunci otomatis
  ipcMain.handle('kode:codes', () => codes());

  ipcMain.handle('kode:copy', (_e, id) => {
    const a = accounts.find((x) => x.id === id);
    if (!key || !a) return false;
    const code = totp(base32Decode(a.secret), Date.now(), a.digits, a.period, a.algorithm);
    clipboard.writeText(code);
    clearTimeout(clipTimer);
    clipTimer = setTimeout(() => { if (clipboard.readText() === code) clipboard.clear(); }, 45000);
    touch();
    return true;
  });

  function addAccounts(found) {
    let added = 0;
    let same = 0;
    for (const a of found) {
      if (accounts.some((x) => x.secret === a.secret && x.account === a.account)) { same++; continue; }
      if (accounts.length >= MAX_ACCOUNTS) break;
      accounts.push({ id: crypto.randomBytes(6).toString('hex'), ...a });
      added++;
    }
    if (added) write();
    return { added, same, full: added + same < found.length };
  }

  // Teks QR dari webcam. Gambarnya sendiri tidak pernah dikirim atau disimpan
  ipcMain.handle('kode:scan', (_e, text) => {
    if (!key) return { locked: true };
    const r = parseQr(text);
    if (!r) return { error: 'Itu bukan QR akun authenticator' };
    touch();
    if (!r.found.length) return { error: 'QR ini tidak berisi kode berbasis waktu (TOTP)' };
    return { ok: true, ...addAccounts(r.found), skipped: r.skipped, total: r.total, index: r.index };
  });

  ipcMain.handle('kode:import', async () => {
    if (!key) return { locked: true };
    clearTimeout(idleTimer); // jendela pilih berkas bisa terbuka lama
    const picked = await pickFile();
    if (!key) return { locked: true };
    touch();
    if (!picked) return { canceled: true };
    let text;
    try {
      if (fs.statSync(picked).size > MAX_IMPORT_BYTES) return { error: 'Berkas terlalu besar' };
      text = fs.readFileSync(picked, 'utf8');
    } catch {
      return { error: 'Berkas tidak bisa dibaca' };
    }
    const { found, skipped } = parseText(text);
    if (!found.length) return { error: 'Tidak ada akun di berkas ini. Pilih authenticator.txt (bukan .json)' };
    return { ok: true, ...addAccounts(found), skipped, name: path.basename(picked) };
  });

  ipcMain.handle('kode:remove', async (_e, id) => {
    const a = accounts.find((x) => x.id === id);
    if (!key || !a) return false;
    clearTimeout(idleTimer);
    const yes = await confirm(`Hapus akun ${a.issuer || a.account}?`, 'Kode untuk akun ini tidak bisa dibuat lagi dari Kina Pro. Pastikan masih ada di HP atau ekstensi.', 'Hapus');
    if (!yes || !key) return false;
    accounts = accounts.filter((x) => x.id !== id);
    write();
    touch();
    return true;
  });

  // Lupa PIN: isinya tidak bisa dibuka lagi, jadi hanya bisa dihapus lalu diimpor ulang
  ipcMain.handle('kode:reset', async () => {
    const yes = await confirm('Hapus semua akun di halaman Kode?', 'Tidak bisa dikembalikan. Akun harus diimpor ulang dari ekstensi atau HP.', 'Hapus semua');
    if (!yes) return false;
    lock();
    fails = 0;
    waitUntil = 0;
    await dropHello();
    try { fs.rmSync(file, { force: true }); } catch (err) { log('Kode: gagal menghapus: ' + err.message); return false; }
    return true;
  });

  return { lock };
}

module.exports = { createKode, totp, base32Decode, parseLine, parseText, parseQr };

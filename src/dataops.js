// Ekspor, impor, dan pemulihan data user. Semua input divalidasi sebelum menyentuh data.
const fs = require('fs');
const path = require('path');
const { isShelfFile } = require('./guards');
const { writeZip, readZip } = require('./zip');
const { SUB_NAMES } = require('./results');
const { localDay } = require('./storage');

const FORMAT = 'kinapro-backup';
const FORMAT_VERSION = 1;
const MAX_BUNDLE_BYTES = 150 * 1024 * 1024;
const KEEP_MANUAL = 5;

// Berkas JSON yang ikut dicadangkan (token /agy sengaja tidak ikut)
const DATA_FILES = ['todos.json', 'projects.json', 'notes.json', 'calc-history.json', 'events.json', 'ical-feeds.json', 'prefs.json', 'shelf.json', 'paste.json'];
const DATA_DIRS = ['Shelf', 'CustomMascot'];

const isDataFile = (name) => DATA_FILES.includes(name);
const isDayDir = (name) => /^\d{4}-\d{2}-\d{2}$/.test(name);
const isSnapshotDir = (name) => /^[0-9]{8}-[0-9]{6}-[a-z-]{1,24}$/.test(name);

function createDataOps({ dataDir, log, appVersion }) {
  const backupsDir = path.join(dataDir, 'backups');
  const manualDir = path.join(backupsDir, 'manual');

  function readJsonFile(file) {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  }

  function writeAtomic(file, buffer) {
    const tmp = file + '.tmp';
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeFileSync(fd, buffer);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
  }

  function stamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  }

  // Gambar rak dan karakter ke dalam folder cadangan. Tautan keras: tidak memakan ruang selama aslinya masih ada,
  // dan isinya tetap tersimpan setelah aslinya dihapus. Drive tanpa tautan keras: disalin biasa.
  function placeImage(src, dest) {
    if (fs.existsSync(dest)) return;
    try { fs.linkSync(src, dest); } catch { try { fs.copyFileSync(src, dest); } catch (err) { log(`Cadangan gambar gagal: ${err.message}`); } }
  }
  function saveImages(dir) {
    for (const dirName of DATA_DIRS) {
      const from = path.join(dataDir, dirName);
      let names = [];
      try { names = fs.readdirSync(from).filter(isShelfFile); } catch { continue; }
      if (!names.length) continue;
      const to = path.join(dir, dirName);
      fs.mkdirSync(to, { recursive: true });
      for (const n of names) placeImage(path.join(from, n), path.join(to, n));
    }
  }
  function keepImages() {
    try { saveImages(path.join(backupsDir, localDay())); } catch (err) { log(`Cadangan gambar gagal: ${err.message}`); }
  }
  // Kembalikan gambar yang disebut data hasil pemulihan tetapi berkasnya sudah tidak ada (dari cadangan itu, lalu cadangan lain)
  function restoreImages(dir) {
    const others = [dir];
    for (const [root, ok] of [[backupsDir, isDayDir], [manualDir, isSnapshotDir]]) {
      try { others.push(...fs.readdirSync(root).filter(ok).sort().reverse().map((d) => path.join(root, d))); } catch {}
    }
    const bring = (dirName, name) => {
      if (!isShelfFile(name) || fs.existsSync(path.join(dataDir, dirName, name))) return;
      const src = others.map((d) => path.join(d, dirName, name)).find((p) => fs.existsSync(p));
      if (!src) return;
      fs.mkdirSync(path.join(dataDir, dirName), { recursive: true });
      placeImage(src, path.join(dataDir, dirName, name));
    };
    try { for (const it of readJsonFile(path.join(dataDir, 'shelf.json'))) bring('Shelf', it && it.fileName); } catch {}
    try {
      const custom = path.join(dir, 'CustomMascot'); // karakter memakai nama tetap, jadi isinya diganti dengan milik cadangan ini
      for (const n of fs.existsSync(custom) ? fs.readdirSync(custom).filter(isShelfFile) : []) {
        fs.mkdirSync(path.join(dataDir, 'CustomMascot'), { recursive: true });
        fs.rmSync(path.join(dataDir, 'CustomMascot', n), { force: true });
        placeImage(path.join(custom, n), path.join(dataDir, 'CustomMascot', n));
      }
      bring('CustomMascot', path.win32.basename(String(readJsonFile(path.join(dataDir, 'prefs.json'))['mascot.customPath'] || '')));
    } catch {}
  }

  // Salinan pengaman sebelum data diganti (impor atau pemulihan)
  function snapshot(label) {
    const dir = path.join(manualDir, `${stamp()}-${label}`);
    fs.mkdirSync(dir, { recursive: true });
    for (const name of DATA_FILES) {
      const src = path.join(dataDir, name);
      if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dir, name));
    }
    saveImages(dir);
    try {
      const all = fs.readdirSync(manualDir).filter(isSnapshotDir).sort();
      for (const old of all.slice(0, -KEEP_MANUAL)) fs.rmSync(path.join(manualDir, old), { recursive: true, force: true });
    } catch {}
    return dir;
  }

  function exportTo(destFile, results) {
    const bundle = { format: FORMAT, version: FORMAT_VERSION, appVersion, createdAt: new Date().toISOString(), files: {}, dirs: {} };
    let bytes = 0;
    for (const name of DATA_FILES) {
      const src = path.join(dataDir, name);
      if (!fs.existsSync(src)) continue;
      try {
        const text = fs.readFileSync(src, 'utf8');
        JSON.parse(text); // lewati berkas rusak, jangan ikut dicadangkan
        bundle.files[name] = text;
        bytes += text.length;
      } catch (err) {
        log(`Ekspor: lewati ${name} (${err.message})`);
      }
    }
    for (const dirName of DATA_DIRS) {
      const dir = path.join(dataDir, dirName);
      if (!fs.existsSync(dir)) continue;
      bundle.dirs[dirName] = {};
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isFile() || !isShelfFile(entry.name)) continue;
        const buf = fs.readFileSync(path.join(dir, entry.name));
        bytes += buf.length * 1.34;
        if (bytes > MAX_BUNDLE_BYTES) throw new Error('Data terlalu besar untuk satu berkas cadangan');
        bundle.dirs[dirName][entry.name] = buf.toString('base64');
      }
    }
    const out = Buffer.from(JSON.stringify(bundle), 'utf8');
    let size = out.length;
    if (results) {
      const entries = [{ name: 'data.json', data: out }, { name: 'results-info.json', data: Buffer.from(JSON.stringify({ dir: results.dir })) }];
      for (const f of results.files) entries.push({ name: 'Results/' + f.rel.split(path.sep).join('/'), file: f.full });
      size = writeZip(destFile, entries);
    } else {
      writeAtomic(destFile, out);
    }
    log(`Ekspor data: ${destFile} (${size} byte)`);
    return { path: destFile, bytes: size, files: Object.keys(bundle.files).length, results: results ? results.files.length : 0 };
  }

  // Nama entri ZIP harus Results/<subfolder Kina>/... tanpa jalan keluar folder
  function safeRel(name) {
    const parts = name.split('/');
    if (parts[0] !== 'Results' || parts.length < 3 || !SUB_NAMES.includes(parts[1])) return null;
    const rest = parts.slice(1);
    if (rest.some((p) => !p || p === '.' || p === '..' || /[<>:"\\|?*\x00-\x1f]/.test(p) || /[. ]$/.test(p))) return null;
    return path.join(...rest);
  }

  function parseBundle(srcFile) {
    const stat = fs.statSync(srcFile);
    const zipped = /\.zip$/i.test(srcFile);
    if (!stat.isFile() || (!zipped && stat.size > MAX_BUNDLE_BYTES)) throw new Error('Berkas terlalu besar atau bukan berkas biasa');
    let bundle;
    let results = [];
    let resultsDir = null;
    let text = null;
    if (zipped) {
      const entries = readZip(srcFile);
      const main = entries.find((e) => e.name === 'data.json');
      if (!main || main.size > MAX_BUNDLE_BYTES) throw new Error('Berkas bukan cadangan Kina Pro yang valid');
      text = main.read().toString('utf8');
      const info = entries.find((e) => e.name === 'results-info.json' && e.size < 4096);
      try { resultsDir = JSON.parse(info.read().toString('utf8')).dir; } catch {}
      results = entries.map((e) => ({ rel: safeRel(e.name), read: e.read })).filter((e) => e.rel);
    }
    try {
      bundle = JSON.parse(text !== null ? text : fs.readFileSync(srcFile, 'utf8'));
    } catch {
      throw new Error('Berkas bukan cadangan Kina Pro yang valid');
    }
    if (!bundle || bundle.format !== FORMAT || bundle.version !== FORMAT_VERSION) {
      throw new Error('Berkas bukan cadangan Kina Pro yang valid');
    }
    const files = {};
    for (const [name, text] of Object.entries(bundle.files || {})) {
      if (!isDataFile(name)) continue; // abaikan nama asing
      if (typeof text !== 'string') throw new Error(`Isi ${name} tidak valid`);
      try { JSON.parse(text); } catch { throw new Error(`Isi ${name} rusak`); }
      files[name] = text;
    }
    const dirs = {};
    for (const dirName of DATA_DIRS) {
      const src = (bundle.dirs || {})[dirName];
      if (!src || typeof src !== 'object') continue;
      dirs[dirName] = {};
      for (const [fname, b64] of Object.entries(src)) {
        if (!isShelfFile(fname) || typeof b64 !== 'string') continue;
        dirs[dirName][fname] = Buffer.from(b64, 'base64');
      }
    }
    const dirEntries = Object.values(dirs).reduce((n, d) => n + Object.keys(d).length, 0);
    if (!Object.keys(files).length && !dirEntries) throw new Error('Cadangan kosong');
    return { files, dirs, createdAt: bundle.createdAt || null, results, resultsDir };
  }

  function importFrom(srcFile, resultsTo) {
    const { files, dirs, results } = parseBundle(srcFile); // validasi penuh dulu, baru tulis
    if (resultsTo) {
      for (const r of results) {
        let dest = path.join(resultsTo.dir, r.rel);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        dest = resultsTo.freePath(dest); // tidak menimpa berkas yang sudah ada
        fs.writeFileSync(dest, r.read(), { flag: 'wx' });
      }
    }
    const snap = snapshot('sebelum-impor');
    for (const [name, text] of Object.entries(files)) writeAtomic(path.join(dataDir, name), Buffer.from(text, 'utf8'));
    for (const [dirName, entries] of Object.entries(dirs)) {
      const dir = path.join(dataDir, dirName);
      fs.mkdirSync(dir, { recursive: true });
      for (const [fname, buf] of Object.entries(entries)) writeAtomic(path.join(dir, fname), buf);
    }
    log(`Impor data dari ${srcFile}; salinan pengaman di ${snap}`);
    return { files: Object.keys(files).length, snapshot: snap };
  }

  function listFiles(dir) {
    try {
      return fs.readdirSync(dir).filter((n) => isDataFile(n));
    } catch {
      return [];
    }
  }

  function listBackups() {
    const out = [];
    try {
      for (const d of fs.readdirSync(backupsDir).filter(isDayDir).sort().reverse()) {
        out.push({ id: `day:${d}`, kind: 'harian', label: d, files: listFiles(path.join(backupsDir, d)) });
      }
    } catch {}
    try {
      for (const d of fs.readdirSync(manualDir).filter(isSnapshotDir).sort().reverse()) {
        out.push({ id: `snap:${d}`, kind: 'pengaman', label: d, files: listFiles(path.join(manualDir, d)) });
      }
    } catch {}
    return out.filter((b) => b.files.length);
  }

  function resolveBackupDir(id) {
    const m = /^(day|snap):(.+)$/.exec(String(id));
    if (!m) return null;
    if (m[1] === 'day' && isDayDir(m[2])) return path.join(backupsDir, m[2]);
    if (m[1] === 'snap' && isSnapshotDir(m[2])) return path.join(manualDir, m[2]);
    return null;
  }

  function restoreBackup(id) {
    const dir = resolveBackupDir(id);
    if (!dir || !fs.existsSync(dir)) throw new Error('Cadangan tidak ditemukan');
    const names = listFiles(dir);
    const ready = {};
    for (const name of names) {
      try {
        readJsonFile(path.join(dir, name));
        ready[name] = fs.readFileSync(path.join(dir, name));
      } catch {
        log(`Pemulihan: lewati ${name} yang rusak di ${dir}`);
      }
    }
    if (!Object.keys(ready).length) throw new Error('Tidak ada berkas yang bisa dipulihkan');
    const snap = snapshot('sebelum-pulih');
    for (const [name, buf] of Object.entries(ready)) writeAtomic(path.join(dataDir, name), buf);
    restoreImages(dir);
    log(`Pemulihan dari ${id}; salinan pengaman di ${snap}`);
    return { files: Object.keys(ready).length, snapshot: snap };
  }

  return { exportTo, importFrom, listBackups, restoreBackup, snapshot, parseBundle, keepImages };
}

module.exports = { createDataOps, DATA_FILES, FORMAT };

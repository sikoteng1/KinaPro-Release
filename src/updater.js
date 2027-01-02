// Update dari dalam app: unduh dari KinaPro-Release, periksa tanda tangan, baru dijalankan.
// Tanpa tanda tangan yang cocok dengan update_key.js, tidak ada berkas yang dijalankan.
'use strict';
const fs = require('fs');
const https = require('https');
const crypto = require('crypto');

const ASSET_BASE = 'https://github.com/sikoteng1/KinaPro-Release/releases/download/';
const MAX_EXE = 300 * 1024 * 1024;
const MAX_MANIFEST = 4096;

const isNewer = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }) > 0;

function allowedUrl(u) {
  try {
    const url = new URL(u);
    return url.protocol === 'https:' && (url.hostname === 'github.com' || url.hostname.endsWith('.githubusercontent.com'));
  } catch { return false; }
}

// Isi manifest hanya dipercaya setelah tanda tangannya cocok
function verifyManifest(text, publicPem, version) {
  if (!publicPem) throw new Error('Kunci pemeriksa update belum dipasang');
  const outer = JSON.parse(text);
  const ok = typeof outer.manifest === 'string' && typeof outer.signature === 'string' &&
    crypto.verify(null, Buffer.from(outer.manifest, 'utf8'), publicPem, Buffer.from(outer.signature, 'base64'));
  if (!ok) throw new Error('Tanda tangan update tidak cocok, dibatalkan');
  const m = JSON.parse(outer.manifest);
  if (m.app !== 'KinaPro' || m.name !== 'KinaPro-Setup.exe' || m.version !== version) throw new Error('Isi manifest update tidak sesuai versi');
  if (!Number.isInteger(m.size) || m.size <= 0 || m.size > MAX_EXE || !/^[0-9a-f]{64}$/.test(m.sha256)) throw new Error('Manifest update tidak valid');
  return m;
}

// GET dengan pengalihan terbatas ke host GitHub; onData menerima potongan data
function fetchStream(url, limit, onData, hops = 0) {
  return new Promise((resolve, reject) => {
    if (!allowedUrl(url) || hops > 4) { reject(new Error('Alamat unduhan ditolak')); return; }
    const req = https.get(url, { timeout: 20000, headers: { 'User-Agent': 'KinaPro-updater' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        resolve(fetchStream(new URL(res.headers.location, url).href, limit, onData, hops + 1));
        return;
      }
      if (res.statusCode !== 200) { res.resume(); reject(new Error('Unduhan gagal (HTTP ' + res.statusCode + ')')); return; }
      let size = 0;
      res.on('data', (c) => {
        size += c.length;
        if (size > limit) { req.destroy(new Error('Berkas lebih besar dari seharusnya')); return; }
        try { onData(c, size); } catch (err) { req.destroy(err); }
      });
      res.on('end', () => resolve(size));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('Koneksi terputus')));
    req.on('error', reject);
  });
}

async function fetchText(url) {
  const chunks = [];
  await fetchStream(url, MAX_MANIFEST, (c) => chunks.push(c));
  return Buffer.concat(chunks).toString('utf8');
}

function sha256File(file) {
  const h = crypto.createHash('sha256');
  h.update(fs.readFileSync(file));
  return h.digest('hex');
}

// assets: { exe, manifest } berupa URL rilis. Mengembalikan manifest yang lolos pemeriksaan.
async function downloadUpdate({ assets, version, publicPem, dest, onProgress }) {
  if (!assets || !String(assets.exe).startsWith(ASSET_BASE) || !String(assets.manifest).startsWith(ASSET_BASE)) throw new Error('Rilis ini tidak punya berkas update bertanda tangan');
  const m = verifyManifest(await fetchText(assets.manifest), publicPem, version);
  const fd = fs.openSync(dest, 'wx');
  const hash = crypto.createHash('sha256');
  let got = 0;
  try {
    await fetchStream(assets.exe, m.size, (c, size) => { fs.writeSync(fd, c); hash.update(c); got = size; if (onProgress) onProgress(Math.floor(size * 100 / m.size), size, m.size); });
  } catch (err) {
    fs.closeSync(fd);
    fs.rmSync(dest, { force: true });
    throw err;
  }
  fs.closeSync(fd);
  if (got !== m.size || hash.digest('hex') !== m.sha256) {
    fs.rmSync(dest, { force: true });
    throw new Error('Berkas unduhan tidak cocok dengan tanda tangan, dibatalkan');
  }
  return m;
}

module.exports = { ASSET_BASE, isNewer, allowedUrl, verifyManifest, downloadUpdate, sha256File };

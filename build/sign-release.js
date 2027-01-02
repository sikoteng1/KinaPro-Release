// Setiap rilis, setelah make-installer:  node build/sign-release.js
// Menghasilkan dist\KinaPro-update.json yang diunggah bersama installer.
'use strict';
const fs = require('fs');
const path = require('path');
const { KEY_FILE, openKey, signRelease, askHidden } = require('./updkey');
const { verifyManifest } = require('../src/updater');

(async () => {
  const root = path.resolve(__dirname, '..');
  const exe = path.join(root, 'dist', 'KinaPro-Setup.exe');
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  const publicPem = require('../src/update_key');
  if (!fs.existsSync(KEY_FILE)) throw new Error('Kunci belum ada. Jalankan: node build/keygen.js');
  const bytes = fs.readFileSync(exe);
  console.log(`Menandatangani Kina Pro ${version}`);
  const signed = signRelease(openKey(fs.readFileSync(KEY_FILE, 'utf8'), await askHidden('Password kunci: ')), version, bytes);
  verifyManifest(signed, publicPem, version); // pastikan cocok dengan kunci publik yang tertanam di app
  fs.writeFileSync(path.join(root, 'dist', 'KinaPro-update.json'), signed);
  console.log('Selesai: dist\\KinaPro-update.json');
})().catch((e) => { console.error(e.message); process.exit(1); });

// Merakit dist\KinaPro lalu mengompilasi dist\KinaPro-Setup.exe dengan Inno Setup 6.
// Pakai:  node build/make-installer.js
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const candidates = [
  process.env.ISCC,
  path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Inno Setup 6', 'ISCC.exe'),
  'C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe',
  'C:\\Program Files\\Inno Setup 6\\ISCC.exe'
].filter(Boolean);
const iscc = candidates.find((p) => fs.existsSync(p));
if (!iscc) { console.error('ISCC.exe (Inno Setup 6) tidak ditemukan. Pasang Inno Setup atau set env ISCC.'); process.exit(1); }

execFileSync(process.execPath, [path.join(__dirname, 'assemble.js')], { stdio: 'inherit' });
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const r = spawnSync(iscc, [`/DAppVersion=${version}`, path.join(__dirname, 'KinaPro.iss')], { stdio: 'inherit' });
if (r.status !== 0) process.exit(r.status || 1);
const out = path.join(root, 'dist', 'KinaPro-Setup.exe');
console.log(`Selesai: ${out} (${(fs.statSync(out).size / 1048576).toFixed(0)} MB)`);

// Merakit dist\KinaPro: runtime Electron (diberi nama KinaPro.exe) + resources\app (kode aplikasi).
// Pakai:  node build/assemble.js
'use strict';
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist', 'KinaPro');
const electronDist = path.join(root, 'node_modules', 'electron', 'dist');
const KEEP_LOCALES = new Set(['en-US.pak', 'id.pak']);

function copyDir(src, dst, filter) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (filter && !filter(s, e)) continue;
    if (e.isDirectory()) copyDir(s, d, filter);
    else fs.copyFileSync(s, d);
  }
}

async function main() {
  if (!fs.existsSync(path.join(electronDist, 'electron.exe'))) throw new Error('node_modules\\electron\\dist belum lengkap. Jalankan npm ci dan ekstrak Electron dulu.');
  fs.rmSync(dist, { recursive: true, force: true });

  // 1. Runtime Electron tanpa bagian yang tidak dipakai
  copyDir(electronDist, dist, (s, e) => {
    const rel = path.relative(electronDist, s).replace(/\\/g, '/');
    if (rel === 'resources/default_app.asar') return false;
    if (rel.startsWith('locales/') && !e.isDirectory() && !KEEP_LOCALES.has(e.name)) return false;
    return true;
  });
  fs.renameSync(path.join(dist, 'electron.exe'), path.join(dist, 'KinaPro.exe'));

  // 2. Kode aplikasi
  const appDir = path.join(dist, 'resources', 'app');
  copyDir(path.join(root, 'src'), path.join(appDir, 'src'), (s, e) => !(/^package(-lock)?\.json$/.test(e.name) && path.dirname(s) === path.join(root, 'src')));
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  delete pkg.devDependencies;
  delete pkg.scripts;
  fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify(pkg, null, 2));
  for (const f of ['LICENSE', 'MASKOT-DAN-NAMA.md']) fs.copyFileSync(path.join(root, f), path.join(appDir, f)); // LICENSE di folder utama milik Electron
  const verFile = path.join(appDir, 'src', 'version.json');
  fs.writeFileSync(verFile, JSON.stringify({ version: pkg.version }, null, 2));

  // 3. Ikon dan info versi pada KinaPro.exe
  const mod = await import('rcedit');
  const rcedit = mod.rcedit || mod.default;
  await rcedit(path.join(dist, 'KinaPro.exe'), {
    icon: path.join(root, 'src', 'kina_neko.ico'),
    'version-string': {
      ProductName: 'Kina Pro',
      FileDescription: 'Kina Pro',
      CompanyName: 'Player & Kina',
      OriginalFilename: 'KinaPro.exe',
      InternalName: 'KinaPro'
    },
    'file-version': pkg.version,
    'product-version': pkg.version
  });

  const size = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((a, e) => a + (e.isDirectory() ? size(path.join(dir, e.name)) : fs.statSync(path.join(dir, e.name)).size), 0);
  console.log(`dist\\KinaPro siap: ${(size(dist) / 1048576).toFixed(0)} MB, versi ${pkg.version}`);
}
main().catch((e) => { console.error('GAGAL:', e.message); process.exit(1); });

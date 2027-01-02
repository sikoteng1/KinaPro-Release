// Sekali saja: membuat kunci tanda tangan update.  Pakai:  node build/keygen.js
'use strict';
const fs = require('fs');
const path = require('path');
const { KEY_FILE, PUBLIC_FILE, createKey, askHidden } = require('./updkey');

(async () => {
  if (fs.existsSync(KEY_FILE)) throw new Error(`Kunci sudah ada: ${KEY_FILE}\nTidak ditimpa. Mengganti kunci membuat semua pengguna harus pasang manual.`);
  const a = await askHidden('Password baru (minimal 12 karakter, tidak tampil saat diketik): ');
  if (a.length < 12) throw new Error('Password terlalu pendek');
  if (a !== await askHidden('Ulangi password: ')) throw new Error('Password tidak sama');
  const key = createKey(a);
  fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true });
  fs.writeFileSync(KEY_FILE, key.file, { flag: 'wx' });
  fs.writeFileSync(PUBLIC_FILE, `// Kunci publik untuk memeriksa update. Aman dibagikan.\r\nmodule.exports = ${JSON.stringify(key.publicPem)};\r\n`);
  console.log(`\nSelesai.\nKunci pribadi (terkunci password): ${KEY_FILE}\nCadangkan berkas itu ke Google Drive atau flashdisk, dan simpan password di password manager.\nKunci publik ditulis ke src/update_key.js (ikut di-commit).`);
})().catch((e) => { console.error(e.message); process.exit(1); });

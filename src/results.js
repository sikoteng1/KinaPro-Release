// Folder "Results": satu tempat untuk semua hasil alat Dokumen, lokasinya dipilih pengguna.
// Hanya subfolder milik Kina yang disentuh saat dipindah atau diekspor.
const fs = require('fs');
const path = require('path');

const SUBDIRS = {
  merge: 'Gabung-PDF', split: 'Pisah-PDF', rotate: 'Putar-PDF', remove: 'Hapus-Halaman', reorder: 'Urut-Halaman',
  images: 'Gambar-ke-PDF', pdfjpg: 'PDF-ke-JPG', stamp: 'Stempel-TTD', digisign: 'TTD-Digital', office: 'Office-ke-PDF',
  compress: 'Kompres-PDF', scanpdf: 'Pindai-PDF', scanjpg: 'Pindai-JPG',
  protect: 'Kunci-PDF', unlock: 'Buka-Kunci', pagenum: 'Nomor-Halaman', watermark: 'Watermark', redact: 'Hitamkan-PDF', imgcompress: 'Kompres-Gambar', imgedit: 'Edit-Gambar', imgconvert: 'Ubah-Format'
};
const SUB_NAMES = Object.values(SUBDIRS);

function createResults({ dataDir }) {
  const store = path.join(dataDir, 'results.json');

  function get() {
    try {
      const d = JSON.parse(fs.readFileSync(store, 'utf8')).dir;
      return typeof d === 'string' && path.isAbsolute(d) ? d : null;
    } catch {
      return null;
    }
  }

  function set(dir) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(store, JSON.stringify({ dir }), 'utf8');
  }

  // Folder pilihan pengguna -> folder Results (tidak menumpuk Results\Results)
  const resolve = (picked) => (path.basename(picked).toLowerCase() === 'results' ? picked : path.join(picked, 'Results'));

  function list(root) {
    const out = [];
    const walk = (rel) => {
      let entries = [];
      try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        const r = path.join(rel, e.name);
        if (e.isDirectory()) walk(r);
        else if (e.isFile()) out.push({ rel: r, full: path.join(root, r), bytes: fs.statSync(path.join(root, r)).size });
      }
    };
    SUB_NAMES.forEach(walk);
    return out;
  }

  function freePath(p) {
    const ext = path.extname(p);
    const base = p.slice(0, p.length - ext.length);
    let out = p;
    for (let i = 2; fs.existsSync(out); i++) out = `${base} (${i})${ext}`;
    return out;
  }

  function removeEmpty(dir) {
    try {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) removeEmpty(path.join(dir, e.name));
      fs.rmdirSync(dir);
    } catch { /* masih berisi atau sedang dipakai */ }
  }

  // Salin semua dulu dan cocokkan ukurannya; yang lama baru dihapus setelah semuanya berhasil
  async function move(from, to) {
    const a = path.resolve(from).toLowerCase() + path.sep;
    const b = path.resolve(to).toLowerCase() + path.sep;
    if (a.startsWith(b) || b.startsWith(a)) throw new Error('Folder tujuan tidak boleh sama dengan, atau berada di dalam, folder lama');
    const files = list(from);
    for (const f of files) {
      try { fs.closeSync(fs.openSync(f.full, 'r+')); } catch (err) {
        if (err.code === 'EBUSY' || err.code === 'EPERM') throw new Error(`"${f.rel}" sedang dibuka atau terkunci. Tutup dulu, lalu coba lagi`);
      }
    }
    fs.mkdirSync(to, { recursive: true });
    const made = [];
    try {
      for (const f of files) {
        const dest = freePath(path.join(to, f.rel));
        await fs.promises.mkdir(path.dirname(dest), { recursive: true });
        await fs.promises.copyFile(f.full, dest, fs.constants.COPYFILE_EXCL);
        made.push(dest);
        if (fs.statSync(dest).size !== f.bytes) throw new Error(`Salinan "${f.rel}" tidak utuh`);
      }
    } catch (err) {
      for (const d of made) { try { fs.unlinkSync(d); } catch { /* abaikan */ } }
      throw err;
    }
    set(to);
    let left = 0;
    for (const f of files) { try { fs.unlinkSync(f.full); } catch { left++; } }
    for (const s of SUB_NAMES) removeEmpty(path.join(from, s));
    try { fs.rmdirSync(from); } catch { /* ada berkas lain milik pengguna */ }
    return { moved: files.length, left };
  }

  return { get, set, resolve, list, move, freePath };
}

module.exports = { createResults, SUBDIRS, SUB_NAMES };

// Pekerja PDF. Berjalan di proses terpisah (utilityProcess) dan keluar setelah satu pekerjaan,
// jadi memori pustaka PDF tidak menetap di aplikasi utama.
// Masuk : { op, inputs: [jalur], options: {...} }
// Keluar: { ok: true, outputs: [jalur] } atau { ok: false, error: 'pesan' }
// Berkas asli tidak pernah ditimpa; hasil disimpan di samping sumber dengan penomoran.
'use strict';
const fs = require('fs');
const path = require('path');
const { PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFHexString, PDFString, PDFDict, PDFArray, degrees, StandardFonts, rgb } = require('./vendor/pdf-lib.min.js');
const crypto = require('crypto');
const SIG_HEX_LEN = 16384; // ruang untuk tanda tangan CMS (8 KB)
const jpeg = require('./vendor/jpeg-js/index.js');

const MAX_SPEC_TOKENS = 2000;
const A4 = [595.28, 841.89];
// DPI dari penanda JFIF (APP0) berkas JPG; 0 bila tidak ada atau tidak masuk akal
function jpgDpi(b) {
  if (b[0] !== 0xFF || b[1] !== 0xD8) return 0;
  for (let i = 2; i + 15 < b.length;) {
    if (b[i] !== 0xFF) return 0;
    const m = b[i + 1], len = b[i + 2] * 256 + b[i + 3];
    if (m === 0xE0 && b[i + 4] === 0x4A && b[i + 5] === 0x46 && b[i + 6] === 0x49 && b[i + 7] === 0x46) {
      const unit = b[i + 11], x = b[i + 12] * 256 + b[i + 13];
      const dpi = unit === 1 ? x : unit === 2 ? x * 2.54 : 0;
      return dpi >= 50 && dpi <= 1200 ? dpi : 0;
    }
    if (m === 0xDA || len < 2) return 0;
    i += 2 + len;
  }
  return 0;
}

// Halaman ber-/Rotate: hitung di bidang yang dilihat pembaca, lalu petakan ke koordinat halaman
// supaya "kanan bawah" tetap kanan bawah dan isinya tegak
function viewFrame(page) {
  const b = page.getCropBox();
  const r = ((Math.round(page.getRotation().angle / 90) * 90) % 360 + 360) % 360;
  const side = r === 90 || r === 270;
  const at = (u, v) => {
    const p = r === 90 ? [b.width - v, u] : r === 180 ? [b.width - u, b.height - v] : r === 270 ? [v, b.height - u] : [u, v];
    return { x: b.x + p[0], y: b.y + p[1] };
  };
  return { vw: side ? b.height : b.width, vh: side ? b.width : b.height, at, rotate: degrees(r) };
}

// DPI dari potongan pHYs berkas PNG; 0 bila tidak ada
function pngDpi(b) {
  for (let i = 8; i + 12 <= b.length;) {
    const len = ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
    const type = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]);
    if (type === 'pHYs' && len >= 9) {
      const ppm = ((b[i + 8] << 24) >>> 0) + (b[i + 9] << 16) + (b[i + 10] << 8) + b[i + 11];
      const dpi = b[i + 16] === 1 ? ppm * 0.0254 : 0;
      return dpi >= 50 && dpi <= 1200 ? dpi : 0;
    }
    if (type === 'IDAT' || type === 'IEND') return 0;
    i += 12 + len;
  }
  return 0;
}

function fail(msg) { const e = new Error(msg); e.friendly = true; return e; }

function freeName(dir, base, ext) {
  let p = path.join(dir, base + ext);
  for (let i = 2; fs.existsSync(p); i++) p = path.join(dir, `${base} (${i})${ext}`);
  return p;
}

async function loadPdf(file, keep) {
  let bytes;
  try { bytes = new Uint8Array(fs.readFileSync(file)); } catch { throw fail(`Tidak bisa membaca ${path.basename(file)}`); }
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: false, updateMetadata: !keep });
    doc.getPages(); // berkas berkepala %PDF tapi tanpa daftar halaman baru ketahuan di sini
    if (!doc.getPageCount()) throw new Error('tanpa halaman');
    return doc;
  } catch (err) {
    if (/encrypt/i.test(String(err && err.message))) throw fail(`${path.basename(file)} dilindungi kata sandi`);
    throw fail(`${path.basename(file)} bukan PDF yang valid atau rusak`);
  }
}

// ---------- PDF yang sudah ditandatangani ----------
// Tanda tangan digital melindungi byte berkas apa adanya, jadi berkas lama tidak boleh ditulis ulang.
const isSigDict = (o) => o instanceof PDFDict && o.has(PDFName.of('ByteRange')) && o.has(PDFName.of('Contents'));
function countSignatures(doc) {
  let n = 0;
  for (const [, o] of doc.context.enumerateIndirectObjects()) {
    if (isSigDict(o)) n++;
    else if (o instanceof PDFDict && isSigDict(o.get(PDFName.of('V')))) n++;
  }
  return n;
}
// Penanda tangan pertama melarang perubahan apa pun, termasuk tanda tangan tambahan
function lockedBySigner(doc) {
  for (const [, o] of doc.context.enumerateIndirectObjects()) {
    if (!(o instanceof PDFDict) || String(o.get(PDFName.of('TransformMethod'))) !== '/DocMDP') continue;
    const p = doc.context.lookup(o.get(PDFName.of('TransformParams')));
    if (p instanceof PDFDict && String(p.get(PDFName.of('P'))) === '1') return true;
  }
  return false;
}
const objText = (o) => (o.dict instanceof PDFDict ? o.dict.toString() : o.toString()); // aliran: kamusnya saja, isinya dibandingkan terpisah
function snapshotObjects(ctx) {
  const m = new Map();
  for (const [ref, o] of ctx.enumerateIndirectObjects()) m.set(ref.toString(), { text: objText(o), body: o.contents });
  return m;
}
// Tambahkan objek baru dan yang berubah di belakang berkas asli (pembaruan bertahap), tanpa menyentuh isi lamanya
function appendChanges(orig, ctx, before) {
  const tail = orig.subarray(Math.max(0, orig.length - 2048)).toString('latin1');
  const sx = [...tail.matchAll(/startxref\s+(\d+)/g)].pop();
  const shift = orig.subarray(0, 1024).indexOf('%PDF-');
  if (!sx || shift !== 0) throw fail('Susunan PDF ini tidak bisa ditambah tanda tangan tanpa merusak tanda tangan lama');
  const prev = Number(sx[1]);
  const table = /^\s*xref/.test(orig.subarray(prev, prev + 16).toString('latin1'));
  const parts = [orig];
  let at = orig.length;
  const push = (x) => { const b = Buffer.isBuffer(x) ? x : Buffer.from(x, 'latin1'); parts.push(b); at += b.length; };
  if (orig[orig.length - 1] !== 0x0A) push('\n');
  const rows = [];
  for (const [ref, o] of ctx.enumerateIndirectObjects()) {
    const old = before.get(ref.toString());
    if (old && old.text === objText(o) && old.body === o.contents) continue;
    rows.push([ref.objectNumber, ref.generationNumber, at]);
    const body = Buffer.alloc(o.sizeInBytes());
    o.copyBytesInto(body, 0);
    push(`${ref.objectNumber} ${ref.generationNumber} obj\n`); push(body); push('\nendobj\n');
  }
  rows.sort((a, b) => a[0] - b[0]);
  const here = at;
  const own = ctx.largestObjectNumber + 1;
  if (!table) rows.push([own, 0, here]);
  const runs = [];
  for (const r of rows) { const l = runs[runs.length - 1]; if (l && l[l.length - 1][0] + 1 === r[0]) l.push(r); else runs.push([r]); }
  const t = ctx.trailerInfo;
  const common = `/Size ${table ? own : own + 1} /Root ${t.Root} ${t.Info ? '/Info ' + t.Info + ' ' : ''}${t.ID ? '/ID ' + t.ID + ' ' : ''}/Prev ${prev}`;
  if (table) {
    push('xref\n');
    for (const run of runs) { push(`${run[0][0]} ${run.length}\n`); for (const [, g, o] of run) push(`${String(o).padStart(10, '0')} ${String(g).padStart(5, '0')} n \n`); }
    push(`trailer\n<< ${common} >>\n`);
  } else {
    const data = Buffer.alloc(rows.length * 7);
    rows.forEach(([, g, o], i) => { data[i * 7] = 1; data.writeUInt32BE(o, i * 7 + 1); data.writeUInt16BE(g, i * 7 + 5); });
    push(`${own} 0 obj\n<< /Type /XRef /W [1 4 2] /Index [${runs.map((r) => r[0][0] + ' ' + r.length).join(' ')}] ${common} /Length ${data.length} >>\nstream\n`);
    push(data); push('\nendstream\nendobj\n');
  }
  push(`startxref\n${here}\n%%EOF\n`);
  return Buffer.concat(parts);
}

// "1-3,5,8-" -> [0,1,2,4,7,...] (indeks nol, berurutan sesuai penulisan, boleh berulang)
function parsePages(spec, total) {
  const out = [];
  const tokens = String(spec || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!tokens.length) throw fail('Isi nomor halaman, contoh: 1-3,5');
  if (tokens.length > MAX_SPEC_TOKENS) throw fail('Terlalu banyak rentang halaman');
  for (const t of tokens) {
    const m = /^(\d+)?\s*-\s*(\d+)?$/.exec(t) || /^(\d+)$/.exec(t);
    if (!m) throw fail(`Rentang "${t}" tidak valid`);
    let a, b;
    if (m.length === 2) { a = b = Number(m[1]); } else { a = m[1] ? Number(m[1]) : 1; b = m[2] ? Number(m[2]) : total; }
    if (a < 1 || b < 1 || a > total || b > total) throw fail(`Halaman ${t} di luar jumlah halaman (1-${total})`);
    if (a <= b) for (let i = a; i <= b; i++) out.push(i - 1); else for (let i = a; i >= b; i--) out.push(i - 1);
  }
  return out;
}

async function copyPages(src, idx) {
  const out = await PDFDocument.create();
  const pages = await out.copyPages(src, idx);
  pages.forEach((p) => out.addPage(p));
  return out;
}


// Baca ukuran dan jumlah komponen dari header JPEG (tanpa mendekode)
function jpegInfo(b) {
  if (!b || b.length < 4 || b[0] !== 0xFF || b[1] !== 0xD8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xFF) { i++; continue; }
    const m = b[i + 1];
    if (m === 0xFF) { i++; continue; }
    if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) {
      return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8], comps: b[i + 9], progressive: m === 0xC2 };
    }
    i += 2 + ((b[i + 2] << 8) | b[i + 3]);
  }
  return null;
}

// Perkecil RGBA dengan rata-rata kotak
function downscaleRGBA(src, w, h, nw, nh) {
  const dst = new Uint8Array(nw * nh * 4);
  const xr = w / nw; const yr = h / nh;
  for (let y = 0; y < nh; y++) {
    const sy0 = Math.floor(y * yr); const sy1 = Math.max(sy0 + 1, Math.min(h, Math.floor((y + 1) * yr)));
    for (let x = 0; x < nw; x++) {
      const sx0 = Math.floor(x * xr); const sx1 = Math.max(sx0 + 1, Math.min(w, Math.floor((x + 1) * xr)));
      let r = 0; let g = 0; let bl = 0; let n = 0;
      for (let yy = sy0; yy < sy1; yy++) {
        let o = (yy * w + sx0) * 4;
        for (let xx = sx0; xx < sx1; xx++, o += 4) { r += src[o]; g += src[o + 1]; bl += src[o + 2]; n++; }
      }
      const d = (y * nw + x) * 4;
      dst[d] = r / n; dst[d + 1] = g / n; dst[d + 2] = bl / n; dst[d + 3] = 255;
    }
  }
  return dst;
}

const LEVELS = { ringan: { max: 100000, q: 80 }, seimbang: { max: 2000, q: 70 }, kecil: { max: 1400, q: 58 } };

function save(doc, file) {
  return doc.save().then((bytes) => { fs.writeFileSync(file, bytes, { flag: 'wx' }); return file; });
}

const ops = {
  async info({ inputs }) {
    const files = [];
    for (const f of inputs) {
      try {
        const d = await loadPdf(f);
        files.push({ path: f, pages: d.getPageCount(), signed: countSignatures(d) });
      } catch (err) {
        // PDF berkata sandi bukan rusak: alat Buka kunci memang untuk itu
        if (err.friendly && /dilindungi kata sandi/.test(err.message)) files.push({ path: f, encrypted: true });
        else files.push({ path: f, error: err.friendly ? err.message : 'Gagal dibaca' });
      }
    }
    return { files };
  },

  async merge({ inputs, options }) {
    if (inputs.length < 2) throw fail('Pilih minimal dua PDF untuk digabung');
    const out = await PDFDocument.create();
    for (const f of inputs) {
      const src = await loadPdf(f);
      const pages = await out.copyPages(src, src.getPageIndices());
      pages.forEach((p) => out.addPage(p));
    }
    const first = inputs[0];
    const file = freeName(options.outDir || path.dirname(first), path.basename(first, path.extname(first)) + ' - gabungan', '.pdf');
    return { outputs: [await save(out, file)] };
  },

  async split({ inputs, options }) {
    const src = await loadPdf(inputs[0]);
    const total = src.getPageCount();
    const base = path.basename(inputs[0], path.extname(inputs[0]));
    const dir = options.outDir || path.dirname(inputs[0]);
    let groups = [];
    if (options.mode === 'every') {
      const n = Math.floor(Number(options.every));
      if (!(n >= 1)) throw fail('Jumlah halaman per berkas harus 1 atau lebih');
      for (let i = 0; i < total; i += n) groups.push({ idx: src.getPageIndices().slice(i, i + n), label: n === 1 || i + 1 === total ? `hal ${i + 1}` : `hal ${i + 1}-${Math.min(i + n, total)}` });
    } else {
      const specs = String(options.ranges || '').split(';').map((s) => s.trim()).filter(Boolean);
      if (!specs.length) throw fail('Isi rentang, pisahkan berkas dengan titik koma. Contoh: 1-3;4-6');
      // "3-" dan "-2" ditulis lengkap di nama berkas: "hal 3-5", "hal 1-2"
      const nice = (s) => s.split(',').map((t) => t.trim()).filter(Boolean).map((t) => {
        const m = /^(\d+)?\s*-\s*(\d+)?$/.exec(t);
        if (!m) return t;
        const a = m[1] ? Number(m[1]) : 1; const b = m[2] ? Number(m[2]) : total;
        return a === b ? String(a) : `${a}-${b}`;
      }).join(',');
      groups = specs.map((s) => ({ idx: parsePages(s, total), label: `hal ${nice(s)}` }));
    }
    if (groups.length > 200) throw fail('Terlalu banyak berkas hasil (maksimal 200)');
    const outputs = [];
    for (const g of groups) outputs.push(await save(await copyPages(src, g.idx), freeName(dir, `${base} - ${g.label}`, '.pdf')));
    return { outputs };
  },

  async rotate({ inputs, options }) {
    const deg = Number(options.degrees);
    if (![90, 180, 270].includes(deg)) throw fail('Sudut harus 90, 180, atau 270');
    const doc = await loadPdf(inputs[0]);
    const total = doc.getPageCount();
    const idx = options.pages && String(options.pages).trim() ? parsePages(options.pages, total) : doc.getPageIndices();
    for (const i of new Set(idx)) {
      const page = doc.getPage(i);
      page.setRotation(degrees((page.getRotation().angle + deg) % 360));
    }
    const file = freeName(options.outDir || path.dirname(inputs[0]), path.basename(inputs[0], path.extname(inputs[0])) + ' - diputar', '.pdf');
    return { outputs: [await save(doc, file)] };
  },

  async remove({ inputs, options }) {
    const doc = await loadPdf(inputs[0]);
    const total = doc.getPageCount();
    const drop = new Set(parsePages(options.pages, total));
    if (drop.size >= total) throw fail('Tidak boleh menghapus semua halaman');
    const keep = doc.getPageIndices().filter((i) => !drop.has(i));
    const out = await copyPages(doc, keep);
    const file = freeName(options.outDir || path.dirname(inputs[0]), path.basename(inputs[0], path.extname(inputs[0])) + ' - tanpa halaman', '.pdf');
    return { outputs: [await save(out, file)] };
  },

  async reorder({ inputs, options }) {
    const doc = await loadPdf(inputs[0]);
    const total = doc.getPageCount();
    const order = parsePages(options.order, total);
    // wajib permutasi penuh supaya tidak ada halaman hilang tanpa sengaja
    if (order.length !== total || new Set(order).size !== total) throw fail(`Urutan harus memuat semua ${total} halaman tepat sekali, contoh: 3,1,2`);
    const out = await copyPages(doc, order);
    const file = freeName(options.outDir || path.dirname(inputs[0]), path.basename(inputs[0], path.extname(inputs[0])) + ' - diurutkan', '.pdf');
    return { outputs: [await save(out, file)] };
  },

  async stamp({ inputs, options }) {
    const doc = await loadPdf(inputs[0]);
    const total = doc.getPageCount();
    const idx = options.pages && String(options.pages).trim() ? parsePages(options.pages, total) : doc.getPageIndices();
    const clamp = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
    const scale = clamp(options.scale, 5, 80, 25) / 100;
    const opacity = clamp(options.opacity, 0.1, 1, 1);
    const pos = ['br', 'bl', 'tr', 'tl', 'c'].includes(options.position) ? options.position : 'br';
    let img = null; let font = null; let text = '';
    const COLORS = { merah: rgb(0.85, 0.12, 0.1), biru: rgb(0.1, 0.3, 0.8), hitam: rgb(0.1, 0.1, 0.1), hijau: rgb(0.1, 0.5, 0.2) };
    const color = COLORS[options.color] || COLORS.merah;
    if (options.kind === 'image') {
      if (!options.image) throw fail('Pilih tanda tangan dulu');
      let bytes;
      try { bytes = new Uint8Array(fs.readFileSync(String(options.image))); } catch { throw fail('Gambar tanda tangan tidak bisa dibaca'); }
      try { img = bytes[0] === 0x89 ? await doc.embedPng(bytes) : await doc.embedJpg(bytes); } catch { throw fail('Gambar tanda tangan bukan JPG/PNG yang valid'); }
    } else {
      text = String(options.text || '').trim().slice(0, 60);
      if (options.date) {
        const d = new Date();
        text += (text ? ' ' : '') + [String(d.getDate()).padStart(2, '0'), String(d.getMonth() + 1).padStart(2, '0'), d.getFullYear()].join('/');
      }
      if (!text) throw fail('Isi teks stempel');
      font = await doc.embedFont(StandardFonts.HelveticaBold);
      try { font.widthOfTextAtSize(text, 10); } catch { throw fail('Teks memuat karakter yang tidak didukung (pakai huruf latin biasa)'); }
    }
    for (const i of new Set(idx)) {
      const page = doc.getPage(i);
      const fr = viewFrame(page);
      const pw = fr.vw; const ph = fr.vh;
      const margin = 0.04 * Math.min(pw, ph);
      let w; let h; let size = 0; const pad = 6;
      if (img) { w = pw * scale; h = w * img.height / img.width; if (h > ph * 0.5) { h = ph * 0.5; w = h * img.width / img.height; } }
      else { size = Math.min(72, Math.max(4, (pw * scale - 2 * pad) / font.widthOfTextAtSize(text, 1))); w = font.widthOfTextAtSize(text, size) + 2 * pad; h = size * 1.2 + 2 * pad; }
      const x = pos === 'bl' || pos === 'tl' ? margin : pos === 'c' ? (pw - w) / 2 : pw - w - margin;
      const y = pos === 'bl' || pos === 'br' ? margin : pos === 'c' ? (ph - h) / 2 : ph - h - margin;
      const o = fr.at(x, y);
      if (img) page.drawImage(img, { x: o.x, y: o.y, width: w, height: h, opacity, rotate: fr.rotate });
      else {
        page.drawRectangle({ x: o.x, y: o.y, width: w, height: h, borderColor: color, borderWidth: 1.6, opacity, borderOpacity: opacity, rotate: fr.rotate });
        const t = fr.at(x + pad, y + pad + size * 0.2);
        page.drawText(text, { x: t.x, y: t.y, size, font, color, opacity, rotate: fr.rotate });
      }
    }
    const file = freeName(options.outDir || path.dirname(inputs[0]), path.basename(inputs[0], path.extname(inputs[0])) + ' - bertanda', '.pdf');
    return { outputs: [await save(doc, file)] };
  },

  // Pasang kata sandi buka: AES-256 (PDF 2.0, revisi 6). Dikerjakan di atas dokumen yang disimpan ulang
  // tanpa object stream supaya semua string dan aliran bisa disandikan satu per satu.
  async protect({ inputs, options }) {
    const pw = Buffer.from(String(options.password || ''), 'utf8').subarray(0, 127);
    if (!pw.length) throw fail('Isi kata sandinya dulu');
    const base = await loadPdf(inputs[0]);
    const plain = await base.save({ useObjectStreams: false });
    const doc = await PDFDocument.load(plain, { updateMetadata: false });
    const ctx = doc.context;
    const rnd = (n) => crypto.randomBytes(n);
    const sha = (alg, b) => crypto.createHash(alg).update(b).digest();
    const aesCbc = (key, iv, data, pad) => { const c = crypto.createCipheriv('aes-256-cbc', key, iv); c.setAutoPadding(pad); return Buffer.concat([c.update(data), c.final()]); };
    // ISO 32000-2, algoritma 2.B
    const hash2B = (pass, salt, udata) => {
      let k = sha('sha256', Buffer.concat([pass, salt, udata]));
      let e = Buffer.from([0]);
      for (let i = 0; i < 64 || e[e.length - 1] > i - 32; i++) {
        const one = Buffer.concat([pass, k, udata]);
        const k1 = Buffer.concat(Array(64).fill(one));
        const c = crypto.createCipheriv('aes-128-cbc', k.subarray(0, 16), k.subarray(16, 32));
        c.setAutoPadding(false);
        e = Buffer.concat([c.update(k1), c.final()]);
        let sum = 0; for (let j = 0; j < 16; j++) sum += e[j];
        k = sha(['sha256', 'sha384', 'sha512'][sum % 3], e);
      }
      return k.subarray(0, 32);
    };
    const fileKey = rnd(32);
    const zero = Buffer.alloc(16);
    const vs = rnd(8); const ks = rnd(8);
    const U = Buffer.concat([hash2B(pw, vs, Buffer.alloc(0)), vs, ks]);
    const UE = aesCbc(hash2B(pw, ks, Buffer.alloc(0)), zero, fileKey, false);
    const ovs = rnd(8); const oks = rnd(8);
    const O = Buffer.concat([hash2B(pw, ovs, U), ovs, oks]);
    const OE = aesCbc(hash2B(pw, oks, U), zero, fileKey, false);
    const P = -4; // semua izin, hanya membuka yang dikunci
    const permsPlain = Buffer.concat([Buffer.from([0xFC, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x54, 0x61, 0x64, 0x62]), rnd(4)]);
    const ecb = crypto.createCipheriv('aes-256-ecb', fileKey, null); ecb.setAutoPadding(false);
    const Perms = Buffer.concat([ecb.update(permsPlain), ecb.final()]);
    const enc = (data) => { const iv = rnd(16); return Buffer.concat([iv, aesCbc(fileKey, iv, Buffer.from(data), true)]); };
    const hex = (b) => PDFHexString.of(Buffer.from(b).toString('hex'));
    const seen = new Set();
    const walk = (o) => {
      if (!o || seen.has(o)) return;
      if (o instanceof PDFDict || o instanceof PDFRawStream) {
        seen.add(o);
        const d = o instanceof PDFRawStream ? o.dict : o;
        for (const [k, v] of d.entries()) {
          if (v instanceof PDFString || v instanceof PDFHexString) d.set(k, hex(enc(v.asBytes())));
          else walk(v);
        }
      } else if (o instanceof PDFArray) {
        seen.add(o);
        for (let i = 0; i < o.size(); i++) {
          const v = o.get(i);
          if (v instanceof PDFString || v instanceof PDFHexString) o.set(i, hex(enc(v.asBytes())));
          else walk(v);
        }
      }
    };
    for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
      if (obj instanceof PDFRawStream) {
        walk(obj);
        ctx.assign(ref, PDFRawStream.of(obj.dict, new Uint8Array(enc(obj.contents))));
      } else walk(obj);
    }
    const encRef = ctx.register(ctx.obj({
      Filter: 'Standard', V: 5, R: 6, Length: 256, P,
      O: hex(O), U: hex(U), OE: hex(OE), UE: hex(UE), Perms: hex(Perms),
      CF: { StdCF: { AuthEvent: 'DocOpen', CFM: 'AESV3', Length: 32 } }, StmF: 'StdCF', StrF: 'StdCF'
    }));
    ctx.trailerInfo.Encrypt = encRef;
    ctx.trailerInfo.ID = ctx.obj([hex(rnd(16)), hex(rnd(16))]);
    const bytes = await doc.save({ useObjectStreams: false });
    const file = freeName(options.outDir || path.dirname(inputs[0]), path.basename(inputs[0], path.extname(inputs[0])) + ' - terkunci', '.pdf');
    fs.writeFileSync(file, bytes, { flag: 'wx' });
    return { outputs: [file] };
  },

  // Nomor halaman: "1", "1 / 10" atau "Halaman 1 dari 10" di enam posisi
  async pagenum({ inputs, options }) {
    const doc = await loadPdf(inputs[0]);
    const total = doc.getPageCount();
    const idx = options.pages && String(options.pages).trim() ? parsePages(options.pages, total) : doc.getPageIndices();
    const startN = Math.round(Number(options.start));
    const start = Number.isFinite(startN) ? Math.min(99999, Math.max(0, startN)) : 1;
    const size = Math.min(24, Math.max(6, Number(options.fontsize) || 11));
    const pos = ['bc', 'br', 'bl', 'tc', 'tr', 'tl'].includes(options.position) ? options.position : 'bc';
    const fmt = ['n', 'nm', 'hal'].includes(options.format) ? options.format : 'n';
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const COLORS = { hitam: rgb(0.1, 0.1, 0.1), abu: rgb(0.4, 0.4, 0.4), biru: rgb(0.1, 0.3, 0.8), merah: rgb(0.85, 0.12, 0.1) };
    const color = COLORS[options.color] || COLORS.hitam;
    const last = total - 1 + start;
    for (const i of new Set(idx)) {
      const page = doc.getPage(i);
      const fr = viewFrame(page);
      const n = i + start;
      const text = fmt === 'nm' ? n + ' / ' + last : fmt === 'hal' ? 'Halaman ' + n + ' dari ' + last : String(n);
      const w = font.widthOfTextAtSize(text, size);
      const margin = Math.max(18, 0.04 * Math.min(fr.vw, fr.vh));
      const x = pos[1] === 'l' ? margin : pos[1] === 'r' ? fr.vw - w - margin : (fr.vw - w) / 2;
      const y = pos[0] === 'b' ? margin : fr.vh - margin - size * 0.75;
      const o = fr.at(x, y);
      page.drawText(text, { x: o.x, y: o.y, size, font, color, rotate: fr.rotate });
    }
    const file = freeName(options.outDir || path.dirname(inputs[0]), path.basename(inputs[0], path.extname(inputs[0])) + ' - bernomor', '.pdf');
    return { outputs: [await save(doc, file)] };
  },

  // Watermark penuh: teks (miring atau lurus) atau gambar di tengah semua halaman terpilih
  async watermark({ inputs, options }) {
    const doc = await loadPdf(inputs[0]);
    const total = doc.getPageCount();
    const idx = options.pages && String(options.pages).trim() ? parsePages(options.pages, total) : doc.getPageIndices();
    const clamp = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
    const opacity = clamp(options.opacity, 0.05, 1, 0.25);
    const COLORS = { abu: rgb(0.5, 0.5, 0.5), merah: rgb(0.85, 0.12, 0.1), biru: rgb(0.1, 0.3, 0.8), hitam: rgb(0.1, 0.1, 0.1), hijau: rgb(0.1, 0.5, 0.2) };
    const color = COLORS[options.color] || COLORS.abu;
    let img = null; let font = null; let text = '';
    if (options.kind === 'image') {
      if (!options.image) throw fail('Pilih gambar watermark dulu');
      let bytes;
      try { bytes = new Uint8Array(fs.readFileSync(String(options.image))); } catch { throw fail('Gambar watermark tidak bisa dibaca'); }
      try { img = bytes[0] === 0x89 ? await doc.embedPng(bytes) : await doc.embedJpg(bytes); } catch { throw fail('Gambar watermark bukan JPG atau PNG yang valid'); }
    } else {
      text = String(options.text || '').trim().slice(0, 60);
      if (!text) throw fail('Isi teks watermark');
      font = await doc.embedFont(StandardFonts.HelveticaBold);
      try { font.widthOfTextAtSize(text, 10); } catch { throw fail('Teks memuat karakter yang tidak didukung (pakai huruf latin biasa)'); }
    }
    const diagonal = options.angle !== '0';
    const scale = clamp(options.scale, 10, 100, 60) / 100;
    for (const i of new Set(idx)) {
      const page = doc.getPage(i);
      const fr = viewFrame(page);
      const pw = fr.vw; const ph = fr.vh;
      const theta = diagonal ? Math.atan2(ph, pw) : 0; // diagonal mengikuti kemiringan halaman
      const cos = Math.cos(theta); const sin = Math.sin(theta);
      let w; let h; let size = 0;
      if (img) {
        w = pw * scale; h = w * img.height / img.width;
        if (h > ph * scale) { h = ph * scale; w = h * img.width / img.height; }
      } else {
        const reach = diagonal ? Math.hypot(pw, ph) * 0.8 * scale : pw * 0.85 * scale;
        size = Math.min(220, Math.max(8, reach / font.widthOfTextAtSize(text, 1)));
        w = font.widthOfTextAtSize(text, size); h = size * 0.7;
      }
      // titik asal gambar atau teks (kiri bawah) supaya pusatnya tepat di tengah halaman
      const x = pw / 2 - (w / 2) * cos + (h / 2) * sin;
      const y = ph / 2 - (w / 2) * sin - (h / 2) * cos;
      const o = fr.at(x, y);
      const rot = degrees((diagonal ? theta * 180 / Math.PI : 0) + fr.rotate.angle);
      if (img) page.drawImage(img, { x: o.x, y: o.y, width: w, height: h, opacity, rotate: rot });
      else page.drawText(text, { x: o.x, y: o.y, size, font, color, opacity, rotate: rot });
    }
    const file = freeName(options.outDir || path.dirname(inputs[0]), path.basename(inputs[0], path.extname(inputs[0])) + ' - watermark', '.pdf');
    return { outputs: [await save(doc, file)] };
  },

  // Redact, tahap akhir: halaman bertanda diganti gambar yang kotak hitamnya sudah menyatu dengan piksel,
  // halaman lain disalin utuh ke dokumen baru supaya teks yang dihitamkan benar-benar tidak tersisa
  async redactbuild({ inputs, options }) {
    const src = await loadPdf(inputs[0]);
    const numbers = String(options.numbers || '').split(',').map(Number);
    const sizes = String(options.sizes || '').split(';').map((p) => p.split(',').map(Number));
    const jpgs = inputs.slice(1);
    if (!jpgs.length || jpgs.length !== numbers.length || sizes.length !== jpgs.length || sizes.some((z) => z.length !== 2 || !(z[0] > 0) || !(z[1] > 0))) throw fail('Data halaman tidak valid');
    const out = await PDFDocument.create();
    const total = src.getPageCount();
    for (let i = 0; i < total; i++) {
      const k = numbers.indexOf(i + 1);
      if (k >= 0) {
        const im = await out.embedJpg(new Uint8Array(fs.readFileSync(jpgs[k])));
        const page = out.addPage([sizes[k][0], sizes[k][1]]);
        page.drawImage(im, { x: 0, y: 0, width: sizes[k][0], height: sizes[k][1] });
      } else {
        const [p] = await out.copyPages(src, [i]);
        out.addPage(p);
      }
    }
    const file = freeName(options.outDir || path.dirname(inputs[0]), path.basename(inputs[0], path.extname(inputs[0])) + ' - dihitamkan', '.pdf');
    return { outputs: [await save(out, file)] };
  },

  async compress({ inputs, options }) {
    const lv = LEVELS[options.level] || LEVELS.seimbang;
    const srcPath = inputs[0];
    const before = fs.statSync(srcPath).size;
    const doc = await loadPdf(srcPath);
    const ctx = doc.context;
    let touched = 0; let scanned = 0;
    for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
      if (!(obj instanceof PDFRawStream)) continue;
      const d = obj.dict;
      const str = (k) => { const v = d.get(PDFName.of(k)); return v ? v.toString() : ''; };
      if (str('Subtype') !== '/Image' || str('Filter') !== '/DCTDecode') continue;
      if (d.get(PDFName.of('Decode')) || d.get(PDFName.of('ImageMask')) || d.get(PDFName.of('Mask'))) continue;
      const bytes = obj.contents;
      const info = jpegInfo(bytes);
      if (!info || info.comps === 4 || info.w * info.h > 60e6) continue;
      scanned++;
      let img;
      try { img = jpeg.decode(bytes, { useTArray: true, maxMemoryUsageInMB: 1024 }); } catch { continue; }
      let { width: w, height: h, data } = img;
      const scale = Math.min(1, lv.max / Math.max(w, h));
      if (scale < 1) {
        const nw = Math.max(1, Math.round(w * scale)); const nh = Math.max(1, Math.round(h * scale));
        data = downscaleRGBA(data, w, h, nw, nh); w = nw; h = nh;
      }
      const enc = jpeg.encode({ data, width: w, height: h }, lv.q).data;
      if (enc.length >= bytes.length * 0.92) continue;
      const nd = ctx.obj({
        Type: 'XObject', Subtype: 'Image', Width: w, Height: h,
        ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'DCTDecode', Length: enc.length
      });
      const sm = d.get(PDFName.of('SMask'));
      if (sm) nd.set(PDFName.of('SMask'), sm);
      ctx.assign(ref, PDFRawStream.of(nd, new Uint8Array(enc)));
      touched++;
    }
    if (!scanned) throw fail('PDF ini tidak punya gambar JPEG yang bisa dikecilkan (mungkin berisi teks saja). Coba mode maksimal');
    const bytesOut = await doc.save({ useObjectStreams: true });
    if (!touched || bytesOut.length >= before * 0.97) throw fail('Tidak ada yang bisa dikecilkan secara berarti. Coba mode maksimal atau tingkat "Kecil"');
    const file = freeName(options.outDir || path.dirname(srcPath), path.basename(srcPath, path.extname(srcPath)) + ' - dikompres', '.pdf');
    fs.writeFileSync(file, bytesOut, { flag: 'wx' });
    return { outputs: [file], before, after: bytesOut.length };
  },

  // Merakit PDF dari JPEG hasil rasterisasi halaman (mode kompres maksimal)
  async assemble({ inputs, options }) {
    const sizes = String(options.sizes || '').split(';').map((p) => p.split(',').map(Number));
    if (!inputs.length || sizes.length !== inputs.length || sizes.some((z) => z.length !== 2 || !(z[0] > 0) || !(z[1] > 0))) throw fail('Data halaman tidak valid');
    const doc = await PDFDocument.create();
    for (let i = 0; i < inputs.length; i++) {
      const im = await doc.embedJpg(new Uint8Array(fs.readFileSync(inputs[i])));
      const page = doc.addPage([sizes[i][0], sizes[i][1]]);
      page.drawImage(im, { x: 0, y: 0, width: sizes[i][0], height: sizes[i][1] });
    }
    const src = String(options.source || '');
    const before = Number(options.before) || 0;
    const bytesOut = await doc.save({ useObjectStreams: true });
    if (before && bytesOut.length >= before * 0.97) throw fail('Hasilnya tidak lebih kecil dari aslinya, jadi tidak disimpan');
    const file = freeName(options.outDir || path.dirname(src), path.basename(src, path.extname(src)) + ' - kompres maks', '.pdf');
    fs.writeFileSync(file, bytesOut, { flag: 'wx' });
    return { outputs: [file], before, after: bytesOut.length };
  },

  // Tanda tangan digital, tahap 1: kotak keterangan (opsional) + kolom tanda tangan berisi tempat kosong.
  // Proses utama lalu mengisi /ByteRange dan /Contents dengan tanda tangan CMS dari sertifikat Windows.
  async sigprep({ inputs, options }) {
    const doc = await loadPdf(inputs[0], true);
    const ctx = doc.context;
    // sudah bertanda tangan: berkas lama dipertahankan utuh, tanda tangan baru ditambahkan di belakangnya
    const signed = countSignatures(doc);
    let orig = null, before = null;
    if (signed) {
      if (lockedBySigner(doc)) throw fail('Penanda tangan pertama mengunci PDF ini, jadi tidak bisa ditambah tanda tangan lain');
      orig = fs.readFileSync(inputs[0]);
      for (const m of orig.toString('latin1').matchAll(/\/Size\s+(\d+)/g)) ctx.largestObjectNumber = Math.max(ctx.largestObjectNumber, Math.min(8388607, Number(m[1])) - 1);
      before = snapshotObjects(ctx);
    }
    let boxed = null; // kotak tanda tangan sebagai tampilan anotasi (halamannya sendiri tidak diubah)
    const name = String(options.name || '').slice(0, 64);
    const reason = String(options.reason || '').trim().slice(0, 120);
    const when = new Date();
    const total = doc.getPageCount();
    const where = ['first', 'last', 'none'].includes(options.visible) ? options.visible : 'last';
    const page = doc.getPage(where === 'first' ? 0 : total - 1);
    if (where !== 'none') {
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const bold = await doc.embedFont(StandardFonts.HelveticaBold);
      const z = (n) => String(n).padStart(2, '0');
      const lines = [
        ['Ditandatangani secara digital oleh', font],
        [name, bold],
        [`${z(when.getDate())}/${z(when.getMonth() + 1)}/${when.getFullYear()} ${z(when.getHours())}:${z(when.getMinutes())}`, font]
      ];
      if (reason) lines.push(['Alasan: ' + reason, font]);
      try { lines.forEach(([t, f]) => f.widthOfTextAtSize(t, 8)); } catch { throw fail('Nama atau alasan memuat karakter yang tidak didukung (pakai huruf latin biasa)'); }
      const fr = viewFrame(page);
      const pw = fr.vw;
      const size = 7.5; const pad = 6; const lh = size * 1.35;
      const w = Math.max(...lines.map(([t, f]) => f.widthOfTextAtSize(t, size))) + 2 * pad + 4;
      const h = lines.length * lh + 2 * pad;
      // kotak berikutnya ditumpuk di atas yang lama supaya tidak saling menutupi
      const rows = Math.max(1, Math.floor((fr.vh - 48) / (h + 8)));
      const x = Math.max(4, pw - w - 24 - Math.floor(signed / rows) * (w + 8)); const y = 24 + (signed % rows) * (h + 8);
      const blue = rgb(0.1, 0.3, 0.7);
      const o = fr.at(x, y);
      if (signed) {
        const far = fr.at(x + w, y + h);
        const a = fr.rotate.angle * Math.PI / 180, n = (v) => String(Math.round(v * 1000) / 1000);
        const show = lines.map(([t, f], i) => `BT /${f === bold ? 'F2' : 'F1'} ${size} Tf ${n(pad + 4)} ${n(h - pad - (i + 1) * lh + size * 0.3)} Td ${f.encodeText(t)} Tj ET`).join('\n');
        const look = ctx.stream(`q 0.95 0.97 1 rg 0.1 0.3 0.7 RG 1 w 0.5 0.5 ${n(w - 1)} ${n(h - 1)} re B 0.1 0.3 0.7 rg 0 0 3 ${n(h)} re f 0.12 0.12 0.2 rg\n${show}\nQ`, {
          Type: 'XObject', Subtype: 'Form', BBox: [0, 0, w, h],
          Matrix: [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0].map((v) => Math.round(v)),
          Resources: { Font: { F1: font.ref, F2: bold.ref } }
        });
        boxed = { rect: [Math.min(o.x, far.x), Math.min(o.y, far.y), Math.max(o.x, far.x), Math.max(o.y, far.y)], look: ctx.register(look) };
      } else {
        page.drawRectangle({ x: o.x, y: o.y, width: w, height: h, borderColor: blue, borderWidth: 1, color: rgb(0.95, 0.97, 1), rotate: fr.rotate });
        page.drawRectangle({ x: o.x, y: o.y, width: 3, height: h, color: blue, rotate: fr.rotate });
        lines.forEach(([t, f], i) => { const p = fr.at(x + pad + 4, y + h - pad - (i + 1) * lh + size * 0.3); page.drawText(t, { x: p.x, y: p.y, size, font: f, color: rgb(0.12, 0.12, 0.2), rotate: fr.rotate }); });
      }
    }
    // ByteRange dan Contents diisi belakangan; panjang tempatnya tetap supaya posisi byte tidak bergeser
    const sig = ctx.obj({
      Type: 'Sig', Filter: 'Adobe.PPKLite', SubFilter: 'adbe.pkcs7.detached',
      ByteRange: [0, 1111111111, 1111111111, 1111111111],
      Contents: PDFHexString.of('0'.repeat(SIG_HEX_LEN)),
      Name: PDFString.of(name), M: PDFString.fromDate(when)
    });
    if (reason) sig.set(PDFName.of('Reason'), PDFString.of(reason));
    const sigRef = ctx.register(sig);
    const widget = ctx.obj({
      Type: 'Annot', Subtype: 'Widget', FT: 'Sig', F: 132, Rect: boxed ? boxed.rect : [0, 0, 0, 0],
      T: PDFString.of('Kina Pro ' + when.getTime()), V: sigRef, P: page.ref
    });
    if (boxed) widget.set(PDFName.of('AP'), ctx.obj({ N: boxed.look }));
    const widgetRef = ctx.register(widget);
    if (signed) { // addAnnot menata ulang halaman; di sini cukup daftar anotasinya yang bertambah
      const list = ctx.lookup(page.node.get(PDFName.of('Annots')));
      if (list instanceof PDFArray) list.push(widgetRef); else page.node.set(PDFName.of('Annots'), ctx.obj([widgetRef]));
    } else page.node.addAnnot(widgetRef);
    const form = doc.catalog.getOrCreateAcroForm();
    form.addField(widgetRef);
    form.dict.set(PDFName.of('SigFlags'), PDFNumber.of(3));
    const file = freeName(options.outDir || path.dirname(inputs[0]), path.basename(inputs[0], path.extname(inputs[0])).replace(/ - ditandatangani( \(\d+\))?$/, '') + ' - ditandatangani', '.pdf');
    // tanpa object stream: kamus tanda tangan harus berupa teks biasa di berkas
    if (signed) await doc.flush();
    const bytes = signed ? appendChanges(orig, ctx, before) : await doc.save({ useObjectStreams: false });
    fs.writeFileSync(file, bytes, { flag: 'wx' });
    return { outputs: [file], hexLen: SIG_HEX_LEN };
  },

  async images({ inputs, options }) {
    if (!inputs.length) throw fail('Pilih minimal satu gambar');
    const doc = await PDFDocument.create();
    const a4 = options.size === 'a4';
    // SCAN: halaman seukuran kertas yang dipindai (piksel / DPI), tanpa margin, seperti Windows Scan
    const scan = options.size === 'scan';
    const dpis = String(options.dpis || '').split(',').map(Number);
    for (const f of inputs) {
      let bytes;
      try { bytes = new Uint8Array(fs.readFileSync(f)); } catch { throw fail(`Tidak bisa membaca ${path.basename(f)}`); } // salinan: pdf-lib mengabaikan byteOffset buffer Node
      let img;
      // jenis gambar dari isi berkas, bukan dari namanya (PNG bernama .jpg tetap bisa)
      const png = bytes[0] === 0x89 && bytes[1] === 0x50, jpg = bytes[0] === 0xFF && bytes[1] === 0xD8;
      try {
        if (!png && !jpg) throw new Error('format');
        img = png ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
      } catch { throw fail(`${path.basename(f)} bukan JPG/PNG yang valid`); }
      if (scan) {
        const i = inputs.indexOf(f);
        const dpi = jpgDpi(bytes) || (dpis[i] >= 50 && dpis[i] <= 1200 ? dpis[i] : 200);
        const pw = img.width * 72 / dpi; const ph = img.height * 72 / dpi;
        const page = doc.addPage([pw, ph]);
        page.drawImage(img, { x: 0, y: 0, width: pw, height: ph });
      } else if (a4) {
        const landscape = img.width > img.height;
        const [pw, ph] = landscape ? [A4[1], A4[0]] : A4;
        const m = 24;
        const s = Math.min((pw - 2 * m) / img.width, (ph - 2 * m) / img.height, 1 * Math.max(pw, ph));
        const w = img.width * s; const h = img.height * s;
        const page = doc.addPage([pw, ph]);
        page.drawImage(img, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
      } else {
        // Sesuai gambar: ukuran asli menurut DPI berkas (tanpa DPI dianggap 96), tanpa margin,
        // tapi sisi terpanjang dibatasi sepanjang A4 supaya foto HP tidak jadi halaman selebar 1 meter
        const dpi = (png ? pngDpi(bytes) : jpgDpi(bytes)) || 96;
        let pw = img.width * 72 / dpi; let ph = img.height * 72 / dpi;
        const k = Math.min(1, A4[1] / Math.max(pw, ph));
        pw *= k; ph *= k;
        const page = doc.addPage([pw, ph]);
        page.drawImage(img, { x: 0, y: 0, width: pw, height: ph });
      }
    }
    const first = inputs[0];
    const base = options.name ? String(options.name) : (inputs.length === 1 ? path.basename(first, path.extname(first)) : path.basename(first, path.extname(first)) + ' - gambar');
    const dir = options.outDir ? String(options.outDir) : path.dirname(first);
    if (options.outDir) fs.mkdirSync(dir, { recursive: true });
    return { outputs: [await save(doc, freeName(dir, base, '.pdf'))] };
  }
};

process.parentPort.once('message', async (e) => {
  const job = e.data || {};
  let reply;
  try {
    if (typeof ops[job.op] !== 'function') throw fail('Perintah tidak dikenal');
    const r = await ops[job.op]({ inputs: Array.isArray(job.inputs) ? job.inputs : [], options: job.options || {} });
    reply = { ok: true, ...r };
  } catch (err) {
    reply = { ok: false, error: err && err.friendly ? err.message : 'Pekerjaan gagal: ' + (err && err.message ? err.message : 'tidak diketahui') };
  }
  process.parentPort.postMessage(reply);
  setTimeout(() => process.exit(0), 50);
});

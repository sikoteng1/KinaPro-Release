// Mengolah gambar satu per satu (hemat memori): putar/balik -> potong -> ubah ukuran -> simpan.
// Menerima JPG, PNG, WEBP, GIF, BMP, ICO, AVIF. Format lain (HEIC, TIFF, ...) sudah diubah ke PNG oleh proses utama.
(async () => {
  const MAX_SIDE = 16384, MAX_AREA = 200e6;
  const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const toBlob = (c, type, q) => new Promise((r) => c.toBlob(r, type, q));

  // ---------- PNG berpalet (kompres PNG): kuantisasi median-cut + penulis PNG ----------
  const crcTable = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  function chunk(type, data) {
    const out = new Uint8Array(12 + data.length), dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  }
  async function deflate(bytes) {
    const cs = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
    return new Uint8Array(await new Response(cs).arrayBuffer());
  }
  function medianCut(px, n, count) {
    // px: Uint8ClampedArray RGBA; kumpulkan warna 5 bit per kanal beserta jumlah dan warna aslinya
    const hist = new Map();
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] < 8) continue;
      const k = ((px[i] >> 3) << 10) | ((px[i + 1] >> 3) << 5) | (px[i + 2] >> 3);
      let h = hist.get(k);
      if (!h) hist.set(k, (h = [0, 0, 0, 0]));
      h[0]++; h[1] += px[i]; h[2] += px[i + 1]; h[3] += px[i + 2];
    }
    let boxes = [{ cols: [...hist.entries()].map(([k, h]) => [k >> 10, (k >> 5) & 31, k & 31, h[0], h[1], h[2], h[3]]) }];
    const range = (b) => {
      let mn = [31, 31, 31], mx = [0, 0, 0];
      for (const c of b.cols) for (let j = 0; j < 3; j++) { if (c[j] < mn[j]) mn[j] = c[j]; if (c[j] > mx[j]) mx[j] = c[j]; }
      const r = [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]];
      b.axis = r[0] >= r[1] && r[0] >= r[2] ? 0 : r[1] >= r[2] ? 1 : 2; b.span = r[b.axis];
    };
    boxes.forEach(range);
    while (boxes.length < n) {
      let bi = -1, best = 0;
      boxes.forEach((b, i) => { const s = b.span * Math.log2(2 + b.cols.length); if (b.cols.length > 1 && s > best) { best = s; bi = i; } });
      if (bi < 0) break;
      const b = boxes[bi], ax = b.axis;
      b.cols.sort((x, y) => x[ax] - y[ax]);
      const total = b.cols.reduce((s, c) => s + c[3], 0);
      let acc = 0, cut = 0;
      for (; cut < b.cols.length - 1; cut++) { acc += b.cols[cut][3]; if (acc >= total / 2) break; }
      // warna terberat bisa ada di urutan terakhir: kedua bagian tetap harus berisi, kalau tidak palet terisi kotak kosong
      cut = Math.min(cut, b.cols.length - 2);
      const a = { cols: b.cols.slice(0, cut + 1) }, d = { cols: b.cols.slice(cut + 1) };
      range(a); range(d);
      boxes.splice(bi, 1, a, d);
    }
    return boxes.map((b) => {
      let r = 0, g = 0, bl = 0, t = 0;
      for (const c of b.cols) { r += c[4]; g += c[5]; bl += c[6]; t += c[3]; }
      t = t || 1;
      return [Math.round(r / t), Math.round(g / t), Math.round(bl / t)];
    });
  }
  async function encodePng8(c, colors) {
    const w = c.width, h = c.height;
    const px = c.getContext('2d').getImageData(0, 0, w, h).data;
    let hasAlpha = false;
    for (let i = 3; i < px.length; i += 4) if (px[i] < 255) { hasAlpha = true; break; }
    const n = Math.max(2, Math.min(256, colors)) - (hasAlpha ? 1 : 0);
    const pal = medianCut(px, n, w * h);
    if (hasAlpha) pal.unshift([0, 0, 0]); // indeks 0 = transparan
    const cache = new Map();
    const nearest = (r, g, b) => {
      const k = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      let v = cache.get(k);
      if (v === undefined) {
        let bd = Infinity; v = hasAlpha ? 1 : 0;
        for (let i = hasAlpha ? 1 : 0; i < pal.length; i++) { const p = pal[i], d = (p[0] - r) ** 2 + (p[1] - g) ** 2 + (p[2] - b) ** 2; if (d < bd) { bd = d; v = i; } }
        cache.set(k, v);
      }
      return v;
    };
    const raw = new Uint8Array((w + 1) * h);
    for (let y = 0; y < h; y++) {
      raw[y * (w + 1)] = 0;
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        raw[y * (w + 1) + 1 + x] = hasAlpha && px[i + 3] < 128 ? 0 : nearest(px[i], px[i + 1], px[i + 2]);
      }
    }
    const ihdr = new Uint8Array(13), dv = new DataView(ihdr.buffer);
    dv.setUint32(0, w); dv.setUint32(4, h); ihdr[8] = 8; ihdr[9] = 3;
    const plte = new Uint8Array(pal.length * 3); pal.forEach((p, i) => plte.set(p, i * 3));
    const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('PLTE', plte)];
    if (hasAlpha) parts.push(chunk('tRNS', new Uint8Array([0])));
    parts.push(chunk('IDAT', await deflate(raw)), chunk('IEND', new Uint8Array(0)));
    return new Blob(parts, { type: 'image/png' });
  }

  // ---------- Satu gambar ----------
  async function processOne(item, o) {
    const bmp = await createImageBitmap(new Blob([item.bytes]), { imageOrientation: 'from-image' });
    try {
      const flatten = item.target === 'jpg' || item.flat;
      // 1) putar dan balik
      const rot = ((Number(o.rotate) || 0) % 360 + 360) % 360, flip = Boolean(o.flip);
      let src = bmp, sw = bmp.width, sh = bmp.height;
      if (rot || flip) {
        const swap = rot === 90 || rot === 270;
        const a = canvas(swap ? sh : sw, swap ? sw : sh);
        const g = a.getContext('2d');
        g.translate(a.width / 2, a.height / 2); g.rotate(rot * Math.PI / 180); if (flip) g.scale(-1, 1);
        g.drawImage(bmp, -sw / 2, -sh / 2);
        src = a; sw = a.width; sh = a.height;
      }
      // 2) potong: kotak pecahan (dari tampilan) atau rasio di tengah
      let cx = 0, cy = 0, cw = sw, ch = sh;
      if (Array.isArray(o.cropRect) && o.cropRect.length === 4 && o.cropRect.every((v) => Number.isFinite(v))) {
        const [fx, fy, fw, fh] = o.cropRect.map((v) => Math.max(0, Math.min(1, v)));
        cx = Math.round(fx * sw); cy = Math.round(fy * sh);
        cw = Math.max(1, Math.min(sw - cx, Math.round(fw * sw))); ch = Math.max(1, Math.min(sh - cy, Math.round(fh * sh)));
      } else if (o.cropRatio) {
        const [rw, rh] = String(o.cropRatio).split(':').map(Number);
        if (rw > 0 && rh > 0) {
          const want = rw / rh;
          if (sw / sh > want) { cw = Math.round(sh * want); cx = Math.round((sw - cw) / 2); }
          else { ch = Math.round(sw / want); cy = Math.round((sh - ch) / 2); }
        }
      }
      // 3) ubah ukuran
      let k = 1;
      if (o.resize === 'percent' && Number(o.percent) > 0) k = Number(o.percent) / 100;
      else if (o.resize === 'side' && Number(o.side) > 0) k = Math.min(1, Number(o.side) / Math.max(cw, ch));
      let tw = Math.max(1, Math.round(cw * k)), th = Math.max(1, Math.round(ch * k));
      if (tw > MAX_SIDE || th > MAX_SIDE || tw * th > MAX_AREA) throw new Error('hasilnya terlalu besar (maksimal 16.000 piksel per sisi)');
      const out = canvas(tw, th);
      const g = out.getContext('2d');
      if (flatten) { g.fillStyle = '#fff'; g.fillRect(0, 0, tw, th); }
      g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
      g.drawImage(src, cx, cy, cw, ch, 0, 0, tw, th);
      // 4) simpan
      const q = Math.max(0.05, Math.min(1, Number(o.quality) || 0.9));
      const reduce = Number(o.reduce) || 0;
      let blob; let short = false;
      if (reduce && (item.target === 'jpg' || item.target === 'webp')) {
        // cari kualitas tertinggi yang masih memenuhi target hemat; batas bawah 0,3 supaya gambar tidak pecah
        const type = item.target === 'jpg' ? 'image/jpeg' : 'image/webp';
        const goal = (item.orig || 0) * (1 - reduce / 100);
        const top = await toBlob(out, type, 0.95);
        if (top && top.size <= goal) blob = top;
        else {
          let lo = 0.3, hi = 0.95;
          const floorB = await toBlob(out, type, lo);
          blob = floorB;
          if (!floorB || floorB.size > goal) short = true;
          else for (let i = 0; i < 8; i++) { const mid = (lo + hi) / 2; const t = await toBlob(out, type, mid); if (t && t.size <= goal) { blob = t; lo = mid; } else hi = mid; }
        }
      } else if (reduce && item.target === 'png') {
        const goal = (item.orig || 0) * (1 - reduce / 100);
        // tiap tingkat punya batas jumlah warna sendiri, supaya Tinggi, Sedang, dan Rendah benar-benar berbeda
        const most = { 25: 256, 50: 128, 75: 64 }[reduce] || 256;
        blob = reduce === 25 ? await toBlob(out, 'image/png') : null;
        if (!blob || blob.size > goal) {
          for (const c of [256, 192, 128, 96, 64, 48, 32].filter((x) => x <= most)) { blob = await encodePng8(out, c); if (blob.size <= goal) break; }
          if (blob.size > goal) short = true;
        }
      } else if (item.target === 'jpg') blob = await toBlob(out, 'image/jpeg', q);
      else if (item.target === 'webp') blob = await toBlob(out, 'image/webp', q);
      else if (item.target === 'png' && Number(o.pngColors) > 0) blob = await encodePng8(out, Number(o.pngColors));
      else blob = await toBlob(out, 'image/png');
      if (!blob) throw new Error('gagal menyimpan hasil');
      const bytes = new Uint8Array(await blob.arrayBuffer());
      out.width = 0; out.height = 0;
      if (src !== bmp) { src.width = 0; src.height = 0; }
      return { bytes, w: tw, h: th, short, ow: bmp.width, oh: bmp.height };
    } finally {
      bmp.close();
    }
  }

  try {
    const job = await window.imgAPI.start();
    for (;;) {
      const item = await window.imgAPI.next();
      if (!item) break;
      let res;
      try {
        const r = await processOne(item, job.options || {});
        res = { i: item.i, ok: true, bytes: r.bytes, w: r.w, h: r.h, short: r.short, ow: r.ow, oh: r.oh };
      } catch (e) {
        res = { i: item.i, ok: false, error: String((e && e.message) || e).slice(0, 200) };
      }
      await window.imgAPI.result(res);
    }
    window.imgAPI.done(null);
  } catch (e) {
    window.imgAPI.done((e && e.message) || e);
  }
})();

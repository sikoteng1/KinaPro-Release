// Menggambar tiap halaman PDF ke JPEG satu per satu (hemat memori) lalu mengirimnya ke proses utama.
(async () => {
  try {
    const job = await window.rasterAPI.start();
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdfjs/pdf.worker.min.js';
    const doc = await pdfjsLib.getDocument({ data: job.pdf, isEvalSupported: false, useSystemFonts: true, disableFontFace: false }).promise;
    const scale = job.dpi / 72;
    // "1-3,5" -> daftar halaman; kosong = semua
    let list = [];
    const spec = String(job.pages || '').replace(/\s+/g, '');
    if (!spec) list = Array.from({ length: doc.numPages }, (_, i) => i + 1);
    else for (const part of spec.split(',')) {
      const m = /^(\d+)(-(\d*))?$/.exec(part);
      const a = m && Number(m[1]);
      const b = m && (m[2] ? Number(m[3] || doc.numPages) : a);
      if (!m || a < 1 || b > doc.numPages || a > b) throw new Error('Halaman "' + part + '" tidak ada');
      for (let i = a; i <= b; i++) if (!list.includes(i)) list.push(i);
    }
    for (let k = 0; k < list.length; k++) {
      const p = list[k];
      const page = await doc.getPage(p);
      const v1 = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      const boxes = job.redact && job.redact[p];
      if (Array.isArray(boxes)) {
        ctx.fillStyle = '#000';
        for (const b of boxes) ctx.fillRect(Math.floor(b[0] * canvas.width), Math.floor(b[1] * canvas.height), Math.ceil(b[2] * canvas.width) + 1, Math.ceil(b[3] * canvas.height) + 1);
      }
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', job.quality));
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const res = await window.rasterAPI.page(k, v1.width, v1.height, bytes, p, doc.numPages);
      if (!res || !res.ok) throw new Error('Halaman ditolak');
      page.cleanup(); canvas.width = 0; canvas.height = 0;
    }
    await doc.destroy();
    window.rasterAPI.done(null);
  } catch (e) {
    window.rasterAPI.done((e && e.name === 'PasswordException') ? 'password' : (e && e.message) || e);
  }
})();

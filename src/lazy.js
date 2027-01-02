// Pemuat per tab: kode fitur baru dimuat hanya saat tabnya pertama kali dibuka,
// lalu waktu muat dan heap-nya dicatat ke log (aturan "ukur dulu sebelum diterima").
// Tiap modul mendaftar dengan KinaLazy.register('id-tab', { scripts: ['x.js'], onOpen() {} }).
(function () {
  const registry = new Map();
  const loaded = new Map(); // tab -> Promise

  function heapMB() {
    try { return performance.memory ? performance.memory.usedJSHeapSize / 1048576 : 0; } catch { return 0; }
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      if (!/^[A-Za-z0-9_\-/]+\.js$/.test(src)) return reject(new Error('Nama skrip tidak valid: ' + src));
      const el = document.createElement('script');
      el.src = src;
      el.onload = () => resolve();
      el.onerror = () => reject(new Error('Gagal memuat ' + src));
      document.head.appendChild(el);
    });
  }

  function register(tab, def) {
    registry.set(tab, def || {});
  }

  // Dipanggil setiap kali tab menjadi aktif; muat hanya sekali
  function ensure(tab) {
    const def = registry.get(tab);
    if (!def) return Promise.resolve(false);
    if (!loaded.has(tab)) {
      const t0 = performance.now();
      const h0 = heapMB();
      const p = (async () => {
        for (const s of def.scripts || []) await loadScript(s);
        if (typeof def.init === 'function') await def.init();
        const ms = performance.now() - t0;
        const dh = Math.max(0, heapMB() - h0);
        if (window.kacaAPI && window.kacaAPI.reportTab) window.kacaAPI.reportTab(tab, ms, dh);
        return true;
      })().catch((err) => {
        loaded.delete(tab); // boleh dicoba lagi saat tab dibuka berikutnya
        console.error('Muat tab gagal:', tab, err);
        return false;
      });
      loaded.set(tab, p);
    }
    return loaded.get(tab).then((ok) => {
      if (ok && typeof def.onOpen === 'function') def.onOpen();
      return ok;
    });
  }

  window.KinaLazy = { register, ensure };
})();

// Halaman Kode: buat PIN, buka kunci, lihat dan salin kode. Kunci rahasia tetap di proses utama.
(function () {
  const api = window.kacaAPI;
  const $ = (id) => document.getElementById(id);
  let timer = null;
  let active = false;
  let cam = null; // pemindaian yang sedang berjalan: { stream, timer }

  function note(text, color = 'var(--mint)') {
    const el = $('kodeNote');
    el.textContent = text;
    el.style.color = color;
  }

  function show(which) {
    $('kodeSetup').hidden = which !== 'setup';
    $('kodeLocked').hidden = which !== 'locked';
    $('kodeOpen').hidden = which !== 'open';
    $('kodeScan').hidden = which !== 'scan';
    $('kodeLockBtn').hidden = which !== 'open' && which !== 'scan';
    if (which !== 'scan') stopCam();
    if (which !== 'open') { $('kodeList').textContent = ''; stop(); }
  }

  const stop = () => { clearInterval(timer); timer = null; };

  function row(id) {
    const el = document.createElement('div');
    el.className = 'kode-card';
    el.tabIndex = 0;
    el.setAttribute('role', 'button');
    el.dataset.id = id;
    el.innerHTML = '<div class="kode-head"><span class="kode-name"></span><button type="button" class="paste-act" title="Hapus akun" aria-label="Hapus akun">✕</button></div>'
      + '<div class="kode-line"><span class="kode-num"></span><span class="kode-left"></span></div><div class="kode-bar"><i></i></div>';
    const copy = async () => { if (await api.kodeCopy(id)) note('Kode disalin'); };
    el.addEventListener('click', copy);
    el.addEventListener('keydown', (e) => {
      if (e.target === el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); copy(); }
    });
    el.querySelector('button').addEventListener('click', async (e) => {
      e.stopPropagation();
      if (await api.kodeRemove(id)) tick();
    });
    return el;
  }

  async function tick() {
    const res = await api.kodeCodes();
    if (res.locked) { if (active) { show('locked'); paintHello(); } return; }
    const list = $('kodeList');
    const ids = res.items.map((x) => x.id).join();
    if (list.dataset.ids !== ids || list.children.length !== res.items.length) {
      list.textContent = '';
      for (const it of res.items) list.appendChild(row(it.id));
      list.dataset.ids = ids;
    }
    res.items.forEach((it, i) => {
      const el = list.children[i];
      el.querySelector('.kode-name').textContent = [it.issuer, it.account].filter(Boolean).join(' · ') || 'Akun';
      const half = Math.ceil(it.code.length / 2);
      el.querySelector('.kode-num').textContent = it.code.slice(0, half) + ' ' + it.code.slice(half);
      el.querySelector('.kode-left').textContent = it.left + ' dtk';
      el.querySelector('.kode-bar i').style.width = (it.left / it.period) * 100 + '%';
    });
    $('kodeEmpty').hidden = res.items.length > 0;
  }

  // Tombol Hello muncul hanya kalau laptopnya mendukung
  async function paintHello() {
    const h = await api.kodeHelloState();
    $('kodeHelloBtn').hidden = !(h.supported && h.enabled);
    $('kodeHelloToggle').hidden = !h.supported;
    $('kodeHelloToggle').textContent = h.enabled ? 'Matikan Windows Hello' : 'Aktifkan Windows Hello';
    $('kodeHelloToggle').dataset.on = h.enabled ? '1' : '';
  }

  async function unlockHello() {
    note('Menunggu Windows Hello…', 'var(--sub-text)');
    const res = await api.kodeHelloUnlock();
    if (!res.ok) { note(res.error || '', 'var(--red)'); return; }
    note('');
    open();
  }

  async function toggleHello() {
    if ($('kodeHelloToggle').dataset.on) {
      await api.kodeHelloDisable();
      note('Windows Hello dimatikan');
    } else {
      note('Ikuti jendela Windows Hello. Setelah klik OK, tunggu beberapa detik…', 'var(--sub-text)');
      const res = await api.kodeHelloEnable();
      if (res.ok) note('Windows Hello aktif'); else note(res.error || 'Gagal', 'var(--red)');
    }
    paintHello();
  }

  // Tombol pindai hanya ada kalau laptop ini punya webcam (kamera inframerah Windows Hello tidak dihitung)
  async function hasCam() {
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      return list.some((d) => d.kind === 'videoinput' && !/\bIR\b|infrared/i.test(d.label));
    } catch { return false; }
  }
  async function paintCam() {
    const ok = await hasCam();
    $('kodeScanBtn').hidden = $('kodeEmptyCam').hidden = !ok;
    if (!ok && cam) { open(); note('Webcam dilepas', 'var(--red)'); }
  }

  function stopCam() {
    if (!cam) return;
    clearTimeout(cam.timer);
    if (cam.stream) for (const t of cam.stream.getTracks()) t.stop();
    cam = null;
    $('kodeVideo').srcObject = null;
  }

  const loadReader = () => (window.jsQR ? Promise.resolve() : new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'vendor/jsqr/jsQR.js';
    s.onload = res;
    s.onerror = () => { s.remove(); rej(new Error('jsQR')); };
    document.head.appendChild(s);
  }));

  const CAM_ERROR = {
    NotAllowedError: 'Kamera diblokir. Buka Settings Windows > Privacy & security > Camera, lalu izinkan aplikasi desktop',
    NotFoundError: 'Webcam tidak ditemukan',
    NotReadableError: 'Webcam sedang dipakai aplikasi lain'
  };

  async function scan() {
    if (cam) return;
    if (!(await hasCam())) { note(CAM_ERROR.NotFoundError, 'var(--red)'); paintCam(); return; }
    if (!active || cam) return;
    show('scan');
    note('Membuka webcam…', 'var(--sub-text)');
    const me = cam = { stream: null, timer: null };
    const video = $('kodeVideo');
    try {
      await loadReader();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { width: { ideal: 1280 }, height: { ideal: 720 } } });
      // halaman sudah ditinggalkan atau dibatalkan selagi kamera dibuka
      if (cam !== me) { for (const t of stream.getTracks()) t.stop(); return; }
      me.stream = stream;
      video.srcObject = stream;
      await video.play();
    } catch (err) {
      if (cam !== me) return;
      open();
      note(CAM_ERROR[err.name] || 'Webcam tidak bisa dibuka', 'var(--red)');
      return;
    }
    if (cam !== me) return;
    note('Mencari QR…', 'var(--sub-text)');
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    // Bintik webcam membuat jsQR lambat dan gagal membaca, jadi gambarnya dihaluskan dulu.
    // Bergantian: halus tipis, lebih halus (ruangan gelap), lalu QR berwarna terbalik
    const TRY = [[0.8, 'dontInvert'], [1.6, 'dontInvert'], [0.8, 'invertFirst']]; // 'onlyInvert' di jsQR 1.4.0 selalu galat
    let turn = 0;
    let last = '';
    let checked = Date.now();
    const look = async () => {
      if (cam !== me) return;
      if (Date.now() - checked > 1000) {
        checked = Date.now();
        const s = await api.kodeState();
        if (cam !== me) return;
        if (!s.open) { show('locked'); paintHello(); note(''); return; }
      }
      if (video.videoWidth) {
        const [blur, inversionAttempts] = TRY[turn++ % TRY.length];
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        ctx.filter = `blur(${blur}px)`;
        ctx.drawImage(video, 0, 0);
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        let qr = null;
        try { qr = window.jsQR(img.data, img.width, img.height, { inversionAttempts }); } catch { /* gambar ini dilewati */ }
        if (qr && qr.data && qr.data !== last) {
          last = qr.data;
          const res = await api.kodeScan(qr.data);
          if (cam !== me) return;
          if (res.locked) { show('locked'); paintHello(); note(''); return; }
          if (res.error) note(res.error, '#ffd60a');
          else {
            const text = `${res.added} akun masuk` + (res.same ? `, ${res.same} sudah ada` : '') + (res.skipped ? `, ${res.skipped} dilewati` : '') + (res.full ? ', halaman sudah penuh' : '');
            // ekspor Google Authenticator bisa terbagi ke beberapa QR
            if (res.total > 1 && res.index < res.total) note(`QR ${res.index} dari ${res.total}: ${text}. Lanjut ke QR berikutnya`);
            else { open(); note(text); return; }
          }
        }
      }
      me.timer = setTimeout(look, 150);
    };
    look();
  }

  async function open() {
    show('open');
    paintHello();
    paintCam();
    await tick();
    stop();
    if (active) timer = setInterval(tick, 1000);
  }

  async function enter() {
    active = true;
    note('');
    const s = await api.kodeState();
    if (!s.available) { show('none'); note('Enkripsi Windows tidak tersedia, halaman ini dimatikan', 'var(--red)'); return; }
    if (!s.hasPin) show('setup');
    else if (s.open) open();
    else { show('locked'); paintHello(); }
  }

  function leave() {
    if (!active) return;
    active = false;
    api.kodeLock();
    for (const id of ['kodePin', 'kodeNewPin', 'kodeNewPin2']) $(id).value = '';
    show('locked');
    note('');
  }

  async function setup() {
    const a = $('kodeNewPin').value;
    if (a !== $('kodeNewPin2').value) { note('Dua PIN itu tidak sama', 'var(--red)'); return; }
    const res = await api.kodeSetup(a);
    if (!res.ok) { note(res.error || 'Gagal membuat PIN', 'var(--red)'); return; }
    $('kodeNewPin').value = $('kodeNewPin2').value = '';
    note('PIN dibuat. Sekarang impor akunnya');
    open();
  }

  async function unlock() {
    const pin = $('kodePin').value;
    if (!pin) return;
    const res = await api.kodeUnlock(pin);
    $('kodePin').value = '';
    if (!res.ok) { note(res.error || 'PIN salah', 'var(--red)'); return; }
    note('');
    open();
  }

  async function importFile() {
    const res = await api.kodeImport();
    if (res.canceled) return;
    if (res.locked) { show('locked'); return; }
    if (res.error) { note(res.error, 'var(--red)'); return; }
    const extra = (res.same ? `, ${res.same} sudah ada` : '') + (res.skipped ? `, ${res.skipped} baris dilewati` : '');
    note(`${res.added} akun masuk${extra}. Hapus berkas ${res.name} sekarang, isinya tidak dikunci`, '#ffd60a');
    open();
  }

  const onEnter = (id, fn) => $(id).addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') fn(); });
  $('kodeSetupBtn').addEventListener('click', setup);
  onEnter('kodeNewPin', () => $('kodeNewPin2').focus());
  onEnter('kodeNewPin2', setup);
  $('kodeUnlockBtn').addEventListener('click', unlock);
  onEnter('kodePin', unlock);
  $('kodeImportBtn').addEventListener('click', importFile);
  $('kodeScanBtn').addEventListener('click', scan);
  $('kodeScanStop').addEventListener('click', () => { open(); note(''); });
  // webcam USB dicolok atau dilepas selagi halaman terbuka
  if (navigator.mediaDevices) navigator.mediaDevices.addEventListener('devicechange', () => { if (active) paintCam(); });
  $('kodeLockBtn').addEventListener('click', async () => { await api.kodeLock(); show('locked'); paintHello(); note(''); });
  $('kodeHelloBtn').addEventListener('click', unlockHello);
  $('kodeHelloToggle').addEventListener('click', toggleHello);
  $('kodeResetBtn').addEventListener('click', async () => { if (await api.kodeReset()) { note('Semua akun dihapus'); show('setup'); } });

  window.KinaKode = { enter, leave };
})();

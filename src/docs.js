// Tab Dokumen (alat PDF). Dimuat malas oleh KinaLazy saat tab pertama dibuka.
// Pekerjaan PDF berjalan di proses terpisah (pdf_worker.js) lewat IPC; di sini hanya antarmuka.
(function () {
  const api = window.kacaAPI;
  const $ = (id) => document.getElementById(id);

  const TOOLS = [
    { id: 'merge',   ico: '🔗', title: 'Gabung PDF',   kind: 'pdf',    multi: true,  min: 2, drop: 'Seret dua PDF atau lebih (digabung jadi satu PDF)' },
    { id: 'split',   ico: '✂️', title: 'Pisah PDF',    kind: 'pdf',    multi: false, min: 1, drop: 'Seret satu PDF (dipecah per halaman atau rentang)' },
    { id: 'rotate',  ico: '🔄', title: 'Putar PDF',    kind: 'pdf',    multi: false, min: 1, drop: 'Seret satu PDF (memutar halaman)' },
    { id: 'remove',  ico: '🗑',  title: 'Hapus hal.',   kind: 'pdf',    multi: false, min: 1, drop: 'Seret satu PDF (membuang halaman tertentu)' },
    { id: 'reorder', ico: '↕️', title: 'Urut hal.',    kind: 'pdf',    multi: false, min: 1, drop: 'Seret satu PDF (mengubah urutan halaman)' },
    { id: 'images',  ico: '🖼', title: 'Gambar → PDF', kind: 'images', multi: true,  min: 1, drop: 'Seret foto atau gambar, termasuk HEIC dan WEBP (hasilnya satu PDF)' },
    { id: 'pdfjpg',  ico: '📸', title: 'PDF → JPG',    kind: 'pdf',    multi: false, min: 1, drop: 'Seret satu PDF (tiap halaman jadi gambar JPG)' },
    { id: 'stamp',   ico: '✍️', title: 'Stempel TTD',  kind: 'pdf',    multi: false, min: 1, drop: 'Seret satu PDF (membubuhkan tanda tangan atau stempel)' },
    { id: 'digisign', ico: '🔏', title: 'TTD Digital', kind: 'pdf',    multi: false, min: 1, drop: 'Seret satu PDF (ditandatangani digital; perubahan isi sesudahnya akan ketahuan)' },
    { id: 'office',  ico: '📝', title: 'Office → PDF', kind: 'office', multi: true,  min: 1, drop: 'Seret dokumen Word, Excel, atau PowerPoint (diubah ke PDF)' },
    { id: 'compress', ico: '🗜', title: 'Kompres PDF', kind: 'pdf',    multi: false, min: 1, drop: 'Seret satu PDF (memperkecil ukuran berkas)' },
    { id: 'pagenum', ico: '🔢', title: 'Nomor hal.',  kind: 'pdf',    multi: false, min: 1, drop: 'Seret satu PDF (menambah nomor halaman)' },
    { id: 'unlock', ico: '🔓', title: 'Buka kunci',    kind: 'pdf',    multi: false, min: 1, drop: 'Seret satu PDF berkata sandi (kata sandinya dilepas)' },
    { id: 'protect', ico: '🔒', title: 'Kunci PDF',    kind: 'pdf',    multi: false, min: 1, drop: 'Seret satu PDF (dipasangi kata sandi untuk membuka)' },
    { id: 'watermark', ico: '💧', title: 'Watermark', kind: 'pdf',    multi: false, min: 1, drop: 'Seret satu PDF (teks atau gambar di semua halaman)' },
    { id: 'redact', ico: '⬛', title: 'Hitamkan',     kind: 'pdf',    multi: false, min: 1, drop: 'Seret satu PDF (menghitamkan bagian rahasia)' },
    { id: 'imgcompress', ico: '📉', title: 'Kompres gambar', kind: 'images', multi: true, min: 1, drop: 'Seret foto atau gambar (diperkecil ukuran berkasnya)' },
    { id: 'imgedit', ico: '📐', title: 'Edit gambar', kind: 'images', multi: false, min: 1, drop: 'Seret satu foto atau gambar (ubah ukuran, putar, potong)' },
    { id: 'imgconvert', ico: '🔁', title: 'Ubah format', kind: 'images', multi: true, min: 1, drop: 'Seret foto atau gambar (diubah ke JPG, PNG, WEBP, HEIC, dan lain-lain)' },
    { id: 'scan',    ico: '📠', title: 'SCAN',         kind: 'scan',   multi: true,  min: 1, drop: '' }
  ];

  // Isi tiap mode; Gambar/Office/Pindai -> PDF ikut tampil di mode PDF juga
  const MODES = [
    { id: 'pdf', label: 'PDF', color: [229, 72, 77], ico: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 14h6"/>', tools: ['merge', 'split', 'rotate', 'remove', 'reorder', 'images', 'pdfjpg', 'stamp', 'digisign', 'office', 'compress', 'pagenum', 'watermark', 'redact', 'protect', 'unlock', 'scan'], first: 'merge' },
    { id: 'img', label: 'IMG', color: [48, 164, 108], ico: '<rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="9" cy="9" r="1.5"/><path d="M4 17l5-5 4 4 2-2 5 5"/>', tools: ['images', 'pdfjpg', 'scan', 'imgcompress', 'imgedit', 'imgconvert'], first: 'images' },
    { id: 'office', label: 'OFFC', color: [10, 132, 255], ico: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 12h6M9 16h6"/>', tools: ['office'], first: 'office' }
  ];
  const TIPS = {
    merge: 'Satukan beberapa PDF jadi satu', split: 'Pecah PDF per halaman atau rentang', rotate: 'Putar arah halaman PDF',
    remove: 'Buang halaman tertentu', reorder: 'Susun ulang urutan halaman', images: 'Foto dan gambar jadi satu PDF',
    pdfjpg: 'Halaman PDF jadi gambar JPG', stamp: 'Tempel tanda tangan atau stempel', digisign: 'Tanda tangan digital bersertifikat',
    office: 'Word, Excel, PowerPoint jadi PDF', compress: 'Perkecil ukuran PDF', scan: 'Scan kertas jadi PDF atau JPG',
    unlock: 'Lepas kata sandi dari PDF (kata sandinya harus diketahui)', protect: 'Pasang kata sandi supaya PDF hanya bisa dibuka yang tahu', pagenum: 'Tambah nomor di setiap halaman', watermark: 'Tulisan atau gambar samar di semua halaman', redact: 'Hitamkan bagian rahasia sampai tak bisa dibaca lagi',
    imgcompress: 'Perkecil ukuran berkas foto dan gambar', imgedit: 'Ubah ukuran, putar, balik, dan potong gambar', imgconvert: 'Ubah antar JPG, PNG, WEBP, HEIC, TIFF, BMP, GIF'
  };
  const modeIdx = (id) => Math.max(0, MODES.findIndex((m) => m.id === id));
  const inMode = (toolId, mode) => { const m = MODES[modeIdx(mode)]; return !m.tools || m.tools.includes(toolId); };
  const modeForTool = (toolId) => (toolId === 'office' ? 'office' : (toolId === 'images' || toolId === 'scan' || toolId === 'imgcompress' || toolId === 'imgedit' || toolId === 'imgconvert') ? 'img' : 'pdf');
  const savedMode = (typeof prefs !== 'undefined' && prefs && MODES.some((m) => m.id === prefs['docs.mode'])) ? prefs['docs.mode'] : 'pdf';

  const state = { mode: savedMode, tool: MODES[modeIdx(savedMode)].first, files: [], busy: false, opts: {}, engines: null, sigs: [], cert: undefined, scan: { devices: [], searched: false, pad: false, probe: {}, caps: {}, batch: 0, asked: false, confirm: null, thumb: '' } };
  const toolDef = () => TOOLS.find((t) => t.id === state.tool);
  // Sedang scan berlapis halaman: alat lain, kapsul, dan Simpan sebagai dikunci sampai Selesai atau Batal
  const scanning = () => toolDef().kind === 'scan' && state.files.length > 0;
  const baseName = (p) => String(p).split(/[\\/]/).pop();

  function setStatus(text, cls) {
    state.idle = false;
    const el = $('dcStatus');
    el.textContent = text;
    el.title = text;
    el.className = 'dc-status' + (cls ? ' ' + cls : '');
    // pesan panjang pindah ke barisnya sendiri di atas tombol supaya terbaca utuh
    if (el.scrollHeight > el.clientHeight + 1) el.classList.add('wide');
  }
  // Pesan error lama tidak relevan lagi setelah pengguna mengubah sesuatu
  function clearErr() { $('dcStatus').classList.remove('err'); }

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  // ---------- Alat ----------
  // Jenis berkas yang sudah dimuat menentukan alat mana yang boleh dipakai (null = belum ada berkas)
  function loadedKind() {
    const k = toolDef().kind;
    return state.files.length && k !== 'scan' ? k : null;
  }
  const KIND_LABEL = { pdf: 'PDF', images: 'gambar', office: 'dokumen Office' };

  function renderTools() {
    const wrap = $('dcTools');
    wrap.textContent = '';
    const have = loadedKind();
    const many = Boolean(have) && state.files.length > 1;
    const scanLock = scanning();
    $('dcModes').classList.toggle('locked', scanLock);
    for (const t of TOOLS) {
      if (!inMode(t.id, state.mode)) continue;
      const locked = scanLock ? t.id !== 'scan' : Boolean(have) && (t.kind !== have || (many && !t.multi));
      const b = el('button', 'dc-tool' + (t.id === state.tool ? ' active' : '') + (locked ? ' locked' : ''));
      if (locked) b.disabled = true;
      b.dataset.tip = scanLock && locked ? 'Selesaikan atau batalkan scan dulu' : locked ? (t.kind !== have ? 'Tidak mendukung berkas ' + KIND_LABEL[have] : 'Hanya untuk satu berkas') : TIPS[t.id];
      b.appendChild(el('span', 'dc-ico', t.ico));
      b.appendChild(el('span', '', t.title));
      b.addEventListener('click', () => selectTool(t.id));
      wrap.appendChild(b);
    }
  }

  // ---------- Mode PDF / IMG / OFFC ----------
  const MODE_LW = [];
  let modePos = modeIdx(state.mode), modeCol = modePos, modeRaf1 = 0, modeRaf2 = 0, rackTimer = 0, rackAnim = null, winAnim = null;
  function buildModes() {
    const box = $('dcModes');
    MODES.forEach((m, i) => {
      const b = el('button', 'dc-mode');
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-label', m.label);
      b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + m.ico + '</svg><span>' + m.label + '</span>';
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => setMode(m.id));
      box.appendChild(b);
      MODE_LW[i] = b.lastChild.scrollWidth || 28;
    });
    shapeModes(); tintModes();
  }
  function shapeModes() {
    const btns = $('dcModes').querySelectorAll('.dc-mode');
    let x = 0; const l = [], w = [];
    btns.forEach((b, i) => {
      const a = Math.max(0, 1 - Math.abs(modePos - i));
      w[i] = 30 + a * (MODE_LW[i] + 9); l[i] = x; x += w[i];
      b.style.width = w[i] + 'px';
      const s = b.lastChild; s.style.width = a * MODE_LW[i] + 'px'; s.style.marginLeft = a * 4 + 'px'; s.style.opacity = a;
      b.setAttribute('aria-selected', String(MODES[i].id === state.mode));
    });
    const lo = Math.max(0, Math.min(MODES.length - 2, Math.floor(modePos))), t = modePos - lo;
    const ind = $('dcModeInd');
    ind.style.left = (l[lo] + (l[lo + 1] - l[lo]) * t) + 'px';
    ind.style.width = (w[lo] + (w[lo + 1] - w[lo]) * t) + 'px';
  }
  function tintModes() {
    const lo = Math.max(0, Math.min(MODES.length - 2, Math.floor(modeCol))), t = modeCol - lo, e = 130 - t * 160;
    const c = (m) => 'rgb(' + MODES[m].color.join(',') + ')';
    $('dcModeInd').style.background = 'linear-gradient(90deg,' + c(lo) + ' ' + (e - 30) + '%,' + c(lo + 1) + ' ' + (e + 30) + '%)';
  }
  function tween(from, to, dur, ease, set, keep) {
    let t0 = null;
    const f = (ts) => { t0 = t0 || ts; const p = Math.min(1, (ts - t0) / dur); set(from + (to - from) * ease(p)); if (p < 1) keep(requestAnimationFrame(f)); };
    keep(requestAnimationFrame(f));
  }
  // Ganti mode: kapsul bergeser dengan warna merembes, rak alat ditarik naik lalu turun berisi alat mode baru
  function animateMode() {
    const i = modeIdx(state.mode), far = Math.abs(i - modePos);
    cancelAnimationFrame(modeRaf1); cancelAnimationFrame(modeRaf2);
    tween(modePos, i, 340 + far * 120, (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2), (v) => { modePos = v; shapeModes(); }, (id) => { modeRaf1 = id; });
    tween(modeCol, i, 380 + far * 160, (p) => Math.sin(p * Math.PI / 2), (v) => { modeCol = v; tintModes(); }, (id) => { modeRaf2 = id; });
    const win = $('dcToolsWin'), grid = $('dcTools');
    const oldH = win.getBoundingClientRect().height;
    const first = grid.firstElementChild;
    const rowH = first ? first.getBoundingClientRect().height : 48;
    const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').length || 5;
    const n = TOOLS.filter((t) => inMode(t.id, state.mode)).length;
    const rows = Math.ceil(n / cols), newH = rows * rowH + (rows - 1) * 5 + 2;
    clearTimeout(rackTimer);
    const nowT = getComputedStyle(grid).transform;
    if (rackAnim) rackAnim.cancel();
    if (winAnim) winAnim.cancel();
    winAnim = win.animate([{ height: oldH + 'px' }, { height: newH + 'px' }], { duration: 560, delay: 140, easing: 'cubic-bezier(.45,0,.2,1)', fill: 'both' });
    rackAnim = grid.animate([{ transform: nowT === 'none' ? 'translateY(0)' : nowT, opacity: 1 }, { transform: 'translateY(-' + (oldH + 8) + 'px)', opacity: 0.2 }], { duration: 260, easing: 'cubic-bezier(.55,0,.85,.35)', fill: 'forwards' });
    rackTimer = setTimeout(() => {
      renderTools();
      rackAnim.cancel();
      rackAnim = grid.animate([{ transform: 'translateY(-' + (newH + 8) + 'px)', opacity: 0.2 }, { transform: 'translateY(0)', opacity: 1 }], { duration: 520, easing: 'cubic-bezier(.22,.9,.28,1.07)' });
    }, 260);
  }
  function rememberMode() { try { api.setPref('docs.mode', state.mode); } catch { /* abaikan */ } }
  // Berkas dikeluarkan dari daftar: maskot mengembalikan yang tadi dimakannya
  function giveBack() {
    if (!state.files.length || toolDef().kind === 'scan') return;
    const ext = String(state.files[0].name || state.files[0].path).split('.').pop().toUpperCase().slice(0, 5);
    try { api.triggerMascotAction({ type: 'doc_return', ext, count: state.files.length }); } catch { /* abaikan */ }
  }
  // Pilihan pengguna: alat yang tidak ada di mode baru diganti alat pertama mode itu
  function setMode(id) {
    if (state.busy || id === state.mode || scanning()) return;
    clearErr();
    state.mode = id;
    rememberMode();
    if (!inMode(state.tool, id)) {
      if (toolDef().kind === 'scan') discardScans();
      giveBack();
      state.files = []; state.opts = {}; state.addMode = null;
      state.tool = MODES[modeIdx(id)].first;
      if (state.tool === 'office') loadEngines(false);
      $('dcResults').textContent = '';
    }
    animateMode();
    renderFiles(); renderOpts(); updateRun();
    idleStatus();
  }
  // Berkas yang masuk memindahkan alat; kapsul ikut ke mode yang sesuai
  function syncMode() {
    if (inMode(state.tool, state.mode)) return false;
    state.mode = modeForTool(state.tool);
    rememberMode();
    animateMode();
    return true;
  }

  function wireTips() {
    const tip = $('dcTip'), page = $('page-docs');
    let timer = 0, cur = null;
    const hide = () => { clearTimeout(timer); cur = null; tip.classList.remove('show'); };
    $('dcTools').addEventListener('mouseover', (e) => {
      const b = e.target.closest('.dc-tool');
      if (!b || b === cur) return;
      cur = b; clearTimeout(timer); tip.classList.remove('show');
      timer = setTimeout(() => {
        if (!b.isConnected) return;
        tip.textContent = b.dataset.tip || '';
        const pr = page.getBoundingClientRect(), br = b.getBoundingClientRect();
        const w = tip.offsetWidth;
        const x = Math.max(0, Math.min(pr.width - w, br.left - pr.left + br.width / 2 - w / 2));
        tip.style.left = x + 'px';
        tip.style.top = (br.bottom - pr.top + 6) + 'px';
        tip.classList.add('show');
      }, 380);
    });
    $('dcTools').addEventListener('mouseleave', hide);
    $('dcTools').addEventListener('mousedown', hide);
  }

  function selectTool(id) {
    if (state.busy || id === state.tool || scanning()) return;
    const have = loadedKind();
    const next = TOOLS.find((x) => x.id === id);
    if (have && (next.kind !== have || (state.files.length > 1 && !next.multi))) return;
    clearErr();
    state.addMode = null;
    const prevKind = toolDef().kind;
    if (prevKind === 'scan') discardScans();
    state.tool = id;
    state.opts = {};
    state.scan.pad = false;
    if (id === 'stamp') loadSigs();
    if (id === 'office') loadEngines(false);
    if (id === 'digisign') loadCert();
    const t = toolDef();
    if (t.kind !== prevKind || !t.multi) state.files = t.kind !== prevKind ? [] : state.files.slice(0, 1);
    $('dcResults').textContent = '';
    renderAll();
  }

  function discardScans() {
    for (const f of state.files) if (f.scanned) api.scanDiscard(f.path);
    state.files = [];
  }

  async function loadEngines(force) {
    try { state.engines = await api.officeEngines(force); } catch { state.engines = { word: null, excel: null, ppt: null }; }
    if (state.tool === 'office') { renderOpts(); updateRun(); }
  }

  // undefined = sedang diperiksa, null = belum ada, { name, until } = siap
  async function loadCert() {
    state.cert = undefined;
    if (state.tool === 'digisign') renderOpts();
    try { state.cert = await api.certGet(); } catch { state.cert = null; }
    if (state.tool === 'digisign') { renderOpts(); updateRun(); }
  }

  async function loadSigs() {
    try { state.sigs = (await api.sigList()) || []; } catch { state.sigs = []; }
    if (state.tool === 'stamp') renderOpts();
  }

  // ---------- Berkas ----------
  function renderFiles() {
    const t = toolDef();
    const hasFiles = state.files.length > 0;
    // berkas sudah masuk: alat satu berkas tidak butuh kotak lagi, alat banyak berkas cukup satu tombol tambah
    $('dcDrop').style.display = t.kind === 'scan' || (hasFiles && !t.multi) ? 'none' : '';
    $('dcDrop').classList.toggle('compact', hasFiles);
    $('dcPickBtn').textContent = hasFiles ? '＋ Tambah berkas' : 'Pilih berkas';
    $('dcDropText').textContent = t.drop + ', atau';
    const wrap = $('dcFiles');
    wrap.textContent = '';
    $('dcRunBtn').style.display = t.kind === 'scan' ? 'none' : '';
    if (t.kind === 'scan') { $('dcClearBtn').style.display = 'none'; return; }
    state.files.forEach((f, i) => {
      const row = el('div', 'dc-file');
      if (t.kind === 'images') row.appendChild(thumbEl(f));
      row.appendChild(el('span', 'dc-name', f.name));
      if (f.error) row.appendChild(el('span', 'dc-meta err', f.error));
      else if (f.pages) row.appendChild(el('span', 'dc-meta', f.pages + ' hal.' + (f.signed ? ' · 🔏' : '')));
      else if (f.bytes != null) row.appendChild(el('span', 'dc-meta', formatBytes(f.bytes)));
      if (t.multi && state.files.length > 1) {
        const up = el('button', 'dc-mini', '▲'); up.disabled = i === 0 || state.busy;
        const dn = el('button', 'dc-mini', '▼'); dn.disabled = i === state.files.length - 1 || state.busy;
        up.addEventListener('click', () => move(i, -1));
        dn.addEventListener('click', () => move(i, 1));
        row.appendChild(up); row.appendChild(dn);
      }
      const rm = el('button', 'dc-mini', '✕'); rm.disabled = state.busy;
      rm.addEventListener('click', () => { const [gone] = state.files.splice(i, 1); if (gone && gone.scanned) api.scanDiscard(gone.path); clearErr(); renderAll(); });
      row.appendChild(rm);
      wrap.appendChild(row);
    });
    $('dcClearBtn').style.display = state.files.length ? '' : 'none';
  }

  // Thumbnail berkas gambar: format biasa dibaca langsung, sisanya (HEIC, TIFF, RAW) lewat pratinjau Windows
  const NATIVE_IMG = /\.(jpe?g|png|webp|gif|bmp|ico|avif)$/i;
  const fileUrl = (p) => 'file:///' + encodeURI(String(p).replace(/\\/g, '/')).replace(/#/g, '%23').replace(/\?/g, '%3F');
  state.thumbs = {}; state.thumbBusy = {};
  function thumbEl(f) {
    const im = el('img', 'dc-thumb'); im.alt = ''; im.draggable = false; im.decoding = 'async';
    if (NATIVE_IMG.test(f.path)) im.src = fileUrl(f.path);
    else if (state.thumbs[f.path]) im.src = state.thumbs[f.path];
    else if (!state.thumbBusy[f.path]) {
      state.thumbBusy[f.path] = true;
      api.imgPreview(f.path, 96).then((pv) => { if (pv && pv.url) { state.thumbs[f.path] = pv.url; if (im.isConnected) im.src = pv.url; } }).catch(() => {});
    }
    return im;
  }

  function move(i, d) {
    const j = i + d;
    if (j < 0 || j >= state.files.length) return;
    [state.files[i], state.files[j]] = [state.files[j], state.files[i]];
    renderFiles();
  }

  function formatBytes(n) {
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(0) + ' KB';
    return (n / 1048576).toFixed(1) + ' MB';
  }

  const KIND_BY_PATH = [['pdf', /.pdf$/i], ['images', /.(jpe?g|png|webp|gif|bmp|ico|avif|tiff?|heic|heif|hif|jxl|dng|cr2|cr3|nef|arw|orf|rw2)$/i], ['office', /.(docx?|docm|rtf|xlsx?|xlsm|pptx?|pptm)$/i]];
  const kindOfPath = (p) => { const m = KIND_BY_PATH.find(([, re]) => re.test(String(p))); return m ? m[0] : null; };
  const defaultToolFor = (kind, count) => (kind === 'images' ? 'images' : kind === 'office' ? 'office' : (count > 1 ? 'merge' : 'split'));

  // Berkas yang masuk menentukan alatnya: bila belum ada berkas, alat berpindah ke jenis yang cocok
  function adoptKind(paths) {
    const kind = paths.map(kindOfPath).find(Boolean);
    if (!kind) return true; // biarkan validasi biasa menolak dan menghitungnya
    const t = toolDef();
    if (t.kind === kind) return true;
    if (state.files.length && t.kind !== 'scan') { setStatus('Jenis berkas berbeda dari yang sudah dimuat (' + KIND_LABEL[t.kind] + '). Kosongkan dulu.', 'err'); return false; }
    if (t.kind === 'scan') discardScans();
    const next = defaultToolFor(kind, paths.length);
    state.tool = next;
    state.opts = {};
    state.files = [];
    if (next === 'office') loadEngines(false);
    return true;
  }

  // PDF kedua saat sudah ada satu: tanya sekali, lalu diingat sampai daftar kosong atau ganti menu
  function askAddMode(oldName, newLabel) {
    return new Promise((resolve) => {
      const veil = el('div', 'dc-ask');
      const card = el('div', 'dc-ask-card');
      card.appendChild(el('h3', '', 'Sudah ada satu PDF'));
      card.appendChild(el('p', '', oldName + ' sedang dimuat. Apa yang dilakukan dengan ' + newLabel + '?'));
      const rowEl = el('div', 'dc-ask-row');
      const done = (v) => { veil.remove(); resolve(v); };
      for (const [label, value, cls] of [['Ganti', 'replace', 'dc-ask-btn'], ['Gabung', 'merge', 'dc-ask-btn primary']]) {
        const b = el('button', cls, label);
        b.addEventListener('click', () => done(value));
        rowEl.appendChild(b);
      }
      card.appendChild(rowEl);
      const cancel = el('button', 'dc-ask-cancel', 'Batal');
      cancel.addEventListener('click', () => done(null));
      card.appendChild(cancel);
      veil.appendChild(card);
      $('hubCard').appendChild(veil);
    });
  }

  function useTool(id) {
    if (state.tool === id) return;
    state.tool = id;
    state.opts = {};
  }

  // Menentukan isi daftar PDF setelah berkas baru masuk; false = dibatalkan
  async function placePdf(list) {
    const fresh = dedupe(list).filter((f) => !state.files.some((x) => x.path === f.path));
    if (!fresh.length) return true;
    if (state.files.length === 1) {
      let mode = state.addMode;
      if (!mode) {
        state.asking = true;
        mode = await askAddMode(state.files[0].name, fresh.length > 1 ? fresh.length + ' PDF baru' : fresh[0].name);
        state.asking = false;
        if (state.inboxWaiting) setTimeout(takeInbox, 0);
        if (!mode) return false;
        state.addMode = mode;
      }
      if (mode === 'replace') state.files = [];
    }
    state.files = state.files.concat(fresh);
    if (state.files.length > 1) useTool('merge');
    return true;
  }

  async function addFiles(paths) {
    if (state.asking) return;
    if (scanning()) { setStatus('Selesaikan atau batalkan scan dulu.', 'err'); return; }
    clearErr();
    if (!adoptKind(paths)) return;
    let t = toolDef();
    if (t.kind === 'scan') return;
    const res = await api.docsValidate(t.kind, paths);
    if (!res || !res.accepted) return;
    const list = res.accepted;
    if (t.kind === 'pdf') {
      if (!(await placePdf(list))) return;
      t = toolDef();
    } else {
      state.files = t.multi ? dedupe(state.files.concat(list)) : list.slice(0, 1);
      if (!t.multi && list.length > 1) setStatus(t.title + ' hanya untuk satu berkas; yang pertama dipakai.', 'err');
    }
    if (res.rejected) setStatus(res.rejected + ' berkas diabaikan (jenis salah atau terlalu besar)', 'err');
    $('dcResults').textContent = '';
    renderAll();
    if (t.kind === 'pdf') await loadInfo();
  }

  function dedupe(list) {
    const seen = new Set();
    return list.filter((f) => (seen.has(f.path) ? false : seen.add(f.path)));
  }

  async function loadInfo() {
    const need = state.files.filter((f) => f.pages == null && !f.error);
    if (!need.length) return;
    setStatus('Membaca berkas…');
    const r = await api.docsRun({ op: 'info', inputs: need.map((f) => f.path) });
    if (r && r.ok && Array.isArray(r.files)) {
      for (const info of r.files) {
        const f = state.files.find((x) => x.path === info.path);
        if (f) { f.pages = info.pages || null; f.error = info.error || null; f.encrypted = Boolean(info.encrypted); f.signed = Number(info.signed) || 0; }
      }
    } else {
      setStatus((r && r.error) || 'Gagal membaca berkas', 'err');
    }
    // satu PDF berkata sandi: langsung pindah ke alat Buka kunci
    if (state.files.length === 1 && state.files[0].encrypted && state.tool !== 'unlock') { state.tool = 'unlock'; state.opts = {}; clearErr(); }
    renderAll();
  }

  // ---------- Opsi per alat ----------
  function row(label, node) {
    const r = el('div', 'dc-opt-row');
    r.appendChild(el('label', '', label));
    r.appendChild(node);
    return r;
  }
  function input(key, placeholder, value) {
    const i = el('input', 'dc-input');
    i.type = 'text'; i.placeholder = placeholder; i.maxLength = 500;
    i.value = state.opts[key] != null ? state.opts[key] : (value || '');
    state.opts[key] = i.value;
    i.addEventListener('input', () => { state.opts[key] = i.value; if (!state.busy && !fileError()) idleStatus(true); updateRun(); });
    return i;
  }
  function select(key, options, fallback) {
    const s = el('select', 'dc-select');
    for (const [v, label] of options) { const o = el('option', '', label); o.value = v; s.appendChild(o); }
    s.value = state.opts[key] != null ? state.opts[key] : fallback;
    state.opts[key] = s.value;
    s.addEventListener('change', () => { state.opts[key] = s.value; renderOpts(); if (!state.busy && !fileError()) idleStatus(true); updateRun(); });
    return s;
  }
  const pages = () => (state.files[0] && state.files[0].pages) || 0;

  function renderOpts() {
    const wrap = $('dcOpts');
    wrap.textContent = '';
    const id = state.tool;
    setTimeout(scheduleEstimate, 0);
    wrap.classList.toggle('dc-scan-opts', id === 'scan');
    // PDF bertanda tangan digital: katakan akibatnya sebelum diproses
    const sealed = state.files.filter((f) => f.signed);
    if (sealed.length && id === 'digisign') wrap.appendChild(el('div', 'dc-hint', '🔏 PDF ini sudah punya ' + sealed[0].signed + ' tanda tangan digital. Tanda tangan lama tetap sah; yang baru ditambahkan di berkas yang sama.'));
    else if (sealed.length && id !== 'pdfjpg') wrap.appendChild(el('div', 'dc-hint dc-warn', '⚠ ' + (state.files.length > 1 ? sealed.length + ' PDF di daftar' : 'PDF ini') + ' sudah ditandatangani digital. Hasil alat ini kehilangan keabsahan tanda tangannya. Berkas asli tidak berubah; kalau perlu, tanda tangani lagi hasilnya.'));
    if (id === 'merge') {
      wrap.appendChild(el('div', 'dc-hint', 'Urutan berkas = urutan di daftar. Pakai ▲ ▼ untuk mengubahnya.'));
    } else if (id === 'split') {
      wrap.appendChild(row('Cara', select('mode', [['ranges', 'Per rentang'], ['every', 'Setiap N halaman']], 'ranges')));
      if (state.opts.mode === 'every') {
        wrap.appendChild(row('N', input('every', 'contoh: 2', '1')));
      } else {
        wrap.appendChild(row('Rentang', input('ranges', '1-3;4-6;7-', '')));
        wrap.appendChild(el('div', 'dc-hint', 'Tiap rentang jadi satu berkas, dipisah titik koma. "7-" berarti sampai halaman akhir.'));
      }
    } else if (id === 'rotate') {
      wrap.appendChild(row('Putar', select('degrees', [['90', '90° searah jarum jam'], ['180', '180°'], ['270', '90° berlawanan']], '90')));
      wrap.appendChild(row('Halaman', input('pages', 'kosong = semua, contoh: 1,3-5', '')));
    } else if (id === 'remove') {
      wrap.appendChild(row('Hapus hal.', input('pages', 'contoh: 2,4-6', '')));
      wrap.appendChild(el('div', 'dc-hint', pages() ? 'Berkas ini punya ' + pages() + ' halaman. File asli tidak diubah.' : 'File asli tidak diubah.'));
    } else if (id === 'reorder') {
      const def = pages() ? Array.from({ length: pages() }, (_, i) => i + 1).join(',') : '';
      wrap.appendChild(row('Urutan baru', input('order', 'contoh: 3,1,2', def)));
      wrap.appendChild(el('div', 'dc-hint', 'Tulis semua halaman tepat sekali, dalam urutan yang diinginkan.'));
    } else if (id === 'images') {
      wrap.appendChild(row('Ukuran', select('size', [['asli', 'Sesuai gambar'], ['a4', 'Halaman A4']], 'asli')));
    } else if (id === 'pdfjpg') {
      wrap.appendChild(row('Halaman', input('pages', 'kosong = semua, contoh: 1-3,5', '')));
      wrap.appendChild(row('Kualitas', select('level', [['biasa', 'Biasa (150 dpi)'], ['tajam', 'Tajam (300 dpi)']], 'biasa')));
      wrap.appendChild(el('div', 'dc-hint', 'Satu JPG per halaman. PDF lebih dari satu halaman dibuatkan folder sendiri.'));
    } else if (id === 'pagenum') {
      wrap.appendChild(row('Format', select('format', [['n', '1'], ['nm', '1 / 10'], ['hal', 'Halaman 1 dari 10']], 'n')));
      wrap.appendChild(row('Posisi', select('position', [['bc', 'Bawah tengah'], ['br', 'Bawah kanan'], ['bl', 'Bawah kiri'], ['tc', 'Atas tengah'], ['tr', 'Atas kanan'], ['tl', 'Atas kiri']], 'bc')));
      wrap.appendChild(row('Mulai dari', input('start', 'angka pertama', '1')));
      wrap.appendChild(row('Halaman', input('pages', 'kosong = semua, contoh: 2-10', '')));
      wrap.appendChild(row('Ukuran', select('fontsize', [['9', 'Kecil'], ['11', 'Sedang'], ['14', 'Besar']], '11')));
      wrap.appendChild(row('Warna', select('color', [['hitam', 'Hitam'], ['abu', 'Abu-abu'], ['biru', 'Biru'], ['merah', 'Merah']], 'hitam')));
      wrap.appendChild(el('div', 'dc-hint', 'Nomor mengikuti urutan halaman. Ubah "Mulai dari" bila PDF ini lanjutan dokumen lain. File asli tidak diubah.'));
    } else if (id === 'unlock') {
      const f = state.files[0];
      if (f && f.pages && !f.encrypted) wrap.appendChild(el('div', 'dc-hint dc-bad', 'PDF ini tidak berkata sandi.'));
      const p = input('password', 'kata sandi PDF (kosongkan bila hanya dibatasi)', ''); p.type = 'password'; p.autocomplete = 'off'; p.maxLength = 200;
      wrap.appendChild(row('Kata sandi', p));
      wrap.appendChild(el('div', 'dc-hint', 'Hasilnya salinan tanpa kata sandi; file asli tidak diubah dan kata sandi tidak disimpan. Hanya untuk berkas milik Player atau yang kata sandinya Player ketahui. Memakai qpdf (Apache-2.0).'));
    } else if (id === 'protect') {
      const p1 = input('password', 'kata sandi', ''); p1.type = 'password'; p1.autocomplete = 'new-password'; p1.maxLength = 120;
      const p2 = input('password2', 'ulangi kata sandi', ''); p2.type = 'password'; p2.autocomplete = 'new-password'; p2.maxLength = 120;
      wrap.appendChild(row('Kata sandi', p1));
      wrap.appendChild(row('Ulangi', p2));
      const mm = el('div', 'dc-hint'); mm.style.color = '#FF9F0A';
      const chk = () => { mm.textContent = state.opts.password2 && state.opts.password !== state.opts.password2 ? 'Kata sandinya belum sama.' : ''; };
      p1.addEventListener('input', chk); p2.addEventListener('input', chk);
      wrap.appendChild(mm);
      wrap.appendChild(el('div', 'dc-hint', 'Enkripsi AES-256. Kina Pro tidak menyimpan kata sandinya: kalau lupa, PDF ini tidak bisa dibuka lagi oleh siapa pun. File asli tidak diubah. Membuka PDF terkunci cukup dengan pembaca PDF biasa (Edge, Chrome, Adobe).'));
    } else if (id === 'watermark') {
      renderWatermarkOpts(wrap);
    } else if (id === 'redact') {
      renderRedactOpts(wrap);
    } else if (id === 'imgcompress') {
      renderCompressOpts(wrap);
    } else if (id === 'imgedit') {
      renderEditOpts(wrap);
    } else if (id === 'imgconvert') {
      renderConvertOpts(wrap);
    } else if (id === 'compress') {
      wrap.appendChild(row('Cara', select('mode', [['images', 'Kompres gambar (teks tetap bisa dipilih)'], ['max', 'Maksimal (halaman jadi gambar)']], 'images')));
      wrap.appendChild(row('Tingkat', select('level', [['ringan', 'Ringan (kualitas terjaga)'], ['seimbang', 'Seimbang'], ['kecil', 'Paling kecil']], 'seimbang')));
      wrap.appendChild(el('div', 'dc-hint', state.opts.mode === 'max'
        ? 'Tiap halaman digambar ulang jadi JPEG. Ukuran turun paling banyak, tapi teks tidak bisa lagi diseleksi atau dicari. Cocok untuk PDF scan atau yang mau dikirim saja.'
        : 'Hanya gambar di dalam PDF yang dikecilkan. Teks dan tautan tetap utuh. Hasilnya hanya disimpan kalau memang lebih kecil; PDF berisi teks saja biasanya tidak bisa dikecilkan.'));
    } else if (id === 'office') {
      const e = state.engines;
      if (!e) { wrap.appendChild(el('div', 'dc-hint', 'Memeriksa Office di PC ini…')); }
      else {
        const label = (v) => v || 'tidak tersedia';
        wrap.appendChild(el('div', 'dc-hint', 'Word/RTF: ' + label(e.word) + ' · Excel: ' + label(e.excel) + ' · PowerPoint: ' + label(e.ppt)));
        if (!e.word && !e.excel && !e.ppt) {
          wrap.appendChild(el('div', 'dc-hint', 'Belum ada Microsoft Office, WPS, atau LibreOffice di PC ini. Pasang LibreOffice (gratis, libreoffice.org), lalu tekan Periksa ulang. Dokumen dari Google bisa diunduh sebagai PDF langsung dari Google.'));
        } else {
          wrap.appendChild(el('div', 'dc-hint', 'Berjalan tersembunyi. Berkas .docx .doc .docm .rtf .xlsx .xls .xlsm .pptx .ppt .pptm. Makro tidak dijalankan saat konversi. Berkas berpassword tidak diproses.'));
        }
        const re = el('button', 'pill-btn soft', 'Periksa ulang'); re.addEventListener('click', () => { state.engines = null; renderOpts(); loadEngines(true); });
        wrap.appendChild(re);
      }
    } else if (id === 'digisign') {
      renderDigiOpts(wrap);
    } else if (id === 'stamp') {
      renderStampOpts(wrap);
    } else if (id === 'scan') {
      renderScanOpts(wrap);
    }
  }

  // ---------- Watermark ----------
  function renderWatermarkOpts(wrap) {
    wrap.appendChild(row('Jenis', select('kind', [['text', 'Teks'], ['image', 'Gambar']], 'text')));
    if (state.opts.kind === 'image') {
      const b = el('button', 'pill-btn soft', state.opts.image ? '🖼 ' + (state.wmName || 'gambar dipilih') + ' (ganti)' : '🖼 Pilih gambar JPG atau PNG');
      b.addEventListener('click', async () => {
        const r = await api.wmPick();
        if (r && r.ok) { state.opts.image = r.path; state.wmName = r.name; renderOpts(); updateRun(); } else if (r && r.error) setStatus(r.error, 'err');
      });
      wrap.appendChild(b);
    } else {
      const t = input('text', 'contoh: RAHASIA', 'RAHASIA'); t.maxLength = 60;
      wrap.appendChild(row('Teks', t));
      wrap.appendChild(row('Warna', select('color', [['abu', 'Abu-abu'], ['merah', 'Merah'], ['biru', 'Biru'], ['hitam', 'Hitam'], ['hijau', 'Hijau']], 'abu')));
    }
    wrap.appendChild(row('Arah', select('angle', [['45', 'Miring mengikuti halaman'], ['0', 'Lurus']], '45')));
    wrap.appendChild(row('Tebal', select('opacity', [['0.15', 'Tipis'], ['0.25', 'Sedang'], ['0.45', 'Jelas']], '0.25')));
    wrap.appendChild(row('Ukuran', select('scale', [['40', 'Kecil'], ['60', 'Sedang'], ['85', 'Besar']], '60')));
    wrap.appendChild(row('Halaman', input('pages', 'kosong = semua, contoh: 1,3-5', '')));
  }

  // ---------- Hitamkan (redact) ----------
  const redactCount = () => Object.values(state.opts.boxes || {}).reduce((s, l) => s + l.length, 0);
  function renderRedactOpts(wrap) {
    const n = redactCount(), pg = Object.keys(state.opts.boxes || {}).length;
    wrap.appendChild(el('div', 'dc-hint', n ? n + ' bagian ditandai di ' + pg + ' halaman.' : 'Belum ada bagian yang ditandai.'));
    const b = el('button', 'pill-btn accent-themed', n ? 'Ubah tanda hitam' : 'Tandai bagian rahasia');
    b.disabled = state.busy || !state.files.length; b.addEventListener('click', openRedact);
    wrap.appendChild(b);
    wrap.appendChild(el('div', 'dc-hint', 'Halaman yang ditandai diubah menjadi gambar, jadi tulisan di bawah kotak hitam benar-benar hilang, bukan hanya tertutup. Teks di halaman itu tidak bisa lagi diseleksi. Halaman lain tidak berubah. File asli tidak diubah.'));
  }
  async function openRedact() {
    const f = state.files[0];
    if (!f || state.busy || state.asking) return;
    state.asking = true;
    const total = f.pages || 1;
    const boxes = JSON.parse(JSON.stringify(state.opts.boxes || {}));
    let page = 1, token = 0, W = 0, H = 0, drag = null;
    const veil = el('div', 'dc-ask');
    const card = el('div', 'dc-ask-card dc-crop-card');
    card.appendChild(el('h3', '', 'Tandai bagian rahasia'));
    const info = el('p', '', '');
    card.appendChild(info);
    const holder = el('div', 'dc-crop-wrap'); holder.style.width = '200px'; holder.style.height = '270px';
    const img = el('img'); img.draggable = false; img.style.display = 'block';
    const layer = el('div', 'dc-red-layer');
    holder.appendChild(img); holder.appendChild(layer);
    card.appendChild(holder);
    const nav = el('div', 'dc-ask-row');
    const prev = el('button', 'dc-ask-btn', '‹ Sebelumnya'), next = el('button', 'dc-ask-btn', 'Berikutnya ›');
    nav.appendChild(prev); nav.appendChild(next);
    card.appendChild(nav);
    const act = el('div', 'dc-ask-row'); act.style.marginTop = '8px';
    const undo = el('button', 'dc-ask-btn', 'Hapus kotak terakhir');
    const ok = el('button', 'dc-ask-btn primary', 'Selesai');
    act.appendChild(undo); act.appendChild(ok);
    card.appendChild(act);
    const cancel = el('button', 'dc-ask-cancel', 'Batal');
    card.appendChild(cancel);
    veil.appendChild(card);
    $('hubCard').appendChild(veil);
    const paint = () => {
      layer.textContent = '';
      for (const b of boxes[page] || []) {
        const d = el('div', 'dc-red-box');
        d.style.left = b[0] * W + 'px'; d.style.top = b[1] * H + 'px'; d.style.width = b[2] * W + 'px'; d.style.height = b[3] * H + 'px';
        layer.appendChild(d);
      }
      const cnt = Object.values(boxes).reduce((s, l) => s + l.length, 0);
      info.textContent = 'Halaman ' + page + ' dari ' + total + ' · ' + cnt + ' kotak. Tarik di atas halaman untuk menutup bagian rahasia.';
      prev.disabled = page <= 1; next.disabled = page >= total;
      undo.disabled = !(boxes[page] && boxes[page].length);
    };
    async function show(n) {
      const my = ++token; page = n;
      holder.classList.add('loading'); img.removeAttribute('src'); layer.textContent = ''; W = 0; H = 0;
      info.textContent = 'Memuat halaman ' + n + '…';
      let pv; try { pv = await api.pdfPreview(f.path, n); } catch { pv = null; }
      if (my !== token || !veil.isConnected) return;
      holder.classList.remove('loading');
      if (!pv || !pv.url) { info.textContent = 'Halaman ' + n + ' tidak bisa ditampilkan. Coba lagi.'; return; }
      const k = Math.min(280 / pv.w, 270 / pv.h);
      W = Math.max(60, Math.round(pv.w * k)); H = Math.max(60, Math.round(pv.h * k));
      holder.style.width = W + 'px'; holder.style.height = H + 'px';
      img.style.width = W + 'px'; img.style.height = H + 'px'; img.src = pv.url;
      paint();
    }
    holder.addEventListener('pointerdown', (e) => {
      if (!W) return;
      const r = holder.getBoundingClientRect();
      drag = { x: Math.max(0, Math.min(W, e.clientX - r.left)), y: Math.max(0, Math.min(H, e.clientY - r.top)), el: el('div', 'dc-red-box') };
      layer.appendChild(drag.el);
      holder.setPointerCapture(e.pointerId);
    });
    const rect = (e) => {
      const r = holder.getBoundingClientRect();
      const x2 = Math.max(0, Math.min(W, e.clientX - r.left)), y2 = Math.max(0, Math.min(H, e.clientY - r.top));
      return { x: Math.min(drag.x, x2), y: Math.min(drag.y, y2), w: Math.abs(x2 - drag.x), h: Math.abs(y2 - drag.y) };
    };
    holder.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const b = rect(e);
      drag.el.style.left = b.x + 'px'; drag.el.style.top = b.y + 'px'; drag.el.style.width = b.w + 'px'; drag.el.style.height = b.h + 'px';
    });
    const end = (e) => {
      if (!drag) return;
      const b = rect(e); drag = null;
      if (b.w >= 6 && b.h >= 6) (boxes[page] = boxes[page] || []).push([b.x / W, b.y / H, b.w / W, b.h / H]);
      paint();
    };
    holder.addEventListener('pointerup', end);
    holder.addEventListener('pointercancel', () => { drag = null; paint(); });
    prev.addEventListener('click', () => show(page - 1));
    next.addEventListener('click', () => show(page + 1));
    undo.addEventListener('click', () => { if (boxes[page] && boxes[page].length) { boxes[page].pop(); if (!boxes[page].length) delete boxes[page]; paint(); } });
    const done = (apply) => {
      token++; veil.remove(); state.asking = false;
      if (apply) {
        const clean = {};
        for (const [k, l] of Object.entries(boxes)) if (l.length) clean[k] = l;
        state.opts.boxes = Object.keys(clean).length ? clean : null; state.redactPath = f.path;
      }
      renderOpts(); updateRun(); idleStatus(true);
      if (state.inboxWaiting) setTimeout(takeInbox, 0);
    };
    ok.addEventListener('click', () => done(true));
    cancel.addEventListener('click', () => done(false));
    show(1);
  }

  // ---------- Edit gambar: ukuran, putar, potong ----------
  const chipBtn = (label, on, fn) => { const b = el('button', 'dc-chip' + (on ? ' on' : ''), label); b.type = 'button'; b.addEventListener('click', fn); return b; };

  function renderCompressOpts(wrap) {
    const cur = ['25', '50', '75'].includes(String(state.opts.reduce)) ? String(state.opts.reduce) : '50';
    state.opts.reduce = cur;
    const seg = el('div', 'dc-seg');
    for (const [v, l, sub] of [['25', 'Tinggi', 'hemat ±25%'], ['50', 'Sedang', 'hemat ±50%'], ['75', 'Rendah', 'hemat ±75%']]) {
      const b = el('button', 'dc-seg-b' + (cur === v ? ' on' : '')); b.type = 'button';
      b.appendChild(el('span', '', l)); b.appendChild(el('small', '', sub));
      b.addEventListener('click', () => { state.opts.reduce = v; renderOpts(); });
      seg.appendChild(b);
    }
    wrap.appendChild(row('Quality', seg));
    wrap.appendChild(el('div', 'dc-hint', 'Format berkas tetap sama dengan aslinya. Untuk memperkecil dimensi gambar, pakai Edit gambar. HEIC, TIFF, BMP, dan GIF diubah ke JPG dulu lewat Ubah format.'));
    const e = el('div', 'dc-est'); e.id = 'dcEst'; wrap.appendChild(e);
  }

  const FORMAT_NOTE = {
    jpg: 'JPG: paling umum, diterima hampir semua aplikasi dan formulir.',
    png: 'PNG: tajam dan bisa bening (logo, tangkapan layar). Berkas lebih besar.',
    webp: 'WEBP: hemat ukuran, tapi tidak semua aplikasi atau formulir bisa membukanya.',
    heic: 'HEIC: format foto iPhone. Kecil, tapi banyak PC belum bisa membukanya.',
    tiff: 'TIFF: untuk arsip dan hasil scan. Berkas besar.',
    bmp: 'BMP: tanpa kompresi, berkas sangat besar.',
    gif: 'GIF: gambar sederhana, maksimal 256 warna.'
  };
  function renderConvertOpts(wrap) {
    const c = state.imgCaps;
    const fm = [['jpg', 'JPG'], ['png', 'PNG'], ['webp', 'WEBP']];
    if (!c || c.heicEnc) fm.push(['heic', 'HEIC']);
    fm.push(['tiff', 'TIFF'], ['bmp', 'BMP'], ['gif', 'GIF']);
    wrap.appendChild(row('Ke format', select('format', fm, 'jpg')));
    const f = state.opts.format || 'jpg';
    wrap.appendChild(el('div', 'dc-hint', FORMAT_NOTE[f] || ''));
    if (f === 'jpg' || f === 'webp') wrap.appendChild(row('Quality', select('level', [['tinggi', 'Tinggi'], ['sedang', 'Sedang'], ['kecil', 'Rendah (berkas ringan)']], 'tinggi')));
    if (c && !c.heicEnc) wrap.appendChild(el('div', 'dc-hint', 'HEIC sebagai hasil butuh HEIF Image Extensions dan HEVC Video Extensions (Microsoft Store). Membaca HEIC cukup HEIF Image Extensions.'));
    wrap.appendChild(el('div', 'dc-hint', 'Latar transparan menjadi putih bila hasilnya JPG, BMP, atau HEIC. GIF dan WEBP beranimasi hanya diambil frame pertama.'));
    const e = el('div', 'dc-est'); e.id = 'dcEst'; wrap.appendChild(e);
  }

  // ---------- Perkiraan ukuran hasil (dihitung sungguhan di jendela tersembunyi) ----------
  state.estCache = null; state.estToken = 0; state.estTimer = 0;
  const estKey = () => state.tool + '|' + state.files.map((f) => f.path).join('\n') + '|' + (state.tool === 'imgcompress' ? state.opts.reduce : (state.opts.format || 'jpg') + '/' + (state.opts.level || 'tinggi'));
  function paintEstimate() {
    const box = $('dcEst');
    if (!box) return;
    box.textContent = ''; box.className = 'dc-est';
    if (!state.files.length) return;
    const cache = state.estCache && state.estCache.key === estKey() ? state.estCache.val : undefined;
    if (cache === undefined) { box.classList.add('wait'); box.textContent = 'Menghitung perkiraan ukuran…'; return; }
    if (!cache || !cache.ok) return;
    const good = cache.per.filter((x) => !x.error);
    const bad = cache.per.filter((x) => x.error);
    if (!good.length) { box.classList.add('warn'); box.textContent = bad[0] ? bad[0].error.replace(/^.*?: /, '') : 'Tidak bisa dihitung'; return; }
    const pct = cache.before ? Math.round((1 - cache.after / cache.before) * 100) : 0;
    const compress = state.tool === 'imgcompress';
    let head;
    if (compress) {
      if (cache.short || pct <= 0) { box.classList.add('warn'); head = pct > 0 ? '≈ ' + formatBytes(cache.after) + ' · hanya bisa hemat ' + pct + '%' : 'Tidak bisa dikecilkan lagi'; }
      else { box.classList.add('good'); head = '≈ ' + formatBytes(cache.after) + ' dari ' + formatBytes(cache.before) + ' · hemat ' + pct + '%'; }
    } else if (pct >= 0) { box.classList.add('good'); head = '≈ ' + formatBytes(cache.after) + ' dari ' + formatBytes(cache.before) + (pct ? ' · hemat ' + pct + '%' : ''); }
    else { box.classList.add('info'); head = '≈ ' + formatBytes(cache.after) + ' dari ' + formatBytes(cache.before) + ' · lebih besar ' + Math.abs(pct) + '%'; }
    box.appendChild(el('span', 'dc-est-n', head));
    const notes = [];
    if (compress && (cache.short || pct <= 0)) notes.push('Lebih kecil lagi akan merusak gambar. Coba kecilkan dimensinya di Edit gambar.');
    if (bad.length) notes.push(bad.length + ' berkas dilewati: ' + bad[0].error.replace(/^.*?: /, ''));
    if (cache.sampled) notes.push('Perkiraan dari 6 berkas pertama.');
    if (notes.length) box.appendChild(el('div', 'dc-est-note', notes.join(' ')));
  }
  function scheduleEstimate() {
    if (state.tool !== 'imgcompress' && state.tool !== 'imgconvert') return;
    paintEstimate();
    if (!state.files.length) return;
    const k = estKey();
    if (state.estCache && state.estCache.key === k) return;
    clearTimeout(state.estTimer);
    const my = ++state.estToken, tool = state.tool, files = state.files.map((f) => f.path), opts = { ...state.opts };
    state.estTimer = setTimeout(async () => {
      let r; try { r = await api.imgEstimate({ op: tool, inputs: files, options: opts }); } catch { r = null; }
      if (my !== state.estToken) return;
      state.estCache = { key: k, val: r };
      paintEstimate();
    }, 350);
  }

  // ---------- Edit gambar: pratinjau langsung ----------
  function renderEditOpts(wrap) {
    const f = state.files[0];
    if (!f) { wrap.appendChild(el('div', 'dc-hint', 'Pilih satu gambar untuk diedit.')); return; }
    if (!state.edit || state.edit.path !== f.path) {
      state.edit = { path: f.path, loading: true };
      const mine = state.edit;
      api.imgPreview(f.path, 900).then((pv) => { mine.loading = false; if (pv && pv.url) { mine.url = pv.url; mine.ow = pv.ow; mine.oh = pv.oh; } else mine.fail = (pv && pv.error) || 'Pratinjau tidak bisa dibuat'; if (state.tool === 'imgedit' && state.edit === mine) renderOpts(); }).catch(() => { mine.loading = false; mine.fail = 'Pratinjau tidak bisa dibuat'; if (state.edit === mine) renderOpts(); });
    }
    const ed = state.edit;
    const box = el('div', 'dc-ed-prev');
    wrap.appendChild(box);
    const SIZES = [['none', '100%'], ['p75', '75%'], ['p50', '50%'], ['p25', '25%']];
    const RATIOS = [['', 'Tidak'], ['1:1', 'Persegi'], ['4:3', 'Foto 4:3'], ['16:9', 'Layar lebar']];
    const o = state.opts;
    if (!o.sizeSpec) o.sizeSpec = 'none';
    if (!o.rotate) o.rotate = '0';
    const reset = () => { o.rotate = '0'; o.flip = false; o.cropRatio = ''; o.cropRect = null; o.sizeSpec = 'none'; renderOpts(); };
    const rotBy = (d) => { o.rotate = String(((Number(o.rotate) || 0) + d + 360) % 360); o.cropRect = null; renderOpts(); };
    // geometri pratinjau
    if (ed.loading) { box.classList.add('wait'); box.textContent = 'Menyiapkan pratinjau…'; }
    else if (ed.fail) { box.classList.add('wait'); box.textContent = ed.fail; }
    else {
      const rot = Number(o.rotate) || 0, swap = rot === 90 || rot === 270;
      const aw = swap ? ed.oh : ed.ow, ah = swap ? ed.ow : ed.oh;
      const k = Math.min(290 / aw, 190 / ah), W = aw * k, H = ah * k, iw = ed.ow * k, ih = ed.oh * k;
      const stage = el('div', 'dc-ed-stage'); stage.style.width = W + 'px'; stage.style.height = H + 'px';
      const im = el('img'); im.src = ed.url; im.draggable = false;
      im.style.cssText = 'position:absolute;left:' + (W - iw) / 2 + 'px;top:' + (H - ih) / 2 + 'px;width:' + iw + 'px;height:' + ih + 'px;transform:rotate(' + rot + 'deg) scaleX(' + (o.flip ? -1 : 1) + ');';
      stage.appendChild(im);
      let fx = 0, fy = 0, fw = 1, fh = 1;
      if (Array.isArray(o.cropRect) && o.cropRect.length === 4) [fx, fy, fw, fh] = o.cropRect;
      else if (o.cropRatio) {
        const [a, b] = String(o.cropRatio).split(':').map(Number), want = a / b;
        if (aw / ah > want) { fw = (ah * want) / aw; fx = (1 - fw) / 2; } else { fh = (aw / want) / ah; fy = (1 - fh) / 2; }
      }
      if (fw < 0.999 || fh < 0.999) {
        const c = el('div', 'dc-ed-crop'); c.style.cssText = 'left:' + fx * W + 'px;top:' + fy * H + 'px;width:' + fw * W + 'px;height:' + fh * H + 'px;';
        stage.appendChild(c);
      }
      box.appendChild(stage);
      const orig = el('div', 'dc-ed-orig'); const oi = el('img'); oi.src = ed.url; oi.draggable = false; orig.appendChild(oi); orig.appendChild(el('span', '', 'Asli'));
      box.appendChild(orig);
      const sp = /^p(\d+)$/.exec(String(o.sizeSpec)), pf = sp ? Number(sp[1]) / 100 : 1;
      const rw = Math.max(1, Math.round(aw * fw * pf)), rh = Math.max(1, Math.round(ah * fh * pf));
      box.appendChild(el('div', 'dc-ed-badge', 'Hasil: ' + rw + ' × ' + rh + ' px'));
    }
    const line = (label, nodes) => { const r = el('div', 'dc-opt-row dc-chips'); r.appendChild(el('label', '', label)); const w = el('div', 'dc-chipwrap'); nodes.forEach((n) => w.appendChild(n)); r.appendChild(w); wrap.appendChild(r); };
    line('Putar', [chipBtn('↺ 90°', false, () => rotBy(-90)), chipBtn('↻ 90°', false, () => rotBy(90)), chipBtn('Balik', Boolean(o.flip), () => { o.flip = !o.flip; o.cropRect = null; renderOpts(); }), ...(Number(o.rotate) ? [el('span', 'dc-chipnote', 'diputar ' + o.rotate + '°')] : [])]);
    const manual = Boolean(o.cropRect);
    line('Potong', [...RATIOS.map(([v, l]) => chipBtn(l, !manual && (o.cropRatio || '') === v, () => { o.cropRatio = v; o.cropRect = null; renderOpts(); })), chipBtn(manual ? 'Kotak ✓' : 'Atur kotak…', manual, openCrop)]);
    line('Ukuran', SIZES.map(([v, l]) => chipBtn(l, (o.sizeSpec || 'none') === v, () => { o.sizeSpec = v; renderOpts(); })));
    const rb = el('button', 'pill-btn soft', 'Atur ulang'); rb.addEventListener('click', reset); wrap.appendChild(rb);
    wrap.appendChild(el('div', 'dc-hint', 'Urutannya: putar, potong, lalu ubah ukuran. Hasil JPG, PNG, dan WEBP tetap berformat sama dengan asalnya.'));
  }

  // Kotak potong: gambar tampil sesuai putaran dan balikan yang dipilih; geser, tarik sisi, atau gambar kotak baru
  async function openCrop() {
    const f = state.files[0];
    if (!f || state.busy || state.asking) return;
    state.asking = true;
    setStatus('Menyiapkan pratinjau…');
    let pv; try { pv = await api.imgPreview(f.path); } catch { pv = null; }
    if (!pv || !pv.url) { state.asking = false; setStatus((pv && pv.error) || 'Pratinjau gambar tidak bisa dibuat', 'err'); return; }
    const img = new Image();
    await new Promise((r) => { img.onload = r; img.onerror = r; img.src = pv.url; });
    if (!img.naturalWidth) { state.asking = false; setStatus('Pratinjau gambar tidak bisa dibuat', 'err'); return; }
    const rot = Number(state.opts.rotate) || 0, flip = Boolean(state.opts.flip);
    const swap = rot === 90 || rot === 270;
    const sw = img.naturalWidth, sh = img.naturalHeight, rw = swap ? sh : sw, rh = swap ? sw : sh;
    const k = Math.min(300 / rw, 240 / rh, 1);
    const cv = el('canvas'); cv.width = Math.max(40, Math.round(rw * k)); cv.height = Math.max(40, Math.round(rh * k));
    const g = cv.getContext('2d');
    g.translate(cv.width / 2, cv.height / 2); g.rotate(rot * Math.PI / 180); if (flip) g.scale(-1, 1);
    g.drawImage(img, -sw * k / 2, -sh * k / 2, sw * k, sh * k);
    const W = cv.width, H = cv.height, MIN = 14, T = 10;
    const cr = state.opts.cropRect;
    let sel = cr ? { x: cr[0] * W, y: cr[1] * H, w: cr[2] * W, h: cr[3] * H } : { x: W * 0.1, y: H * 0.1, w: W * 0.8, h: H * 0.8 };
    const box = el('div', 'dc-crop-box');
    const paint = () => { box.style.left = sel.x + 'px'; box.style.top = sel.y + 'px'; box.style.width = sel.w + 'px'; box.style.height = sel.h + 'px'; };
    paint();
    const holder = el('div', 'dc-crop-wrap'); holder.style.width = W + 'px'; holder.style.height = H + 'px';
    holder.appendChild(cv); holder.appendChild(box);
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    let drag = null;
    holder.addEventListener('pointerdown', (e) => {
      const r = holder.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      const nl = Math.abs(x - sel.x) < T, nr = Math.abs(x - sel.x - sel.w) < T, nt = Math.abs(y - sel.y) < T, nb = Math.abs(y - sel.y - sel.h) < T;
      const inX = x > sel.x - T && x < sel.x + sel.w + T, inY = y > sel.y - T && y < sel.y + sel.h + T;
      const inside = x > sel.x && x < sel.x + sel.w && y > sel.y && y < sel.y + sel.h;
      if ((nl || nr || nt || nb) && inX && inY) drag = { m: 'size', l: nl, r: nr, t: nt, b: nb, s: { ...sel }, x, y };
      else if (inside) drag = { m: 'move', s: { ...sel }, x, y };
      else drag = { m: 'new', x: clamp(x, 0, W), y: clamp(y, 0, H) };
      holder.setPointerCapture(e.pointerId);
    });
    holder.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const r = holder.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      if (drag.m === 'new') {
        const x2 = clamp(x, 0, W), y2 = clamp(y, 0, H);
        sel = { x: Math.min(drag.x, x2), y: Math.min(drag.y, y2), w: Math.max(MIN, Math.abs(x2 - drag.x)), h: Math.max(MIN, Math.abs(y2 - drag.y)) };
        sel.w = Math.min(sel.w, W - sel.x); sel.h = Math.min(sel.h, H - sel.y);
      } else if (drag.m === 'move') {
        sel = { ...drag.s, x: clamp(drag.s.x + x - drag.x, 0, W - drag.s.w), y: clamp(drag.s.y + y - drag.y, 0, H - drag.s.h) };
      } else {
        const s = drag.s, dx = x - drag.x, dy = y - drag.y;
        let nx = s.x, ny = s.y, nw = s.w, nh = s.h;
        if (drag.l) { nx = clamp(s.x + dx, 0, s.x + s.w - MIN); nw = s.x + s.w - nx; }
        if (drag.r) nw = clamp(s.w + dx, MIN, W - s.x);
        if (drag.t) { ny = clamp(s.y + dy, 0, s.y + s.h - MIN); nh = s.y + s.h - ny; }
        if (drag.b) nh = clamp(s.h + dy, MIN, H - s.y);
        sel = { x: nx, y: ny, w: nw, h: nh };
      }
      paint();
    });
    const stop = () => { drag = null; };
    holder.addEventListener('pointerup', stop); holder.addEventListener('pointercancel', stop);
    const veil = el('div', 'dc-ask');
    const card = el('div', 'dc-ask-card dc-crop-card');
    card.appendChild(el('h3', '', 'Potong gambar'));
    card.appendChild(el('p', '', 'Geser kotak, tarik sisinya, atau gambar kotak baru di luar kotak.'));
    card.appendChild(holder);
    const rowEl = el('div', 'dc-ask-row');
    const done = (apply) => {
      veil.remove(); state.asking = false;
      if (apply) { state.opts.cropRect = [sel.x / W, sel.y / H, sel.w / W, sel.h / H]; state.opts.cropRatio = ''; state.cropPath = f.path; }
      renderOpts(); idleStatus(true);
      if (state.inboxWaiting) setTimeout(takeInbox, 0);
    };
    const use = el('button', 'dc-ask-btn primary', 'Pakai'); use.addEventListener('click', () => done(true));
    const reset = el('button', 'dc-ask-btn', 'Seluruhnya'); reset.addEventListener('click', () => { sel = { x: 0, y: 0, w: W, h: H }; paint(); });
    rowEl.appendChild(use); rowEl.appendChild(reset);
    card.appendChild(rowEl);
    const cancel = el('button', 'dc-ask-cancel', 'Batal'); cancel.addEventListener('click', () => done(false));
    card.appendChild(cancel);
    veil.appendChild(card);
    $('hubCard').appendChild(veil);
  }

  function checkbox(key, label) {
    const l = el('label', 'dc-check');
    const c = el('input'); c.type = 'checkbox'; c.checked = Boolean(state.opts[key]);
    c.addEventListener('change', () => { state.opts[key] = c.checked; });
    l.appendChild(c); l.appendChild(el('span', '', label));
    return l;
  }

  function renderDigiOpts(wrap) {
    const c = state.cert;
    if (c === undefined) { wrap.appendChild(el('div', 'dc-hint', 'Memeriksa sertifikat…')); return; }
    if (!c) {
      wrap.appendChild(el('div', 'dc-hint', 'Belum ada sertifikat. Buat sekali, gratis. Kuncinya disimpan aman oleh Windows di akun ini dan tidak bisa disalin.'));
      wrap.appendChild(row('Nama', input('certName', 'nama di tanda tangan, huruf latin', '')));
      const mk = el('button', 'pill-btn accent-themed', 'Buat sertifikat');
      mk.disabled = state.busy;
      mk.addEventListener('click', async () => {
        state.busy = true; setStatus('Membuat sertifikat…'); updateRun(); mk.disabled = true;
        let r; try { r = await api.certCreate(state.opts.certName || ''); } catch { r = null; }
        state.busy = false;
        if (r && r.ok) { setStatus('Sertifikat dibuat.', 'ok'); await loadCert(); }
        else { setStatus((r && r.error) || 'Gagal membuat sertifikat', 'err'); renderOpts(); updateRun(); }
      });
      wrap.appendChild(mk);
      return;
    }
    wrap.appendChild(el('div', 'dc-hint', '🔏 ' + c.name + ' · berlaku sampai ' + c.until));
    wrap.appendChild(row('Tampilkan', select('visible', [['last', 'Kotak di halaman terakhir'], ['first', 'Kotak di halaman pertama'], ['none', 'Tidak tampil di halaman']], 'last')));
    wrap.appendChild(row('Alasan', input('reason', 'opsional, contoh: Disetujui', '')));
    wrap.appendChild(el('div', 'dc-hint', 'Sertifikat buatan sendiri: perubahan isi akan terdeteksi, tapi pembaca PDF menyebut penanda tangan "tidak dikenal" kecuali penerima memasang berkas .cer kamu sebagai tepercaya. Bukan pengganti tanda tangan elektronik tersertifikasi.'));
    const btns = el('div', 'dc-opt-row');
    const ex = el('button', 'pill-btn soft', 'Ekspor .cer');
    ex.addEventListener('click', async () => { const r = await api.certExport(); if (r && r.ok) setStatus('Sertifikat publik disimpan. Berkas ini aman dibagikan.', 'ok'); else if (r && r.error) setStatus(r.error, 'err'); });
    const del = el('button', 'pill-btn soft', 'Hapus sertifikat');
    del.addEventListener('click', async () => {
      if (!(await api.confirmBox({ text: 'Hapus sertifikat ' + c.name + '?', detail: 'PDF yang sudah ditandatangani tetap sah, tetapi sertifikat ini tidak bisa dipakai lagi.', yes: 'Hapus' }))) return;
      const r = await api.certDelete();
      if (r && r.ok) { setStatus('Sertifikat dihapus.', 'ok'); await loadCert(); } else setStatus((r && r.error) || 'Gagal menghapus', 'err');
    });
    btns.appendChild(ex); btns.appendChild(del);
    wrap.appendChild(btns);
  }

  function renderStampOpts(wrap) {
    wrap.appendChild(row('Jenis', select('kind', [['image', 'Tanda tangan (gambar)'], ['text', 'Stempel teks']], 'image')));
    if (state.opts.kind === 'text') {
      const txt = input('text', 'contoh: LUNAS', 'LUNAS'); txt.maxLength = 60; // sama dengan batas di pekerja PDF
      wrap.appendChild(row('Teks', txt));
      wrap.appendChild(row('Warna', select('color', [['merah', 'Merah'], ['biru', 'Biru'], ['hitam', 'Hitam'], ['hijau', 'Hijau']], 'merah')));
      wrap.appendChild(checkbox('date', 'Tambah tanggal hari ini'));
    } else {
      const sigs = state.sigs;
      if (sigs.length) {
        const wrapSig = el('div', 'dc-sigs');
        if (!sigs.some((x) => x.name === state.opts.signature)) state.opts.signature = sigs[0].name;
        for (const sg of sigs) {
          const b = el('button', 'dc-sig' + (sg.name === state.opts.signature ? ' active' : ''));
          const im = el('img'); im.src = sg.url; im.alt = 'tanda tangan'; b.appendChild(im);
          b.addEventListener('click', () => { state.opts.signature = sg.name; renderOpts(); });
          wrapSig.appendChild(b);
        }
        wrap.appendChild(wrapSig);
      } else {
        wrap.appendChild(el('div', 'dc-hint', 'Belum ada tanda tangan. Gambar dengan mouse atau pilih dari berkas gambar (PNG transparan paling bagus).'));
      }
      const btns = el('div', 'dc-opt-row');
      const draw = el('button', 'pill-btn soft', '✍️ Gambar'); draw.addEventListener('click', () => { state.scan.pad = !state.scan.pad; renderOpts(); });
      const imp = el('button', 'pill-btn soft', '📁 Dari berkas');
      imp.addEventListener('click', async () => { const r = await api.sigImport(); if (r && r.ok) { state.opts.signature = r.name; await loadSigs(); } else if (r && r.error) setStatus(r.error, 'err'); });
      btns.appendChild(draw); btns.appendChild(imp);
      if (sigs.length) {
        const del = el('button', 'pill-btn soft', 'Hapus yang dipilih');
        del.addEventListener('click', async () => {
          if (!(await api.confirmBox({ text: 'Hapus tanda tangan yang dipilih?', detail: 'Tanda tangan ini tidak bisa dikembalikan.', yes: 'Hapus' }))) return;
          await api.sigDelete(state.opts.signature); state.opts.signature = null; await loadSigs(); setStatus('Tanda tangan dihapus.', 'ok');
        });
        btns.appendChild(del);
      }
      wrap.appendChild(btns);
      if (state.scan.pad) wrap.appendChild(buildPad());
    }
    wrap.appendChild(row('Posisi', select('position', [['br', 'Kanan bawah'], ['bl', 'Kiri bawah'], ['tr', 'Kanan atas'], ['tl', 'Kiri atas'], ['c', 'Tengah']], 'br')));
    wrap.appendChild(row('Halaman', input('pages', 'kosong = semua, contoh: 3 atau 1,5', '')));
    wrap.appendChild(row('Ukuran', select('scale', [['15', 'Kecil'], ['25', 'Sedang'], ['40', 'Besar']], '25')));
  }

  function buildPad() {
    const box = el('div', 'dc-pad');
    const cv = el('canvas'); cv.width = 520; cv.height = 168;
    const ctx = cv.getContext('2d');
    ctx.lineWidth = 4.5; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#1a1a1a';
    let drawing = false; let last = null; let ink = false;
    const pt = (e) => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) * cv.width / r.width, y: (e.clientY - r.top) * cv.height / r.height }; };
    cv.addEventListener('pointerdown', (e) => { drawing = true; last = pt(e); cv.setPointerCapture(e.pointerId); ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(last.x + 0.1, last.y); ctx.stroke(); ink = true; });
    cv.addEventListener('pointermove', (e) => { if (!drawing) return; const p = pt(e); ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke(); last = p; });
    const stop = () => { drawing = false; };
    cv.addEventListener('pointerup', stop); cv.addEventListener('pointercancel', stop);
    const row2 = el('div', 'dc-opt-row');
    const clr = el('button', 'pill-btn soft', 'Hapus coretan'); clr.addEventListener('click', () => { ctx.clearRect(0, 0, cv.width, cv.height); ink = false; });
    const sv = el('button', 'pill-btn accent-themed', 'Simpan tanda tangan');
    sv.addEventListener('click', async () => {
      if (!ink) { setStatus('Gambar tanda tangan dulu', 'err'); return; }
      const out = cropInk(cv, ctx);
      if (!out) { setStatus('Gambar tanda tangan dulu', 'err'); return; }
      const r = await api.sigSaveCanvas(out.toDataURL('image/png'));
      if (r && r.ok) { state.opts.signature = r.name; state.scan.pad = false; await loadSigs(); setStatus('Tanda tangan disimpan.', 'ok'); }
      else setStatus((r && r.error) || 'Gagal menyimpan', 'err');
    });
    row2.appendChild(clr); row2.appendChild(sv);
    box.appendChild(cv); box.appendChild(row2);
    return box;
  }

  // potong kanvas sebatas coretan supaya ukuran tanda tangan pas
  function cropInk(cv, ctx) {
    const { width, height } = cv;
    const d = ctx.getImageData(0, 0, width, height).data;
    let x0 = width, y0 = height, x1 = -1, y1 = -1;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (d[(y * width + x) * 4 + 3] > 20) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) return null;
    const m = 6; x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m); x1 = Math.min(width - 1, x1 + m); y1 = Math.min(height - 1, y1 + m);
    const out = document.createElement('canvas'); out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
    out.getContext('2d').drawImage(cv, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
    return out;
  }

  // Sumber kertas yang berlaku: dari kemampuan scanner terpilih, pilihan hanya ada bila punya keduanya
  function scanSource() {
    const c = state.scan.caps[state.opts.deviceId];
    if (!c || !c.feeder) return 'flatbed';
    return !c.flatbed || state.opts.source === 'feeder' ? 'feeder' : 'flatbed';
  }

  function renderScanOpts(wrap) {
    const sc = state.scan, n = state.files.length;
    const feeder = scanSource() === 'feeder';
    const sourceRow = () => {
      const c = sc.caps[state.opts.deviceId];
      if (!c || !c.feeder || !c.flatbed) return;
      const s = select('source', [['flatbed', 'Flatbed (satu lembar)'], ['feeder', 'Feeder (banyak lembar)']], 'flatbed');
      s.disabled = state.busy;
      s.addEventListener('change', () => { sc.confirm = null; renderOpts(); });
      wrap.appendChild(row('Sumber kertas', s));
    };
    const findScanners = async (auto) => {
      if (state.busy) return;
      state.busy = true; setStatus(auto === true ? 'Mencari scanner terakhir…' : 'Mencari pemindai…'); updateRun();
      let r; try { r = await api.scanDevices(); } catch { r = null; }
      state.busy = false; sc.searched = true; sc.devices = (r && r.devices) || [];
      const mine = findRemembered(sc.devices);
      sc.lostName = '';
      if (auto === true && !mine) {
        // otomatis saat dibuka: scanner terakhir tidak terhubung, jangan memilihkan yang lain
        sc.lostName = lastDev ? lastDev.name : '';
        sc.devices = []; state.opts.deviceId = null;
        setStatus('Scanner terakhir tidak terdeteksi.', 'err');
        renderOpts(); updateRun();
        return;
      }
      if (!sc.devices.length) setStatus('Tidak ada pemindai WIA yang terdeteksi', 'err'); else setStatus(auto === true ? 'Scanner terakhir terhubung.' : 'Pemindai ditemukan.', 'ok');
      state.opts.deviceId = sc.devices.length ? (mine || sc.devices[0]).id : null;
      renderOpts(); updateRun();
      if (state.opts.deviceId) probeDevice(state.opts.deviceId);
    };
    // sekali per sesi: bila ada scanner terakhir, cari dan pilih otomatis saat alat SCAN dibuka
    if (!sc.devices.length && !sc.searched && !sc.autoTried && lastDev && !state.busy) { sc.autoTried = true; setTimeout(() => findScanners(true), 0); }
    const link = (text, fn, cls) => { const b = el('button', 'dc-link' + (cls ? ' ' + cls : ''), text); b.disabled = state.busy; b.addEventListener('click', fn); return b; };
    if (!sc.devices.length) {
      wrap.appendChild(el('div', 'dc-hint', sc.lostName ? 'Scanner ' + sc.lostName + ' tidak terhubung. Nyalakan atau sambungkan, lalu cari ulang.' : sc.searched ? 'Tidak ada scanner yang dikenali Windows. Sambungkan lewat USB, atau tambahkan scanner Wi-Fi lewat Printer & scanner Windows, lalu cari ulang.' : 'Sambungkan dan nyalakan scanner, lalu cari.'));
      const go = el('button', 'pill-btn accent-themed dc-scan-go', sc.searched ? 'Cari ulang' : 'Cari scanner');
      go.disabled = state.busy; go.addEventListener('click', () => findScanners());
      wrap.appendChild(go);
      const lk = el('div', 'dc-links'); lk.appendChild(link('Printer & scanner Windows', () => api.scanOpenSettings())); wrap.appendChild(lk);
      return;
    }
    if (!n) {
      const save = el('select', 'dc-select');
      [['pdf', 'PDF (satu berkas)'], ['jpg', 'JPG (per halaman)']].forEach(([v, label]) => { const o = el('option', '', label); o.value = v; save.appendChild(o); });
      save.value = state.mode === 'img' ? 'jpg' : 'pdf';
      save.disabled = state.busy;
      save.addEventListener('change', () => setMode(save.value === 'jpg' ? 'img' : 'pdf'));
      wrap.appendChild(row('Simpan sebagai', save));
      sourceRow();
    }
    // tombol Scan atau bar halaman di atas pengaturan supaya terlihat tanpa scroll
    if (!n) {
      const go = el('button', 'pill-btn accent-themed dc-scan-go', state.busy ? 'Memindai…' : feeder ? 'Scan semua lembar' : 'Scan');
      go.disabled = state.busy;
      go.addEventListener('click', () => scanPage());
      wrap.appendChild(go);
      if (feeder) wrap.appendChild(el('div', 'dc-hint', 'Taruh tumpukan kertas di feeder, muka menghadap ke atas.'));
    } else {
      const bar = el('div', 'dc-scan-bar');
      const top = el('div', 'dc-scan-bar-top');
      const last = state.files[n - 1];
      const batch = state.files.filter((f) => f.batch === last.batch);
      const stack = last.source === 'feeder';
      top.appendChild(el('span', 'dc-scan-count', state.busy ? (feeder ? 'Memindai dari feeder…' : 'Memindai halaman ' + (n + 1) + '…') : n + ' halaman dipindai'));
      const done = el('button', 'pill-btn soft', 'Selesai & simpan');
      done.disabled = state.busy; done.addEventListener('click', finishScan);
      const next = el('button', 'pill-btn accent-themed', feeder ? 'Scan tumpukan lagi' : 'Scan halaman ' + (n + 1));
      next.disabled = state.busy; next.addEventListener('click', () => scanPage());
      top.appendChild(done); top.appendChild(next);
      bar.appendChild(top);
      if (!state.busy && !feeder) bar.appendChild(el('div', 'dc-hint', 'Taruh halaman ' + (n + 1) + ' di flatbed, lalu tekan Scan halaman ' + (n + 1) + '.'));
      const lk = el('div', 'dc-links');
      lk.appendChild(link(stack ? 'Hapus tumpukan terakhir' : 'Hapus halaman terakhir', () => { sc.confirm = 'redo'; renderOpts(); }));
      lk.appendChild(link('Batalkan semua', () => { sc.confirm = 'cancel'; renderOpts(); }, 'red'));
      bar.appendChild(lk);
      if (sc.confirm && !state.busy) {
        const cf = el('div', 'dc-confirm');
        const redoText = stack ? batch.length + ' halaman tumpukan terakhir dibuang?' : 'Halaman ' + n + ' dibuang?';
        cf.appendChild(el('span', '', sc.confirm === 'redo' ? redoText : 'Buang ' + n + ' halaman tanpa menyimpan?'));
        const br = el('div', 'dc-opt-row');
        const no = el('button', 'pill-btn soft', 'Tidak'); no.addEventListener('click', () => { sc.confirm = null; renderOpts(); });
        const yes = el('button', 'pill-btn ' + (sc.confirm === 'redo' ? 'accent-themed' : 'danger-filled'), sc.confirm === 'redo' ? 'Buang' : 'Buang semua');
        yes.addEventListener('click', () => {
          const what = sc.confirm; sc.confirm = null;
          if (what === 'redo') {
            // hanya membuang; mau memindai ulang, tekan tombol Scan sesudahnya
            state.files = state.files.filter((f) => f.batch !== last.batch);
            batch.forEach((f) => api.scanDiscard(f.path));
            if (!state.files.length) sc.asked = false;
            setStatus(stack ? 'Tumpukan terakhir dibuang.' : 'Halaman ' + n + ' dibuang.', 'ok');
            renderAll();
          }
          else { discardScans(); sc.asked = false; setStatus('Scan dibatalkan.', 'ok'); renderAll(); if (state.inboxWaiting) takeInbox(); }
        });
        br.appendChild(no); br.appendChild(yes); cf.appendChild(br);
        bar.appendChild(cf);
      }
      wrap.appendChild(bar);
    }
    {
      const linkLbl = { jaringan: 'Jaringan', usb: 'USB' };
      const devSel = select('deviceId', sc.devices.map((d) => [d.id, (d.link ? linkLbl[d.link] + ' · ' : '') + d.name]), sc.devices[0].id);
      devSel.addEventListener('change', () => probeDevice(state.opts.deviceId));
      if (state.opts.deviceId && sc.probe[state.opts.deviceId] === 'ready') rememberDevice(state.opts.deviceId);
      wrap.appendChild(row('Scanner', devSel));
      if (n) sourceRow();
      const st = sc.probe[state.opts.deviceId];
      const stTxt = { checking: 'Memeriksa sambungan…', ready: '✓ Siap dipakai', offline: 'Tidak merespons. Nyalakan printer dan pastikan satu jaringan, lalu cari ulang', busy: 'Sedang dipakai aplikasi lain', error: 'Sambungan bermasalah', unknown: '' }[st] || '';
      if (stTxt && !n) wrap.appendChild(el('div', 'dc-hint' + (st === 'offline' || st === 'error' ? ' dc-bad' : ''), stTxt));
      // warna dan resolusi tetap bisa diubah di tengah scan
      wrap.appendChild(row('Warna', select('color', [['color', 'Berwarna'], ['gray', 'Abu-abu'], ['bw', 'Hitam putih']], 'color')));
      wrap.appendChild(row('Resolusi', select('dpi', [['150', '150 dpi (cepat)'], ['200', '200 dpi'], ['300', '300 dpi (tajam)'], ['600', '600 dpi (sangat tajam)']], '200')));
    }
    if (!n) {
      const lk = el('div', 'dc-links');
      lk.appendChild(link('Cari ulang scanner', () => findScanners()));
      lk.appendChild(link('Printer & scanner Windows', () => api.scanOpenSettings()));
      wrap.appendChild(lk);
    }
    wrap.appendChild(el('div', 'dc-hint', state.mode === 'img' ? 'Tiap halaman disimpan sebagai JPG di Results\\Pindai-JPG.' : 'Semua halaman disatukan jadi satu PDF di Results\\Pindai-PDF.'));
  }

  // Kotak tanya muncul sekali, setelah halaman 1; sesudahnya cukup bar kecil
  function buildScanAsk() {
    const ov = el('div', 'dc-scan-ov'); ov.id = 'dcScanOv';
    const box = el('div', 'dc-scan-box');
    const img = el('img', 'dc-scan-thumb'); img.id = 'dcScanThumb'; img.alt = '';
    box.appendChild(img);
    box.appendChild(el('div', 'dc-scan-title', 'Halaman 1 tersimpan'));
    box.appendChild(el('div', 'dc-scan-text', 'Masih ada halaman berikutnya? Memilih lanjut tidak langsung memindai. Ganti kertasnya dulu, lalu tekan tombol Scan.'));
    const btns = el('div', 'dc-scan-btns');
    const done = el('button', 'pill-btn soft', 'Selesai & simpan');
    const next = el('button', 'pill-btn accent-themed', 'Ada, lanjut');
    done.addEventListener('click', () => { ov.classList.remove('show'); finishScan(); });
    // hanya menutup kotak: pemindaian baru jalan saat tombol Scan halaman N di panel ditekan
    next.addEventListener('click', () => {
      state.scan.asked = true; ov.classList.remove('show');
      setStatus('Taruh halaman ' + (state.files.length + 1) + ' di flatbed, lalu tekan Scan halaman ' + (state.files.length + 1) + '.', 'ok');
      renderAll();
    });
    btns.appendChild(done); btns.appendChild(next); box.appendChild(btns);
    ov.appendChild(box);
    $('page-docs').appendChild(ov);
  }
  function showScanAsk() {
    const img = $('dcScanThumb');
    img.style.display = state.scan.thumb ? '' : 'none';
    if (state.scan.thumb) img.src = state.scan.thumb;
    $('dcScanOv').classList.add('show');
  }
  function finishScan() {
    if (state.busy || !state.files.length) return;
    $('dcScanOv').classList.remove('show');
    state.scan.asked = false; state.scan.confirm = null;
    run();
  }

  // Scanner terakhir yang siap dipakai diingat; saat dibuka lagi langsung terpilih selama masih terhubung
  let lastDev = (typeof prefs !== 'undefined' && prefs && prefs['scan.lastDevice'] && typeof prefs['scan.lastDevice'].id === 'string') ? prefs['scan.lastDevice'] : null;
  function rememberDevice(id) {
    const d = state.scan.devices.find((x) => x.id === id);
    if (!d || (lastDev && lastDev.id === d.id && lastDev.name === d.name)) return;
    lastDev = { id: d.id, name: d.name };
    try { api.setPref('scan.lastDevice', lastDev); } catch { /* abaikan */ }
  }
  const findRemembered = (devices) => (lastDev && (devices.find((d) => d.id === lastDev.id) || devices.find((d) => d.name === lastDev.name))) || null;

  async function probeDevice(id) {
    if (!id) return;
    state.scan.probe[id] = 'checking'; if (state.tool === 'scan') renderOpts();
    let r; try { r = await api.scanProbe(id); } catch { r = { state: 'error' }; }
    state.scan.probe[id] = (r && r.state) || 'error';
    if (r && r.state === 'ready') { state.scan.caps[id] = { feeder: Boolean(r.feeder), flatbed: Boolean(r.flatbed) }; rememberDevice(id); }
    // terputus saat komputer menyala: kembali ke Cari scanner
    if (r && r.state === 'offline' && !state.files.length && state.opts.deviceId === id) {
      const lost = state.scan.devices.find((d) => d.id === id);
      state.scan.lostName = lost ? lost.name : '';
      state.scan.devices = []; state.scan.searched = true; state.opts.deviceId = null;
    }
    if (state.tool === 'scan') renderOpts();
  }

  async function scanPage(from) {
    if (state.busy) return;
    $('dcScanOv').classList.remove('show');
    const source = from || scanSource();
    const max = 100 - state.files.length;
    if (max < 1) { setStatus('Sudah 100 halaman. Tekan Selesai & simpan dulu.', 'err'); return; }
    if (state.files.length) state.scan.asked = true;
    state.busy = true; state.scan.confirm = null;
    setStatus(source === 'feeder' ? 'Memindai dari feeder… (bisa makan waktu)' : 'Memindai halaman ' + (state.files.length + 1) + '… (bisa makan waktu)'); renderAll();
    let r;
    try { r = await api.scanAcquire({ deviceId: state.opts.deviceId, dpi: state.opts.dpi, color: state.opts.color, source, max }); } catch { r = null; }
    state.busy = false;
    if (r && r.ok) {
      const batch = ++state.scan.batch;
      r.pages.forEach((p) => state.files.push({ path: p.path, name: 'Halaman ' + (state.files.length + 1), bytes: p.bytes, scanned: true, batch, source: r.source }));
      state.scan.thumb = typeof r.thumb === 'string' && r.thumb.startsWith('data:image/') ? r.thumb : '';
      if (r.warning) setStatus(r.warning, 'err');
      else setStatus(state.files.length + ' halaman dipindai.', 'ok');
      // kotak tanya hanya untuk flatbed; dari feeder cukup bar kecil
      if (r.source === 'feeder') state.scan.asked = true;
      else if (!state.scan.asked && state.files.length === 1) showScanAsk();
    } else {
      setStatus((r && r.error) || 'Scan gagal', 'err');
    }
    renderAll();
  }

  // Yang masih kurang sebelum Proses bisa ditekan; kosong = siap
  function missing() {
    const t = toolDef(), o = state.opts, n = state.files.length;
    const filled = (v) => String(v == null ? '' : v).trim() !== '';
    if (!n) return 'Pilih alat, lalu berkas.';
    if (n < t.min) return 'Tambah berkas lagi, minimal ' + t.min + '.';
    switch (t.id) {
      case 'split':
        if (o.mode === 'every') return Number(o.every) >= 1 ? '' : 'Isi jumlah halaman per berkas dulu.';
        return filled(o.ranges) ? '' : 'Isi rentang halaman dulu, contoh: 1-3;4-6.';
      case 'remove': return filled(o.pages) ? '' : 'Isi halaman yang mau dibuang dulu, contoh: 2,5.';
      case 'reorder': return filled(o.order) ? '' : 'Isi urutan halaman yang baru dulu, contoh: 3,1,2.';
      case 'unlock': return state.files[0].pages && !state.files[0].encrypted ? 'PDF ini tidak berkata sandi.' : '';
      case 'protect':
        if (!filled(o.password)) return 'Isi kata sandi dulu.';
        return o.password === o.password2 ? '' : filled(o.password2) ? 'Kata sandinya belum sama.' : 'Ulangi kata sandinya.';
      case 'redact': return redactCount() ? '' : 'Tandai dulu bagian yang mau dihitamkan.';
      case 'watermark':
        if (o.kind === 'image') return o.image ? '' : 'Pilih gambar watermark dulu.';
        return filled(o.text) ? '' : 'Isi teks watermark dulu.';
      case 'stamp':
        if (o.kind === 'text') return filled(o.text) ? '' : 'Isi teks stempel dulu.';
        return state.sigs.length ? '' : 'Buat atau pilih tanda tangan dulu.';
      case 'digisign': return state.cert ? '' : state.cert === undefined ? 'Memeriksa sertifikat…' : 'Buat sertifikat dulu.';
      case 'office': return !state.engines ? 'Memeriksa Office di PC ini…' : state.engines.word || state.engines.excel || state.engines.ppt ? '' : 'Office belum ada di PC ini.';
      default: return '';
    }
  }
  function updateRun() {
    $('dcRunBtn').disabled = state.busy || Boolean(missing()) || state.files.some((f) => f.error || (f.encrypted && state.tool !== 'unlock'));
    if (state.idle && !state.busy) idleStatus();
  }

  // Panel Dokumen otomatis membesar saat berkas masuk dan kembali saat dikosongkan (kecuali Player mengubahnya sendiri)
  document.addEventListener('kina-expand-manual', (e) => { if (e.detail === 'docs') state.autoExpanded = false; });
  function syncExpand() {
    const has = state.files.length > 0 && toolDef().kind !== 'scan';
    const hub = window.KinaHubExpand;
    if (hub) {
      if (has && !state.hadFiles && !hub.isExpanded('docs')) { hub.set('docs', true); state.autoExpanded = true; }
      else if (!has && state.hadFiles && state.autoExpanded) { hub.set('docs', false); state.autoExpanded = false; }
    }
    state.hadFiles = has;
  }
  function renderAll() {
    if (!state.files.length) state.addMode = null;
    syncExpand();
    if (state.opts.cropRect && (state.files.length !== 1 || state.files[0].path !== state.cropPath)) state.opts.cropRect = null;
    if (state.opts.boxes && (state.files.length !== 1 || state.files[0].path !== state.redactPath)) state.opts.boxes = null;
    if (!syncMode()) renderTools();
    renderFiles();
    renderOpts();
    updateRun();
    if (!state.busy && !$('dcStatus').classList.contains('err')) idleStatus();
    else if (!state.busy && fileError()) idleStatus(true);
  }
  // Berkas yang tidak bisa dibaca: sebut alasannya, bukan "Siap diproses"
  function fileError() { const lock = state.files.find((x) => x.encrypted && state.tool !== 'unlock'); if (lock) return lock.name + ': dilindungi kata sandi. Pakai alat Buka kunci dulu'; const f = state.files.find((x) => x.error); return f ? (f.error.includes(f.name) ? f.error : f.name + ': ' + f.error) : ''; }
  function idleStatus(force) {
    const st = $('dcStatus');
    if (force) st.classList.remove('err', 'ok');
    const bad = fileError();
    if (bad) { setStatus(bad, 'err'); return; }
    const t = toolDef();
    if (t.kind === 'scan') { if (!st.classList.contains('ok')) setStatus(state.files.length ? state.files.length + ' halaman dipindai.' : 'Taruh kertas di scanner, lalu tekan Scan.'); }
    else setStatus(missing() || 'Siap diproses.');
    state.idle = true;
  }

  // ---------- Folder hasil ----------
  function showOut(dir) {
    state.outDir = dir || null;
    $('dcOutPath').textContent = dir ? '\u200e' + dir : 'Belum dipilih';
    $('dcOutPath').title = dir || '';
    $('dcOutBtn').textContent = dir ? 'Pindahkan' : 'Pilih lokasi';
  }
  async function changeOut() {
    if (state.busy) return;
    state.busy = true;
    updateRun(); setStatus('Menunggu folder…');
    let r;
    try { r = await api.resultsChange(); } catch { r = { error: 'Gagal memilih folder' }; }
    state.busy = false;
    showOut(r.dir !== undefined ? r.dir : state.outDir);
    if (r.moved) $('dcResults').textContent = ''; // tombol Tampilkan lama menunjuk lokasi yang sudah kosong
    if (r.error) setStatus(r.error, 'err');
    else if (r.left) setStatus(r.left + ' berkas lama tidak bisa dihapus.', 'err');
    else setStatus(r.moved ? r.moved + ' berkas dipindah.' : 'Pilih alat, lalu berkas.', r.moved ? 'ok' : '');
    updateRun();
  }

  // ---------- Jalankan ----------
  async function run() {
    if (state.busy) return;
    if (!state.outDir) {
      await changeOut();
      if (!state.outDir) { setStatus('Pilih lokasi folder hasil dulu supaya hasilnya bisa disimpan.', 'err'); return; }
    }
    state.busy = true;
    const t = toolDef();
    $('dcResults').textContent = '';
    setStatus('Memproses…');
    updateRun(); renderFiles();
    let res;
    try {
      res = await api.docsRun({ op: t.id === 'scan' ? (state.mode === 'img' ? 'scanjpg' : 'scanpdf') : t.id, inputs: state.files.map((f) => f.path), options: state.opts });
    } catch (err) {
      res = { ok: false, error: 'Pekerjaan gagal dijalankan' };
    }
    state.busy = false;
    if (res && res.ok) {
      const n = (res.outputs || []).length;
      for (const out of res.outputs || []) {
        const r = el('div', 'dc-result');
        r.appendChild(el('span', '', '✅'));
        r.appendChild(el('span', 'dc-name', baseName(out)));
        const b = el('button', 'pill-btn soft', 'Tampilkan');
        b.addEventListener('click', () => api.docsReveal(out));
        r.appendChild(b);
        $('dcResults').appendChild(r);
      }
      if (t.id === 'scan') {
        state.files = [];
        renderTools(); renderOpts();
        setStatus(state.mode === 'img' ? n + ' JPG tersimpan. Folder hasil dibuka.' : 'PDF tersimpan dan dibuka.', 'ok');
      } else if (res.before && res.after) setStatus('Selesai: ' + formatBytes(res.before) + ' menjadi ' + formatBytes(res.after) + ' (hemat ' + Math.round((1 - res.after / res.before) * 100) + '%).' + (res.note ? ' ' + res.note + '.' : ''), 'ok');
      else if (res.error) setStatus('Sebagian selesai. ' + res.error, 'err');
      else setStatus((n === 1 ? 'Selesai.' : 'Selesai. ' + n + ' berkas dibuat.') + (res.note ? ' ' + res.note + '.' : ''), res.note ? 'err' : 'ok');
    } else {
      setStatus((res && res.error) || 'Gagal', 'err');
    }
    if (t.id === 'protect' || t.id === 'unlock') { state.opts.password = ''; state.opts.password2 = ''; renderOpts(); }
    renderFiles(); updateRun();
    // hasil ada di bawah pilihan alat: geser supaya langsung terlihat
    if (res && res.ok && $('dcResults').firstChild) revealIn($('dcResults'), true);
    if (state.inboxWaiting) takeInbox();
  }

  // ---------- Seret ke tab ----------
  function wireDrop() {
    const area = $('page-docs');
    const zone = $('dcDrop');
    let depth = 0;
    const has = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
    area.addEventListener('dragenter', (e) => { if (!has(e)) return; e.preventDefault(); depth++; zone.classList.add('targeted'); });
    area.addEventListener('dragover', (e) => { if (!has(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
    area.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) zone.classList.remove('targeted'); });
    area.addEventListener('drop', (e) => {
      if (!has(e)) return;
      e.preventDefault(); depth = 0; zone.classList.remove('targeted');
      if (state.busy) return;
      const paths = Array.from(e.dataTransfer.files).map((f) => api.getFilePathForFile(f)).filter(Boolean);
      // maskot memakan berkas yang dilepas di tab, sama seperti dilepas ke maskot
      const first = paths.find((p) => kindOfPath(p));
      if (first && !scanning() && !state.asking) {
        const same = paths.filter((p) => kindOfPath(p) === kindOfPath(first));
        try {
          api.triggerMascotAction({ type: 'pdf_eat_start', ext: String(first).split('.').pop().toUpperCase().slice(0, 5), count: same.length });
          setTimeout(() => api.triggerMascotAction({ type: 'pdf_eat_end', ok: true }), 2900);
        } catch { /* abaikan */ }
      }
      addFiles(paths);
    });
  }

  // Berkas dari maskot baru diambil saat tab siap; selama sibuk, bertanya, atau scan, berkas menunggu di main
  async function takeInbox() {
    if (state.busy || state.asking) { state.inboxWaiting = true; return; }
    if (scanning()) { state.inboxWaiting = true; setStatus('Berkas dari maskot menunggu. Selesaikan atau batalkan scan dulu.', 'err'); return; }
    state.inboxWaiting = false;
    const got = await api.docsTakeInbox();
    const list = got && Array.isArray(got.files) ? got.files : [];
    const skipped = (got && got.skipped) || 0;
    if (!list.length) { if (skipped) setStatus(skipped + ' berkas dilewati (jenisnya tidak didukung).', 'err'); return; }
    const kind = list[0].kind || kindOfPath(list[0].path) || 'pdf';
    if (toolDef().kind === 'scan') discardScans();
    // jenis lain -> alat jenis itu; satu PDF -> alat satu berkas yang aktif; banyak PDF -> Gabung
    if (toolDef().kind !== kind) {
      state.tool = kind === 'pdf' ? 'merge' : defaultToolFor(kind, list.length);
      state.opts = {};
      state.files = [];
      if (state.tool === 'office') loadEngines(false);
    }
    await addFiles(list.map((f) => f.path));
    if (skipped) setStatus(skipped + ' berkas lain dilewati: sekali lepas hanya satu jenis berkas (' + KIND_LABEL[kind] + ').', 'err');
  }

  function init() {
    $('dcPickBtn').addEventListener('click', async () => {
      if (state.busy) return;
      const res = await api.docsPick(toolDef().kind);
      if (res && !res.canceled && res.accepted) addFiles(res.accepted.map((f) => f.path));
    });
    $('dcClearBtn').addEventListener('click', () => { if (!state.busy) { giveBack(); state.files = []; state.opts = {}; $('dcResults').textContent = ''; clearErr(); setStatus('Pilih alat, lalu berkas.'); renderAll(); } });
    $('dcRunBtn').addEventListener('click', run);
    $('dcOutBtn').addEventListener('click', changeOut);
    $('dcOpenBtn').addEventListener('click', async () => {
      if (!state.outDir) return changeOut();
      if (!(await api.resultsOpen())) setStatus('Folder hasil tidak bisa dibuka', 'err');
    });
    api.resultsGet().then(showOut);
    api.imgCaps().then((c) => { state.imgCaps = c; if (state.tool === 'imgconvert') renderOpts(); }).catch(() => {});
    buildModes();
    buildScanAsk();
    wireTips();
    if (state.tool === 'office') loadEngines(false);
    wireDrop();
    api.onDocsInbox(() => takeInbox());
    renderAll();
    takeInbox();
  }

  window.KinaDocs = { onOpen: () => takeInbox() };
  init();
})();

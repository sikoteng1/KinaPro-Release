// Maskot dan berkas dokumen (PDF, gambar, Word/Excel/PowerPoint): pengumpan gaya ATM.
//  - berkas diseret ke maskot : celah di dagu terbuka, visor menampilkan ekstensi (dari tipe MIME)
//  - berkas dilepas / dipilih : kartu berkas ditarik masuk lewat celah (sekali)
//  - Proses                   : tidak makan lagi; jenis berkas tampil di visor selama bekerja
//  - pindah mode / Kosongkan  : berkas yang tadi dimakan dikeluarkan lagi
//  - selesai / gagal / ditolak: LED hijau dan mata senang, atau celah merah dan mata pusing
//  - ada berkas hasil         : kartu hasil (PDF/JPG, xN) keluar dari mulut
//  - SCAN                     : garis pindai di visor, lalu hasil keluar saat disimpan
// Dipakai bersama mascot.js (fungsi showExpressiveEyes, squish, dll. bersifat global).
(function () {
  const api = window.kacaAPI;
  const FAILSAFE_MS = 90000; // animasi tidak boleh menggantung bila sinyal selesai tidak datang
  const MAX_FILES = 50;

  // Tipe MIME yang dikenali saat berkas masih diseret (nama berkas belum boleh dibaca)
  const MIME_EXT = {
    'application/pdf': 'PDF',
    'image/jpeg': 'JPG', 'image/png': 'PNG', 'image/webp': 'WEBP', 'image/gif': 'GIF', 'image/bmp': 'BMP', 'image/tiff': 'TIFF',
    'image/heic': 'HEIC', 'image/heif': 'HEIF', 'image/avif': 'AVIF', 'image/jxl': 'JXL', 'image/x-icon': 'ICO', 'image/vnd.microsoft.icon': 'ICO',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'DOCX',
    'application/msword': 'DOC',
    'application/vnd.ms-word.document.macroenabled.12': 'DOCM',
    'application/rtf': 'RTF', 'text/rtf': 'RTF',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'XLSX',
    'application/vnd.ms-excel': 'XLS',
    'application/vnd.ms-excel.sheet.macroenabled.12': 'XLSM',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'PPTX',
    'application/vnd.ms-powerpoint': 'PPT',
    'application/vnd.ms-powerpoint.presentation.macroenabled.12': 'PPTM'
  };
  const KIND_BY_EXT = {
    // jenis gambar sama dengan yang diterima alat IMG (IMG_EXT_RE di main.js)
    PDF: 'pdf', JPG: 'img', JPEG: 'img', PNG: 'img', WEBP: 'img', GIF: 'img', BMP: 'img', ICO: 'img', AVIF: 'img', TIF: 'img', TIFF: 'img',
    HEIC: 'img', HEIF: 'img', HIF: 'img', JXL: 'img', DNG: 'img', CR2: 'img', CR3: 'img', NEF: 'img', ARW: 'img', ORF: 'img', RW2: 'img',
    DOC: 'office', DOCX: 'office', DOCM: 'office', RTF: 'office', XLS: 'office', XLSX: 'office', XLSM: 'office', PPT: 'office', PPTX: 'office', PPTM: 'office'
  };
  const COLOR_BY_EXT = (ext) => {
    if (ext === 'PDF') return '#FF453A';
    if (KIND_BY_EXT[ext] === 'img') return '#0A84FF';
    if (/^DOC|^RTF/.test(ext)) return '#2B7CD3';
    if (/^XLS/.test(ext)) return '#1E9E5A';
    if (/^PPT/.test(ext)) return '#E8672A';
    return '#8E8E93';
  };
  const STATES = ['doc-waiting', 'doc-eating', 'doc-shown', 'doc-reject', 'doc-cold', 'doc-scan', 'doc-spit', 'doc-working'];
  const WORK_FAILSAFE_MS = 6 * 60 * 1000; // sedikit di atas batas waktu pekerjaan terlama
  const SPIT_MS = 2400;     // berkas keluar (1,2 dtk) lalu dipegang sebentar
  const EAT_MS = 2000;      // satu kali makan, dibagi kecepatan animasi
  const MIN_SHOWN_MS = 1200; // ekstensi di visor tampil minimal selama ini

  let waiting = false;
  let busy = false;         // sedang makan atau memproses
  let dragDepth = 0;
  let failsafe = null;
  let stateTimer = null;
  let eatTimer = null;
  let eatDone = false;
  let jobResult;            // undefined = belum selesai
  let shownAt = 0;
  let jobOut = null;        // { ext, count } hasil yang akan dikeluarkan
  let scanning = false;
  let feeding = false;      // berkas baru sedang dimakan
  let working = false;      // Proses sedang berjalan
  let spitting = false;     // hasil atau berkas sedang keluar
  let spitTimer = null;
  let finishTimer = null;
  const visorExt = document.getElementById('visorExt');
  const visorCnt = document.getElementById('visorCnt');
  const feedCard = document.getElementById('feedCard');

  const sanitizeExt = (e) => String(e || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
  const DOC_SPEED = 0.95;    // sama dengan mascot_docs.css; sengaja tidak mengikuti slider

  function cardSvg(ext) {
    const body = KIND_BY_EXT[ext] === 'img'
      ? '<rect x="47" y="104" width="18" height="11" rx="1.5" fill="#bfdbfe"/><circle cx="52" cy="108" r="2" fill="#fff"/><path d="M47 115l5-5 4 3 3-2 6 4z" fill="#3b82f6"/>'
      : '<line x1="48" y1="106" x2="64" y2="106" stroke="#CBD5E1" stroke-width="1.3" stroke-linecap="round"/><line x1="48" y1="110" x2="64" y2="110" stroke="#CBD5E1" stroke-width="1.3" stroke-linecap="round"/><line x1="48" y1="114" x2="58" y2="114" stroke="#CBD5E1" stroke-width="1.3" stroke-linecap="round"/>';
    return '<rect x="44" y="98" width="24" height="31" rx="2.4" fill="#F8FAFC" stroke="#CBD5E1" stroke-width=".8"/>' + body +
      '<rect x="44" y="120" width="24" height="9" rx="2" fill="' + COLOR_BY_EXT(ext) + '"/>' +
      '<text x="56" y="126.8" text-anchor="middle" font-size="6.3" font-weight="800" fill="#fff" font-family="Segoe UI,Arial,sans-serif">' + (ext || '?') + '</text>';
  }

  function showExt(ext, count) {
    const e = sanitizeExt(ext);
    visorExt.textContent = e ? '.' + e : '.?';
    visorCnt.textContent = count > 1 ? '×' + count : '';
    feedCard.innerHTML = cardSvg(e);
  }

  function setDocState(name, cold) {
    clearTimeout(stateTimer);
    STATES.forEach((s) => stage.classList.remove(s));
    if (name) stage.classList.add(name);
    if (cold) stage.classList.add('doc-cold');
    visorExt.style.fill = '';
  }

  function restoreFace() {
    if (isSleeping) return;
    if (eyeTimer) { clearTimeout(eyeTimer); eyeTimer = null; }
    eyesExpressive.style.display = 'none';
    eyesNormal.style.display = 'block';
    setMouth(false, false);
  }

  // Lepas pose angkat tangan dengan halus (tanpa lonjakan)
  function smoothRelease() {
    stage.classList.add('doc-smooth');
    const j = document.getElementById('jumpLayer');
    j.classList.add('doc-releasing');
    setTimeout(() => { stage.classList.remove('doc-smooth'); j.classList.remove('doc-releasing'); }, 450);
  }

  // dt.items hanya memberi tipe MIME; tipe kosong berarti jenis belum diketahui (mis. .docm)
  function dragInfo(dt) {
    if (!dt || !dt.items) return null;
    let ext = null;
    let count = 0;
    for (const it of dt.items) {
      if (it.kind !== 'file') continue;
      count++;
      if (it.type === '') { if (!ext) ext = '?'; continue; }
      const e = MIME_EXT[String(it.type).toLowerCase()];
      if (e && (!ext || ext === '?')) ext = e;
    }
    return ext ? { ext: ext === '?' ? '' : ext, count } : null;
  }

  // ---------- Menunggu (berkas diseret): tangan terangkat, mata ∩ ∩, mulut biasa ----------
  function startWaiting(info) {
    if (waiting || busy || isSleeping) return;
    waiting = true;
    clearFloatingProp();
    showExt(info.ext, info.count);
    showExpressiveEyes('happy', 60000);
    setDocState('doc-waiting');
  }

  function stopWaiting() {
    dragDepth = 0;
    if (!waiting) return;
    waiting = false;
    if (!busy) { smoothRelease(); setDocState(null); restoreFace(); }
  }

  // ---------- Makan: pegang berkas, masuk ke mulut (sekali, 2 detik); lalu ekstensi di visor ----------
  function startFeeding(ext, count) {
    if ((busy && !spitting) || isSleeping) return;
    clearTimeout(finishTimer);
    spitting = false;
    feeding = true;
    busy = true;
    eatDone = false;
    jobResult = undefined;
    jobOut = null;
    clearTimeout(spitTimer);
    const cold = !waiting;
    waiting = false;
    clearFloatingProp();
    showExt(ext, count);
    if (cold) showExpressiveEyes('happy', 60000);
    setDocState('doc-eating', cold);
    clearTimeout(failsafe);
    failsafe = setTimeout(() => finish(null), FAILSAFE_MS);
    clearTimeout(eatTimer);
    eatTimer = setTimeout(() => {
      eatDone = true;
      shownAt = Date.now();
      if (!busy) return;
      setDocState('doc-shown');
      if (working) stage.classList.add('doc-working');
      if (jobResult !== undefined) finishSoon(jobResult, MIN_SHOWN_MS);
    }, EAT_MS / DOC_SPEED);
  }

  // ---------- Bekerja: berkas sudah di dalam, cukup tampilkan jenisnya di visor ----------
  function startWorking(ext, count) {
    if (isSleeping || scanning) return;
    clearTimeout(finishTimer);
    working = true;
    feeding = false;
    jobResult = undefined;
    jobOut = null;
    clearTimeout(failsafe);
    failsafe = setTimeout(() => finish(null), WORK_FAILSAFE_MS);
    if (busy && !eatDone && !spitting) return; // Proses ditekan selagi masih mengunyah: selesaikan dulu gigitannya
    clearTimeout(spitTimer);
    clearTimeout(eatTimer);
    spitting = false;
    waiting = false;
    busy = true;
    eatDone = true;
    shownAt = Date.now();
    clearFloatingProp();
    restoreFace();
    showExt(ext, count);
    setDocState('doc-shown');
    stage.classList.add('doc-working');
  }

  // ok: true = berhasil, false = gagal, null = berhenti tanpa hasil
  function stopFeeding(ok) {
    if (!busy) return;
    jobResult = ok;
    if (!eatDone) return; // tunggu animasi makan selesai
    const wait = Math.max(0, MIN_SHOWN_MS - (Date.now() - shownAt));
    finishSoon(ok, wait);
  }

  // Satu penutup yang tertunda saja; dibatalkan bila sudah ada makan, kerja, atau pengembalian yang baru
  function finishSoon(ok, ms) {
    clearTimeout(finishTimer);
    finishTimer = setTimeout(() => finish(ok), ms);
  }

  function finish(ok) {
    if (!busy || spitting) return;
    busy = false;
    feeding = false;
    working = false;
    clearTimeout(failsafe);
    clearTimeout(eatTimer);
    if (ok === false) {
      rejectFlash(visorExt.textContent.replace('.', ''), true);
      return;
    }
    if (ok === true && jobOut) { spit(jobOut); jobOut = null; return; }
    smoothRelease();
    setDocState(null);
    restoreFace();
    if (ok === true) {
      squish();
      showExpressiveEyes('happy', 1500);
      showFloatingProp('😋✓', 1500);
    }
  }

  // ---------- Hasil keluar dari mulut (atau berkas asli yang dikembalikan) ----------
  function spit(out) {
    if (isSleeping) return;
    clearTimeout(finishTimer);
    clearTimeout(eatTimer);
    clearTimeout(failsafe);
    feeding = false;
    working = false;
    spitting = true;
    eatDone = true;
    const ext = sanitizeExt(out.ext) || 'PDF';
    const count = Math.max(1, Number(out.count) || 1);
    busy = true;
    waiting = false;
    clearFloatingProp();
    showExt(ext, count);
    // lebih dari satu berkas: kartu ditumpuk sedikit bergeser (paling banyak tiga terlihat)
    // berkas yang dikembalikan: satu kartu, atau tumpukan tiga bila berkasnya dua atau lebih
    const shown = out.back ? (count > 1 ? 3 : 1) : Math.min(count, 3);
    let stack = '';
    for (let i = shown - 1; i >= 0; i--) stack += '<g transform="translate(' + ((i - (shown - 1) / 2) * 7) + ' 0)">' + cardSvg(ext) + '</g>';
    feedCard.innerHTML = stack;
    showExpressiveEyes('happy', SPIT_MS);
    setDocState('doc-spit');
    const label = ext + (count > 1 ? ' \u00d7' + count : '');
    if (out.back) flashBadge(label + ' dikembalikan', 3, 'rgba(10, 100, 210, 0.94)');
    else flashBadge(label + ' siap', 3, 'rgba(22, 128, 74, 0.94)');
    clearTimeout(spitTimer);
    spitTimer = setTimeout(() => {
      busy = false;
      spitting = false;
      smoothRelease();
      setDocState(null);
      restoreFace();
      squish();
    }, SPIT_MS);
  }

  // ---------- SCAN ----------
  function scanPageNo(page) {
    if (isSleeping) return;
    if (!scanning) {
      scanning = true;
      spitting = false;
      busy = true;
      waiting = false;
      clearTimeout(spitTimer);
      clearTimeout(eatTimer);
      clearFloatingProp();
      restoreFace();
      setDocState('doc-scan');
    }
    clearTimeout(failsafe);
    failsafe = setTimeout(() => scanEnd(null), 16 * 60 * 1000); // sedikit di atas batas waktu feeder
    setAgyBadge('Memindai hal. ' + (Number(page) || 1));
  }

  function scanEnd(ok) {
    if (!scanning) return;
    scanning = false;
    busy = false;
    clearTimeout(failsafe);
    clearAgyBadge();
    setDocState(null);
    restoreFace();
    if (ok === true) { squish(); showExpressiveEyes('happy', 1200); }
    else if (ok === false) showExpressiveEyes('dizzy', 1500);
  }

  // ---------- Ditolak ----------
  function rejectFlash(ext, failed) {
    if (isSleeping) return;
    showExt(ext, 0);
    if (!failed) visorExt.textContent = '✕';
    setDocState('doc-reject');
    stage.classList.add('doc-shown');
    visorExt.style.fill = '#FF453A';
    stateTimer = setTimeout(() => {
      smoothRelease();
      setDocState(null);
      restoreFace();
      showExpressiveEyes('dizzy', 1500);
      showFloatingProp('📄❓', 1500);
    }, 1300);
  }

  // ---------- Seret dan lepas ke maskot ----------
  window.addEventListener('dragenter', (e) => {
    if (isSleeping || busy) return;
    const info = dragInfo(e.dataTransfer);
    if (!info) return;
    e.preventDefault();
    dragDepth++;
    startWaiting(info);
  });
  window.addEventListener('dragover', (e) => {
    if (isSleeping || busy) return;
    const info = dragInfo(e.dataTransfer);
    if (!info) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    startWaiting(info);
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) stopWaiting();
  });
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []).slice(0, MAX_FILES);
    dragDepth = 0;
    // jenis pertama yang dikenal menentukan; berkas jenis lain dilewati
    const exts = files.map((f) => sanitizeExt(String(f.name || '').split('.').pop()));
    const first = exts.find((x) => KIND_BY_EXT[x]);
    if (!first || isSleeping) {
      waiting = false;
      if (files.length && !isSleeping) rejectFlash(exts[0] || '', false);
      else { smoothRelease(); setDocState(null); restoreFace(); }
      return;
    }
    const kind = KIND_BY_EXT[first];
    const sameIdx = files.map((f, i) => i).filter((i) => KIND_BY_EXT[exts[i]] === kind);
    const paths = sameIdx.map((i) => api.getFilePathForFile(files[i])).filter(Boolean);
    if (!paths.length) { waiting = false; rejectFlash(first, false); return; }
    waiting = false;
    startFeeding(first, paths.length);
    try {
      const res = await api.mascotDropFiles(paths);
      if (!res || !res.accepted) stopFeeding(false);
    } catch {
      stopFeeding(false);
    }
  });

  // Sinyal dari proses utama (tab Dokumen mulai dan selesai bekerja)
  api.onMascotAction((p) => {
    if (!p) return;
    if (p.type === 'pdf_eat_start') startFeeding(p.ext || 'PDF', Number(p.count) || 1);
    else if (p.type === 'pdf_eat_end') { if (feeding) stopFeeding(p.ok !== false); } // tanda telat dari berkas yang sudah diproses atau dikembalikan diabaikan
    else if (p.type === 'doc_work_start') startWorking(p.ext || 'PDF', Number(p.count) || 1);
    else if (p.type === 'doc_work_end') { if (working) { jobOut = p.out || null; stopFeeding(p.ok !== false); } }
    else if (p.type === 'doc_return') { if (!working && !scanning) spit({ ext: p.ext, count: p.count, back: true }); }
    else if (p.type === 'scan_page') scanPageNo(p.page);
    else if (p.type === 'scan_end') scanEnd(Boolean(p.ok));
    else if (p.type === 'doc_out') {
      if (p.ok && p.out) spit(p.out);
      else if (!p.ok) rejectFlash('', false);
    }
  });
})();

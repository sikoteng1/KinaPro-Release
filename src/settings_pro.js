// Logika kartu Pengaturan Kina Pro: Jembatan AI (geser), Data & Cadangan, Diagnostik.
// Dimuat malas oleh lazy.js saat tab Pengaturan pertama kali dibuka.
(function () {
  const api = window.kacaAPI;
  const $ = (id) => document.getElementById(id);

  function setStatus(el, text, kind) {
    el.textContent = text;
    el.classList.remove('kp-ok', 'kp-err');
    if (kind) el.classList.add(kind === 'ok' ? 'kp-ok' : 'kp-err');
  }

  // Tombol dua langkah: klik pertama meminta konfirmasi, klik kedua menjalankan
  function confirmClick(btn, label, action) {
    let armed = false;
    let timer = null;
    const original = btn.textContent;
    btn.addEventListener('click', () => {
      if (!armed) {
        armed = true;
        btn.textContent = label;
        timer = setTimeout(() => { armed = false; btn.textContent = original; }, 3500);
        return;
      }
      clearTimeout(timer);
      armed = false;
      btn.textContent = original;
      action();
    });
  }

  // ---------- Jembatan AI ----------
  // Status berdasarkan sinyal yang benar-benar diterima, bukan sekadar "sudah disalin"
  let bridge = null;
  function ago(ts) {
    const m = Math.floor((Date.now() - ts) / 60000);
    if (m < 1) return 'baru saja';
    if (m < 60) return m + ' menit lalu';
    if (m < 1440) return Math.floor(m / 60) + ' jam lalu';
    return Math.floor(m / 1440) + ' hari lalu';
  }
  function renderBridge(s) {
    if (s) bridge = s;
    if (!bridge) return;
    const ts = Number(bridge.seen && bridge.seen.Claude) || 0;
    const fresh = Date.now() - ts < 7 * 86400000;
    if (!bridge.listening) setStatus($('kpClaudeState'), 'jembatan mati', 'err');
    else if (!ts) setStatus($('kpClaudeState'), 'belum ada sinyal', null);
    else setStatus($('kpClaudeState'), (fresh ? 'tersambung · ' : 'lama diam · ') + ago(ts), fresh ? 'ok' : null);
    const note = $('kpBridgeNote');
    note.textContent = !bridge.listening ? (bridge.error || 'Jembatan belum jalan') + '. Tutup program itu; Kina mencoba lagi tiap menit.'
      : Date.now() - (bridge.rejectedAt || 0) < 3600000 ? 'Ada program yang ditolak ' + ago(bridge.rejectedAt) + ' karena tokennya salah. Salin ulang pengaturannya.' : '';
    note.hidden = !note.textContent;
  }
  api.onAgyStatus(renderBridge);

  confirmClick($('kpRegenToken'), 'Yakin? Klik lagi', async () => {
    await api.regenAgyToken();
    setStatus($('kpClaudeNote'), 'Token berganti. Salin pengaturan hook lagi dan tempel ke settings.json.', null);
  });

  $('kpCopyClaude').addEventListener('click', async () => {
    const snippet = await api.getClaudeHookSnippet();
    await api.copyText(snippet);
    setStatus($('kpClaudeNote'), 'Tersalin. Tempel ke ~\\.claude\\settings.json (gabungkan dengan bagian "hooks" yang ada), lalu mulai sesi Claude Code baru.', 'ok');
  });

  // ---------- Data & Cadangan ----------
  const dataStatus = $('kpDataStatus');
  const kb = (n) => (n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1048576).toFixed(1) + ' MB');

  async function loadBackups() {
    const list = await api.listBackups();
    const sel = $('kpBackupSelect');
    sel.textContent = '';
    if (!list.length) {
      const o = document.createElement('option');
      o.value = '';
      o.textContent = 'Belum ada cadangan';
      sel.appendChild(o);
    }
    for (const b of list) {
      const o = document.createElement('option');
      o.value = b.id;
      o.textContent = `${b.label} · ${b.kind} · ${b.files.length} berkas`;
      sel.appendChild(o);
    }
    $('kpRestore').disabled = !list.length;
  }

  $('kpExport').addEventListener('click', async () => {
    const r = await api.exportData();
    if (r.canceled) return;
    if (r.error) return setStatus(dataStatus, 'Ekspor gagal: ' + r.error, 'err');
    const name = String(r.path).split(/[\\/]/).pop();
    setStatus(dataStatus, `Tersimpan: ${name} (${kb(r.bytes)}, ${r.files} berkas)`, 'ok');
  });
  $('kpImport').addEventListener('click', async () => {
    const r = await api.importData();
    if (r.canceled) return;
    if (r.error) return setStatus(dataStatus, 'Impor ditolak: ' + r.error + '. Data tidak diubah.', 'err');
    setStatus(dataStatus, 'Data diimpor. Kina Pro restart...', 'ok');
  });
  $('kpRestore').addEventListener('click', async () => {
    const id = $('kpBackupSelect').value;
    if (!id) return;
    const r = await api.restoreBackup(id);
    if (r.canceled) return;
    if (r.error) return setStatus(dataStatus, 'Pemulihan gagal: ' + r.error, 'err');
    setStatus(dataStatus, 'Data dipulihkan. Kina Pro restart...', 'ok');
  });

  // ---------- Diagnostik ----------
  async function loadMetrics() {
    const m = await api.getMetrics();
    $('kpMem').textContent = `${m.totalPrivateMB} MB · ${m.processes.length} proses`;
    const cpu = m.processes.reduce((a, p) => a + p.cpu, 0);
    $('kpCpu').textContent = cpu.toFixed(1) + '%';
  }
  const logView = $('kpLogView');
  const logActions = $('kpLogActions');
  async function loadLog() {
    logView.textContent = (await api.getLog()) || '(log kosong)';
    logView.scrollTop = logView.scrollHeight;
  }
  $('kpDiagRefresh').addEventListener('click', async () => {
    await loadMetrics();
    if (!logView.hidden) await loadLog();
  });
  $('kpLogToggle').addEventListener('click', async () => {
    const show = logView.hidden;
    logView.hidden = !show;
    logActions.hidden = !show;
    $('kpLogToggle').textContent = show ? 'Sembunyikan log' : 'Lihat log';
    if (show) await loadLog();
  });
  $('kpLogCopy').addEventListener('click', async () => {
    await api.copyText(logView.textContent || '');
    $('kpLogCopy').textContent = 'Tersalin';
    setTimeout(() => { $('kpLogCopy').textContent = 'Salin log'; }, 1500);
  });
  $('kpLogFolder').addEventListener('click', () => api.openLogs());

  // ---------- Peringatan ----------
  const AL_CHECKS = { alTask: 'al.task', alDisk: 'al.disk', alRam: 'al.ram', alHealth: 'al.health', alMascot: 'al.mascot', alWin: 'al.win', alWinTask: 'al.winTask' };
  const AL_NUMS = {
    alDiskPct: ['al.diskPct', 2, 50], alRamPct: ['al.ramPct', 50, 99], alRamMin: ['al.ramMin', 1, 60],
    alDiskCrit: ['al.diskCrit', 1, 30], alRamCrit: ['al.ramCrit', 60, 100], alWinGapMin: ['al.winGapMin', 5, 1440],
    alWinMaxDay: ['al.winMaxDay', 1, 50], alDiskGapH: ['al.diskGapH', 1, 168], alRamGapMin: ['al.ramGapMin', 5, 720],
    alCheckMin: ['al.checkMin', 1, 30]
  };
  const AL_DEFAULT_OFF = new Set(['alWin']);
  function renderAlerts() {
    for (const [id, key] of Object.entries(AL_CHECKS)) {
      const v = prefs[key];
      $(id).checked = v === undefined || v === null ? !AL_DEFAULT_OFF.has(id) : Boolean(v);
    }
    for (const [id, [key]] of Object.entries(AL_NUMS)) {
      if (document.activeElement !== $(id) && prefs[key] !== undefined) $(id).value = prefs[key];
    }
  }
  for (const [id, key] of Object.entries(AL_CHECKS)) {
    $(id).addEventListener('change', async (e) => { prefs = await api.setPref(key, e.target.checked); });
  }
  for (const [id, [key, min, max]] of Object.entries(AL_NUMS)) {
    $(id).addEventListener('change', async (e) => {
      const v = Math.min(max, Math.max(min, Math.round(Number(e.target.value)) || min));
      e.target.value = v;
      prefs = await api.setPref(key, v);
    });
  }

  // ---------- Cuaca: cari kota, simpan lokasi, GPS ----------
  const wxNote = $('wxSetNote');
  const WX_NOTE_DEFAULT = 'Cuaca dari Open-Meteo, diperbarui tiap 30 menit.';
  function renderWx() {
    const loc = prefs['wx.loc'];
    $('wxCurName').textContent = prefs['wx.gps'] ? 'Lokasi saya (GPS)' : (loc && loc.name ? loc.name : (prefs['wx.city'] || 'Jakarta'));
    $('wxGpsToggle').checked = Boolean(prefs['wx.gps']);
    const saved = Array.isArray(prefs['wx.saved']) ? prefs['wx.saved'] : [];
    const box = $('wxSaved');
    box.textContent = '';
    $('wxSavedWrap').hidden = !saved.length;
    saved.forEach((p, i) => {
      const chip = document.createElement('span');
      chip.className = 'wx-chip' + (!prefs['wx.gps'] && loc && loc.lat === p.lat && loc.lon === p.lon ? ' on' : '');
      const pick = document.createElement('button');
      pick.className = 'wx-pick';
      pick.textContent = p.name;
      pick.addEventListener('click', () => chooseWx(p));
      const del = document.createElement('button');
      del.textContent = '×';
      del.title = 'Hapus lokasi';
      del.addEventListener('click', async () => {
        const list = saved.filter((_, k) => k !== i);
        prefs = await api.setPref('wx.saved', list);
        renderWx();
      });
      chip.append(pick, del);
      box.appendChild(chip);
    });
  }
  async function chooseWx(place) {
    const p = { name: place.name, lat: place.lat, lon: place.lon };
    const saved = (Array.isArray(prefs['wx.saved']) ? prefs['wx.saved'] : []).filter((s) => !(s.lat === p.lat && s.lon === p.lon));
    saved.unshift(p);
    await api.setPref('wx.saved', saved.slice(0, 6));
    await api.setPref('wx.gps', false);
    prefs = await api.setPref('wx.loc', p);
    $('wxResults').textContent = '';
    $('wxSearchInput').value = '';
    setStatus(wxNote, 'Lokasi: ' + p.name, 'ok');
    renderWx();
    refreshWeather(true);
  }
  let searchTimer = null;
  let searchSeq = 0;
  $('wxSearchInput').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    const q = e.target.value.trim();
    const out = $('wxResults');
    if (q.length < 2) { out.textContent = ''; return; }
    searchTimer = setTimeout(async () => {
      const seq = ++searchSeq;
      let data = null;
      try {
        const raw = await api.fetchText('https://geocoding-api.open-meteo.com/v1/search?name=' + encodeURIComponent(q) + '&count=6&language=id&format=json');
        data = raw ? JSON.parse(raw) : null;
      } catch { data = null; }
      if (seq !== searchSeq) return;
      out.textContent = '';
      if (data === null) return setStatus(wxNote, 'Tidak bisa mencari. Periksa koneksi internet.', 'err');
      const results = (data.results || []).filter((r) => Number.isFinite(r.latitude) && Number.isFinite(r.longitude));
      if (!results.length) return setStatus(wxNote, 'Kota tidak ditemukan. Coba ejaan lain.', 'err');
      setStatus(wxNote, WX_NOTE_DEFAULT, null);
      for (const r of results) {
        const b = document.createElement('button');
        b.className = 'wx-res';
        b.textContent = r.name;
        const sub = document.createElement('small');
        sub.textContent = [r.admin1, r.country].filter(Boolean).join(', ');
        b.appendChild(sub);
        b.addEventListener('click', () => chooseWx({ name: r.name, lat: r.latitude, lon: r.longitude }));
        out.appendChild(b);
      }
    }, 350);
  });
  async function useGps() {
    setStatus(wxNote, 'Mencari lokasi… (bisa sampai 10 detik)', null);
    const g = await api.geoLocate();
    if (g && g.ok) {
      await api.setPref('wx.gps', true);
      prefs = await api.getPrefs();
      setStatus(wxNote, 'Lokasi ditemukan (akurasi sekitar ' + (g.acc || '?') + ' m).', 'ok');
      renderWx();
      refreshWeather(true);
      return true;
    }
    await api.setPref('wx.gps', false);
    prefs = await api.getPrefs();
    renderWx();
    const denied = g && /denied/i.test(String(g.reason));
    setStatus(wxNote, denied
      ? 'Izin lokasi Windows ditolak. Nyalakan di Pengaturan Windows, Privasi, Lokasi.'
      : 'Lokasi tidak ditemukan. PC ini mungkin tanpa GPS atau Wi-Fi yang bisa dibaca. Pilih kota saja.', 'err');
    return false;
  }
  $('wxUseGpsBtn').addEventListener('click', useGps);
  $('wxGpsToggle').addEventListener('change', async (e) => {
    if (e.target.checked) { if (!(await useGps())) e.target.checked = false; return; }
    prefs = await api.setPref('wx.gps', false);
    setStatus(wxNote, WX_NOTE_DEFAULT, null);
    renderWx();
    refreshWeather(true);
  });

  // ---------- Privasi ----------
  $('privPolicyBtn').addEventListener('click', () => api.privacyPolicy());
  $('privCodeBtn').addEventListener('click', () => api.privacyCode());

  window.KinaSettingsPro = {
    refresh() {
      renderAlerts();
      renderWx();
      api.agyStatus().then(renderBridge).catch(() => {});
      loadBackups().catch(() => {});
      loadMetrics().catch(() => {});
    }
  };
})();

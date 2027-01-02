'use strict';
// Kecepatan jaringan saat ini (hanya selama panel terbuka) dan
// speed test Fast.com (Netflix) yang ditampilkan di dalam panel.
const os = require('os');
const { execFile } = require('child_process');
const { WebContentsView, app } = require('electron');

const SPEED_URL = 'https://fast.com/';

const run = (cmd, args) => new Promise((resolve) => {
  execFile(cmd, args, { windowsHide: true, timeout: 5000 }, (err, out) => resolve(err ? '' : String(out)));
});

function parseWlan(text) {
  const ssid = String(text).match(/^\s*SSID\s*:\s*(.+?)\s*$/m);
  const signal = String(text).match(/:\s*(\d{1,3})%/);
  return { ssid: ssid ? ssid[1] : '', signal: signal ? Number(signal[1]) : null };
}
const online = () => Object.values(os.networkInterfaces()).some((list) =>
  (list || []).some((a) => !a.internal && a.family === 'IPv4' && !a.address.startsWith('169.254.')));

function createNetUi({ ipcMain, getHub, sendToHub, setSpeedOpen, askCounters, log }) {
  let timer = null;
  let prev = null;
  let wlan = { ssid: '', signal: null };
  let ticks = 0;

  // Penghitung byte diminta dari jembatan PowerShell yang sudah berjalan (64-bit, per adaptor yang punya gateway).
  // "netstat -e" tidak dipakai: penghitungnya 32-bit dan di PC dengan banyak filter jaringan angkanya berlipat.
  async function tick() {
    askCounters();
    if (ticks++ % 8 === 0) wlan = parseWlan(await run('netsh', ['wlan', 'show', 'interfaces']));
  }
  function counters(now) {
    if (!timer || !now || !Number.isFinite(now.rx) || !Number.isFinite(now.tx)) return;
    const at = Date.now();
    let down = 0, up = 0;
    if (prev) {
      const sec = Math.max(0.5, (at - prev.at) / 1000);
      down = Math.max(0, now.rx - prev.rx) / sec;
      up = Math.max(0, now.tx - prev.tx) / sec;
    }
    prev = { rx: now.rx, tx: now.tx, at };
    sendToHub('net:stat', { online: online(), down, up, ssid: wlan.ssid, signal: wlan.signal });
  }
  function watch(on) {
    if (!on) { clearInterval(timer); timer = null; prev = null; return; }
    if (timer) return;
    ticks = 0;
    timer = setInterval(tick, 1500);
    tick();
  }

  // ---------- Speed test di dalam panel ----------
  let view = null;
  let placed = false; // kartu sudah selesai membesar
  let ready = false;  // halaman sudah punya isi
  // Sebelum dua-duanya terpenuhi halaman disembunyikan, supaya tulisan "Memuat" di panel tetap kelihatan
  const reveal = () => { if (view) view.setVisible(placed && ready); };
  const bounds = (r) => ({ x: Math.round(r.x), y: Math.round(r.y), width: Math.max(1, Math.round(r.width)), height: Math.max(1, Math.round(r.height)) });

  // Angka yang sudah final di Fast.com ditandai kelas "succeeded"; diambil untuk kotak info di panel
  let resultTimer = null;
  const READ_RESULT = `(() => { const g = (v, u) => { const e = document.getElementById(v), n = document.getElementById(u);
    return e && n && e.classList.contains('succeeded') ? e.textContent.trim() + ' ' + n.textContent.trim() : ''; };
    return { down: g('speed-value', 'speed-units'), up: g('upload-value', 'upload-units') }; })()`;
  function watchResult(wc) {
    let sent = '';
    resultTimer = setInterval(async () => {
      try {
        const r = await wc.executeJavaScript(READ_RESULT);
        const ok = /^[0-9.,]+ [KMG]bps$/;
        if (!ok.test(r.down)) return;
        if (!ok.test(r.up)) r.up = '';
        const key = r.down + '|' + r.up;
        if (key !== sent) { sent = key; sendToHub('speed:result', r); }
      } catch { /* halaman belum siap atau sudah ditutup */ }
    }, 1000);
  }

  function closeSpeed() {
    clearInterval(resultTimer);
    setSpeedOpen(false);
    if (!view) return;
    const v = view;
    view = null;
    const hub = getHub();
    try { if (hub && !hub.isDestroyed()) hub.contentView.removeChildView(v); } catch { /* jendela sudah hilang */ }
    try { v.webContents.close(); } catch { /* sudah tertutup */ }
  }
  function openSpeed(rect) {
    const hub = getHub();
    if (!hub || hub.isDestroyed()) return false;
    closeSpeed();
    setSpeedOpen(true);
    // Batas memori 48 MB milik halaman Kina terlalu kecil untuk Fast.com (crash saat tes berjalan). Saklarnya dibaca saat
    // proses halaman dibuat, jadi dilonggarkan sebentar untuk halaman ini lalu dikembalikan.
    const flags = app.commandLine.getSwitchValue('js-flags');
    app.commandLine.appendSwitch('js-flags', flags.replace(/--max-old-space-size=\d+/, '--max-old-space-size=512'));
    view = new WebContentsView({ webPreferences: { partition: 'persist:speedtest', sandbox: true, contextIsolation: true, nodeIntegration: false } });
    const wc = view.webContents;
    // Chrome biasa: selebar panel Fast.com sudah memakai tata letak HP, tanpa ajakan pasang aplikasi Android
    wc.setUserAgent(wc.getUserAgent().replace(/ (KinaPro|kina-pet-pro|Electron)\/[^ ]+/gi, '').replace(/ Kina Pro\/[^ ]+/g, ''));
    wc.setAudioMuted(true);
    wc.session.setPermissionRequestHandler((_wc, _perm, done) => done(false));
    wc.session.removeAllListeners('will-download');
    wc.session.on('will-download', (e) => e.preventDefault());
    view.setBackgroundColor('#ffffff');
    placed = false;
    ready = false;
    view.setVisible(false);
    hub.contentView.addChildView(view);
    view.setBounds(bounds(rect));
    const restore = () => app.commandLine.appendSwitch('js-flags', flags);
    wc.once('dom-ready', restore);
    wc.once('destroyed', restore);
    wc.on('did-fail-load', (_e, code, desc, _url, isMain) => {
      if (!isMain || code === -3) return;
      log('Speed test tidak termuat: ' + desc);
      sendToHub('speed:failed');
      closeSpeed();
    });
    wc.on('render-process-gone', (_e, d) => {
      log('Speed test berhenti: ' + d.reason);
      sendToHub('speed:failed');
      closeSpeed();
    });
    wc.on('dom-ready', () => {
      wc.insertCSS('::-webkit-scrollbar { display: none; }').catch(() => {});
      // upload dan ping ada di balik "Show more info": langsung dibuka
      wc.executeJavaScript("(() => { let n = 0; const t = setInterval(() => { const a = document.getElementById('show-more-details-link'); if (a && a.offsetParent) { a.click(); clearInterval(t); } if (++n > 240) clearInterval(t); }, 500); })()").catch(() => {});
      ready = true;
      reveal();
    });
    watchResult(wc);
    wc.loadURL(SPEED_URL).catch(() => { /* ditangani did-fail-load */ });
    return true;
  }

  ipcMain.on('net:watch', (_e, on) => watch(Boolean(on)));
  ipcMain.handle('speed:open', (_e, rect) => openSpeed(rect));
  ipcMain.on('speed:bounds', (_e, rect) => {
    if (!view || !rect) return;
    view.setBounds(bounds(rect));
    placed = true;
    reveal();
  });
  ipcMain.on('speed:close', closeSpeed);

  return { closeSpeed, counters, stop() { watch(false); closeSpeed(); } };
}

module.exports = { createNetUi, parseWlan };

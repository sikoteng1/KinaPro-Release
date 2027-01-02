const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  globalShortcut,
  ipcMain,
  screen,
  clipboard,
  nativeImage,
  shell,
  dialog,
  Notification,
  session,
  utilityProcess,
  powerMonitor,
  safeStorage,
  net
} = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const https = require('https');
const http = require('http');
const { spawn, execFileSync } = require('child_process');
const { createStorage, localDay } = require('./storage');
const { isStorageFile, isShelfFile, fetchUrlText } = require('./guards');
const { createDataOps } = require('./dataops');
const { createSync } = require('./sync');
const { createNetUi } = require('./netui_main');
const { createPaste } = require('./paste_main');
const { createKode } = require('./kode_main');
const { createHello } = require('./hello');
const crypto = require('crypto');
const updater = require('./updater');

// Nama pengirim di notifikasi Windows. Identitasnya didaftarkan installer; bila belum terdaftar, identitas bawaan
// Electron tetap dipakai, karena Windows membuang notifikasi dari identitas yang tidak dikenalnya.
const NOTIFY_ID = 'KinaPro';
try {
  execFileSync('reg.exe', ['query', 'HKCU\\Software\\Classes\\AppUserModelId\\' + NOTIFY_ID, '/v', 'DisplayName'], { stdio: 'ignore', windowsHide: true, timeout: 3000 });
  app.setAppUserModelId(NOTIFY_ID);
} catch { /* belum terdaftar */ }

// Cek versi saja: tidak mengunduh atau menimpa kode apa pun
const RELEASES_PAGE = 'https://github.com/sikoteng1/KinaPro-Release/releases';
// Status HTTP dibaca langsung supaya "belum ada rilis publik" dibedakan dari "tidak ada koneksi"
function githubLatestRelease() {
  return new Promise((resolve) => {
    const req = require('https').get('https://api.github.com/repos/sikoteng1/KinaPro-Release/releases/latest', {
      timeout: 8000,
      headers: { 'User-Agent': 'KinaPro-update-check', Accept: 'application/vnd.github+json' }
    }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (c) => { size += c.length; if (size > 512 * 1024) req.destroy(); else chunks.push(c); });
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', () => resolve({ status: 0 }));
    });
    req.on('error', () => resolve({ status: 0 }));
    req.on('timeout', () => { req.destroy(); resolve({ status: 0 }); });
  });
}
// ---------- Update dari dalam app (diperiksa tanda tangannya, lihat updater.js) ----------
// status: idle | checking | latest | available | downloading | ready | installing | error
let upd = { status: 'idle', current: '', latest: '', progress: 0, message: '', canInstall: false };
let updAssets = null;
let updFile = null;
let updManifest = null;
// pasang otomatis hanya untuk app terpasang dan bila kunci publik sudah ditanam
const updCanInstall = () => Boolean(require('./update_key')) && path.basename(process.execPath).toLowerCase() === 'kinapro.exe';

function setUpd(patch) {
  const prev = upd;
  upd = { ...upd, ...patch, canInstall: updCanInstall() };
  sendToHub('update:state', upd);
  updToMascot(prev, upd);
  if (upd.status !== prev.status && (upd.status === 'available' || upd.status === 'latest')) {
    saveUpdDaily({ checked: updToday(), latest: upd.status === 'available' ? upd.latest : '' });
    syncUpdHold();
  }
  return upd;
}

// ---------- Cek update sekali per ganti hari (tombol di atas tanggal dan kardus di maskot) ----------
const updDailyFile = () => path.join(DATA_DIR, 'update-daily.json');
let updDaily = null; // { checked, shown, latest, seen }
function getUpdDaily() {
  if (!updDaily) { try { updDaily = JSON.parse(fs.readFileSync(updDailyFile(), 'utf8')) || {}; } catch { updDaily = {}; } }
  return updDaily;
}
function saveUpdDaily(patch) {
  updDaily = { ...getUpdDaily(), ...patch };
  try { fs.writeFileSync(updDailyFile(), JSON.stringify(updDaily)); } catch {}
}
const updToday = () => { const d = new Date(); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); };
function pendingUpdate() {
  const v = getUpdDaily().latest;
  return v && updater.isNewer(v, require('./version.json').version) ? v : '';
}
let updDailyRun = null;
function dailyUpdateCheck() {
  if (prefs['upd.auto'] === false || isQuitting) return Promise.resolve(upd);
  // setelah aplikasi dibuka ulang, versi tertunda dicek lagi supaya berkas unduhannya diketahui
  const lost = upd.status === 'idle' && Boolean(pendingUpdate());
  if (getUpdDaily().checked === updToday() && !lost) return Promise.resolve(upd);
  if (!updDailyRun) updDailyRun = checkUpdate().finally(() => { updDailyRun = null; });
  return updDailyRun;
}
const updHold = () => {
  const v = prefs['upd.auto'] === false ? '' : pendingUpdate();
  return { on: Boolean(v) && getUpdDaily().seen !== v, version: v };
};
function syncUpdHold() { sendToMascot('mascot:update', { phase: 'hold', ...updHold() }); }

ipcMain.handle('update:hold', () => updHold());
ipcMain.handle('update:peek', () => {
  if (prefs['upd.auto'] === false) return { mode: 'off' };
  if (getUpdDaily().shown !== updToday()) { saveUpdDaily({ shown: updToday() }); return { mode: 'play' }; }
  const v = pendingUpdate();
  return v ? { mode: 'pending', version: v, canInstall: updCanInstall() } : { mode: 'none' };
});
ipcMain.handle('update:peek-result', async () => {
  const s = await dailyUpdateCheck().catch(() => null);
  const v = pendingUpdate();
  if (v && s && s.status !== 'latest') return { result: 'available', version: v, canInstall: updCanInstall() };
  if (s && s.status !== 'error' && s.status !== 'checking' && getUpdDaily().checked === updToday()) return { result: 'latest' };
  return { result: 'error' };
});
ipcMain.on('update:seen', (_e, v) => { if (typeof v === 'string') { saveUpdDaily({ seen: v }); syncUpdHold(); } });

// Maskot ikut menampilkan unduhan: cincin terisi, lalu rayakan atau tampilkan gagal
function updToMascot(prev, s) {
  if (s.status === 'downloading') {
    // pembaruan kecepatan tiap detik tidak perlu diteruskan ke maskot
    if (prev.status === 'downloading' && prev.progress === s.progress) return;
    sendToMascot('mascot:update', { phase: s.progress >= 100 ? 'verify' : 'download', progress: s.progress });
  } else if (s.status !== prev.status) {
    if (s.status === 'ready') sendToMascot('mascot:update', { phase: 'ready', version: s.latest });
    else if (s.status === 'available' && s.canInstall && prev.status !== 'error') sendToMascot('mascot:update', { phase: 'available', version: s.latest });
    else if (s.status === 'error' && (prev.status === 'downloading' || prev.status === 'installing')) sendToMascot('mascot:update', { phase: 'error' });
  }
}

// Penanda update: ditulis sebelum installer jalan, dibaca saat Kina Pro dibuka lagi
const updMarkerFile = () => path.join(DATA_DIR, 'update-pending.json'); // DATA_DIR baru didefinisikan di bawah
function readUpdateMarker() {
  const current = require('./version.json').version;
  let m = null;
  try { m = JSON.parse(fs.readFileSync(updMarkerFile(), 'utf8')); } catch {}
  try { fs.unlinkSync(updMarkerFile()); } catch {}
  if (m && typeof m.to === 'string') {
    if (!updater.isNewer(m.to, current)) { log(`Update ke ${current} berhasil dipasang`); return { ok: true, version: current }; }
    if (Date.now() - Number(m.at || 0) < 30 * 60 * 1000) {
      log(`Update ke ${m.to} gagal dipasang, masih ${current}`);
      upd = { ...upd, status: 'error', current, message: `Update ke v${m.to} gagal dipasang. Coba lagi atau pasang lewat halaman rilis.` };
      return { ok: false, version: m.to };
    }
    return null;
  }
  // installer baru membuka app dengan --updated (juga untuk update dari versi lama yang belum menulis penanda)
  if (process.argv.includes('--updated')) return { ok: true, version: current };
  return null;
}
let updStartup = null;

async function checkUpdate() {
  if (upd.status === 'downloading' || upd.status === 'checking') return upd;
  const current = require('./version.json').version;
  if (upd.status === 'ready') return upd;
  setUpd({ status: 'checking', current, message: '' });
  const r = await githubLatestRelease();
  if (r.status !== 200) {
    const message = r.status === 0 ? 'Gagal cek: periksa koneksi internet.' : r.status === 404 ? 'Belum ada rilis publik.' : 'Gagal cek: GitHub menjawab ' + r.status + '.';
    return setUpd({ status: 'error', message });
  }
  try {
    const rel = JSON.parse(r.body);
    const latest = String(rel.tag_name || '').replace(/^v/i, '');
    if (!/^\d+\.\d+\.\d+$/.test(latest)) return setUpd({ status: 'error', message: 'Versi rilis tidak terbaca.' });
    if (!updater.isNewer(latest, current)) return setUpd({ status: 'latest', latest });
    const url = (name) => { const x = (rel.assets || []).find((y) => y && y.name === name); return x ? String(x.browser_download_url) : ''; };
    updAssets = { exe: url('KinaPro-Setup.exe'), manifest: url('KinaPro-update.json') };
    return setUpd({ status: 'available', latest, progress: 0 });
  } catch {
    return setUpd({ status: 'error', message: 'Jawaban GitHub tidak terbaca.' });
  }
}

ipcMain.handle('app:check-update', () => checkUpdate());
ipcMain.handle('update:state', () => setUpd({ current: require('./version.json').version }));

ipcMain.handle('update:download', async () => {
  if (upd.status !== 'available' && !(upd.status === 'error' && updAssets)) return upd;
  if (!updCanInstall()) return upd;
  setUpd({ status: 'downloading', progress: 0, message: '', got: 0, total: 0, speed: 0, slow: false });
  // kecepatan dihitung dari 10 detik terakhir, tetap diperbarui walau data berhenti
  let got = 0, total = 0;
  const samples = [{ t: Date.now(), got: 0 }];
  const meter = setInterval(() => {
    const now = Date.now();
    samples.push({ t: now, got });
    while (samples.length > 2 && now - samples[0].t > 10000) samples.shift();
    const span = (now - samples[0].t) / 1000;
    const speed = (got - samples[0].got) / span;
    setUpd({ got, total, speed, slow: span >= 8 && speed < 100 * 1024 });
  }, 1000);
  try {
    const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'kinapro-update-'));
    const dest = path.join(dir, 'KinaPro-Setup.exe');
    let shown = -1;
    updManifest = await updater.downloadUpdate({
      assets: updAssets, version: upd.latest, publicPem: require('./update_key'), dest,
      onProgress: (p, size, all) => { got = size; total = all; if (p !== shown) { shown = p; setUpd({ progress: p, got, total }); } }
    });
    updFile = dest;
    log(`Update ${upd.latest} diunduh dan lolos pemeriksaan tanda tangan`);
    return setUpd({ status: 'ready' });
  } catch (err) {
    log(`Update gagal: ${err.message}`);
    return setUpd({ status: 'error', message: err.message });
  } finally {
    clearInterval(meter);
  }
});

// Installer sisa update lama (~75 MB per folder) di Temp. Hanya isi yang dibuat Kina Pro sendiri.
function listOldUpdates(tmp) {
  try {
    return fs.readdirSync(tmp, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^kinapro-update-[A-Za-z0-9]{6}$/.test(d.name))
      .map((d) => path.join(tmp, d.name));
  } catch { return []; }
}
function removeOldUpdates(dirs) {
  let n = 0;
  for (const dir of dirs) {
    try { fs.rmSync(path.join(dir, 'KinaPro-Setup.exe'), { force: true }); fs.rmdirSync(dir); n++; } catch { /* masih dipakai: coba lagi lain kali */ }
  }
  return n;
}

ipcMain.handle('update:install', () => {
  if (upd.status !== 'ready' || !updFile || !updCanInstall()) return upd;
  try {
    // periksa sekali lagi tepat sebelum dijalankan
    if (updater.sha256File(updFile) !== updManifest.sha256) throw new Error('Berkas update berubah setelah diunduh, dibatalkan');
  } catch (err) {
    updFile = null;
    return setUpd({ status: 'error', message: err.message });
  }
  const current = require('./version.json').version;
  try { fs.writeFileSync(updMarkerFile(), JSON.stringify({ from: current, to: upd.latest, at: Date.now() })); } catch {}
  setUpd({ status: 'installing' });
  // Kina berkemas dulu ke kardus, baru installer dijalankan (installer langsung menutup Kina Pro)
  if (mascotWindow && !mascotWindow.isDestroyed()) {
    try { mascotWindow.webContents.setBackgroundThrottling(false); } catch {}
    if (!mascotWindow.isVisible()) mascotWindow.showInactive();
    enforceMascotTopmost();
  }
  sendToMascot('mascot:update', { phase: 'install', version: upd.latest });
  const failed = (msg) => {
    try { fs.unlinkSync(updMarkerFile()); } catch {}
    sendToMascot('mascot:update', { phase: 'unpack', ok: false });
    upd = { ...upd, status: 'error', message: msg };
    sendToHub('update:state', upd);
  };
  setTimeout(() => {
    let child;
    try {
      // /SILENT: jendela kecil progres pemasangan tetap terlihat selama Kina Pro tertutup
      child = spawn(updFile, ['/SILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/KINAUPDATE=1', '/MERGETASKS=!startup,!desktopicon'], { detached: true, stdio: 'ignore' });
    } catch (err) {
      log(`Installer gagal dijalankan: ${err.message}`);
      return failed('Installer gagal dijalankan. Pasang lewat halaman rilis.');
    }
    child.on('error', (err) => { log(`Installer gagal dijalankan: ${err.message}`); failed('Installer diblokir Windows. Pasang lewat halaman rilis.'); });
    child.unref();
    child.once('spawn', () => { isQuitting = true; setTimeout(() => app.quit(), 150); });
  }, 1950);
  return upd;
});

function startUpdateChecks() {
  // tiap 30 menit hanya membandingkan tanggal; jaringan baru dipakai bila harinya sudah ganti
  const tick = () => { dailyUpdateCheck().then(syncUpdHold).catch(() => {}); };
  setTimeout(tick, 30000);
  setInterval(tick, 30 * 60 * 1000);
  powerMonitor.on('resume', () => setTimeout(tick, 20000));
  powerMonitor.on('unlock-screen', () => setTimeout(tick, 5000));
}
ipcMain.handle('app:open-releases', () => shell.openExternal(RELEASES_PAGE));

// Halaman lokal tidak boleh berpindah alamat atau membuka window baru
app.on('web-contents-created', (_e, contents) => {
  contents.on('will-navigate', (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
});

// ------------------------------------------------------------
//  Optimasi RAM & Performa Chromium
// ------------------------------------------------------------
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=48 --expose-gc');
app.commandLine.appendSwitch('renderer-process-limit', '2');
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-gpu-program-cache');
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');
app.commandLine.appendSwitch('disable-features', 'SpareRendererForSitePerProcess,TranslateUI,CalculateNativeWinOcclusion,BackForwardCache,MediaRouter');

// ------------------------------------------------------------
//  Path Shortcut YouTube Music Desktop App Lokal (NovusTheory)
// ------------------------------------------------------------
const YTM_SHORTCUT_PATH = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'NovusTheory', 'YouTube Music Desktop App.lnk');

// ------------------------------------------------------------
//  Direktori Penyimpanan Lokal (Di dalam KinaProData)
// ------------------------------------------------------------
const APP_ROOT = path.resolve(__dirname, '..');
const ICON_PATH = path.join(__dirname, 'kina_neko.ico');

function findInstallRoot() {
  if (process.env.KINAPRO_HOME && fs.existsSync(process.env.KINAPRO_HOME)) {
    return process.env.KINAPRO_HOME;
  }
  let cur = APP_ROOT;
  let found = null;
  for (let i = 0; i < 6; i++) {
    if (fs.existsSync(path.join(cur, 'KinaPro.exe'))) {
      found = cur;
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return found || APP_ROOT;
}

const INSTALL_ROOT = findInstallRoot();
// Data user ada di %APPDATA%\KinaProData agar tidak ikut terhapus saat uninstall
const DATA_DIR = process.env.KINAPRO_DATA || path.join(app.getPath('appData'), 'KinaProData');
const LEGACY_DATA_DIR = path.join(INSTALL_ROOT, 'KinaProData');
const SHELF_DIR = path.join(DATA_DIR, 'Shelf');
const MASCOT_DIR = path.join(DATA_DIR, 'CustomMascot');

const { loadJSON, saveJSON, migrateFrom, log } = createStorage(DATA_DIR);
const { createMonitor } = require('./monitor');
const migrated = migrateFrom(LEGACY_DATA_DIR);
const dataOps = createDataOps({ dataDir: DATA_DIR, log, appVersion: app.getVersion() });

// Token untuk server /agy lokal: disimpan di berkas sendiri, tidak ikut prefs (prefs dikirim ke semua jendela)
const AGY_TOKEN_FILE = path.join(DATA_DIR, 'agy-token.txt');
let agyToken = '';
function regenerateAgyToken() {
  agyToken = crypto.randomBytes(24).toString('hex');
  try {
    fs.writeFileSync(AGY_TOKEN_FILE, agyToken, { encoding: 'utf8', mode: 0o600 });
  } catch (err) {
    log(`Gagal simpan token agy: ${err.message}`);
  }
  return agyToken;
}
function loadAgyToken() {
  try {
    const t = fs.readFileSync(AGY_TOKEN_FILE, 'utf8').trim();
    if (/^[a-f0-9]{48}$/.test(t)) {
      agyToken = t;
      return t;
    }
  } catch {}
  return regenerateAgyToken();
}
function agyTokenMatches(given) {
  if (typeof given !== 'string' || given.length !== agyToken.length || !agyToken) return false;
  return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(agyToken));
}
loadAgyToken();
for (const d of [SHELF_DIR, MASCOT_DIR]) {
  try {
    fs.mkdirSync(d, { recursive: true });
  } catch (err) {
    log(`Gagal membuat folder ${d}: ${err.message}`);
  }
}

process.on('uncaughtExceptionMonitor', (err) => log(`Crash: ${err.stack || err}`));
process.on('unhandledRejection', (err) => log(`Promise gagal: ${(err && err.stack) || err}`));
app.on('render-process-gone', (_e, contents, details) => {
  log(`Renderer mati: ${details.reason} (${contents.getURL()})`);
});

// ------------------------------------------------------------
//  Preferences & State Utama (Tab pertama = 'control', karakter = 'kina')
// ------------------------------------------------------------
const defaultPrefs = {
  'hub.page': 'control',
  'hub.pinned': false,
  'hub.quickSliders': true,
  'anim.genie': true,
  'genie.idleSec': 60,
  'mascot.visible': true,
  'mascot.scale': 1.0,
  'mascot.animSpeed': 0.85,
  'mascot.mode': 'kina', // 'kina' | 'custom'
  'mascot.customPath': '',
  'mascot.customType': 'image',
  'mascot.x': null,
  'mascot.y': null,
  'theme.widget': 0x0A84FF,
  'theme.robot': 0x22D3EE,
  'theme.body': 0x2B3548,
  'pomo.focus': 25,
  'pomo.short': 5,
  'pomo.long': 15,
  'pomo.auto': false,
  'pomo.day': '',
  'pomo.count': 0,
  'amb.volume': 0.5,
  'wx.city': 'Jakarta',
  'wx.loc': null, // { name, lat, lon } lokasi terpilih; null = cari lewat wx.city
  'wx.saved': [],
  'wx.gps': false,
  'al.task': true,
  'al.disk': true,
  'al.diskPct': 10,
  'al.ram': true,
  'al.ramPct': 90,
  'al.ramMin': 3,
  'al.health': true,
  'al.mascot': true,
  'al.win': false,
  'al.diskCrit': 5,
  'al.ramCrit': 95,
  'al.winGapMin': 60,
  'al.winMaxDay': 3,
  'al.winTask': true,
  'al.diskGapH': 12,
  'al.ramGapMin': 30,
  'al.checkMin': 2,
  'calc.mode': 'plain',
  'fx.rate': 0,
  'fx.time': 0,
  'fx.fetched': 0,
  'fx.source': '',
  'fx.live': false,
  'login.autoRegistered': false,
  'agy.react': true,
  'perf.lowRam': false
};

let prefs = Object.assign({}, defaultPrefs, loadJSON('prefs.json', {}));
if (migrated && String(prefs['mascot.customPath']).startsWith(LEGACY_DATA_DIR)) {
  prefs['mascot.customPath'] = DATA_DIR + prefs['mascot.customPath'].slice(LEGACY_DATA_DIR.length);
  saveJSON('prefs.json', prefs);
}
let sync = null; // sinkronisasi Google Drive (sync.js), dibuat setelah aplikasi siap
function setPref(key, value) {
  prefs[key] = value;
  saveJSON('prefs.json', prefs);
  if (sync) sync.onPref(key);
}

// Karakter kustom dari cadangan PC lain masih menunjuk folder data PC itu: arahkan ke salinan di sini,
// atau kembali ke Kina bawaan bila gambarnya memang tidak ada (kalau tidak, maskot tidak terlihat)
if (prefs['mascot.customPath'] && !fs.existsSync(prefs['mascot.customPath'])) {
  const local = path.join(MASCOT_DIR, path.win32.basename(String(prefs['mascot.customPath'])));
  if (fs.existsSync(local)) prefs['mascot.customPath'] = local;
  else { prefs['mascot.customPath'] = ''; if (prefs['mascot.mode'] === 'custom') prefs['mascot.mode'] = 'kina'; }
  saveJSON('prefs.json', prefs);
}

// Karakter Robot Visor sudah dihapus: yang masih memakainya (juga dari cadangan lama) kembali ke Kina Neko
if (!['kina', 'custom'].includes(prefs['mascot.mode'])) {
  prefs['mascot.mode'] = 'kina';
  saveJSON('prefs.json', prefs);
}

// Mode hemat RAM: tanpa GPU. Harus diputuskan sebelum app siap, jadi perubahan berlaku setelah dibuka ulang.
// Jendela transparan yang digambar software menjadi tak terlihat setelah setOpacity dipanggil,
// sehingga di mode ini setOpacity dan animasi genie (yang membutuhkannya) tidak dipakai.
const LOW_RAM = Boolean(prefs['perf.lowRam']);
if (LOW_RAM) app.disableHardwareAcceleration();

function setHubOpacity(value) {
  if (!LOW_RAM) hubWindow.setOpacity(value);
}

// ------------------------------------------------------------
//  HubMetrics (10 Halaman — Menu paling awal: 'control')
// ------------------------------------------------------------
const HubMetrics = {
  width: 372,
  chrome: 116,
  contentHeight(tab, expanded) {
    switch (tab) {
      case 'control': return 248;
      case 'music': return 196;
      case 'focus': return 226;
      case 'tasks': return expanded ? 520 : 390;
      case 'notes': return expanded ? 430 : 250;
      case 'calc': return expanded ? 536 : 458;
      case 'calendar': return 410;
      case 'shelf': return expanded ? 390 : 240;
      case 'kode': return 330;
      case 'system': return 330;
      case 'settings': return 420;
      case 'prefs': return 420;
      case 'docs': return expanded ? 540 : 420;
      default: return 390;
    }
  },
  cardHeight(tab, expanded) {
    return this.contentHeight(tab, expanded) + this.chrome;
  }
};

// ------------------------------------------------------------
//  State Runtime & Sleep Mode (Pakai Topi Tidur, Stay di Layar & Hemat RAM <100MB)
// ------------------------------------------------------------
let mascotWindow = null;
let hubWindow = null;
let nativeDialogOpen = false; // hub tidak menutup sendiri saat dialog sistem terbuka
let genieWindow = null;
let tray = null;
let isQuitting = false;
let isDeepSleeping = false;
let isEnteringSleep = false;
let topmostTimer = null;
let mousePollTimer = null;
let mascotScaleSettleTimer = null;
let closeTimeout = null;
let mascotMouseActive = false;
let hubMouseActive = false;
let hubHitPrev = null;
let isDraggingCapsule = false;

const CAPSULE_WIDTH = 96;
const CAPSULE_HEIGHT = 160;
const CAPSULE_GAP_Y = 8;
let hubWinBounds = { x: 0, y: 0, width: HubMetrics.width, height: 900 };
let capsuleRect = { x: 0, y: 0, width: CAPSULE_WIDTH, height: CAPSULE_HEIGHT, enabled: false, growsUp: false };

let genieSeq = 0;
let activeGenieReqId = 0;
let genieFallbackTimer = null;
let onGenieStartedCb = null;
let onGenieFinishedCb = null;
const pendingHubPrepareResolvers = new Map();

let hubState = {
  isOpen: false,
  isOpening: false,
  isClosing: false,
  tab: prefs['hub.page'] || 'control',
  expanded: [],
  opensToRight: true,
  growsUp: false,
  pomoRunning: false,
  pomoTimeStr: '25:00',
  mediaHasSession: false,
  mediaPlaying: false,
  ambientLabel: null
};

let hubAnchor = { x: 0, top: 0, bottom: 0 };
let hubView = { y: 0, height: 900 };

// Ukuran dasar +26px headroom & +6px sisi; window maskot tetap (1.25x), scaling murni via CSS
const MASCOT_BASE = { width: 124, height: 158 };
const MASCOT_MAX_SCALE = 1.25;

const windowSizeCache = new WeakMap();
const windowTweens = new Map();

function cancelWindowTween(win) {
  const t = windowTweens.get(win);
  if (t) {
    clearInterval(t);
    windowTweens.delete(win);
  }
}

function getMascotSize() {
  const s = Number(prefs['mascot.scale']) || 1.0;
  return {
    width: Math.round(MASCOT_BASE.width * MASCOT_MAX_SCALE),
    height: Math.round(MASCOT_BASE.height * MASCOT_MAX_SCALE),
    scale: s
  };
}

function mascotVisualBox(b, s = Number(prefs['mascot.scale']) || 1.0) {
  const bounds = b || (mascotWindow && !mascotWindow.isDestroyed() ? mascotWindow.getBounds() : { x: 0, y: 0, width: 155, height: 198 });
  return {
    x: bounds.x + (bounds.width - MASCOT_BASE.width * s) / 2,
    y: bounds.y + bounds.height - MASCOT_BASE.height * s,
    width: MASCOT_BASE.width * s,
    height: MASCOT_BASE.height * s
  };
}

function mascotHitRect(b, s = Number(prefs['mascot.scale']) || 1.0) {
  const box = mascotVisualBox(b, s);
  return {
    x: box.x + 12 * s,
    y: box.y + 30 * s,
    width: 100 * s,
    height: 104 * s
  };
}

function pointInRect(p, r) {
  return Boolean(p && r && p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height);
}

function clampMascotWindow(wx, wy, s = Number(prefs['mascot.scale']) || 1.0) {
  const size = getMascotSize();
  const hr = mascotHitRect({ x: wx, y: wy, width: size.width, height: size.height }, s);
  const center = { x: Math.round(hr.x + hr.width / 2), y: Math.round(hr.y + hr.height / 2) };
  const display = screen.getDisplayNearestPoint(center) || screen.getPrimaryDisplay();
  const sb = display.bounds;

  let dx = 0;
  let dy = 0;
  if (hr.x < sb.x) dx = sb.x - hr.x;
  else if (hr.x + hr.width > sb.x + sb.width) dx = (sb.x + sb.width) - (hr.x + hr.width);

  if (hr.y < sb.y) dy = sb.y - hr.y;
  else if (hr.y + hr.height > sb.y + sb.height) dy = (sb.y + sb.height) - (hr.y + hr.height);

  return { x: Math.round(wx + dx), y: Math.round(wy + dy) };
}

function getSavedMascotOrigin(size) {
  const primary = screen.getPrimaryDisplay();
  const vf = primary.workArea;
  const sx = prefs['mascot.x'];
  const sy = prefs['mascot.y'];
  if (typeof sx === 'number' && typeof sy === 'number') {
    return clampMascotWindow(sx, sy);
  }
  return clampMascotWindow(
    vf.x + vf.width - size.width - 28,
    vf.y + vf.height - size.height - 36
  );
}

function setWindowBoundsLocked(win, x, y, w, h) {
  if (!win || win.isDestroyed()) return;
  const ix = Math.round(x);
  const iy = Math.round(y);
  const iw = Math.round(w);
  const ih = Math.round(h);
  const prev = windowSizeCache.get(win);
  if (!prev || prev.w !== iw || prev.h !== ih) {
    const growing = !prev || iw > prev.w || ih > prev.h;
    if (growing) {
      win.setMaximumSize(iw, ih);
      win.setMinimumSize(iw, ih);
    } else {
      win.setMinimumSize(iw, ih);
      win.setMaximumSize(iw, ih);
    }
    windowSizeCache.set(win, { w: iw, h: ih });
  }
  win.setBounds({ x: ix, y: iy, width: iw, height: ih }, false);
}

function tweenWindowPosition(win, tx, ty, ms = 240) {
  if (!win || win.isDestroyed()) return;
  cancelWindowTween(win);
  const b = win.getBounds();
  const sx = b.x;
  const sy = b.y;
  const rx = Math.round(tx);
  const ry = Math.round(ty);
  if (sx === rx && sy === ry) return;

  const start = Date.now();
  const timer = setInterval(() => {
    if (!win || win.isDestroyed()) {
      clearInterval(timer);
      windowTweens.delete(win);
      return;
    }
    const u = Math.min(1, (Date.now() - start) / Math.max(16, ms));
    const e = 1 - Math.pow(1 - u, 3);
    const nx = Math.round(sx + (rx - sx) * e);
    const ny = Math.round(sy + (ry - sy) * e);
    setWindowBoundsLocked(win, nx, ny, b.width, b.height);
    if (u >= 1) {
      clearInterval(timer);
      windowTweens.delete(win);
    }
  }, 16);
  windowTweens.set(win, timer);
}

let helloOpen = false; // selama jendela Windows Hello terbuka, panel dan maskot tidak boleh naik ke atasnya

function enforceMascotTopmost() {
  if (helloOpen) return;
  if (!mascotWindow || mascotWindow.isDestroyed() || !mascotWindow.isVisible()) return;
  try {
    mascotWindow.setAlwaysOnTop(true, 'screen-saver', 2);
    mascotWindow.moveTop();
  } catch {}
}

function enforceHubTopmost() {
  if (helloOpen) return;
  if (!hubWindow || hubWindow.isDestroyed() || !hubWindow.isVisible()) return;
  try {
    hubWindow.setAlwaysOnTop(true, 'pop-up-menu', 1);
  } catch {}
}

const RUN_REG_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
// Tempat Task Manager (Startup apps) mencatat on/off: byte pertama ganjil = dimatikan, tidak ada = aktif
const APPROVED_REG_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run';

function getAutoStartCommand() {
  const outerExe = path.join(INSTALL_ROOT, 'KinaPro.exe');
  if (fs.existsSync(outerExe)) {
    return `"${outerExe}"`;
  }
  if (app.isPackaged || path.basename(process.execPath).toLowerCase() === 'kinapro.exe') {
    return `"${process.execPath}"`;
  }
  return `"${process.execPath}" "${APP_ROOT}"`;
}

function getAutoStartStatus() {
  try {
    const out = execFileSync('reg.exe', ['query', RUN_REG_KEY, '/v', 'KinaPro'], {
      windowsHide: true,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    });
    return /\bKinaPro\b/i.test(out) && !isStartupDisabledByWindows();
  } catch {
    return false;
  }
}

function isStartupDisabledByWindows() {
  try {
    const out = execFileSync('reg.exe', ['query', APPROVED_REG_KEY, '/v', 'KinaPro'], {
      windowsHide: true,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    });
    const m = /KinaPro\s+REG_BINARY\s+([0-9A-F]{2})/i.exec(out);
    return Boolean(m && (parseInt(m[1], 16) & 1));
  } catch {
    return false;
  }
}

function configureAutoStart(enable) {
  try {
    // Hapus entri duplikat lama dari Electron agar konsisten dengan installer (value "KinaPro")
    try {
      execFileSync('reg.exe', ['delete', RUN_REG_KEY, '/v', 'electron.app.Electron', '/f'], {
        windowsHide: true,
        stdio: 'ignore'
      });
    } catch {}

    // Centang di Pengaturan menang atas status lama dari Task Manager
    try {
      execFileSync('reg.exe', ['delete', APPROVED_REG_KEY, '/v', 'KinaPro', '/f'], {
        windowsHide: true,
        stdio: 'ignore'
      });
    } catch {}

    if (enable) {
      execFileSync('reg.exe', ['add', RUN_REG_KEY, '/v', 'KinaPro', '/t', 'REG_SZ', '/d', getAutoStartCommand(), '/f'], {
        windowsHide: true,
        stdio: 'ignore'
      });
    } else {
      try {
        execFileSync('reg.exe', ['delete', RUN_REG_KEY, '/v', 'KinaPro', '/f'], {
          windowsHide: true,
          stdio: 'ignore'
        });
      } catch {}
    }
    return getAutoStartStatus();
  } catch {
    return false;
  }
}

// ------------------------------------------------------------
//  Pembuatan Jendela (MascotWindow & HubPanel)
// ------------------------------------------------------------
function createMascotWindow() {
  if (mascotWindow && !mascotWindow.isDestroyed()) return;
  const size = getMascotSize();
  const origin = getSavedMascotOrigin(size);

  mascotWindow = new BrowserWindow({
    x: origin.x,
    y: origin.y,
    width: size.width,
    height: size.height,
    minWidth: size.width,
    maxWidth: size.width,
    minHeight: size.height,
    maxHeight: size.height,
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
    frame: false,
    transparent: true,
    thickFrame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    closable: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    focusable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });

  mascotWindow.setIgnoreMouseEvents(true);
  mascotMouseActive = false;
  mascotWindow.setAlwaysOnTop(true, 'screen-saver', 2);
  mascotWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  mascotWindow.loadFile(path.join(__dirname, 'mascot.html'), updStartup && prefs['mascot.visible'] ? { query: { upd: updStartup.version, ok: updStartup.ok ? '1' : '0' } } : undefined);

  mascotWindow.once('ready-to-show', () => {
    setWindowBoundsLocked(mascotWindow, origin.x, origin.y, size.width, size.height);
    if (prefs['mascot.visible']) {
      mascotWindow.showInactive();
      enforceMascotTopmost();
      setTimeout(enforceMascotTopmost, 60);
      setTimeout(enforceMascotTopmost, 220);

      if (!updStartup) setTimeout(() => {
        sendToMascot('mascot:celebrate');
        sendToMascot('mascot:flash-badge', {
          text: 'Mrrreowh~ 😸',
          seconds: 3.5
        });
      }, 350);
    }
  });
}

function createHubWindow(onReadyCallback) {
  if (hubWindow && !hubWindow.isDestroyed()) {
    if (onReadyCallback) onReadyCallback();
    return;
  }
  const vf = screen.getPrimaryDisplay().workArea;
  const w = HubMetrics.width;
  hubView = { y: vf.y, height: vf.height };

  hubWindow = new BrowserWindow({
    x: 100,
    y: vf.y,
    width: w,
    height: vf.height,
    minWidth: w,
    maxWidth: w,
    minHeight: vf.height,
    maxHeight: vf.height,
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
    frame: false,
    transparent: true,
    thickFrame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    closable: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });

  hubWindow.setIgnoreMouseEvents(true);
  hubMouseActive = false;
  hubWindow.setAlwaysOnTop(true, 'pop-up-menu', 1);
  hubWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  hubWindow.loadFile(path.join(__dirname, 'hub.html'));

  if (onReadyCallback) {
    hubWindow.webContents.once('did-finish-load', () => {
      onReadyCallback();
    });
  }

  hubWindow.on('focus', () => {
    enforceHubTopmost();
    enforceMascotTopmost();
  });

  hubWindow.on('blur', () => {
    enforceMascotTopmost();
    setTimeout(() => {
      if (!hubState.isOpen || hubState.isOpening || hubState.isClosing || prefs['hub.pinned'] || nativeDialogOpen) return;
      if (hubWindow && !hubWindow.isDestroyed() && hubWindow.isFocused()) return;
      if (isDraggingMascot || isDraggingCapsule) return;
      const cursor = screen.getCursorScreenPoint();
      if (mascotWindow && !mascotWindow.isDestroyed() && mascotWindow.isVisible()) {
        if (pointInRect(cursor, mascotHitRect())) {
          return;
        }
      }
      closeHub();
    }, 80);
  });
}

function createGenieWindow() {
  if (LOW_RAM || (genieWindow && !genieWindow.isDestroyed())) return;
  genieWindow = new BrowserWindow({
    x: 0,
    y: 0,
    width: 480,
    height: 480,
    frame: false,
    transparent: true,
    thickFrame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    closable: true,
    focusable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });
  genieWindow.setIgnoreMouseEvents(true);
  genieWindow.setAlwaysOnTop(true, 'pop-up-menu', 1);
  genieWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  genieReady = genieWindow.loadFile(path.join(__dirname, 'genie.html')).catch((err) => log(`Genie gagal dimuat: ${err.message}`));
  scheduleGenieRelease();
}

// Jendela genie hanya hidup saat dipakai: dilepas setelah menganggur (5/30/60 detik) untuk hemat RAM
let genieReady = null;
let genieIdleTimer = null;

function scheduleGenieRelease() {
  clearTimeout(genieIdleTimer);
  genieIdleTimer = setTimeout(() => {
    if (hubState.isOpening || hubState.isClosing) return scheduleGenieRelease();
    if (genieWindow && !genieWindow.isDestroyed()) genieWindow.destroy();
    genieWindow = null;
  }, ([5, 30, 60].includes(prefs['genie.idleSec']) ? prefs['genie.idleSec'] : 60) * 1000);
}

async function ensureGenieWindow() {
  if (!genieWindow || genieWindow.isDestroyed()) {
    createGenieWindow();
    await genieReady;
    return;
  }
  scheduleGenieRelease();
  await genieReady;
}

function sendToMascot(channel, payload) {
  if (mascotWindow && !mascotWindow.isDestroyed()) {
    mascotWindow.webContents.send(channel, payload);
  }
}

let netUi = null; // kecepatan jaringan dan speed test (netui_main.js)
let kodeApi = null; // halaman Kode (kode_main.js)
function sendToHub(channel, payload) {
  // halaman speed test menempel di atas panel: lepas begitu panel mulai menutup
  if (netUi && (channel === 'hub:close' || channel === 'hub:hidden')) netUi.closeSpeed();
  if (kodeApi && (channel === 'hub:close' || channel === 'hub:hidden')) kodeApi.lock();
  if (channel === 'hub:open' && sync) sync.nudge(60000);
  if (hubWindow && !hubWindow.isDestroyed()) {
    hubWindow.webContents.send(channel, payload);
  }
}

function sendToGenie(channel, payload) {
  if (genieWindow && !genieWindow.isDestroyed()) {
    genieWindow.webContents.send(channel, payload);
  }
}

// ------------------------------------------------------------
//  Mode Tidur / Hemat Daya (Topi Tidur Stay + WorkingSet Trim <100MB)
// ------------------------------------------------------------
function trimElectronWorkingSets() {
  try {
    const pidSet = new Set([process.pid]);
    for (const m of app.getAppMetrics()) {
      if (m && m.pid) pidSet.add(m.pid);
    }
    const pidsCsv = Array.from(pidSet).join(',');
    const ps = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class KinaMemTrim {
  [DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(int access, bool inherit, int pid);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll")] public static extern bool SetProcessWorkingSetSize(IntPtr h, IntPtr min, IntPtr max);
  [DllImport("psapi.dll")] public static extern bool EmptyWorkingSet(IntPtr h);
  public static void Trim(int pid) {
    IntPtr h = OpenProcess(0x0100 | 0x0400, false, pid);
    if (h != IntPtr.Zero) {
      SetProcessWorkingSetSize(h, (IntPtr)(-1), (IntPtr)(-1));
      EmptyWorkingSet(h);
      CloseHandle(h);
    }
  }
}
"@
foreach ($p in @(${pidsCsv})) { try { [KinaMemTrim]::Trim($p) } catch {} }
`;
    const child = spawn('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy', 'Bypass',
      '-Command', ps
    ], { stdio: 'ignore', windowsHide: true });
    child.unref();
  } catch {}
}

// Pomodoro tetap berjalan selama Kina tidur: keadaannya disimpan di sini, dan pemberitahuan dikirim saat waktunya habis
let sleepPomo = null;
let sleepPomoTimer = null;
function keepPomoForSleep() {
  clearTimeout(sleepPomoTimer);
  sleepPomo = hubState.pomo || null;
  if (!sleepPomo || !sleepPomo.running || !(sleepPomo.end > Date.now())) return;
  const focus = sleepPomo.mode === 'focus';
  sleepPomoTimer = setTimeout(() => {
    if (!isDeepSleeping || !Notification.isSupported()) return;
    new Notification(focus
      ? { title: 'Sesi fokus selesai 🎉', body: 'Waktunya istirahat. Klik Kina untuk membangunkannya.' }
      : { title: 'Istirahat selesai', body: 'Yuk lanjut fokus lagi 💪' }).show();
  }, sleepPomo.end - Date.now());
}
ipcMain.handle('pomo:after-sleep', () => { const p = sleepPomo; sleepPomo = null; return p; });

function enterDeepSleepMode() {
  if (isDeepSleeping || isEnteringSleep) return;
  isEnteringSleep = true;
  clearAgyTimers();
  agyMode = 'idle';
  sendToMascot('mascot:agy-state', { mode: 'idle' });

  // 1. Tutup panel Hub jika terbuka
  if (hubState.isOpen || hubState.isOpening) {
    cancelGenieAnimation();
    hubState.isOpen = false;
    hubState.isOpening = false;
    hubState.isClosing = false;
    if (hubWindow && !hubWindow.isDestroyed()) {
      try { hubWindow.hide(); } catch {}
    }
    sendToMascot('mascot:set-open', { open: false, toRight: hubState.opensToRight });
  }

  // 2. Pastikan Kina terlihat di layar, lalu suruh ambil topi tidur dari balik badan & tidur di tempat
  if (!mascotWindow || mascotWindow.isDestroyed()) {
    createMascotWindow();
  } else if (!mascotWindow.isVisible()) {
    setPref('mascot.visible', true);
    mascotWindow.showInactive();
  }
  enforceMascotTopmost();
  sendToMascot('mascot:sleep-start');

  // 3. Setelah topi tidur terpasang (1.45s), hancurkan HubWindow & GenieWindow + pangkas RAM ke <100MB
  setTimeout(async () => {
    isDeepSleeping = true;
    isEnteringSleep = false;

    stopSmtcBridge();
    keepPomoForSleep();

    if (hubWindow && !hubWindow.isDestroyed()) {
      try { hubWindow.destroy(); } catch {}
    }
    hubWindow = null;

    if (genieWindow && !genieWindow.isDestroyed()) {
      try { genieWindow.destroy(); } catch {}
    }
    genieWindow = null;

    if (mascotWindow && !mascotWindow.isDestroyed()) {
      try { mascotWindow.webContents.setBackgroundThrottling(true); } catch {}
    }

    try { await session.defaultSession.clearCache(); } catch {}
    try { await session.defaultSession.clearStorageData({ storages: ['shadercache', 'cachestorage'] }); } catch {}

    if (typeof global.gc === 'function') {
      try { global.gc(); } catch {}
    }

    trimElectronWorkingSets();
    setTimeout(() => { if (isDeepSleeping) trimElectronWorkingSets(); }, 2200);
  }, 1450);
}

function wakeFromDeepSleepAndOpenHub(targetTab) {
  if (isEnteringSleep) return;
  isDeepSleeping = false;
  clearTimeout(sleepPomoTimer);
  if (targetTab) {
    hubState.tab = targetTab;
    setPref('hub.page', targetTab);
  }
  startSmtcBridge();

  if (!mascotWindow || mascotWindow.isDestroyed()) {
    createMascotWindow();
  } else {
    try { mascotWindow.webContents.setBackgroundThrottling(false); } catch {}
    if (!mascotWindow.isVisible()) {
      setPref('mascot.visible', true);
      mascotWindow.showInactive();
    }
    enforceMascotTopmost();
    // Suruh Kina lepas topi tidur & sapa "Mrrreowh~ 😸"
    sendToMascot('mascot:sleep-wake');
  }

  createGenieWindow();
  createHubWindow(() => {
    setTimeout(() => {
      openHub(targetTab);
    }, 320);
  });
}

// ------------------------------------------------------------
//  Sistem Drag Maskot 1:1 di Main Process
// ------------------------------------------------------------
let isDraggingMascot = false;
let didMoveMascot = false;
let dragStartCursor = { x: 0, y: 0 };
let dragStartOrigin = { x: 0, y: 0 };
let dragLoopTimer = null;

function startMascotDrag() {
  if (!mascotWindow || mascotWindow.isDestroyed() || isEnteringSleep) return;
  if (dragLoopTimer) clearInterval(dragLoopTimer);
  cancelWindowTween(mascotWindow);
  const b = mascotWindow.getBounds();
  dragStartCursor = screen.getCursorScreenPoint();
  dragStartOrigin = { x: b.x, y: b.y };
  isDraggingMascot = true;
  didMoveMascot = false;
  enforceMascotTopmost();

  dragLoopTimer = setInterval(() => {
    if (!isDraggingMascot || !mascotWindow || mascotWindow.isDestroyed()) return;
    const cur = screen.getCursorScreenPoint();
    const dx = cur.x - dragStartCursor.x;
    const dy = cur.y - dragStartCursor.y;
    if (!didMoveMascot && Math.hypot(dx, dy) < 3) return;
    didMoveMascot = true;

    const size = getMascotSize();
    const clamped = clampMascotWindow(dragStartOrigin.x + dx, dragStartOrigin.y + dy);
    const curB = mascotWindow.getBounds();
    if (curB.x !== clamped.x || curB.y !== clamped.y || curB.width !== size.width || curB.height !== size.height) {
      setWindowBoundsLocked(mascotWindow, clamped.x, clamped.y, size.width, size.height);
      if (hubState.isOpen) {
        positionHub({ duringDrag: true });
      }
    }
  }, 8);
}

function stopMascotDrag() {
  if (dragLoopTimer) {
    clearInterval(dragLoopTimer);
    dragLoopTimer = null;
  }
  const moved = didMoveMascot;
  isDraggingMascot = false;
  didMoveMascot = false;

  if (!mascotWindow || mascotWindow.isDestroyed() || isEnteringSleep) return;
  enforceMascotTopmost();

  if (moved) {
    const size = getMascotSize();
    const b = mascotWindow.getBounds();
    const clamped = clampMascotWindow(b.x, b.y);
    setWindowBoundsLocked(mascotWindow, clamped.x, clamped.y, size.width, size.height);
    setPref('mascot.x', clamped.x);
    setPref('mascot.y', clamped.y);
    if (hubState.isOpen) {
      positionHub();
      sendToMascot('mascot:set-open', { open: true, toRight: hubState.opensToRight });
    }
    updateMouseThrough();
  } else {
    // Jika sedang tidur dan diklik -> bangunkan Kina (lepas topi tidur) & buka panel!
    if (isDeepSleeping) {
      wakeFromDeepSleepAndOpenHub();
    } else {
      sendToMascot('mascot:squish');
      toggleHub();
    }
  }
}

// ------------------------------------------------------------
//  Penempatan & Strip Tetap HubPanel (Animasi Kartu Murni CSS)
// ------------------------------------------------------------
function currentCardHeight() {
  const h = hubState.speed ? 520 + HubMetrics.chrome : HubMetrics.cardHeight(hubState.tab, hubState.expanded.includes(hubState.tab));
  return hubState.peek ? Math.min(h + hubState.peek, Math.max(h, hubView.height - 12)) : h;
}

function positionHub(opts = {}) {
  if (!hubWindow || hubWindow.isDestroyed()) return;
  const w = HubMetrics.width;

  const mascotVis = mascotWindow && !mascotWindow.isDestroyed() && mascotWindow.isVisible();
  const s = Number(prefs['mascot.scale']) || 1.0;
  const mb = mascotVis ? mascotWindow.getBounds() : null;
  const hr = mascotVis ? mascotHitRect(mb, s) : null;
  const box = mascotVis ? mascotVisualBox(mb, s) : null;

  const display = hr
    ? (screen.getDisplayNearestPoint({ x: Math.round(hr.x + hr.width / 2), y: Math.round(hr.y + hr.height / 2) }) || screen.getPrimaryDisplay())
    : screen.getPrimaryDisplay();
  const vf = display.workArea;

  let cardX = 0;
  let toRight = true;
  let up = false;

  if (mascotVis && hr && box) {
    cardX = hr.x + hr.width + 6;
    if (cardX + w > vf.x + vf.width - 6) {
      toRight = false;
      cardX = hr.x - w - 6;
    }
    const mfMidY = hr.y + hr.height / 2;
    const vfMidY = vf.y + vf.height / 2;
    up = mfMidY > vfMidY;
    hubAnchor.top = Math.max(box.y + 26 * s, vf.y + 6);
    hubAnchor.bottom = Math.min(box.y + box.height, vf.y + vf.height - 6);
  } else {
    cardX = vf.x + vf.width - w - 12;
    toRight = false;
    up = false;
    hubAnchor.top = vf.y + 12;
    hubAnchor.bottom = Math.min(vf.y + vf.height - 6, vf.y + 12 + currentCardHeight());
  }

  cardX = Math.round(Math.max(vf.x + 6, Math.min(cardX, vf.x + vf.width - w - 6)));
  hubAnchor.x = cardX;

  const capsuleEnabled = Boolean(mascotVis && hr && box && prefs['hub.quickSliders'] !== false);
  let winX = cardX;
  let winW = w;

  if (capsuleEnabled) {
    let capX = Math.round(box.x + (box.width - CAPSULE_WIDTH) / 2);
    if (toRight) {
      capX = Math.min(capX, cardX - CAPSULE_WIDTH - 6);
    } else {
      capX = Math.max(capX, cardX + w + 6);
    }
    capX = Math.round(Math.max(vf.x + 6, Math.min(capX, vf.x + vf.width - CAPSULE_WIDTH - 6)));

    let capY = up
      ? Math.round(box.y + 18 * s - CAPSULE_GAP_Y - CAPSULE_HEIGHT)
      : Math.round(box.y + 142 * s + CAPSULE_GAP_Y);
    capY = Math.round(Math.max(vf.y + 6, Math.min(capY, vf.y + vf.height - CAPSULE_HEIGHT - 6)));

    winX = Math.min(cardX, capX);
    const winRight = Math.max(cardX + w, capX + CAPSULE_WIDTH);
    winW = winRight - winX;

    capsuleRect = {
      x: capX,
      y: capY,
      width: CAPSULE_WIDTH,
      height: CAPSULE_HEIGHT,
      enabled: true,
      growsUp: up
    };
  } else {
    capsuleRect = {
      x: 0,
      y: 0,
      width: CAPSULE_WIDTH,
      height: CAPSULE_HEIGHT,
      enabled: false,
      growsUp: up
    };
  }

  const prevGrowsUp = hubState.growsUp;
  hubState.opensToRight = toRight;
  hubState.growsUp = up;
  hubView = { y: vf.y, height: vf.height };
  hubWinBounds = { x: Math.round(winX), y: vf.y, width: Math.round(winW), height: vf.height };

  const curB = hubWindow.getBounds();
  if (opts.animateX && hubWindow.isVisible() && curB.height === vf.height && curB.y === vf.y && curB.width === hubWinBounds.width) {
    tweenWindowPosition(hubWindow, hubWinBounds.x, vf.y, 260);
  } else {
    cancelWindowTween(hubWindow);
    setWindowBoundsLocked(hubWindow, hubWinBounds.x, vf.y, hubWinBounds.width, vf.height);
  }

  const flipped = prevGrowsUp !== up;
  sendToHub('hub:layout-meta', {
    opensToRight: hubState.opensToRight,
    growsUp: hubState.growsUp,
    anchorTopLocal: hubAnchor.top - vf.y,
    anchorBottomLocal: hubAnchor.bottom - vf.y,
    viewH: vf.height,
    cardLeftLocal: hubAnchor.x - hubWinBounds.x,
    capsule: {
      enabled: capsuleRect.enabled,
      xLocal: capsuleRect.enabled ? (capsuleRect.x - hubWinBounds.x) : 0,
      yLocal: capsuleRect.enabled ? (capsuleRect.y - vf.y) : 0,
      width: CAPSULE_WIDTH,
      height: CAPSULE_HEIGHT,
      growsUp: up
    },
    instant: Boolean(opts.instant) || (Boolean(opts.duringDrag) && !flipped)
  });
}

function cardScreenRect() {
  const h = currentCardHeight();
  const anchorTopLocal = hubAnchor.top - hubView.y;
  const anchorBottomLocal = hubAnchor.bottom - hubView.y;
  const base = hubState.growsUp ? (anchorBottomLocal - h) : anchorTopLocal;
  const yLocal = Math.round(Math.max(6, Math.min(base, hubView.height - h - 6)));
  return {
    x: hubAnchor.x,
    y: hubView.y + yLocal,
    width: HubMetrics.width,
    height: h
  };
}

function capsuleScreenRect() {
  if (!capsuleRect.enabled) return null;
  return {
    x: capsuleRect.x,
    y: capsuleRect.y,
    width: capsuleRect.width,
    height: capsuleRect.height
  };
}

function updateMouseThrough() {
  try {
    const cur = screen.getCursorScreenPoint();
    if (mascotWindow && !mascotWindow.isDestroyed()) {
      const insideMascot = mascotWindow.isVisible() && (isDraggingMascot || pointInRect(cur, mascotHitRect()));
      if (insideMascot !== mascotMouseActive) {
        mascotMouseActive = insideMascot;
        mascotWindow.setIgnoreMouseEvents(!insideMascot);
      }
    }
    if (hubWindow && !hubWindow.isDestroyed()) {
      const canHitHub = hubWindow.isVisible() && hubState.isOpen && !hubState.isOpening && !hubState.isClosing;
      let insideHub = false;
      if (canHitHub) {
        const capR = capsuleScreenRect();
        insideHub = isDraggingCapsule ||
          pointInRect(cur, cardScreenRect()) ||
          (capR && pointInRect(cur, capR)) ||
          Boolean(hubHitPrev && Date.now() < hubHitPrev.until && pointInRect(cur, hubHitPrev.rect));
      }
      if (insideHub !== hubMouseActive) {
        hubMouseActive = insideHub;
        hubWindow.setIgnoreMouseEvents(!insideHub);
      }
    }
  } catch {}
}

// ------------------------------------------------------------
//  Buka & Tutup Hub (GenieAnimator Liquid Funnel Overlay)
// ------------------------------------------------------------
function genieTargetScreenRect() {
  if (!mascotWindow || mascotWindow.isDestroyed() || !mascotWindow.isVisible()) {
    return null;
  }
  const s = Number(prefs['mascot.scale']) || 1.0;
  const box = mascotVisualBox();
  const cx = box.x + 62 * s;
  const cy = box.y + 92 * s;
  return {
    x: cx - 1,
    y: cy - 14 * s,
    width: 2,
    height: 28 * s
  };
}

function genieCapsuleTargetScreenRect(capR) {
  if (!capR || !mascotWindow || mascotWindow.isDestroyed() || !mascotWindow.isVisible()) {
    return null;
  }
  const s = Number(prefs['mascot.scale']) || 1.0;
  const box = mascotVisualBox();
  const cx = box.x + 62 * s;
  // Ujung corong di tengah badan agar muncul dari belakang Kina, bukan dari telinga
  const cy = box.y + 90 * s;
  return {
    x: cx - 14 * s,
    y: cy - 1,
    width: 28 * s,
    height: 2
  };
}

function computeGenieOverlayBounds(rects) {
  const valid = rects.filter(Boolean);
  const pad = 24;
  const minX = Math.floor(Math.min(...valid.map(r => r.x)) - pad);
  const minY = Math.floor(Math.min(...valid.map(r => r.y)) - pad);
  const maxX = Math.ceil(Math.max(...valid.map(r => r.x + r.width)) + pad);
  const maxY = Math.ceil(Math.max(...valid.map(r => r.y + r.height)) + pad);
  return {
    x: minX,
    y: minY,
    width: Math.max(10, maxX - minX),
    height: Math.max(10, maxY - minY)
  };
}

async function captureGenieSnapshots() {
  const cr = cardScreenRect();
  let hubDataUrl = '';
  try {
    const snap = await hubWindow.webContents.capturePage({
      x: Math.max(0, cr.x - hubWinBounds.x),
      y: Math.max(0, cr.y - hubView.y),
      width: cr.width,
      height: cr.height
    });
    if (snap && !snap.isEmpty()) {
      hubDataUrl = snap.toDataURL();
    }
  } catch {}

  const capR = capsuleScreenRect();
  let capDataUrl = '';
  if (capR) {
    try {
      const capSnap = await hubWindow.webContents.capturePage({
        x: Math.max(0, capR.x - hubWinBounds.x),
        y: Math.max(0, capR.y - hubView.y),
        width: capR.width,
        height: capR.height
      });
      if (capSnap && !capSnap.isEmpty()) {
        capDataUrl = capSnap.toDataURL();
      }
    } catch {}
  }

  return { cr, hubDataUrl, capR, capDataUrl };
}

function buildGenieCapsulePayload(capR, capDataUrl, capTarget, ovBounds) {
  if (!capR || !capDataUrl || !capTarget) return null;
  return {
    dataUrl: capDataUrl,
    rect: {
      x: capR.x - ovBounds.x,
      y: capR.y - ovBounds.y,
      width: capR.width,
      height: capR.height
    },
    target: {
      x: capTarget.x - ovBounds.x,
      y: capTarget.y - ovBounds.y,
      width: capTarget.width,
      height: capTarget.height
    },
    expandsDown: !capsuleRect.growsUp
  };
}

function cancelGenieAnimation() {
  activeGenieReqId = ++genieSeq;
  onGenieStartedCb = null;
  onGenieFinishedCb = null;
  if (genieFallbackTimer) {
    clearTimeout(genieFallbackTimer);
    genieFallbackTimer = null;
  }
  sendToGenie('genie:cancel');
  if (genieWindow && !genieWindow.isDestroyed() && genieWindow.isVisible()) {
    try { genieWindow.hide(); } catch {}
  }
}

function waitForHubPrepared(tab, expanded, growsUp, useGenie) {
  return new Promise((resolve) => {
    const reqId = ++genieSeq;
    const timer = setTimeout(() => {
      if (pendingHubPrepareResolvers.has(reqId)) {
        pendingHubPrepareResolvers.delete(reqId);
        resolve();
      }
    }, 180);
    pendingHubPrepareResolvers.set(reqId, () => {
      clearTimeout(timer);
      resolve();
    });
    sendToHub('hub:prepare-open', { tab, expanded, growsUp, useGenie: Boolean(useGenie), reqId });
  });
}

function toggleHub() {
  if (isEnteringSleep) return;
  if (isDeepSleeping) {
    wakeFromDeepSleepAndOpenHub();
    return;
  }
  if (hubState.isClosing || hubState.isOpening) return;
  hubState.isOpen ? closeHub() : openHub();
}

async function openHub(targetTab) {
  if (isDeepSleeping) {
    wakeFromDeepSleepAndOpenHub(targetTab);
    return;
  }
  if (!hubWindow || hubWindow.isDestroyed()) {
    createHubWindow(() => openHub(targetTab));
    return;
  }
  if (closeTimeout) {
    clearTimeout(closeTimeout);
    closeTimeout = null;
  }
  cancelGenieAnimation();

  if (targetTab && targetTab !== hubState.tab) {
    hubState.tab = targetTab;
    setPref('hub.page', targetTab);
  }
  hubState.isClosing = false;
  hubState.isOpening = true;
  hubState.isOpen = true;
  positionHub({ instant: true });

  const mascotVis = mascotWindow && !mascotWindow.isDestroyed() && mascotWindow.isVisible();
  const useGenie = !LOW_RAM && Boolean(prefs['anim.genie']) && mascotVis;
  if (mascotVis) {
    enforceMascotTopmost();
    sendToMascot('mascot:set-open', { open: true, toRight: hubState.opensToRight });
  }

  if (!useGenie) {
    sendToHub('hub:prepare-open', {
      tab: hubState.tab,
      expanded: hubState.expanded,
      growsUp: hubState.growsUp,
      useGenie: false,
      reqId: 0
    });
    setHubOpacity(1);
    if (!hubWindow.isVisible()) hubWindow.show();
    hubWindow.focus();
    sendToHub('hub:open', { tab: hubState.tab, expanded: hubState.expanded });
    enforceHubTopmost();
    enforceMascotTopmost();
    hubState.isOpening = false;
    updateMouseThrough();
    return;
  }

  await ensureGenieWindow();
  if (!hubState.isOpening) return;

  // Siapkan konten di opacity 0 dulu agar compositor menggambar frame bersih 100%
  setHubOpacity(0);
  if (!hubWindow.isVisible()) {
    hubWindow.showInactive();
  }
  await waitForHubPrepared(hubState.tab, hubState.expanded, hubState.growsUp, true);
  if (!hubWindow || hubWindow.isDestroyed() || !hubState.isOpening) return;

  const { cr, hubDataUrl, capR, capDataUrl } = await captureGenieSnapshots();
  const targetRect = genieTargetScreenRect();
  if (!hubDataUrl || !targetRect || !genieWindow || genieWindow.isDestroyed()) {
    setHubOpacity(1);
    hubWindow.focus();
    sendToHub('hub:open', { tab: hubState.tab, expanded: hubState.expanded });
    enforceHubTopmost();
    enforceMascotTopmost();
    hubState.isOpening = false;
    updateMouseThrough();
    return;
  }

  const capTarget = genieCapsuleTargetScreenRect(capR);
  const ovBounds = computeGenieOverlayBounds([cr, targetRect, capR, capTarget]);
  setWindowBoundsLocked(genieWindow, ovBounds.x, ovBounds.y, ovBounds.width, ovBounds.height);

  const reqId = ++genieSeq;
  activeGenieReqId = reqId;
  const finishOpen = () => {
    if (genieFallbackTimer) {
      clearTimeout(genieFallbackTimer);
      genieFallbackTimer = null;
    }
    if (!hubWindow || hubWindow.isDestroyed()) return;
    setHubOpacity(1);
    hubWindow.show();
    hubWindow.focus();
    sendToHub('hub:open', { tab: hubState.tab, expanded: hubState.expanded });
    enforceHubTopmost();
    enforceMascotTopmost();
    hubState.isOpening = false;
    updateMouseThrough();
    setTimeout(() => {
      if (genieWindow && !genieWindow.isDestroyed()) {
        try { genieWindow.hide(); } catch {}
      }
    }, 28);
  };

  onGenieStartedCb = (startedId) => {
    if (startedId !== reqId) return;
    if (genieWindow && !genieWindow.isDestroyed()) {
      genieWindow.showInactive();
      genieWindow.setAlwaysOnTop(true, 'pop-up-menu', 2);
    }
    enforceMascotTopmost();
  };
  onGenieFinishedCb = (finishedId) => {
    if (finishedId !== reqId) return;
    finishOpen();
  };

  genieFallbackTimer = setTimeout(() => {
    if (activeGenieReqId === reqId && hubState.isOpening) {
      finishOpen();
    }
  }, 680);

  sendToGenie('genie:play', {
    reqId,
    dataUrl: hubDataUrl,
    overlayWidth: ovBounds.width,
    overlayHeight: ovBounds.height,
    rect: {
      x: cr.x - ovBounds.x,
      y: cr.y - ovBounds.y,
      width: cr.width,
      height: cr.height
    },
    target: {
      x: targetRect.x - ovBounds.x,
      y: targetRect.y - ovBounds.y,
      width: targetRect.width,
      height: targetRect.height
    },
    capsule: buildGenieCapsulePayload(capR, capDataUrl, capTarget, ovBounds),
    panelOnRight: hubState.opensToRight,
    direction: 'open',
    duration: 410
  });
}

async function closeHub() {
  if (!hubState.isOpen || hubState.isClosing) return;
  if (closeTimeout) {
    clearTimeout(closeTimeout);
    closeTimeout = null;
  }
  cancelGenieAnimation();
  isDraggingCapsule = false;
  hubState.isOpening = false;
  hubState.isClosing = true;
  sendToMascot('mascot:set-open', { open: false, toRight: hubState.opensToRight });

  const mascotVis = mascotWindow && !mascotWindow.isDestroyed() && mascotWindow.isVisible();
  const useGenie = !LOW_RAM && Boolean(prefs['anim.genie']) && mascotVis && hubWindow && !hubWindow.isDestroyed() && hubWindow.isVisible();

  if (!useGenie) {
    sendToHub('hub:close', { useGenie: false });
    sendToHub('hub:hidden');
    hubState.isOpen = false;
    hubState.isClosing = false;
    if (hubWindow && !hubWindow.isDestroyed()) {
      setHubOpacity(1);
      hubWindow.hide();
    }
    updateMouseThrough();
    enforceMascotTopmost();
    return;
  }

  await ensureGenieWindow();
  if (!hubState.isClosing) return;

  const { cr, hubDataUrl, capR, capDataUrl } = await captureGenieSnapshots();
  const targetRect = genieTargetScreenRect();
  if (!hubDataUrl || !targetRect || !genieWindow || genieWindow.isDestroyed()) {
    hubState.isOpen = false;
    hubState.isClosing = false;
    sendToHub('hub:hidden');
    hubWindow.hide();
    updateMouseThrough();
    enforceMascotTopmost();
    return;
  }

  const capTarget = genieCapsuleTargetScreenRect(capR);
  const ovBounds = computeGenieOverlayBounds([cr, targetRect, capR, capTarget]);
  setWindowBoundsLocked(genieWindow, ovBounds.x, ovBounds.y, ovBounds.width, ovBounds.height);

  const reqId = ++genieSeq;
  activeGenieReqId = reqId;
  const finishClose = () => {
    sendToHub('hub:hidden');
    if (genieFallbackTimer) {
      clearTimeout(genieFallbackTimer);
      genieFallbackTimer = null;
    }
    hubState.isOpen = false;
    hubState.isClosing = false;
    if (hubWindow && !hubWindow.isDestroyed() && hubWindow.isVisible()) {
      try { hubWindow.hide(); } catch {}
    }
    if (genieWindow && !genieWindow.isDestroyed()) {
      try { genieWindow.hide(); } catch {}
    }
    updateMouseThrough();
    enforceMascotTopmost();
  };

  onGenieStartedCb = (startedId) => {
    if (startedId !== reqId) return;
    if (genieWindow && !genieWindow.isDestroyed()) {
      genieWindow.showInactive();
      genieWindow.setAlwaysOnTop(true, 'pop-up-menu', 2);
    }
    enforceMascotTopmost();
    setTimeout(() => {
      if (hubWindow && !hubWindow.isDestroyed() && activeGenieReqId === reqId) {
        try { hubWindow.hide(); } catch {}
      }
    }, 18);
    setTimeout(() => {
      if (mascotWindow && !mascotWindow.isDestroyed() && mascotWindow.isVisible()) {
        sendToMascot('mascot:squish');
      }
    }, 240);
  };

  onGenieFinishedCb = (finishedId) => {
    if (finishedId !== reqId) return;
    finishClose();
  };

  genieFallbackTimer = setTimeout(() => {
    if (activeGenieReqId === reqId && hubState.isClosing) {
      finishClose();
    }
  }, 560);

  sendToGenie('genie:play', {
    reqId,
    dataUrl: hubDataUrl,
    overlayWidth: ovBounds.width,
    overlayHeight: ovBounds.height,
    rect: {
      x: cr.x - ovBounds.x,
      y: cr.y - ovBounds.y,
      width: cr.width,
      height: cr.height
    },
    target: {
      x: targetRect.x - ovBounds.x,
      y: targetRect.y - ovBounds.y,
      width: targetRect.width,
      height: targetRect.height
    },
    capsule: buildGenieCapsulePayload(capR, capDataUrl, capTarget, ovBounds),
    panelOnRight: hubState.opensToRight,
    direction: 'close',
    duration: 350
  });
}

// ------------------------------------------------------------
//  Windows SMTC Media + Pusat Kontrol Hardware (Volume, Brightness, Wi-Fi, Bluetooth)
// ------------------------------------------------------------
let smtcProc = null;
let smtcPollTimer = null;
let lastPlayingAt = 0; // kapan musik terakhir terbaca main (untuk jeda ganti lagu)
let smtcState = {
  hasSession: false,
  playing: false,
  app: '',
  title: '',
  artist: '',
  position: 0,
  duration: 0,
  thumbnail: ''
};
let controlState = {
  volume: 70,
  muted: false,
  brightness: 80,
  wifiOn: true,
  wifiSsid: 'Wi-Fi',
  btOn: true
};

const SMTC_PS_SCRIPT = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime

# C# CoreAudio + Gamma Ramp Brightness Wrapper
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
    int RegisterControlChangeNotify(IntPtr pNotify);
    int UnregisterControlChangeNotify(IntPtr pNotify);
    int GetChannelCount(out int pnChannelCount);
    int SetMasterVolumeLevel(float fLevelDB, Guid pguidEventContext);
    int SetMasterVolumeLevelScalar(float fLevel, Guid pguidEventContext);
    int GetMasterVolumeLevel(out float pfLevelDB);
    int GetMasterVolumeLevelScalar(out float pfLevel);
    int SetChannelVolumeLevel(uint nChannel, float fLevelDB, Guid pguidEventContext);
    int SetChannelVolumeLevelScalar(uint nChannel, float fLevel, Guid pguidEventContext);
    int GetChannelVolumeLevel(uint nChannel, out float pfLevelDB);
    int GetChannelVolumeLevelScalar(uint nChannel, out float pfLevel);
    int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, Guid pguidEventContext);
    int GetMute(out bool pbMute);
}

[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice {
    int Activate(ref Guid id, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object interfacePointer);
}

[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator {
    int NotImpl1();
    int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppDevice);
}

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
class MMDeviceEnumeratorComObject { }

public class WinAudioBright {
    private static IAudioEndpointVolume GetVolObj() {
        try {
            var enumerator = new MMDeviceEnumeratorComObject() as IMMDeviceEnumerator;
            IMMDevice dev = null;
            enumerator.GetDefaultAudioEndpoint(0, 1, out dev);
            if (dev == null) return null;
            Guid iid = typeof(IAudioEndpointVolume).GUID;
            object o = null;
            dev.Activate(ref iid, 23, IntPtr.Zero, out o);
            return o as IAudioEndpointVolume;
        } catch { return null; }
    }
    public static int GetVolume() {
        try {
            var v = GetVolObj();
            if (v == null) return 70;
            float lvl = 0.7f;
            v.GetMasterVolumeLevelScalar(out lvl);
            return (int)Math.Round(lvl * 100);
        } catch { return 70; }
    }
    public static bool GetMute() {
        try {
            var v = GetVolObj();
            if (v == null) return false;
            bool m = false;
            v.GetMute(out m);
            return m;
        } catch { return false; }
    }
    public static void SetVolume(int pct) {
        try {
            var v = GetVolObj();
            if (v == null) return;
            float f = Math.Max(0f, Math.Min(1f, pct / 100f));
            v.SetMasterVolumeLevelScalar(f, Guid.Empty);
            if (pct > 0) v.SetMute(false, Guid.Empty);
        } catch {}
    }
    public static void SetMute(bool m) {
        try {
            var v = GetVolObj();
            if (v != null) v.SetMute(m, Guid.Empty);
        } catch {}
    }

    [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr hWnd);
    [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);
    [DllImport("gdi32.dll")] static extern bool SetDeviceGammaRamp(IntPtr hDC, ref RAMP lpRamp);
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
    public struct RAMP {
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 256)] public UInt16[] Red;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 256)] public UInt16[] Green;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 256)] public UInt16[] Blue;
    }
    public static void SetGammaBrightness(int pct) {
        try {
            IntPtr hdc = GetDC(IntPtr.Zero);
            RAMP ramp = new RAMP();
            ramp.Red = new UInt16[256];
            ramp.Green = new UInt16[256];
            ramp.Blue = new UInt16[256];
            double factor = 0.35 + (Math.Max(5, Math.Min(100, pct)) / 100.0) * 0.65;
            for (int i = 0; i < 256; i++) {
                int val = (int)Math.Min(65535, Math.Max(0, (i * 256) * factor));
                ramp.Red[i] = ramp.Green[i] = ramp.Blue[i] = (UInt16)val;
            }
            SetDeviceGammaRamp(hdc, ref ramp);
            ReleaseDC(IntPtr.Zero, hdc);
        } catch {}
    }
}
"@ -ErrorAction SilentlyContinue

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
$asStreamMethod = ([System.IO.WindowsRuntimeStreamExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsStreamForRead' -and $_.GetParameters().Count -eq 1 })[0]
Function Await($WinRtTask, $ResultType) {
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(1500) | Out-Null
    $netTask.Result
}
[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.Streams.IRandomAccessStreamWithContentType,Windows.Storage.Streams,ContentType=WindowsRuntime] | Out-Null
[Windows.Devices.Radios.Radio,Windows.Devices.Radios,ContentType=WindowsRuntime] | Out-Null
[Windows.Devices.Radios.RadioState,Windows.Devices.Radios,ContentType=WindowsRuntime] | Out-Null
[Windows.Devices.Radios.RadioKind,Windows.Devices.Radios,ContentType=WindowsRuntime] | Out-Null

$mgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
$lastTrackKey = ""
$cachedThumb = ""
$curBri = 80
try {
    $bObj = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness -ErrorAction Stop | Select-Object -First 1
    if ($null -ne $bObj) { $curBri = [int]$bObj.CurrentBrightness }
} catch {}

$wifiOn = $true
$wifiSsid = "Wi-Fi"
$btOn = $true
$tickCount = 0

Function RefreshRadios() {
    try {
        $radios = Await ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]])
        foreach ($r in $radios) {
            if ($r.Kind -eq [Windows.Devices.Radios.RadioKind]::WiFi) {
                $script:wifiOn = ($r.State -eq [Windows.Devices.Radios.RadioState]::On)
            } elseif ($r.Kind -eq [Windows.Devices.Radios.RadioKind]::Bluetooth) {
                $script:btOn = ($r.State -eq [Windows.Devices.Radios.RadioState]::On)
            }
        }
    } catch {}
    if ($script:wifiOn) {
        try {
            $wlan = (netsh wlan show interfaces) -join "\`n"
            if ($wlan -match 'SSID\s*:\s*([^\r\n]+)') {
                $script:wifiSsid = $Matches[1].Trim()
            } else {
                $script:wifiSsid = "Terhubung"
            }
        } catch { $script:wifiSsid = "Aktif" }
    } else {
        $script:wifiSsid = "Mati"
    }
}

Function ToggleRadio($kindStr) {
    try {
        $radios = Await ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]])
        foreach ($r in $radios) {
            if ($kindStr -eq 'WIFI' -and $r.Kind -eq [Windows.Devices.Radios.RadioKind]::WiFi) {
                $target = if ($r.State -eq [Windows.Devices.Radios.RadioState]::On) { [Windows.Devices.Radios.RadioState]::Off } else { [Windows.Devices.Radios.RadioState]::On }
                $null = Await ($r.SetStateAsync($target)) ([Windows.Devices.Radios.RadioAccessStatus])
                $script:wifiOn = ($r.State -eq [Windows.Devices.Radios.RadioState]::On)
            } elseif ($kindStr -eq 'BT' -and $r.Kind -eq [Windows.Devices.Radios.RadioKind]::Bluetooth) {
                $target = if ($r.State -eq [Windows.Devices.Radios.RadioState]::On) { [Windows.Devices.Radios.RadioState]::Off } else { [Windows.Devices.Radios.RadioState]::On }
                $null = Await ($r.SetStateAsync($target)) ([Windows.Devices.Radios.RadioAccessStatus])
                $script:btOn = ($r.State -eq [Windows.Devices.Radios.RadioState]::On)
            }
        }
        RefreshRadios
    } catch {}
}

RefreshRadios

while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { break }
    $cmd = $line.Trim()
    try {
        if ($cmd -eq 'NET') {
            $rx = [long]0; $tx = [long]0
            foreach ($n in [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
                if ($n.OperationalStatus -eq 'Up' -and $n.NetworkInterfaceType -ne 'Loopback' -and $n.GetIPProperties().GatewayAddresses.Count -gt 0) {
                    $st = $n.GetIPStatistics(); $rx += $st.BytesReceived; $tx += $st.BytesSent
                }
            }
            Write-Output ('{"net":{"rx":' + $rx + ',"tx":' + $tx + '}}')
            continue
        }
        if ($cmd.StartsWith('VOL:')) {
            $v = [int]($cmd.Substring(4))
            [WinAudioBright]::SetVolume($v)
        } elseif ($cmd -eq 'MUTE:TOGGLE') {
            $m = [WinAudioBright]::GetMute()
            [WinAudioBright]::SetMute(-not $m)
        } elseif ($cmd.StartsWith('BRI:')) {
            $b = [int]($cmd.Substring(4))
            $curBri = [math]::Max(5, [math]::Min(100, $b))
            try {
                $mObj = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods -ErrorAction Stop | Select-Object -First 1
                if ($null -ne $mObj) {
                    Invoke-CimMethod -InputObject $mObj -MethodName WmiSetBrightness -Arguments @{Timeout=1; Brightness=[byte]$curBri} -ErrorAction Stop | Out-Null
                } else {
                    [WinAudioBright]::SetGammaBrightness($curBri)
                }
            } catch {
                [WinAudioBright]::SetGammaBrightness($curBri)
            }
        } elseif ($cmd -eq 'WIFI:TOGGLE') {
            ToggleRadio 'WIFI'
        } elseif ($cmd -eq 'BT:TOGGLE') {
            ToggleRadio 'BT'
        } elseif ($cmd -eq 'STATUSX') {
            RefreshRadios
        }

        $vol = [WinAudioBright]::GetVolume()
        $muted = [WinAudioBright]::GetMute()

        $session = $mgr.GetCurrentSession()
        if ($null -eq $session) {
            $out = @{
                hasSession = $false
                volume = $vol
                muted = $muted
                brightness = $curBri
                wifiOn = $wifiOn
                wifiSsid = $wifiSsid
                btOn = $btOn
            } | ConvertTo-Json -Compress
            Write-Output $out
            continue
        }
        $info = $session.GetPlaybackInfo()
        $tl = $session.GetTimelineProperties()
        if ($cmd -eq 'TOGGLE') {
            $null = Await ($session.TryTogglePlayPauseAsync()) ([bool])
        } elseif ($cmd -eq 'PLAY') {
            $null = Await ($session.TryPlayAsync()) ([bool])
        } elseif ($cmd -eq 'PAUSE') {
            $null = Await ($session.TryPauseAsync()) ([bool])
        } elseif ($cmd -eq 'NEXT') {
            $canNext = $false
            try { $canNext = [bool]$info.Controls.IsNextEnabled } catch {}
            $ok = $false
            if ($canNext) {
                try { $ok = Await ($session.TrySkipNextAsync()) ([bool]) } catch {}
            } else {
                try { $ok = Await ($session.TrySkipNextAsync()) ([bool]) } catch {}
            }
            if ((-not $canNext -or -not $ok) -and $tl.EndTime.TotalSeconds -gt 3) {
                $endSec = [math]::Max(0, $tl.EndTime.TotalSeconds - 0.5)
                $endTicks = [int64]($endSec * 10000000)
                try { $null = Await ($session.TryChangePlaybackPositionAsync($endTicks)) ([bool]) } catch {}
            }
        } elseif ($cmd -eq 'PREV') {
            $canPrev = $false
            try { $canPrev = [bool]$info.Controls.IsPreviousEnabled } catch {}
            $ok = $false
            try { $ok = Await ($session.TrySkipPreviousAsync()) ([bool]) } catch {}
            if (-not $canPrev -or -not $ok) {
                try { $null = Await ($session.TryChangePlaybackPositionAsync([int64]0)) ([bool]) } catch {}
            }
        } elseif ($cmd.StartsWith('SEEK:')) {
            $sec = [double]($cmd.Substring(5))
            $ticks = [int64]($sec * 10000000)
            $null = Await ($session.TryChangePlaybackPositionAsync($ticks)) ([bool])
        } elseif ($cmd.StartsWith('REPEAT:')) {
            $rm = $cmd.Substring(7).ToUpper()
            try {
                if ($rm -eq 'LIST') {
                    $null = Await ($session.TryChangeAutoRepeatModeAsync([Windows.Media.MediaPlaybackAutoRepeatMode]::List)) ([bool])
                } elseif ($rm -eq 'TRACK') {
                    $null = Await ($session.TryChangeAutoRepeatModeAsync([Windows.Media.MediaPlaybackAutoRepeatMode]::Track)) ([bool])
                } else {
                    $null = Await ($session.TryChangeAutoRepeatModeAsync([Windows.Media.MediaPlaybackAutoRepeatMode]::None)) ([bool])
                }
            } catch {}
        }

        $isSkipCmd = ($cmd -eq 'NEXT' -or $cmd -eq 'PREV')
        $info = $session.GetPlaybackInfo()
        $tl = $session.GetTimelineProperties()
        $props = Await ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
        $title = if ($props.Title) { $props.Title } else { "" }
        $artist = if ($props.Artist) { $props.Artist } else { "" }
        $appId = if ($session.SourceAppUserModelId) { $session.SourceAppUserModelId } else { "" }
        $trackKey = "$appId|$title|$artist"

        if (-not $isSkipCmd -and $trackKey -ne $lastTrackKey) {
            $lastTrackKey = $trackKey
            $cachedThumb = ""
            if ($null -ne $props.Thumbnail) {
                try {
                    $winStream = Await ($props.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
                    if ($null -ne $winStream) {
                        $netStream = $asStreamMethod.Invoke($null, @($winStream))
                        $ms = New-Object System.IO.MemoryStream
                        $netStream.CopyTo($ms)
                        $cachedThumb = "data:image/jpeg;base64," + [Convert]::ToBase64String($ms.ToArray())
                        $ms.Dispose()
                        $netStream.Dispose()
                    }
                } catch {}
            }
        }

        $isPlaying = ($info.PlaybackStatus.ToString() -eq 'Playing')
        $calcPos = [math]::Max(0, $tl.Position.TotalSeconds)
        $calcDur = [math]::Max(0, $tl.EndTime.TotalSeconds)
        try {
            if ($isPlaying -and $null -ne $tl.LastUpdatedTime -and $tl.LastUpdatedTime.Year -gt 2000) {
                $elapsed = ([DateTimeOffset]::UtcNow - $tl.LastUpdatedTime).TotalSeconds
                if ($elapsed -gt 0 -and $elapsed -lt 86400) {
                    $calcPos = $calcPos + $elapsed
                }
            }
        } catch {}
        if ($calcDur -gt 0 -and $calcPos -gt $calcDur) {
            $calcPos = $calcDur
        }

        $out = @{
            hasSession = $true
            playing = $isPlaying
            app = $appId
            title = $title
            artist = $artist
            position = [math]::Round($calcPos, 2)
            duration = [math]::Round($calcDur, 2)
            thumbnail = $cachedThumb
            volume = $vol
            muted = $muted
            brightness = $curBri
            wifiOn = $wifiOn
            wifiSsid = $wifiSsid
            btOn = $btOn
        } | ConvertTo-Json -Compress
        Write-Output $out
    } catch {
        Write-Output '{"hasSession":false}'
    }
}
`;

let statusInFlight = false;
let statusSentAt = 0;
let pollCount = 0;
const mediaFollowUpTimers = [];

function clearMediaFollowUps() {
  while (mediaFollowUpTimers.length) {
    clearTimeout(mediaFollowUpTimers.pop());
  }
}

function sendStatusIfIdle(force = false) {
  if (!smtcProc || !smtcProc.stdin.writable || isDeepSleeping) return;
  if (!force && statusInFlight && (Date.now() - statusSentAt < 3500)) return;
  const cmd = (!force && hubState.isOpen && hubState.tab === 'control' && (++pollCount % 12 === 0)) ? 'STATUSX' : 'STATUS';
  statusInFlight = true;
  statusSentAt = Date.now();
  smtcProc.stdin.write(cmd + '\n');
}

let smtcRestarts = 0;
function startSmtcBridge() {
  if (smtcProc) return;
  statusInFlight = false;
  try {
    smtcProc = spawn('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy', 'Bypass',
      '-Command', SMTC_PS_SCRIPT
    ], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });

    let buf = '';
    smtcProc.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let nl;
      while ((nl = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line.startsWith('{')) {
          try {
            const data = JSON.parse(line);
            if (data.net) { if (netUi) netUi.counters(data.net); continue; }
            statusInFlight = false;
            const mediaChanged =
              data.hasSession !== smtcState.hasSession ||
              data.playing !== smtcState.playing ||
              data.title !== smtcState.title ||
              data.artist !== smtcState.artist ||
              Math.abs((data.position || 0) - (smtcState.position || 0)) > 0.5;
            smtcState = Object.assign({
              hasSession: false, playing: false, app: '', title: '', artist: '', position: 0, duration: 0, thumbnail: ''
            }, data);
            hubState.mediaHasSession = Boolean(smtcState.hasSession);
            hubState.mediaPlaying = Boolean(smtcState.playing);
            if (mediaChanged) {
              sendToHub('media:updated', smtcState);
            }

            if (typeof data.volume === 'number') {
              const ctrlChanged =
                data.volume !== controlState.volume ||
                data.muted !== controlState.muted ||
                data.brightness !== controlState.brightness ||
                data.wifiOn !== controlState.wifiOn ||
                data.wifiSsid !== controlState.wifiSsid ||
                data.btOn !== controlState.btOn;
              controlState = {
                volume: data.volume,
                muted: Boolean(data.muted),
                brightness: data.brightness ?? controlState.brightness,
                wifiOn: Boolean(data.wifiOn),
                wifiSsid: data.wifiSsid || 'Wi-Fi',
                btOn: Boolean(data.btOn)
              };
              if (ctrlChanged) {
                sendToHub('control:updated', controlState);
              }
            }
          } catch {}
        }
      }
    });

    const proc = smtcProc;
    const startedAt = Date.now();
    const onBridgeDown = (reason) => {
      if (smtcProc !== proc) return; // dihentikan dengan sengaja
      stopSmtcBridge();
      if (Date.now() - startedAt > 60000) smtcRestarts = 0;
      log(`Bridge PowerShell berhenti: ${reason}`);
      if (isQuitting || isDeepSleeping || smtcRestarts >= 5) return;
      smtcRestarts++;
      setTimeout(() => { if (!isQuitting && !isDeepSleeping) startSmtcBridge(); }, 2000 * smtcRestarts);
    };
    proc.on('error', (err) => onBridgeDown(err.message));
    proc.on('exit', (code) => onBridgeDown(`kode ${code}`));
    proc.stdin.on('error', (err) => log(`Bridge stdin: ${err.message}`));

    if (smtcPollTimer) clearInterval(smtcPollTimer);
    let tick = 0;
    smtcPollTimer = setInterval(() => {
      // Saat panel tertutup dan tidak ada musik, cukup cek tiap 4,5 detik.
      // Tetap cek cepat 15 detik setelah musik terakhir main, supaya jeda ganti lagu
      // terbaca cepat dan headphone maskot tidak ikut dilepas.
      if (smtcState.playing) lastPlayingAt = Date.now();
      const recent = Date.now() - lastPlayingAt < 15000;
      if (!hubState.isOpen && !smtcState.playing && !recent && ++tick % 3 !== 0) return;
      sendStatusIfIdle();
    }, 1500);
  } catch (err) {
    log(`Bridge gagal dibuka: ${err.message}`);
  }
}

function stopSmtcBridge() {
  clearMediaFollowUps();
  statusInFlight = false;
  if (smtcPollTimer) {
    clearInterval(smtcPollTimer);
    smtcPollTimer = null;
  }
  if (smtcProc) {
    try { smtcProc.kill(); } catch {}
    smtcProc = null;
  }
}

function sendSmtcCommand(cmd) {
  if (smtcProc && smtcProc.stdin.writable) {
    statusInFlight = true;
    statusSentAt = Date.now();
    smtcProc.stdin.write(cmd + '\n');
    const isMediaCmd = cmd === 'TOGGLE' || cmd === 'PLAY' || cmd === 'PAUSE' || cmd === 'NEXT' || cmd === 'PREV' || cmd.startsWith('SEEK:') || cmd.startsWith('REPEAT:');
    if (isMediaCmd) {
      clearMediaFollowUps();
      for (const delay of [160, 420, 850, 1500, 2400]) {
        mediaFollowUpTimers.push(setTimeout(() => {
          sendStatusIfIdle(delay <= 500);
        }, delay));
      }
    }
  }
}

// ------------------------------------------------------------
//  Deteksi Pintar Aplikasi Desktop PC vs Web Default (Tanpa Input Path!)
// ------------------------------------------------------------
function findShortcutInStartMenu(matchTerms, excludeTerms = []) {
  const roots = [
    path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(process.env.PROGRAMDATA || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs')
  ];
  for (const r of roots) {
    if (!r || !fs.existsSync(r)) continue;
    let stack = [r];
    let depth = 0;
    while (stack.length && depth < 3) {
      const nextStack = [];
      for (const dir of stack) {
        try {
          const entries = fs.readdirSync(dir, { withFileTypes: true });
          for (const ent of entries) {
            const full = path.join(dir, ent.name);
            if (ent.isDirectory()) {
              nextStack.push(full);
            } else if (ent.isFile() && ent.name.toLowerCase().endsWith('.lnk')) {
              const lower = ent.name.toLowerCase();
              const hasMatch = matchTerms.some(t => lower.includes(t));
              const hasExclude = excludeTerms.some(t => lower.includes(t));
              if (hasMatch && !hasExclude) {
                return full;
              }
            }
          }
        } catch {}
      }
      stack = nextStack;
      depth++;
    }
  }
  return null;
}

function launchMediaPlatform(platform = 'ytm') {
  try {
    const p = String(platform || 'ytm').toLowerCase();

    if (p === 'ytm') {
      if (fs.existsSync(YTM_SHORTCUT_PATH)) {
        shell.openPath(YTM_SHORTCUT_PATH);
        return true;
      }
      const lnk = findShortcutInStartMenu(['youtube music', 'yt music', 'ytmd']);
      if (lnk) {
        shell.openPath(lnk);
        return true;
      }
      shell.openExternal('https://music.youtube.com');
      return true;
    }

    if (p === 'spotify') {
      const lnk = findShortcutInStartMenu(['spotify']);
      if (lnk) {
        shell.openPath(lnk);
        return true;
      }
      const appDataSpotify = path.join(process.env.APPDATA || '', 'Spotify', 'Spotify.exe');
      const localAppsSpotify = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WindowsApps', 'Spotify.exe');
      if (fs.existsSync(appDataSpotify)) {
        shell.openPath(appDataSpotify);
        return true;
      }
      if (fs.existsSync(localAppsSpotify)) {
        shell.openPath(localAppsSpotify);
        return true;
      }
      shell.openExternal('https://open.spotify.com');
      return true;
    }

    if (p === 'youtube') {
      const lnk = findShortcutInStartMenu(['youtube'], ['music']);
      if (lnk) {
        shell.openPath(lnk);
        return true;
      }
      shell.openExternal('https://www.youtube.com');
      return true;
    }
  } catch {}
  return false;
}

function launchLocalYouTubeMusic() {
  return launchMediaPlatform('ytm');
}

// ------------------------------------------------------------
//  Animasi Banting Granat & Ledakan Asap Kartun Saat Tutup Kina + Uninstall
// ------------------------------------------------------------
let isPlayingExitGrenade = false;
function quitKinaWithGrenade() {
  if (isPlayingExitGrenade) return;
  isPlayingExitGrenade = true;
  isQuitting = true;
  clearAgyTimers();

  // 1. Tutup panel Hub segera agar fokus ke animasi Kina banting granat
  if (hubState.isOpen || hubState.isOpening) {
    cancelGenieAnimation();
    hubState.isOpen = false;
    hubState.isOpening = false;
    hubState.isClosing = false;
    if (hubWindow && !hubWindow.isDestroyed()) {
      try { hubWindow.hide(); } catch {}
    }
  }

  // 2. Pastikan Kina tampil di layar untuk membanting granat asap
  if (!mascotWindow || mascotWindow.isDestroyed()) {
    stopSmtcBridge();
    app.exit(0);
    return;
  }
  try { mascotWindow.webContents.setBackgroundThrottling(false); } catch {}
  if (!mascotWindow.isVisible()) {
    mascotWindow.showInactive();
  }
  enforceMascotTopmost();
  sendToMascot('mascot:grenade-exit');

  // 3. Tunggu sampai granat dibanting, meledak, Kina menghilang, dan asap habis memudar
  setTimeout(() => {
    stopSmtcBridge();
    app.exit(0);
  }, 2450);
}

function triggerUninstallKina() {
  try {
    const candidates = [
      path.join(INSTALL_ROOT, 'Uninstall.exe'),
      path.join(INSTALL_ROOT, 'unins000.exe'),
      path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Kina Pro', 'Uninstall.exe'),
      path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Kina Pro', 'unins000.exe')
    ];
    for (const exe of candidates) {
      if (exe && fs.existsSync(exe)) {
        const child = spawn(exe, [], {
          cwd: os.tmpdir(),
          detached: true,
          stdio: 'ignore'
        });
        child.on('error', (err) => log(`Uninstall gagal: ${err.message}`));
        child.unref();
        setTimeout(() => {
          isQuitting = true;
          stopSmtcBridge();
          app.exit(0);
        }, 250);
        return true;
      }
    }
  } catch {}
  return false;
}

// ------------------------------------------------------------
//  Jembatan AI: sinyal hook Claude Code (127.0.0.1:47322 / POST /agy)
//  Alamat /agy dipertahankan supaya pengaturan hook yang sudah terpasang tetap jalan
// ------------------------------------------------------------
const AGY_PORT = Number(process.env.KINAPRO_AGY_PORT) || 47322; // lingkungan uji boleh memakai port lain
// Keadaan jembatan untuk kartu Pengaturan: pendengar jalan atau tidak, dan kapan Claude terakhir mengirim sinyal
const agyStatus = { listening: false, error: '', rejectedAt: 0, seen: { Claude: Number((prefs['agy.seen'] || {}).Claude) || 0 } };
function noteAgySeen() {
  const now = Date.now();
  const before = agyStatus.seen.Claude;
  agyStatus.seen.Claude = now;
  if (now - before > 10 * 60000) setPref('agy.seen', { ...agyStatus.seen }); // cukup sesekali ditulis ke disk
  if (now - before > 5000) sendToHub('agy:status', agyStatus);
}
ipcMain.handle('agy:status', () => agyStatus);
let agyServer = null;
let agyMode = 'idle';
let agyHoldUntil = 0;
let agyHoldTimer = null;
let agyQueuedMode = null;
let agyLongTimer = null;
let agyAttentionTimer = null;
let agyResetTimer = null;
let agyDoneIdleTimer = null;

function clearAgyTimers() {
  if (agyHoldTimer) { clearTimeout(agyHoldTimer); agyHoldTimer = null; }
  if (agyLongTimer) { clearTimeout(agyLongTimer); agyLongTimer = null; }
  if (agyAttentionTimer) { clearTimeout(agyAttentionTimer); agyAttentionTimer = null; }
  if (agyResetTimer) { clearTimeout(agyResetTimer); agyResetTimer = null; }
  if (agyDoneIdleTimer) { clearTimeout(agyDoneIdleTimer); agyDoneIdleTimer = null; }
  agyHoldUntil = 0;
  agyQueuedMode = null;
}

function applyAgyModeNow(mode) {
  agyMode = mode;
  sendToMascot('mascot:agy-state', { mode });

  if (agyLongTimer) { clearTimeout(agyLongTimer); agyLongTimer = null; }
  if (agyAttentionTimer) { clearTimeout(agyAttentionTimer); agyAttentionTimer = null; }
  if (agyResetTimer) { clearTimeout(agyResetTimer); agyResetTimer = null; }
  if (agyDoneIdleTimer) { clearTimeout(agyDoneIdleTimer); agyDoneIdleTimer = null; }

  const isActive = mode === 'thinking' || mode === 'typing' || mode === 'detective' || mode === 'busy';
  if (isActive) {
    // tetap memakai gerakan yang sedang berjalan sampai ada kejadian baru
    agyAttentionTimer = setTimeout(() => {
      agyAttentionTimer = null;
      if (agyMode === 'thinking' || agyMode === 'typing' || agyMode === 'detective' || agyMode === 'busy') {
        agyMode = 'attention';
        sendToMascot('mascot:agy-state', { mode: 'attention' });
      }
    }, 45000);

    agyResetTimer = setTimeout(() => {
      agyResetTimer = null;
      clearAgyTimers();
      agyMode = 'idle';
      sendToMascot('mascot:agy-state', { mode: 'idle' });
    }, 600000);
  } else if (mode === 'done') {
    agyDoneIdleTimer = setTimeout(() => {
      agyDoneIdleTimer = null;
      if (agyMode === mode) {
        agyMode = 'idle';
        sendToMascot('mascot:agy-state', { mode: 'idle' });
      }
    }, 4000);
  }
}

function setAgyMode(mode, opts = {}) {
  if (opts.immediate) {
    if (agyHoldTimer) { clearTimeout(agyHoldTimer); agyHoldTimer = null; }
    agyHoldUntil = 0;
    agyQueuedMode = null;
    applyAgyModeNow(mode);
    return;
  }

  const now = Date.now();
  if (now < agyHoldUntil) {
    agyQueuedMode = mode;
    if (agyHoldTimer) clearTimeout(agyHoldTimer);
    agyHoldTimer = setTimeout(() => {
      agyHoldTimer = null;
      const next = agyQueuedMode;
      agyQueuedMode = null;
      agyHoldUntil = 0;
      if (next) applyAgyModeNow(next);
    }, Math.max(10, agyHoldUntil - now));
    return;
  }

  if (opts.minHoldMs && opts.minHoldMs > 0) {
    agyHoldUntil = now + opts.minHoldMs;
    if (agyHoldTimer) { clearTimeout(agyHoldTimer); agyHoldTimer = null; }
    agyQueuedMode = null;
  } else {
    agyHoldUntil = 0;
  }
  applyAgyModeNow(mode);
}

// Pilih animasi dari nama alat (Claude Code: Read, Edit, Bash)
function agyModeForTool(rawName) {
  const name = String(rawName || '').toLowerCase();
  if (/run_command|command|terminal|shell|workflow|bash|powershell/.test(name)) return 'busy';
  if (/read|view|list|search|grep|glob|find|fetch|get_|query|lookup|^ls$|webfetch|websearch/.test(name)) return 'detective';
  return 'typing'; // write, edit, replace, create, patch, apply, dan alat lain
}

// Hook HTTP Claude Code: hook_event_name + tool_name. Sinyal dari program lain diabaikan
function handleAgyEvent(ev) {
  if (!ev || typeof ev !== 'object' || typeof ev.hook_event_name !== 'string') return;
  noteAgySeen();
  if (prefs['agy.react'] === false) return;
  if (isDeepSleeping || isEnteringSleep) return;
  if (!mascotWindow || mascotWindow.isDestroyed() || !mascotWindow.isVisible()) return;

  const evt = ev.hook_event_name;
  if (evt === 'UserPromptSubmit') {
    setAgyMode('thinking');
  } else if (evt === 'PreToolUse') {
    setAgyMode(agyModeForTool(ev.tool_name), { minHoldMs: 1200 });
  } else if (evt === 'Notification') {
    setAgyMode('attention', { immediate: true });
  } else if (evt === 'Stop') {
    setAgyMode('done', { immediate: true });
  }
}

function startAgyServer() {
  if (agyServer) return;
  try {
    agyServer = http.createServer((req, res) => {
      if (req.method !== 'POST' || !req.url || !req.url.startsWith('/agy')) {
        res.statusCode = 404;
        res.end();
        return;
      }
      // Tolak permintaan dari halaman web (Origin), host selain loopback, dan tanpa token yang benar
      const host = String(req.headers.host || '');
      if (req.headers.origin || !/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(host)) {
        res.statusCode = 403;
        res.end();
        return;
      }
      if (!agyTokenMatches(req.headers['x-kina-token'])) {
        agyStatus.rejectedAt = Date.now();
        sendToHub('agy:status', agyStatus);
        res.statusCode = 401;
        res.end();
        return;
      }
      let size = 0;
      const chunks = [];
      let aborted = false;
      req.on('data', (chunk) => {
        if (aborted) return;
        size += chunk.length;
        if (size > 65536) {
          aborted = true;
          chunks.length = 0;
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        res.statusCode = 204;
        res.end();
        if (aborted || !chunks.length) return;
        const body = Buffer.concat(chunks).toString('utf8');
        try {
          handleAgyEvent(JSON.parse(body));
        } catch {}
      });
      req.on('error', () => {
        try { res.end(); } catch {}
      });
    });
    agyServer.on('listening', () => { agyStatus.listening = true; agyStatus.error = ''; sendToHub('agy:status', agyStatus); });
    agyServer.on('error', (err) => {
      const text = err.code === 'EADDRINUSE' ? `Port ${AGY_PORT} dipakai program lain` : 'Jembatan tidak bisa dibuka (' + (err.code || err.message) + ')';
      if (agyStatus.error !== text) log('Jembatan AI: ' + text);
      agyStatus.listening = false;
      agyStatus.error = text;
      sendToHub('agy:status', agyStatus);
      // dicoba lagi tiap menit: program yang memakai port itu mungkin sudah ditutup
      setTimeout(() => { if (!isQuitting && agyServer && !agyServer.listening) agyServer.listen(AGY_PORT, '127.0.0.1'); }, 60000);
    });
    agyServer.listen(AGY_PORT, '127.0.0.1');
  } catch {}
}

// ------------------------------------------------------------
//  System Tray & Context Menu (Kina)
// ------------------------------------------------------------
function createEyeglassesTrayIcon() {
  const size = 32;
  const buf = Buffer.alloc(size * size * 4, 0);

  function setPx(x, y, r, g, b, a) {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= size || iy < 0 || iy >= size) return;
    const idx = (iy * size + ix) * 4;
    buf[idx] = b;
    buf[idx + 1] = g;
    buf[idx + 2] = r;
    buf[idx + 3] = Math.max(buf[idx + 3], a);
  }

  function drawCircleRing(cx, cy, radius, thickness) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const d = Math.hypot(x - cx, y - cy);
        const diff = Math.abs(d - radius);
        if (diff <= thickness) {
          const alpha = Math.round(Math.max(0, Math.min(1, (thickness - diff + 0.5))) * 255);
          setPx(x, y, 255, 255, 255, alpha);
        }
      }
    }
  }

  drawCircleRing(9, 17, 5.8, 1.5);
  drawCircleRing(23, 17, 5.8, 1.5);
  for (let x = 14; x <= 18; x++) {
    setPx(x, 15, 255, 255, 255, 255);
    setPx(x, 16, 255, 255, 255, 255);
  }
  for (let i = 0; i < 6; i++) {
    setPx(3 + i * 0.4, 14 - i * 0.8, 255, 255, 255, 230);
    setPx(29 - i * 0.4, 14 - i * 0.8, 255, 255, 255, 230);
  }

  const bmp = nativeImage.createFromBitmap(buf, { width: size, height: size, scaleFactor: 1.0 });
  return nativeImage.createFromBuffer(bmp.toPNG());
}

function buildContextMenu() {
  const tabs = [
    { id: 'control', title: 'Pusat Kontrol' },
    { id: 'tasks', title: 'Tugas' },
    { id: 'focus', title: 'Fokus' },
    { id: 'notes', title: 'Catatan' },
    { id: 'calc', title: 'Kalkulator' },
    { id: 'calendar', title: 'Kalender' },
    { id: 'music', title: 'Musik' },
    { id: 'shelf', title: 'Rak Paste' },
    { id: 'kode', title: 'Kode' },
    { id: 'system', title: 'Sistem' },
    { id: 'docs', title: 'Dokumen' },
    { id: 'settings', title: 'Customize' },
    { id: 'prefs', title: 'Pengaturan' }
  ];

  const template = [
    {
      label: isDeepSleeping ? 'Bangunkan Kina (Ctrl+Alt+P)' : (hubState.isOpen ? 'Tutup panel' : 'Buka panel'),
      accelerator: 'Control+Alt+P',
      click: () => toggleHub()
    },
    { type: 'separator' }
  ];

  if (!isDeepSleeping) {
    template.push({
      label: hubState.pomoRunning
        ? 'Jeda Pomodoro'
        : `Mulai Pomodoro (${hubState.pomoTimeStr})`,
      click: () => sendToHub('menu:toggle-pomo')
    });

    if (hubState.mediaHasSession) {
      template.push({
        label: hubState.mediaPlaying ? 'Jeda Musik' : 'Putar Musik',
        click: () => sendSmtcCommand('TOGGLE')
      });
    }

    if (hubState.ambientLabel) {
      template.push({
        label: `Hentikan suara ${hubState.ambientLabel.toLowerCase()}`,
        click: () => sendToHub('menu:stop-ambient')
      });
    }

    template.push({ type: 'separator' });

    for (const t of tabs) {
      template.push({
        label: `Buka ${t.title}`,
        click: () => {
          if (hubState.isOpen) {
            sendToHub('hub:switch-tab', t.id);
          } else {
            openHub(t.id);
          }
        }
      });
    }

    template.push(
      { type: 'separator' },
      {
        label: prefs['mascot.visible'] ? 'Sembunyikan karakter' : 'Tampilkan karakter',
        click: () => setMascotVisible(!prefs['mascot.visible'])
      },
      {
        label: '🌙 Tidurkan Kina (Pakai Topi Tidur & Hemat Daya)',
        click: () => enterDeepSleepMode()
      }
    );
  }

  template.push(
    {
      label: '⏻ Tutup Proses Kina Sepenuhnya (Granat Asap 💥)',
      click: () => quitKinaWithGrenade()
    }
  );

  return Menu.buildFromTemplate(template);
}

function setupTray() {
  let trayImg = null;
  if (fs.existsSync(ICON_PATH)) {
    try {
      const loaded = nativeImage.createFromPath(ICON_PATH);
      if (loaded && !loaded.isEmpty()) {
        trayImg = loaded;
      }
    } catch {}
  }
  if (!trayImg) {
    trayImg = createEyeglassesTrayIcon();
  }
  tray = new Tray(trayImg);
  tray.setToolTip('Kina — klik untuk buka, klik kanan untuk menu');
  tray.on('click', () => toggleHub());
  tray.on('right-click', () => {
    tray.popUpContextMenu(buildContextMenu());
  });
}

function setMascotVisible(visible) {
  setPref('mascot.visible', Boolean(visible));
  if (!mascotWindow || mascotWindow.isDestroyed()) return;
  if (visible) {
    if (hubState.isOpen) positionHub({ instant: true });
    const size = getMascotSize();
    const b = mascotWindow.getBounds();
    const clamped = clampMascotWindow(b.x, b.y);
    setWindowBoundsLocked(mascotWindow, clamped.x, clamped.y, size.width, size.height);
    mascotMouseActive = null; // Paksa re-sync WS_EX_TRANSPARENT setelah showInactive
    mascotWindow.showInactive();
    mascotWindow.setIgnoreMouseEvents(false);
    mascotMouseActive = true;
    enforceMascotTopmost();
    setTimeout(enforceMascotTopmost, 60);
    setTimeout(enforceMascotTopmost, 200);
    sendToMascot('mascot:set-open', { open: hubState.isOpen, toRight: hubState.opensToRight });
    sendToMascot('mascot:celebrate');
  } else {
    isDraggingMascot = false;
    didMoveMascot = false;
    mascotMouseActive = false;
    mascotWindow.setIgnoreMouseEvents(true);
    mascotWindow.hide();
    if (hubState.isOpen) positionHub({ instant: true });
  }
  updateMouseThrough();
  sendToHub('prefs:updated', prefs);
}

function setMascotScale(scale) {
  const s = Number(scale) || 1.0;
  setPref('mascot.scale', s);

  if (mascotScaleSettleTimer) {
    clearTimeout(mascotScaleSettleTimer);
    mascotScaleSettleTimer = null;
  }

  if (mascotWindow && !mascotWindow.isDestroyed()) {
    sendToMascot('mascot:set-scale', { scale: s, animate: true });
    if (hubState.isOpen) {
      positionHub({ animateX: true });
    }
    mascotScaleSettleTimer = setTimeout(() => {
      mascotScaleSettleTimer = null;
      if (!mascotWindow || mascotWindow.isDestroyed()) return;
      const b = mascotWindow.getBounds();
      const clamped = clampMascotWindow(b.x, b.y);
      if (clamped.x !== b.x || clamped.y !== b.y) {
        tweenWindowPosition(mascotWindow, clamped.x, clamped.y, 220);
        setPref('mascot.x', clamped.x);
        setPref('mascot.y', clamped.y);
      }
    }, 460);
  }

  sendToHub('prefs:updated', prefs);
}

// ------------------------------------------------------------
//  Pembacaan Sistem Windows (CPU, RAM, Disk, Uptime)
// ------------------------------------------------------------
let lastCpuTicks = null;
let alertMonitor = null;

function sampleCpuTicks() {
  const cpus = os.cpus();
  let used = 0;
  let total = 0;
  for (const cpu of cpus) {
    const t = cpu.times;
    const u = t.user + t.sys + t.irq + t.nice;
    used += u;
    total += u + t.idle;
  }
  return { used, total };
}

function getSystemSample() {
  let cpuLoad = 0;
  const cur = sampleCpuTicks();
  if (lastCpuTicks && cur.total > lastCpuTicks.total) {
    const du = cur.used - lastCpuTicks.used;
    const dt = cur.total - lastCpuTicks.total;
    cpuLoad = Math.min(1, Math.max(0, du / Math.max(dt, 1)));
  }
  lastCpuTicks = cur;

  const memTotal = os.totalmem();
  const memFree = os.freemem();
  const memUsed = Math.max(0, memTotal - memFree);

  let diskFree = 0;
  let diskTotal = 1;
  try {
    const rootPath = path.parse(process.cwd()).root || 'C:\\';
    if (fs.statfsSync) {
      const st = fs.statfsSync(rootPath);
      diskFree = Number(st.bavail) * Number(st.bsize);
      diskTotal = Number(st.blocks) * Number(st.bsize);
    }
  } catch {}

  const uptime = os.uptime();
  const load = cpuLoad > 0.88 ? 'heavy' : (cpuLoad > 0.65 ? 'busy' : 'normal');

  return { cpu: cpuLoad, memUsed, memTotal, diskFree, diskTotal, uptime, load };
}

lastCpuTicks = sampleCpuTicks();

// ------------------------------------------------------------
//  Helper HTTP/HTTPS Fetch
// ------------------------------------------------------------
// ------------------------------------------------------------
//  IPC Handlers
// ------------------------------------------------------------
ipcMain.handle('storage:load', (_e, fileName, fallback) => (isStorageFile(fileName) ? loadJSON(fileName, fallback) : fallback));
ipcMain.handle('storage:save', (_e, fileName, data, seenRev) => {
  if (!isStorageFile(fileName)) return false;
  const r = sync ? sync.onSave(fileName, data, seenRev) : { data, reload: false };
  const ok = saveJSON(fileName, r.data);
  // panel belum memuat hasil sync terakhir: daftarnya sudah digabung, minta dimuat ulang
  if (ok && r.reload) sendToHub('sync:applied', { rev: sync.rev(), files: [fileName] });
  return ok;
});

// ---------- Akun & Sinkronisasi (Google Drive milik pengguna) ----------
function setupSync() {
  let client = null;
  try { client = JSON.parse(fs.readFileSync(path.join(__dirname, 'google_client.json'), 'utf8')); client = client.installed || client; } catch { /* fitur tidak aktif */ }
  // server tiruan hanya untuk pengujian di npm start, tidak pernah di versi terpasang
  const mock = path.basename(process.execPath).toLowerCase() !== 'kinapro.exe' && process.env.KINAPRO_GOOGLE_MOCK;
  if (mock) client = { client_id: 'uji', client_secret: 'uji' };
  sync = createSync({
    dataDir: DATA_DIR, loadJSON, saveJSON, log, client,
    endpoints: mock ? { auth: mock + '/auth', token: mock + '/token', drive: mock + '/drive', upload: mock + '/upload' } : null,
    fetch: (url, opt) => net.fetch(url, { ...opt, credentials: 'omit', cache: 'no-store' }),
    openExternal: (url) => shell.openExternal(url),
    crypt: {
      available: () => safeStorage.isEncryptionAvailable(),
      encrypt: (text) => safeStorage.encryptString(text),
      decrypt: (buf) => safeStorage.decryptString(buf)
    },
    getPrefs: () => prefs,
    prefDefaults: defaultPrefs,
    applyPrefs: (p) => {
      Object.assign(prefs, p);
      saveJSON('prefs.json', prefs);
      sendToMascot('prefs:updated', prefs);
      sendToHub('prefs:updated', prefs);
    },
    onApplied: (rev, files) => sendToHub('sync:applied', { rev, files }),
    onStatus: (s) => sendToHub('sync:status', s),
    snapshot: (label) => { try { dataOps.snapshot(label); } catch (err) { log('Salinan pengaman gagal: ' + err.message); } }
  });
  sync.start();
  setInterval(() => { if (!isDeepSleeping) sync.nudge(4 * 60000); }, 5 * 60000);
  powerMonitor.on('resume', () => setTimeout(() => sync.nudge(60000), 20000));
  powerMonitor.on('unlock-screen', () => setTimeout(() => sync.nudge(60000), 5000));
}
ipcMain.handle('sync:status', () => (sync ? sync.status() : { configured: false, phase: 'out' }));
ipcMain.handle('sync:rev', () => (sync ? sync.rev() : 0));
ipcMain.handle('sync:now', () => (sync ? sync.sync() : false));
ipcMain.handle('sync:login', async () => {
  if (!sync) return { ok: false };
  const r = await sync.startLogin();
  if (r.ok) sendToMascot('mascot:flash-badge', { text: 'Akun tersambung ✓', seconds: 5, tint: 'rgba(22, 128, 74, 0.94)' });
  return r;
});
ipcMain.handle('sync:cancel', () => { if (sync) sync.cancelLogin('Masuk dibatalkan'); });
ipcMain.handle('sync:logout', () => (sync ? sync.logout() : { ok: false }));
ipcMain.handle('prefs:get-all', () => prefs);
ipcMain.handle('perf:low-ram-active', () => LOW_RAM);
ipcMain.handle('app:restart', () => {
  log('Restart untuk mengganti mode hemat RAM');
  stopSmtcBridge();
  setTimeout(() => {
    app.relaunch({ args: process.argv.slice(1).filter((a) => a !== '--updated') });
    app.exit(0);
  }, 200);
});
ipcMain.handle('prefs:set', (_e, key, value) => {
  setPref(key, value);
  if (key === 'genie.idleSec') scheduleGenieRelease();
  if (key === 'agy.react' && !value) {
    clearAgyTimers();
    agyMode = 'idle';
    sendToMascot('mascot:agy-state', { mode: 'idle' });
  }
  if (key === 'hub.quickSliders' && hubState.isOpen) {
    positionHub({ instant: true });
    updateMouseThrough();
  }
  sendToMascot('prefs:updated', prefs);
  sendToHub('prefs:updated', prefs);
  return prefs;
});

// ------------------------------------------------------------
//  Data: ekspor, impor, pemulihan
// ------------------------------------------------------------
async function runDialog(fn) {
  nativeDialogOpen = true;
  try {
    const parent = hubWindow && !hubWindow.isDestroyed() ? hubWindow : undefined;
    return await fn(parent);
  } finally {
    nativeDialogOpen = false;
  }
}

// Pertanyaan ya/tidak dari panel, tanpa membuat panel menutup sendiri
ipcMain.handle('ui:confirm', async (_e, m) => {
  const r = await runDialog((parent) => dialog.showMessageBox(parent, {
    type: 'warning', buttons: [String((m && m.yes) || 'Ya').slice(0, 40), 'Batal'], defaultId: 1, cancelId: 1,
    title: 'Kina Pro', message: String((m && m.text) || '').slice(0, 300), detail: String((m && m.detail) || '').slice(0, 400)
  }));
  return r.response === 0;
});

function relaunchAfterDataChange() {
  if (sync) sync.dataReplaced();
  log('Restart setelah perubahan data');
  setTimeout(() => {
    app.relaunch();
    app.exit(0);
  }, 400);
}

ipcMain.handle('data:export', async () => {
  try {
    const day = localDay();
    const dir = results.get();
    const files = dir ? results.list(dir) : [];
    let withResults = false;
    if (files.length) {
      const mb = (files.reduce((n, f) => n + f.bytes, 0) / 1048576).toFixed(1);
      const ask = await runDialog((parent) => dialog.showMessageBox(parent, {
        type: 'question', buttons: ['Ekspor', 'Batal'], defaultId: 0, cancelId: 1, title: 'Ekspor data',
        message: 'Ekspor semua data Kina Pro', checkboxLabel: `Sertakan folder Results (${files.length} berkas, ${mb} MB)`, checkboxChecked: true
      }));
      if (ask.response !== 0) return { canceled: true };
      withResults = ask.checkboxChecked;
    }
    const ext = withResults ? 'zip' : 'json';
    const res = await runDialog((parent) => dialog.showSaveDialog(parent, {
      title: 'Ekspor semua data Kina Pro',
      defaultPath: path.join(app.getPath('documents'), `KinaPro-Cadangan-${day}.${ext}`),
      filters: [{ name: 'Cadangan Kina Pro', extensions: [ext] }]
    }));
    if (res.canceled || !res.filePath) return { canceled: true };
    return { ok: true, ...dataOps.exportTo(res.filePath, withResults ? { dir, files } : null) };
  } catch (err) {
    log(`Ekspor gagal: ${err.message}`);
    return { error: err.message };
  }
});

ipcMain.handle('data:import', async () => {
  try {
    const pick = await runDialog((parent) => dialog.showOpenDialog(parent, {
      title: 'Impor cadangan Kina Pro',
      properties: ['openFile'],
      filters: [{ name: 'Cadangan Kina Pro', extensions: ['json', 'zip'] }]
    }));
    if (pick.canceled || !pick.filePaths[0]) return { canceled: true };
    const file = pick.filePaths[0];
    const parsed = dataOps.parseBundle(file); // validasi dulu agar kesalahan muncul sebelum konfirmasi
    const ask = await runDialog((parent) => dialog.showMessageBox(parent, {
      type: 'warning',
      buttons: ['Impor dan restart', 'Batal'],
      defaultId: 1,
      cancelId: 1,
      title: 'Impor data',
      message: 'Data Kina Pro saat ini akan diganti dengan isi cadangan.',
      detail: 'Salinan pengaman dibuat otomatis dan bisa dipulihkan dari Pengaturan. Kina Pro akan restart.'
    }));
    if (ask.response !== 0) return { canceled: true };
    let resultsTo = null;
    if (parsed.results.length) {
      const to = await pickResultsDir(`Taruh folder Results (${parsed.results.length} berkas) di…`, results.get() || parsed.resultsDir);
      if (!to) return { canceled: true };
      fs.mkdirSync(to, { recursive: true });
      resultsTo = { dir: to, freePath: results.freePath };
    }
    const result = dataOps.importFrom(file, resultsTo);
    if (resultsTo) results.set(resultsTo.dir);
    relaunchAfterDataChange();
    return { ok: true, ...result };
  } catch (err) {
    log(`Impor gagal: ${err.message}`);
    return { error: err.message };
  }
});

ipcMain.handle('data:list-backups', () => dataOps.listBackups());

ipcMain.handle('data:restore', async (_e, id) => {
  try {
    const known = dataOps.listBackups().find((b) => b.id === id);
    if (!known) return { error: 'Cadangan tidak ditemukan' };
    const ask = await runDialog((parent) => dialog.showMessageBox(parent, {
      type: 'warning',
      buttons: ['Pulihkan dan restart', 'Batal'],
      defaultId: 1,
      cancelId: 1,
      title: 'Pulihkan cadangan',
      message: `Pulihkan data dari cadangan ${known.label}?`,
      detail: 'Data sekarang disalin dulu sebagai salinan pengaman. Kina Pro akan restart.'
    }));
    if (ask.response !== 0) return { canceled: true };
    const result = dataOps.restoreBackup(id);
    relaunchAfterDataChange();
    return { ok: true, ...result };
  } catch (err) {
    log(`Pemulihan gagal: ${err.message}`);
    return { error: err.message };
  }
});

// ------------------------------------------------------------
//  Dokumen: PDF yang dilepas ke maskot
// ------------------------------------------------------------
const MAX_DROP_FILES = 50;
// pdf-lib memuat seluruh berkas ke memori, jadi batasnya dibuat sedang
const MAX_PDF_BYTES = 300 * 1024 * 1024;
const MAX_IMG_BYTES = 150 * 1024 * 1024;
const DOCS_JOB_TIMEOUT_MS = 5 * 60 * 1000;
const DOC_OPS = new Set(['pdfjpg', 'info', 'merge', 'split', 'rotate', 'remove', 'reorder', 'images', 'stamp', 'scanpdf', 'scanjpg', 'office', 'compress', 'digisign', 'imgcompress', 'imgedit', 'imgconvert', 'pagenum', 'watermark', 'redact', 'protect', 'unlock']);
const MAX_OFFICE_BYTES = 100 * 1024 * 1024;
let docsInbox = [];
let docsInboxSkipped = 0; // berkas beda jenis yang dilewati saat dilepas ke maskot
let docsJobRunning = false;
const { createResults, SUBDIRS } = require('./results');
const results = createResults({ dataDir: DATA_DIR });
let currentOutDir = null; // subfolder Results untuk pekerjaan yang sedang berjalan
let resultsMoving = false;
const docsOutputs = new Set(); // hanya hasil yang dibuat sesi ini boleh ditampilkan di Explorer

function validateFilePaths(list, extRe, maxBytes) {
  const accepted = [];
  let rejected = 0;
  for (const p of Array.isArray(list) ? list.slice(0, MAX_DROP_FILES) : []) {
    try {
      if (typeof p !== 'string' || !path.isAbsolute(p) || !extRe.test(p)) { rejected++; continue; }
      const st = fs.statSync(p);
      if (!st.isFile() || st.size > maxBytes) { rejected++; continue; }
      accepted.push({ path: p, name: path.basename(p), bytes: st.size });
    } catch {
      rejected++;
    }
  }
  return { accepted, rejected };
}
const validatePdfPaths = (list) => validateFilePaths(list, /\.pdf$/i, MAX_PDF_BYTES);
const IMG_EXT_RE = /\.(jpe?g|png|webp|gif|bmp|ico|avif|tiff?|heic|heif|hif|jxl|dng|cr2|cr3|nef|arw|orf|rw2)$/i;
const validateImagePaths = (list) => validateFilePaths(list, IMG_EXT_RE, MAX_IMG_BYTES);
// Berkas bermakro (.docm .xlsm .pptm) diterima; makro dimatikan saat konversi
const validateOfficePaths = (list) => validateFilePaths(list, /\.(docx?|docm|rtf|xlsx?|xlsm|pptx?|pptm)$/i, MAX_OFFICE_BYTES);
const validateByKind = (kind, list) => (kind === 'images' ? validateImagePaths(list) : kind === 'office' ? validateOfficePaths(list) : validatePdfPaths(list));

// Satu pekerjaan PDF di proses terpisah yang keluar setelah selesai
function runPdfWorker(job) {
  if (currentOutDir) job = { ...job, options: { ...job.options, outDir: currentOutDir } };
  return new Promise((resolve) => {
    let settled = false;
    let child;
    const done = (r) => { if (settled) return; settled = true; clearTimeout(timer); try { child && child.kill(); } catch { /* sudah keluar */ } resolve(r); };
    const timer = setTimeout(() => done({ ok: false, error: 'Pekerjaan terlalu lama dan dihentikan' }), DOCS_JOB_TIMEOUT_MS);
    try {
      child = utilityProcess.fork(path.join(__dirname, 'pdf_worker.js'), [], { serviceName: 'Kina PDF' });
    } catch (err) {
      return done({ ok: false, error: 'Tidak bisa memulai pekerja PDF: ' + err.message });
    }
    child.once('message', (m) => done(m && typeof m === 'object' ? m : { ok: false, error: 'Balasan pekerja tidak valid' }));
    child.once('exit', () => done({ ok: false, error: 'Pekerja PDF berhenti tiba-tiba' }));
    child.postMessage(job);
  });
}

// Jenis berkas yang diterima maskot dan tab Dokumen
const DROP_KINDS = [['pdf', /.pdf$/i], ['images', IMG_EXT_RE], ['office', /.(docx?|docm|rtf|xlsx?|xlsm|pptx?|pptm)$/i]];
const dropKindOf = (p) => { for (const [k, re] of DROP_KINDS) if (typeof p === 'string' && re.test(p)) return k; return null; };
const extOf = (p) => path.extname(String(p || '')).slice(1).toUpperCase().slice(0, 5);
const eatSignal = (inputs) => ({ type: 'pdf_eat_start', ext: extOf(Array.isArray(inputs) ? inputs[0] : ''), count: Array.isArray(inputs) ? inputs.length : 1 });

// Proses ditekan: berkasnya sudah dimakan saat masuk, jadi maskot langsung bekerja lalu mengeluarkan hasil
const workSignal = (inputs) => ({ ...eatSignal(inputs), type: 'doc_work_start' });

// Hasil yang dikeluarkan maskot: jenis berkas pertama dan jumlahnya
function outSignal(result) {
  const outs = result && result.ok && Array.isArray(result.outputs) ? result.outputs : [];
  return outs.length ? { ext: extOf(outs[0]), count: outs.length } : null;
}
function workEnd(result) {
  sendToMascot('mascot:action', { type: 'doc_work_end', ok: Boolean(result.ok), out: outSignal(result) });
}
// SCAN tidak "makan": halamannya sudah dipindai, maskot hanya mengeluarkan hasil
function scanOut(result) {
  sendToMascot('mascot:action', { type: 'doc_out', ok: Boolean(result.ok), out: outSignal(result) });
}

// Dilepas ke maskot: hanya satu jenis berkas sekali masuk (jenis berkas pertama yang dikenal); sisanya dilewati.
// Berkas masuk ke tab Dokumen; maskot memasukkannya lewat celah pengumpan lalu selesai.
ipcMain.handle('docs:mascot-drop', (_e, list) => {
  const arr = Array.isArray(list) ? list.slice(0, MAX_DROP_FILES) : [];
  const kind = arr.map(dropKindOf).find(Boolean) || null;
  if (!kind) return { accepted: 0, rejected: arr.length, kind: null };
  const same = arr.filter((p) => dropKindOf(p) === kind);
  const v = validateByKind(kind, same);
  const rejected = v.rejected + (arr.length - same.length);
  if (!v.accepted.length) return { accepted: 0, rejected, kind };
  // lepas kedua saat tab belum mengambil yang pertama: jenis sama digabung, jenis lain menggantikan
  const fresh = v.accepted.map((f) => ({ ...f, kind }));
  const keep = docsInbox.length && docsInbox[0].kind === kind ? docsInbox.filter((f) => !fresh.some((x) => x.path === f.path)) : [];
  docsInbox = keep.concat(fresh).slice(0, MAX_DROP_FILES);
  docsInboxSkipped = (keep.length ? docsInboxSkipped : 0) + rejected;
  log(`Berkas ${kind} dilepas ke maskot: ${v.accepted.length} diterima, ${rejected} dilewati`);
  openHub('docs');
  setTimeout(() => sendToHub('docs:inbox', docsInbox), 450);
  setTimeout(() => sendToMascot('mascot:action', { type: 'pdf_eat_end', ok: true }), 2900);
  return { accepted: v.accepted.length, rejected, kind };
});

ipcMain.handle('docs:take-inbox', () => { const r = { files: docsInbox, skipped: docsInboxSkipped }; docsInbox = []; docsInboxSkipped = 0; return r; });

ipcMain.handle('docs:pick', async (_e, kind) => {
  const filters = kind === 'images' ? [{ name: 'Gambar', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'ico', 'avif', 'tif', 'tiff', 'heic', 'heif', 'hif', 'jxl', 'dng', 'cr2', 'cr3', 'nef', 'arw', 'orf', 'rw2'] }]
    : kind === 'office' ? [{ name: 'Word, Excel, PowerPoint', extensions: ['docx', 'doc', 'docm', 'rtf', 'xlsx', 'xls', 'xlsm', 'pptx', 'ppt', 'pptm'] }]
      : [{ name: 'PDF', extensions: ['pdf'] }];
  const res = await runDialog((parent) => dialog.showOpenDialog(parent, {
    title: kind === 'images' ? 'Pilih gambar' : kind === 'office' ? 'Pilih dokumen Office' : 'Pilih PDF',
    properties: ['openFile', 'multiSelections'],
    filters
  }));
  if (res.canceled) return { canceled: true };
  const v = validateByKind(kind, res.filePaths);
  // dipilih lewat tombol: maskot memakan berkasnya sama seperti saat dilepas ke maskot
  if (v.accepted.length && !docsJobRunning && !scanRunning) {
    sendToMascot('mascot:action', eatSignal(v.accepted.map((f) => f.path)));
    setTimeout(() => sendToMascot('mascot:action', { type: 'pdf_eat_end', ok: true }), 2900);
  }
  return v;
});

ipcMain.handle('docs:validate', (_e, { kind, paths }) => validateByKind(kind, paths));

ipcMain.handle('docs:run', async (_e, req) => {
  if (!req || !DOC_OPS.has(req.op)) return { ok: false, error: 'Perintah tidak dikenal' };
  if (docsJobRunning || resultsMoving) return { ok: false, error: 'Masih ada pekerjaan berjalan' };
  const sub = SUBDIRS[req.op];
  if (!sub) return runDocs(req);
  const root = results.get();
  if (!root) return { ok: false, error: 'Pilih lokasi folder hasil dulu' };
  const target = path.join(root, sub);
  try { fs.mkdirSync(target, { recursive: true }); } catch { return { ok: false, error: 'Folder hasil tidak bisa dipakai. Cek drive-nya atau pilih lokasi lain' }; }
  currentOutDir = target;
  try { return await runDocs(req); } catch (err) {
    log('Pekerjaan dokumen gagal: ' + ((err && err.stack) || err));
    const failed = { ok: false, error: 'Pekerjaan gagal dijalankan' };
    workEnd(failed); // maskot tidak boleh tertinggal di pose bekerja
    return failed;
  } finally { currentOutDir = null; }
});

async function runDocs(req) {
  const opts = req.options && typeof req.options === 'object' ? req.options : {};
  const clean = {};
  for (const k of ['mode', 'every', 'ranges', 'degrees', 'pages', 'order', 'size', 'kind', 'text', 'position', 'scale', 'opacity', 'color', 'level', 'reason', 'visible', 'format', 'start', 'angle', 'fontsize', 'password']) {
    if (typeof opts[k] === 'string' || typeof opts[k] === 'number') clean[k] = String(opts[k]).slice(0, 4000);
  }
  if (opts.date === true) clean.date = true;
  let op = req.op;
  let inputs;
  let imgTempWork = null;
  if (op === 'pdfjpg') {
    const v = validatePdfPaths(req.inputs);
    if (v.accepted.length !== 1 || v.rejected) return { ok: false, error: 'Pilih satu PDF yang valid' };
    docsJobRunning = true;
    sendToMascot('mascot:action', workSignal([v.accepted[0].path]));
    const t0 = Date.now();
    let result;
    try { result = await pdfToJpg(v.accepted[0].path, clean); } finally { docsJobRunning = false; }
    if (result.ok) result.outputs.forEach((o) => docsOutputs.add(o));
    log(`PDF ke JPG: ${result.ok ? result.outputs.length + ' gambar' : 'gagal'} dalam ${Date.now() - t0} ms`);
    workEnd(result);
    return result;
  }
  if (op === 'office') {
    const v = validateOfficePaths(req.inputs);
    if (!v.accepted.length || v.rejected) return { ok: false, error: 'Ada berkas yang tidak valid, terlalu besar, atau sudah dipindah' };
    docsJobRunning = true;
    sendToMascot('mascot:action', workSignal(v.accepted.map((f) => f.path)));
    const t0 = Date.now();
    let result;
    try { result = await convertOfficeFiles(v.accepted.map((f) => f.path)); } finally { docsJobRunning = false; }
    result.outputs.forEach((o) => docsOutputs.add(o));
    log(`Office ke PDF: ${result.outputs.length} berhasil, ${result.failed} gagal dalam ${Date.now() - t0} ms`);
    workEnd(result);
    return result;
  }
  if (op === 'imgcompress' || op === 'imgedit' || op === 'imgconvert') {
    const v = validateImagePaths(req.inputs);
    if (!v.accepted.length || v.rejected) return { ok: false, error: 'Ada berkas yang tidak valid, terlalu besar, atau sudah dipindah' };
    docsJobRunning = true;
    sendToMascot('mascot:action', workSignal(v.accepted.map((f) => f.path)));
    const t0 = Date.now();
    let result;
    try { result = await runImageOp(op, v.accepted, opts); } catch (err) { result = { ok: false, error: 'Gambar tidak bisa diolah' }; log('Olah gambar gagal: ' + (err && err.message)); } finally { docsJobRunning = false; }
    if (result.ok) result.outputs.forEach((o) => docsOutputs.add(o));
    log('Gambar ' + op + ': ' + (result.ok ? result.outputs.length + ' hasil' : 'gagal (' + result.error + ')') + ' dalam ' + (Date.now() - t0) + ' ms');
    workEnd(result);
    return result;
  }
  if (op === 'redact') {
    const v = validatePdfPaths(req.inputs);
    if (v.accepted.length !== 1 || v.rejected) return { ok: false, error: 'Pilih satu PDF yang valid' };
    const boxes = sanitizeBoxes(opts.boxes);
    if (!boxes) return { ok: false, error: 'Tandai dulu bagian yang mau dihitamkan' };
    docsJobRunning = true;
    sendToMascot('mascot:action', workSignal([v.accepted[0].path]));
    const t0 = Date.now();
    let result;
    try { result = await redactPdf(v.accepted[0].path, boxes); } catch (err) { result = { ok: false, error: 'PDF tidak bisa dihitamkan' }; log('Redact gagal: ' + (err && err.message)); } finally { docsJobRunning = false; }
    if (result.ok && result.outputs) result.outputs.forEach((o) => docsOutputs.add(o));
    log('PDF redact: ' + (result.ok ? 'selesai' : 'gagal (' + result.error + ')') + ' dalam ' + (Date.now() - t0) + ' ms');
    workEnd(result);
    return result;
  }
  if (op === 'unlock') {
    const v = validatePdfPaths(req.inputs);
    if (v.accepted.length !== 1 || v.rejected) return { ok: false, error: 'Pilih satu PDF yang valid' };
    docsJobRunning = true;
    sendToMascot('mascot:action', workSignal([v.accepted[0].path]));
    const t0 = Date.now();
    let result;
    try { result = await unlockPdf(v.accepted[0].path, typeof opts.password === 'string' ? opts.password.slice(0, 200) : ''); } catch (err) { result = { ok: false, error: 'PDF tidak bisa dibuka kuncinya' }; log('Buka kunci gagal: ' + (err && err.message)); } finally { docsJobRunning = false; }
    if (result.ok) result.outputs.forEach((o) => docsOutputs.add(o));
    log('PDF buka kunci: ' + (result.ok ? 'selesai' : 'gagal (' + result.error + ')') + ' dalam ' + (Date.now() - t0) + ' ms');
    workEnd(result);
    return result;
  }
  if (op === 'watermark' && clean.kind === 'image') {
    const p = typeof opts.image === 'string' ? opts.image : '';
    if (!p || !wmAllowed.has(p) || !fs.existsSync(p)) return { ok: false, error: 'Pilih gambar watermark dulu' };
    clean.image = p;
  }
  if (op === 'compress' && clean.mode === 'max') {
    const v = validatePdfPaths(req.inputs);
    if (v.accepted.length !== 1 || v.rejected) return { ok: false, error: 'Pilih satu PDF yang valid' };
    docsJobRunning = true;
    sendToMascot('mascot:action', workSignal([v.accepted[0].path]));
    const t0 = Date.now();
    let result;
    try { result = await compressMax(v.accepted[0], clean.level); } finally { docsJobRunning = false; }
    if (result.ok && result.outputs) result.outputs.forEach((o) => docsOutputs.add(o));
    log(`PDF kompres maks: ${result.ok ? 'selesai' : 'gagal (' + result.error + ')'} dalam ${Date.now() - t0} ms`);
    workEnd(result);
    return result;
  }
  if (op === 'digisign') {
    const v = validatePdfPaths(req.inputs);
    if (v.accepted.length !== 1 || v.rejected) return { ok: false, error: 'Pilih satu PDF yang valid' };
    docsJobRunning = true;
    sendToMascot('mascot:action', workSignal([v.accepted[0].path]));
    const t0 = Date.now();
    let result;
    try { result = await digitalSign(v.accepted[0].path, clean); } finally { docsJobRunning = false; }
    if (result.ok) result.outputs.forEach((o) => docsOutputs.add(o));
    log(`PDF tanda tangan digital: ${result.ok ? 'selesai' : 'gagal'} dalam ${Date.now() - t0} ms`);
    workEnd(result);
    return result;
  }
  if (op === 'scanpdf' || op === 'scanjpg') {
    // halaman hasil scan hanya boleh dari folder sementara pemindai; hasil masuk Results\Pindai-PDF atau Results\Pindai-JPG
    const pages = Array.isArray(req.inputs) ? req.inputs : [];
    if (!pages.length || pages.length > 100 || pages.some((p) => typeof p !== 'string' || path.dirname(p) !== SCAN_DIR || !/^scan-\d+\.jpg$/.test(path.basename(p)) || !fs.existsSync(p))) {
      return { ok: false, error: 'Halaman hasil scan tidak ditemukan' };
    }
    const d = new Date();
    const z = (n) => String(n).padStart(2, '0');
    const stamp = `Scan ${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}.${z(d.getMinutes())}`;
    if (op === 'scanjpg') { const saved = saveScanJpgs(pages, stamp); scanOut(saved); return saved; }
    inputs = pages;
    op = 'images';
    clean.size = 'scan';
    clean.dpis = pages.map((p) => scanDpi.get(p) || 200).join(',');
    clean.name = stamp;
  } else {
    const v = op === 'images' ? validateImagePaths(req.inputs) : validatePdfPaths(req.inputs);
    if (!v.accepted.length || v.rejected) return { ok: false, error: 'Ada berkas yang tidak valid, terlalu besar, atau sudah dipindah' };
    inputs = v.accepted.map((f) => f.path);
    if (op === 'images') {
      const prep = await prepImagesForPdf(v.accepted);
      if (!prep.ok) return { ok: false, error: prep.error };
      inputs = prep.paths; imgTempWork = prep.work;
    }
  }
  if (op === 'stamp' && clean.kind === 'image') {
    const sig = typeof opts.signature === 'string' ? opts.signature : '';
    const sp = /^sig-\d+\.(png|jpg)$/.test(sig) ? path.join(SIG_DIR, sig) : '';
    if (!sp || !fs.existsSync(sp)) return { ok: false, error: 'Tanda tangan tidak ditemukan' };
    clean.image = sp;
  }
  docsJobRunning = true;
  const animate = op !== 'info' && req.op !== 'scanpdf';
  if (animate) sendToMascot('mascot:action', workSignal(inputs));
  const t0 = Date.now();
  let result;
  try {
    result = await runPdfWorker({ op, inputs, options: clean });
  } finally {
    docsJobRunning = false;
    if (imgTempWork) { try { fs.rmSync(imgTempWork, { recursive: true, force: true }); } catch { /* abaikan */ } }
  }
  if (result.ok && Array.isArray(result.outputs)) {
    result.outputs.forEach((o) => docsOutputs.add(o));
    if (req.op === 'scanpdf') {
      inputs.forEach((p) => { scanDpi.delete(p); try { fs.unlinkSync(p); } catch { /* sudah hilang */ } });
      // hasil scan langsung dibuka dengan aplikasi PDF bawaan
      if (result.outputs[0]) shell.openPath(result.outputs[0]).then((e) => { if (e) log(`PDF scan tidak bisa dibuka: ${e}`); });
    }
  } else if (!result.ok && req.op === 'scanpdf' && result.error) {
    // nama berkas sementara tidak berarti bagi pengguna: sebut nomor halamannya
    inputs.forEach((p, i) => { result.error = result.error.split(path.basename(p)).join(`Halaman ${i + 1}`); });
  }
  if (op === 'info') return result;
  log(`PDF ${req.op}: ${result.ok ? 'selesai' : 'gagal (' + result.error + ')'} dalam ${Date.now() - t0} ms`);
  if (!animate) { scanOut(result); return result; }
  workEnd(result);
  return result;
}

// ---------- Kompres maksimal: halaman digambar ke JPEG di jendela tersembunyi, lalu dirakit ulang ----------
const RASTER_LEVELS = { ringan: { dpi: 150, quality: 0.75 }, seimbang: { dpi: 110, quality: 0.62 }, kecil: { dpi: 80, quality: 0.5 } };
const RASTER_MAX_PAGES = 500;
const RASTER_TIMEOUT_MS = 5 * 60 * 1000;
let rasterJob = null;
ipcMain.handle('raster:start', (e) => {
  if (!rasterJob || e.sender.id !== rasterJob.wcId) return null;
  return { pdf: rasterJob.pdf, dpi: rasterJob.dpi, quality: rasterJob.quality, pages: rasterJob.pages, redact: rasterJob.redact || null };
});
ipcMain.handle('raster:page', (e, m) => {
  const j = rasterJob;
  if (!j || e.sender.id !== j.wcId || !m || !Number.isInteger(m.i) || m.i !== j.files.length || m.i >= RASTER_MAX_PAGES) return { ok: false };
  if (!(m.bytes instanceof Uint8Array) || m.bytes.length > 60 * 1024 * 1024 || !(m.w > 0 && m.w < 20000) || !(m.h > 0 && m.h < 20000)) return { ok: false };
  const f = path.join(j.dir, `p-${m.i}.jpg`);
  fs.writeFileSync(f, m.bytes);
  j.files.push(f);
  j.sizes.push([m.w, m.h]);
  j.numbers.push(Number.isInteger(m.n) ? m.n : m.i + 1);
  if (Number.isInteger(m.total)) j.total = m.total;
  return { ok: true };
});
ipcMain.on('raster:done', (e, err) => {
  if (rasterJob && e.sender.id === rasterJob.wcId) rasterJob.finish(err || null);
});
// Gambar halaman PDF ke JPEG di folder sementara, lalu serahkan hasilnya ke use()
async function rasterize(pdfPath, lv, pages, use, redact) {
  const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'kina-rs-'));
  let win = null;
  try {
    const finished = new Promise((resolve) => {
      rasterJob = { wcId: -1, pdf: fs.readFileSync(pdfPath), dpi: lv.dpi, quality: lv.quality, pages, redact: redact || null, dir, files: [], sizes: [], numbers: [], total: 0, finish: resolve };
    });
    win = new BrowserWindow({
      show: false, width: 400, height: 300,
      webPreferences: { preload: path.join(__dirname, 'raster_preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
    });
    rasterJob.wcId = win.webContents.id;
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (ev) => ev.preventDefault());
    win.loadFile(path.join(__dirname, 'raster.html'));
    const timeout = new Promise((resolve) => setTimeout(() => resolve('timeout'), RASTER_TIMEOUT_MS));
    const err = await Promise.race([finished, timeout]);
    if (err === 'password') return { ok: false, error: 'PDF dilindungi kata sandi' };
    if (err) return { ok: false, error: err === 'timeout' ? 'Terlalu lama dan dihentikan' : 'Gagal menggambar halaman: ' + err };
    const j = rasterJob;
    if (!j.files.length) return { ok: false, error: 'PDF tidak punya halaman' };
    return await use(j);
  } finally {
    rasterJob = null;
    if (win && !win.isDestroyed()) win.destroy();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* abaikan */ }
  }
}
// ---------- Buka kunci PDF: qpdf (Apache-2.0) membaca kata sandinya dari berkas sementara, bukan dari baris perintah ----------
const QPDF_EXE = path.join(__dirname, 'vendor', 'qpdf', 'qpdf.exe');
function unlockPdf(file, password) {
  return new Promise((resolve) => {
    if (!fs.existsSync(QPDF_EXE)) return resolve({ ok: false, error: 'Komponen pembuka kunci tidak ditemukan. Pasang ulang Kina Pro' });
    const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'kina-un-'));
    const clean = () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* abaikan */ } };
    const pf = path.join(dir, 'p.txt');
    const tmpOut = path.join(dir, 'o.pdf');
    try { fs.writeFileSync(pf, password, 'utf8'); } catch { clean(); return resolve({ ok: false, error: 'Tidak bisa menyiapkan pekerjaan' }); }
    require('child_process').execFile(QPDF_EXE, ['--password-file=' + pf, '--decrypt', file, tmpOut], { windowsHide: true, timeout: 120000, maxBuffer: 1024 * 1024 }, (err, _so, se) => {
      const code = err ? (typeof err.code === 'number' ? err.code : -1) : 0;
      const msg = String(se || '');
      try {
        // 0 = bersih, 3 = berhasil dengan peringatan
        if ((code === 0 || code === 3) && fs.existsSync(tmpOut)) {
          const base = path.basename(file, path.extname(file));
          const dest = results.freePath(path.join(currentOutDir, base + ' - terbuka.pdf'));
          fs.copyFileSync(tmpOut, dest, fs.constants.COPYFILE_EXCL);
          return resolve({ ok: true, outputs: [dest] });
        }
        if (/invalid password/i.test(msg)) return resolve({ ok: false, error: password ? 'Kata sandi salah' : 'PDF ini perlu kata sandi untuk dibuka' });
        if (err && err.killed) return resolve({ ok: false, error: 'Terlalu lama dan dihentikan' });
        log('qpdf: ' + msg.slice(0, 300));
        resolve({ ok: false, error: 'PDF tidak bisa dibuka kuncinya (berkas rusak atau jenis enkripsi tidak didukung)' });
      } finally { clean(); }
    });
  });
}

// ---------- Redact: halaman bertanda digambar ulang dengan kotak hitam yang menyatu dengan piksel ----------
const REDACT_DPI = { dpi: 170, quality: 0.88 };
function sanitizeBoxes(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {}; let count = 0;
  for (const [k, list] of Object.entries(raw)) {
    const pg = Number(k);
    if (!Number.isInteger(pg) || pg < 1 || pg > RASTER_MAX_PAGES || !Array.isArray(list)) continue;
    const ok = list.slice(0, 200).map((b) => (Array.isArray(b) && b.length === 4 ? b.map(Number) : null))
      .filter((b) => b && b.every((n) => Number.isFinite(n)) && b[2] > 0.001 && b[3] > 0.001 && b[0] >= -0.001 && b[1] >= -0.001 && b[0] + b[2] <= 1.002 && b[1] + b[3] <= 1.002);
    if (ok.length) { out[pg] = ok; count += ok.length; }
  }
  return count ? out : null;
}
function redactPdf(file, boxes) {
  const pages = Object.keys(boxes).map(Number).sort((a, b) => a - b).join(',');
  return rasterize(file, REDACT_DPI, pages, (j) => runPdfWorker({
    op: 'redactbuild',
    inputs: [file, ...j.files],
    options: { numbers: j.numbers.join(','), sizes: j.sizes.map((z) => z.map((n) => n.toFixed(2)).join(',')).join(';') }
  }), boxes);
}
// Pratinjau satu halaman PDF untuk menandai bagian yang dihitamkan
ipcMain.handle('pdf:preview', async (_e, p, page) => {
  const v = validatePdfPaths([p]);
  const n = Math.round(Number(page));
  if (v.accepted.length !== 1 || !(n >= 1 && n <= RASTER_MAX_PAGES) || docsJobRunning || rasterJob) return null;
  docsJobRunning = true;
  try {
    return await rasterize(v.accepted[0].path, { dpi: 80, quality: 0.8 }, String(n), (j) => ({ ok: true, url: 'data:image/jpeg;base64,' + fs.readFileSync(j.files[0]).toString('base64'), w: j.sizes[0][0], h: j.sizes[0][1], total: j.total || 0 }));
  } catch { return null; } finally { docsJobRunning = false; }
});
// Gambar watermark: hanya jalur yang baru dipilih lewat dialog ini yang diterima saat menjalankan
const wmAllowed = new Set();
ipcMain.handle('docs:wm-pick', async () => {
  const res = await runDialog((parent) => dialog.showOpenDialog(parent, {
    title: 'Pilih gambar watermark', properties: ['openFile'], filters: [{ name: 'Gambar', extensions: ['png', 'jpg', 'jpeg'] }]
  }));
  if (res.canceled) return { canceled: true };
  const p = res.filePaths[0];
  const v = /\.(png|jpe?g)$/i.test(p) ? validateImagePaths([p]) : { accepted: [] };
  if (!v.accepted.length) return { ok: false, error: 'Pilih gambar JPG atau PNG yang valid' };
  wmAllowed.add(p);
  return { ok: true, path: p, name: path.basename(p) };
});
function compressMax(file, level) {
  return rasterize(file.path, RASTER_LEVELS[level] || RASTER_LEVELS.seimbang, '', (j) => runPdfWorker({ op: 'assemble', inputs: j.files, options: { sizes: j.sizes.map((z) => z.map((n) => n.toFixed(2)).join(',')).join(';'), source: file.path, before: String(file.bytes) } }));
}
// ---------- Olah gambar: kompres, ubah ukuran, putar, potong, ubah format ----------
// Jendela tersembunyi (img.html) mengolah JPG, PNG, WEBP, GIF, BMP, ICO, AVIF lewat kanvas Chromium.
// HEIC, TIFF, JXL dan RAW dibaca, serta HEIC, TIFF, BMP, GIF ditulis, lewat codec Windows (WinRT di PowerShell).
const IMG_WIC_DECODE = /^(heic|tiff|jxl|dng|cr2|cr3|nef|arw|orf|rw2)$/;
const IMG_WIC_ENCODE = new Set(['heic', 'tiff', 'bmp', 'gif']);
const IMG_DIRECT = new Set(['jpg', 'png', 'webp']);
const IMG_TIMEOUT_MS = 10 * 60 * 1000;
function imgExt(p) {
  const e = path.extname(String(p)).slice(1).toLowerCase();
  return e === 'jpeg' || e === 'jpe' ? 'jpg' : e === 'tif' ? 'tiff' : e === 'heif' || e === 'hif' ? 'heic' : e;
}
const PS_WIC_HEAD = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapEncoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null = [Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
$null = [Windows.Storage.StorageFolder,Windows.Storage,ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.RandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
$asOp = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation*' })[0]
$asAct = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' })[0]
function Await($op, $type) { $t = $asOp.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
function AwaitAction($a) { $t = $asAct.Invoke($null, @($a)); $t.Wait(-1) | Out-Null }
`;
const PS_WIC_CAPS = PS_WIC_HEAD + `
$enc = @([Windows.Graphics.Imaging.BitmapEncoder]::GetEncoderInformationEnumerator() | ForEach-Object { [string]$_.FriendlyName })
$dec = @([Windows.Graphics.Imaging.BitmapDecoder]::GetDecoderInformationEnumerator() | ForEach-Object { [string]$_.FriendlyName })
[Console]::Out.Write((ConvertTo-Json -InputObject ([pscustomobject]@{ enc = $enc; dec = $dec }) -Compress))
`;
// Satu proses PowerShell untuk banyak berkas: baca (-> PNG) atau tulis (PNG -> heic, tiff, bmp, gif, jpg)
const PS_WIC_JOBS = PS_WIC_HEAD + `
$jobs = Get-Content -Raw -LiteralPath $env:KINA_JOBS | ConvertFrom-Json
$res = @()
foreach ($j in $jobs) {
  $s = $null; $os = $null
  try {
    $f = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($j.in)) ([Windows.Storage.StorageFile])
    $s = Await ($f.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    $dec = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($s)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bmp = Await ($dec.GetSoftwareBitmapAsync([Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied, (New-Object Windows.Graphics.Imaging.BitmapTransform), [Windows.Graphics.Imaging.ExifOrientationMode]::RespectExifOrientation, [Windows.Graphics.Imaging.ColorManagementMode]::ColorManageToSRgb)) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $id = switch ($j.kind) { 'png' { [Windows.Graphics.Imaging.BitmapEncoder]::PngEncoderId } 'jpg' { [Windows.Graphics.Imaging.BitmapEncoder]::JpegEncoderId } 'heic' { [Windows.Graphics.Imaging.BitmapEncoder]::HeifEncoderId } 'tiff' { [Windows.Graphics.Imaging.BitmapEncoder]::TiffEncoderId } 'bmp' { [Windows.Graphics.Imaging.BitmapEncoder]::BmpEncoderId } 'gif' { [Windows.Graphics.Imaging.BitmapEncoder]::GifEncoderId } default { throw 'format tujuan tidak dikenal' } }
    if ($j.kind -in 'jpg', 'heic', 'bmp') { $bmp = [Windows.Graphics.Imaging.SoftwareBitmap]::Convert($bmp, [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, [Windows.Graphics.Imaging.BitmapAlphaMode]::Ignore) }
    $folder = Await ([Windows.Storage.StorageFolder]::GetFolderFromPathAsync((Split-Path -Parent $j.out))) ([Windows.Storage.StorageFolder])
    $of = Await ($folder.CreateFileAsync((Split-Path -Leaf $j.out), [Windows.Storage.CreationCollisionOption]::ReplaceExisting)) ([Windows.Storage.StorageFile])
    $os = Await ($of.OpenAsync([Windows.Storage.FileAccessMode]::ReadWrite)) ([Windows.Storage.Streams.IRandomAccessStream])
    $enc = $null
    if ($j.q -and ($j.kind -eq 'heic' -or $j.kind -eq 'jpg')) {
      try {
        $ps = New-Object Windows.Graphics.Imaging.BitmapPropertySet
        $ps.Add('ImageQuality', (New-Object Windows.Graphics.Imaging.BitmapTypedValue(([single]$j.q), [Windows.Foundation.PropertyType]::Single)))
        $enc = Await ([Windows.Graphics.Imaging.BitmapEncoder]::CreateAsync($id, $os, $ps)) ([Windows.Graphics.Imaging.BitmapEncoder])
      } catch { $enc = $null }
    }
    if (-not $enc) { $enc = Await ([Windows.Graphics.Imaging.BitmapEncoder]::CreateAsync($id, $os)) ([Windows.Graphics.Imaging.BitmapEncoder]) }
    $enc.SetSoftwareBitmap($bmp)
    AwaitAction ($enc.FlushAsync())
    $res += [pscustomobject]@{ ok = $true }
  } catch {
    $e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }
    $res += [pscustomobject]@{ ok = $false; error = [string]$e.Message }
  } finally {
    if ($os) { $os.Dispose() }
    if ($s) { $s.Dispose() }
  }
}
[Console]::Out.Write((ConvertTo-Json -InputObject @($res) -Compress))
`;
async function wicBatch(jobs, work) {
  const file = path.join(work, 'wic-jobs-' + Date.now() + '.json');
  // WinRT hanya menerima jalur dengan garis miring terbalik
  fs.writeFileSync(file, JSON.stringify(jobs.map((j) => ({ ...j, in: path.normalize(j.in), out: path.normalize(j.out) }))), 'utf8');
  const r = await runPowerShell(PS_WIC_JOBS, { KINA_JOBS: file }, 5 * 60 * 1000);
  try {
    const list = JSON.parse(r.stdout || '[]');
    if (Array.isArray(list) && list.length === jobs.length) return list;
  } catch { /* di bawah */ }
  log('Codec Windows gagal: ' + String(r.stderr || (r.err && r.err.message) || '').slice(0, 300));
  return jobs.map(() => ({ ok: false, error: 'codec Windows tidak bisa dijalankan' }));
}
let imgCapsCache = null;
async function imgCaps(force) {
  if (imgCapsCache && !force) return imgCapsCache;
  const r = await runPowerShell(PS_WIC_CAPS, {}, 30000);
  let enc = [], dec = [];
  try { const j = JSON.parse(r.stdout || '{}'); enc = j.enc || []; dec = j.dec || []; } catch { /* WinRT tidak tersedia */ }
  const has = (a, re) => a.some((n) => re.test(String(n)));
  imgCapsCache = { heicEnc: has(enc, /HEIF/i), heicDec: has(dec, /HEIF/i), tiffDec: has(dec, /TIFF/i), rawDec: has(dec, /Raw Image/i), jxlDec: has(dec, /JPEG XL/i) };
  return imgCapsCache;
}
ipcMain.handle('img:caps', () => imgCaps(false));

let imgJob = null;
ipcMain.handle('img:start', (e) => (imgJob && e.sender.id === imgJob.wcId ? { options: imgJob.options } : null));
ipcMain.handle('img:next', (e) => {
  const j = imgJob;
  if (!j || e.sender.id !== j.wcId) return null;
  const it = j.queue.shift();
  if (!it) return null;
  try { return { i: it.i, bytes: fs.readFileSync(it.read), target: it.rtarget, flat: it.flat, orig: it.file.bytes }; } catch { return { i: it.i, bytes: new Uint8Array(0), target: it.rtarget, flat: it.flat, orig: it.file.bytes }; }
});
ipcMain.handle('img:result', (e, m) => {
  const j = imgJob;
  if (!j || e.sender.id !== j.wcId || !m || !Number.isInteger(m.i) || !j.items.some((x) => x.i === m.i)) return false;
  const it = j.items.find((x) => x.i === m.i);
  if (m.ok && m.bytes instanceof Uint8Array && m.bytes.length && m.bytes.length < 600 * 1024 * 1024) {
    const f = path.join(j.dir, 'o' + m.i + '.' + it.rtarget);
    fs.writeFileSync(f, m.bytes);
    it.out = f; it.w = m.w; it.h = m.h; it.short = Boolean(m.short); it.ow = m.ow; it.oh = m.oh;
  } else {
    it.err = imgErrorText(m.error);
    log('Olah gambar: ' + String(m.error || 'gagal').slice(0, 200));
  }
  return true;
});
ipcMain.on('img:done', (e, err) => {
  if (imgJob && e.sender.id === imgJob.wcId) imgJob.finish(err || null);
});
// Menjalankan jendela olah gambar untuk daftar item yang sudah siap dibaca (PNG, JPG, dst)
let imgChain = Promise.resolve();
function imgWindowRun(items, options, work) {
  const run = imgChain.then(() => imgWindowRunNow(items, options, work));
  imgChain = run.catch(() => {});
  return run;
}
async function imgWindowRunNow(items, options, work) {
  let win = null;
  try {
    const finished = new Promise((resolve) => {
      imgJob = { wcId: -1, options, queue: items.slice(), items, dir: work, finish: resolve };
    });
    win = new BrowserWindow({
      show: false, width: 400, height: 300,
      webPreferences: { preload: path.join(__dirname, 'img_preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
    });
    imgJob.wcId = win.webContents.id;
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (ev) => ev.preventDefault());
    win.loadFile(path.join(__dirname, 'img.html'));
    const timeout = new Promise((resolve) => setTimeout(() => resolve('timeout'), IMG_TIMEOUT_MS));
    const err = await Promise.race([finished, timeout]);
    if (err) return err === 'timeout' ? 'Terlalu lama dan dihentikan' : String(err);
    return null;
  } finally {
    imgJob = null;
    if (win && !win.isDestroyed()) win.destroy();
  }
}
// files: [{ path, name, bytes }]; plan(file) -> { target, flat? }; hasil: [{ file, ok, out, ext, error }]
async function processImages(files, plan, options, work) {
  const caps = await imgCaps(false);
  const items = files.map((f, i) => {
    const ext = imgExt(f.path);
    const p = plan(f, ext) || {};
    const wicOut = IMG_WIC_ENCODE.has(p.target);
    return { i, file: f, ext, target: p.target, rtarget: wicOut ? 'png' : p.target, flat: Boolean(p.flat), wicOut, read: f.path, err: p.error || '' };
  });
  // 1) format yang hanya dibaca Windows -> PNG sementara
  const dec = items.filter((it) => !it.err && IMG_WIC_DECODE.test(it.ext));
  if (dec.length) {
    const unsupported = (it) => (it.ext === 'heic' && !caps.heicDec) ? 'HEIC butuh HEIF Image Extensions (gratis di Microsoft Store)'
      : (it.ext === 'jxl' && !caps.jxlDec) ? 'JPEG XL butuh ekstensi JPEG XL dari Microsoft Store'
        : (/^(dng|cr2|cr3|nef|arw|orf|rw2)$/.test(it.ext) && !caps.rawDec) ? 'RAW butuh Raw Image Extension (gratis di Microsoft Store)' : '';
    const ok = dec.filter((it) => { const m = unsupported(it); if (m) it.err = m; return !m; });
    if (ok.length) {
      const jobs = ok.map((it) => ({ in: it.file.path, out: path.join(work, 'd' + it.i + '.png'), kind: 'png' }));
      const r = await wicBatch(jobs, work);
      ok.forEach((it, k) => { if (r[k] && r[k].ok) it.read = jobs[k].out; else { it.err = imgErrorText(r[k] && r[k].error); log('Baca gambar: ' + String((r[k] && r[k].error) || '').slice(0, 200)); } });
    }
  }
  // 2) kanvas: putar, potong, ubah ukuran, simpan (PNG sementara bila tujuannya ditulis codec Windows)
  const todo = items.filter((it) => !it.err);
  if (todo.length) {
    const err = await imgWindowRun(todo, options, work);
    if (err) todo.forEach((it) => { if (!it.out && !it.err) it.err = 'pengolah gambar berhenti (' + err + ')'; });
  }
  // 3) tujuan HEIC, TIFF, BMP, GIF ditulis codec Windows
  const wic = todo.filter((it) => it.wicOut && it.out && !it.err);
  if (wic.length) {
    const jobs = wic.map((it) => ({ in: it.out, out: path.join(work, 'e' + it.i + '.' + it.target), kind: it.target, q: it.target === 'heic' ? options.quality : null }));
    const r = await wicBatch(jobs, work);
    wic.forEach((it, k) => { if (r[k] && r[k].ok && fs.existsSync(jobs[k].out)) it.out = jobs[k].out; else { it.out = ''; it.err = 'gagal menulis ' + it.target.toUpperCase() + ' (' + String((r[k] && r[k].error) || '').slice(0, 80) + ')'; } });
  }
  return items.map((it) => ({ file: it.file, ok: Boolean(it.out) && !it.err, out: it.out, ext: it.target, w: it.w, h: it.h, ow: it.ow, oh: it.oh, short: it.short, error: it.err }));
}
// Pesan teknis berbahasa Inggris dari Chromium dan Windows ke kalimat yang bisa dipahami
function imgErrorText(raw) {
  const m = String(raw || '');
  if (/decod|InvalidState|source image|not recognized|component not found|0x88982F|unsupported image/i.test(m)) return 'gambar rusak atau bukan gambar yang sebenarnya';
  if (/memory|allocation|too large|exceeds/i.test(m)) return 'gambar terlalu besar untuk diolah';
  if (/timeout/i.test(m)) return 'terlalu lama dan dihentikan';
  return /[a-z] (the|is|of|was|to|not|and) /i.test(m) ? 'gambar tidak bisa diolah' : m || 'gambar tidak bisa diolah';
}
const imgNum = (v, min, max, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d; };
function imgOptions(o) {
  // "p50" = 50 persen, "s1600" = sisi terpanjang 1600 piksel
  const sp = /^([ps])(\d{1,5})$/.exec(String(o.sizeSpec || ''));
  const sizeSpec = sp ? { type: sp[1] === 'p' ? 'percent' : 'side', n: Number(sp[2]) } : (['percent', 'side'].includes(o.resize) ? { type: o.resize, n: Number(o.resize === 'percent' ? o.percent : o.side) } : { type: 'none', n: 0 });
  const rect = Array.isArray(o.cropRect) && o.cropRect.length === 4 ? o.cropRect.map(Number) : null;
  return {
    rotate: [90, 180, 270].includes(Number(o.rotate)) ? Number(o.rotate) : 0,
    flip: o.flip === true || o.flip === 'true',
    cropRatio: /^\d{1,2}:\d{1,2}$/.test(String(o.cropRatio || '')) ? String(o.cropRatio) : '',
    cropRect: rect && rect.every((n) => Number.isFinite(n)) && rect[2] > 0.001 && rect[3] > 0.001 ? rect : null,
    resize: sizeSpec.type,
    percent: imgNum(sizeSpec.n, 1, 400, 100),
    side: imgNum(sizeSpec.n, 16, 16000, 2000),
    quality: imgNum(o.quality, 5, 100, 90) / 100,
    pngColors: imgNum(o.pngColors, 0, 256, 0),
    reduce: [25, 50, 75].includes(Number(o.reduce)) ? Number(o.reduce) : 0
  };
}
const IMG_LEVELS = { tinggi: { q: 85, colors: 256 }, sedang: { q: 70, colors: 128 }, kecil: { q: 50, colors: 64 } };
const IMG_QUALITY = { tinggi: 92, sedang: 80, kecil: 60 };
// Format hasil bila tidak diminta lain: tetap sama bila bisa ditulis, kalau tidak menjadi PNG (ada alpha) atau JPG
function imgSameTarget(ext, caps) {
  if (IMG_DIRECT.has(ext)) return ext;
  if (ext === 'tiff' || ext === 'bmp' || ext === 'gif') return ext;
  if (ext === 'heic') return caps.heicEnc ? 'heic' : 'jpg';
  return ext === 'ico' ? 'png' : 'jpg';
}
async function runImageOp(op, files, o, dry) {
  const caps = await imgCaps(false);
  const opt = imgOptions(o);
  let plan;
  if (op === 'imgcompress') {
    // hemat 25, 50, atau 75 persen dari ukuran berkas; format tetap sama dengan asal
    opt.reduce = opt.reduce || 50;
    opt.quality = { 25: 0.8, 50: 0.6, 75: 0.4 }[opt.reduce]; // untuk HEIC (tanpa pencarian)
    opt.resize = 'none'; opt.rotate = 0; opt.flip = false; opt.cropRatio = ''; opt.cropRect = null; opt.pngColors = 0;
    plan = (f, ext) => {
      if (IMG_DIRECT.has(ext)) return { target: ext, flat: ext === 'jpg' };
      return { error: 'format ' + ext.toUpperCase() + ' tidak bisa dikecilkan. Ubah ke JPG dulu lewat Ubah format' };
    };
  } else if (op === 'imgedit') {
    opt.quality = 0.92;
    plan = (f, ext) => { const t = imgSameTarget(ext, caps); return { target: t, flat: t === 'jpg' || t === 'bmp' || t === 'heic' }; };
  } else {
    const t = String(o.format || 'jpg');
    if (!['jpg', 'png', 'webp', 'heic', 'tiff', 'bmp', 'gif'].includes(t)) return { ok: false, error: 'Format tujuan tidak dikenal' };
    if (t === 'heic' && !caps.heicEnc) return { ok: false, error: 'HEIC sebagai hasil butuh HEIF Image Extensions dan HEVC Video Extensions dari Microsoft Store' };
    opt.quality = (IMG_QUALITY[o.level] || 92) / 100;
    opt.pngColors = 0; opt.rotate = 0; opt.flip = false; opt.cropRatio = ''; opt.cropRect = null; opt.resize = 'none';
    plan = () => ({ target: t, flat: t === 'jpg' || t === 'bmp' || t === 'heic' });
  }
  const work = fs.mkdtempSync(path.join(app.getPath('temp'), 'kina-img-'));
  try {
    const res = await processImages(files, plan, opt, work);
    if (dry) {
      return { ok: true, per: res.map((r) => ({ name: r.file.name, before: r.file.bytes, after: r.ok ? fs.statSync(r.out).size : 0, short: Boolean(r.short), error: r.ok ? '' : (r.error || 'gagal') })) };
    }
    const out = currentOutDir;
    const outputs = [], fails = [];
    let shorts = 0;
    let before = 0, after = 0, skipped = 0;
    for (const r of res) {
      if (!r.ok) { fails.push(r.file.name + ': ' + (r.error || 'gagal')); continue; }
      const sz = fs.statSync(r.out).size;
      // kompres hanya disimpan bila memang lebih kecil
      if (op === 'imgcompress' && sz >= r.file.bytes) { skipped++; continue; }
      if (r.short) shorts++;
      const base = path.basename(r.file.name, path.extname(r.file.name));
      const dest = results.freePath(path.join(out, base + '.' + r.ext));
      fs.copyFileSync(r.out, dest, fs.constants.COPYFILE_EXCL);
      outputs.push(dest); before += r.file.bytes; after += sz;
    }
    if (!outputs.length) {
      if (skipped && !fails.length) return { ok: false, error: skipped === 1 ? 'Gambar ini tidak bisa dikecilkan lagi' : 'Gambar-gambar ini tidak bisa dikecilkan lagi' };
      return { ok: false, error: fails[0] || 'Tidak ada hasil' + (fails.length > 1 ? ' (' + fails.length + ' berkas gagal)' : '') };
    }
    const r = { ok: true, outputs };
    if (op === 'imgcompress') { r.before = before; r.after = after; }
    const notes = [];
    if (skipped) notes.push(skipped + ' gambar tidak bisa dikecilkan lagi dan dilewati');
    if (shorts) notes.push(shorts + ' gambar tidak mencapai target hemat tanpa merusaknya, jadi dikecilkan sebisanya');
    if (fails.length) notes.push(fails.length + ' berkas gagal: ' + fails.slice(0, 2).join('; '));
    if (notes.length) r.note = notes.join('. ');
    return r;
  } finally {
    try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* abaikan */ }
  }
}
// Gambar -> PDF menerima semua format foto: yang bukan JPG/PNG diubah dulu ke JPG sementara
async function prepImagesForPdf(files) {
  if (files.every((f) => /^(jpg|png)$/.test(imgExt(f.path)))) return { ok: true, paths: files.map((f) => f.path), work: null };
  const work = fs.mkdtempSync(path.join(app.getPath('temp'), 'kina-img-'));
  try {
    const opt = imgOptions({});
    opt.quality = 0.92;
    const res = await processImages(files, (f, ext) => (/^(jpg|png)$/.test(ext) ? { target: 'direct' } : { target: 'jpg', flat: true }), opt, work);
    const bad = res.find((r) => !r.ok);
    if (bad) { fs.rmSync(work, { recursive: true, force: true }); return { ok: false, error: bad.file.name + ': ' + (bad.error || 'tidak bisa diubah') }; }
    return { ok: true, paths: res.map((r) => (r.ext === 'direct' ? r.file.path : r.out)), work };
  } catch (err) {
    try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* abaikan */ }
    return { ok: false, error: 'Gambar tidak bisa disiapkan' };
  }
}
// Perkiraan ukuran hasil: dikerjakan sungguhan dengan kode yang sama dengan tombol Proses (maksimal 6 berkas, sisanya diekstrapolasi)
ipcMain.handle('img:estimate', async (_e, req) => {
  if (!req || !['imgcompress', 'imgconvert'].includes(req.op)) return null;
  const v = validateImagePaths(Array.isArray(req.inputs) ? req.inputs.slice(0, MAX_DROP_FILES) : []);
  if (!v.accepted.length) return null;
  const sample = v.accepted.slice(0, 6);
  let r;
  try { r = await runImageOp(req.op, sample, req.options && typeof req.options === 'object' ? req.options : {}, true); } catch { return null; }
  if (!r || !r.ok) return r || null;
  const totalBefore = v.accepted.reduce((s, f) => s + f.bytes, 0);
  const good = r.per.filter((x) => !x.error);
  const sb = good.reduce((s, x) => s + x.before, 0), sa = good.reduce((s, x) => s + x.after, 0);
  // berkas yang tidak bisa diproses tidak ikut dihitung
  const badBefore = r.per.filter((x) => x.error).reduce((s, x) => s + x.before, 0);
  const usable = Math.max(0, totalBefore - badBefore);
  const afterAll = sb ? Math.round(usable * (sa / sb)) : 0;
  return { ok: true, per: r.per, count: v.accepted.length, sampled: v.accepted.length > sample.length, before: usable, after: afterAll, short: good.some((x) => x.short || x.after >= x.before) };
});
// Pratinjau: gambar diperkecil, orientasi sudah benar; juga mengembalikan ukuran aslinya
ipcMain.handle('img:preview', async (_e, p, side) => {
  const v = validateImagePaths([p]);
  if (v.accepted.length !== 1 || docsJobRunning) return null;
  const work = fs.mkdtempSync(path.join(app.getPath('temp'), 'kina-img-'));
  try {
    const opt = imgOptions({ resize: 'side', side: Math.max(16, Math.min(1600, Number(side) || 900)) });
    opt.quality = 0.85;
    const res = await processImages(v.accepted, () => ({ target: 'jpg', flat: true }), opt, work);
    if (!res[0].ok) return { error: res[0].error || 'Tidak bisa ditampilkan' };
    return { url: 'data:image/jpeg;base64,' + fs.readFileSync(res[0].out).toString('base64'), ow: res[0].ow, oh: res[0].oh };
  } catch { return null; } finally { try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* abaikan */ } }
});

// Satu halaman -> satu JPG di PDF-ke-JPG; PDF lebih dari satu halaman -> folder sendiri per dokumen
function pdfToJpg(file, clean) {
  const lv = clean.level === 'tajam' ? { dpi: 300, quality: 0.92 } : { dpi: 150, quality: 0.88 };
  const out = currentOutDir;
  return rasterize(file, lv, String(clean.pages || ''), (j) => {
    const base = path.basename(file, path.extname(file));
    let dir = out;
    if (j.total > 1) {
      dir = path.join(out, base);
      for (let i = 2; fs.existsSync(dir); i++) dir = path.join(out, `${base} (${i})`);
      fs.mkdirSync(dir, { recursive: true });
    }
    const outputs = j.files.map((f, i) => {
      const dest = results.freePath(path.join(dir, j.total > 1 ? `${base}-hal-${j.numbers[i]}.jpg` : `${base}.jpg`));
      fs.copyFileSync(f, dest, fs.constants.COPYFILE_EXCL);
      return dest;
    });
    return { ok: true, outputs };
  });
}

// ---------- Tanda tangan digital PDF (sertifikat buatan sendiri di penyimpanan sertifikat Windows) ----------
// Kunci privat dibuat Windows dan tidak bisa diekspor; Kina Pro tidak pernah memegang kunci atau kata sandi.
const SIGN_CERT_NAME = 'Kina Pro - Tanda Tangan Digital';
const SIGN_TIMEOUT_MS = 60 * 1000;
const PS_CERT_LIST = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$list = @(Get-ChildItem Cert:\\CurrentUser\\My | Where-Object { $_.FriendlyName -eq '${SIGN_CERT_NAME}' -and $_.HasPrivateKey } | Sort-Object NotBefore -Descending | ForEach-Object {
  [pscustomobject]@{ thumb = $_.Thumbprint; name = $_.GetNameInfo('SimpleName', $false); until = $_.NotAfter.ToString('yyyy-MM-dd') }
})
[Console]::Out.Write((ConvertTo-Json -InputObject $list -Compress))
`;
const PS_CERT_CREATE = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$c = New-SelfSignedCertificate -Type Custom -Subject ('CN=' + $env:KINA_NAME) -FriendlyName '${SIGN_CERT_NAME}' \`
  -CertStoreLocation 'Cert:\\CurrentUser\\My' -KeyAlgorithm RSA -KeyLength 2048 -HashAlgorithm SHA256 \`
  -Provider 'Microsoft Enhanced RSA and AES Cryptographic Provider' -KeySpec Signature -KeyExportPolicy NonExportable \`
  -KeyUsage DigitalSignature, NonRepudiation -NotAfter (Get-Date).AddYears(5) \`
  -TextExtension @('2.5.29.37={text}1.3.6.1.4.1.311.10.3.12,1.3.6.1.5.5.7.3.4')
[Console]::Out.Write($c.Thumbprint)
`;
// Thumbprint selalu dicocokkan ulang dengan nama sertifikat Kina Pro, jadi sertifikat lain tidak bisa dipakai atau dihapus
const PS_CERT_FIND = `
$c = Get-Item ('Cert:\\CurrentUser\\My\\' + $env:KINA_THUMB)
if ($c.FriendlyName -ne '${SIGN_CERT_NAME}') { throw 'Sertifikat bukan milik Kina Pro' }
`;
const PS_CERT_EXPORT = `$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'${PS_CERT_FIND}[Console]::Out.Write([Convert]::ToBase64String($c.RawData))`;
const PS_CERT_DELETE = `$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'${PS_CERT_FIND}Remove-Item -Path $c.PSPath -DeleteKey`;
const PS_CMS_SIGN = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try {
${PS_CERT_FIND}
  if (-not $c.HasPrivateKey) { throw 'Kunci privat sertifikat tidak ditemukan' }
  Add-Type -AssemblyName System.Security
  $bytes = [IO.File]::ReadAllBytes($env:KINA_DATA)
  $ci = New-Object System.Security.Cryptography.Pkcs.ContentInfo (,$bytes)
  $cms = New-Object System.Security.Cryptography.Pkcs.SignedCms ($ci, $true)
  $signer = New-Object System.Security.Cryptography.Pkcs.CmsSigner ($c)
  $signer.DigestAlgorithm = New-Object System.Security.Cryptography.Oid '2.16.840.1.101.3.4.2.1'
  $signer.IncludeOption = [System.Security.Cryptography.X509Certificates.X509IncludeOption]::EndCertOnly
  $null = $signer.SignedAttributes.Add((New-Object System.Security.Cryptography.Pkcs.Pkcs9SigningTime))
  $cms.ComputeSignature($signer, $true)
  [Console]::Out.Write([Convert]::ToBase64String($cms.Encode()))
} catch { [Console]::Error.Write([string]$_.Exception.Message); exit 1 }
`;

async function listSignCerts() {
  const r = await runPowerShell(PS_CERT_LIST, {}, SIGN_TIMEOUT_MS);
  try {
    const list = JSON.parse(r.stdout || '[]');
    return (Array.isArray(list) ? list : [list]).filter((c) => c && /^[0-9A-F]{40}$/.test(c.thumb));
  } catch { return []; }
}

ipcMain.handle('docs:cert-get', async () => {
  const list = await listSignCerts();
  return list[0] ? { name: String(list[0].name), until: String(list[0].until) } : null;
});

ipcMain.handle('docs:cert-create', async (_e, rawName) => {
  // hanya huruf latin, angka, spasi, titik, tanda hubung, apostrof (aman untuk nama sertifikat dan teks PDF)
  const name = String(rawName || '').replace(/\s+/g, ' ').trim();
  if (!/^[A-Za-z0-9 .'-]{2,60}$/.test(name)) return { ok: false, error: 'Isi nama 2-60 huruf latin, angka, spasi, titik, atau tanda hubung' };
  if ((await listSignCerts()).length) return { ok: false, error: 'Sertifikat sudah ada' };
  const r = await runPowerShell(PS_CERT_CREATE, { KINA_NAME: name }, SIGN_TIMEOUT_MS);
  if (!/^[0-9A-F]{40}$/.test(r.stdout.trim())) { log(`Gagal membuat sertifikat: ${r.stderr.slice(0, 300)}`); return { ok: false, error: 'Windows menolak membuat sertifikat' }; }
  log('Sertifikat tanda tangan digital dibuat');
  return { ok: true };
});

ipcMain.handle('docs:cert-export', async () => {
  const c = (await listSignCerts())[0];
  if (!c) return { ok: false, error: 'Belum ada sertifikat' };
  const r = await runPowerShell(PS_CERT_EXPORT, { KINA_THUMB: c.thumb }, SIGN_TIMEOUT_MS);
  const der = Buffer.from(r.stdout.trim(), 'base64');
  if (der.length < 200) return { ok: false, error: 'Gagal membaca sertifikat' };
  const res = await runDialog((parent) => dialog.showSaveDialog(parent, {
    title: 'Simpan sertifikat publik',
    defaultPath: path.join(app.getPath('documents'), `Sertifikat ${String(c.name).replace(/[^A-Za-z0-9 .-]/g, '')}.cer`),
    filters: [{ name: 'Sertifikat', extensions: ['cer'] }]
  }));
  if (res.canceled || !res.filePath) return { ok: false };
  fs.writeFileSync(res.filePath, der);
  docsOutputs.add(res.filePath);
  return { ok: true, path: res.filePath };
});

ipcMain.handle('docs:cert-delete', async () => {
  const c = (await listSignCerts())[0];
  if (!c) return { ok: true };
  const r = await runPowerShell(PS_CERT_DELETE, { KINA_THUMB: c.thumb }, SIGN_TIMEOUT_MS);
  if (r.err) return { ok: false, error: 'Gagal menghapus sertifikat' };
  log('Sertifikat tanda tangan digital dihapus');
  return { ok: true };
});

// Tahap 2: isi ByteRange, tanda tangani bagian di luar /Contents, lalu tanam tanda tangannya
async function signPdfFile(file, thumb, hexLen) {
  const buf = fs.readFileSync(file);
  const marker = Buffer.from('<' + '0'.repeat(hexLen) + '>', 'latin1');
  const at = buf.indexOf(marker);
  if (at < 0 || buf.indexOf(marker, at + 1) >= 0) throw new Error('Tempat tanda tangan tidak ditemukan');
  const end = at + marker.length;
  const br = buf.lastIndexOf(Buffer.from('/ByteRange', 'latin1'), at);
  const open = buf.indexOf(0x5B, br); // '['
  const close = buf.indexOf(0x5D, open); // ']'
  if (br < 0 || open < 0 || close < 0 || close > at) throw new Error('ByteRange tidak ditemukan');
  const ranges = `[0 ${at} ${end} ${buf.length - end}]`;
  const slot = close - open + 1;
  if (ranges.length > slot) throw new Error('ByteRange terlalu panjang');
  buf.write(ranges.padEnd(slot, ' '), open, 'latin1');
  const tmp = path.join(app.getPath('temp'), `kina-sig-${process.pid}-${Date.now()}.bin`);
  try {
    fs.writeFileSync(tmp, Buffer.concat([buf.subarray(0, at), buf.subarray(end)]));
    const r = await runPowerShell(PS_CMS_SIGN, { KINA_THUMB: thumb, KINA_DATA: tmp }, SIGN_TIMEOUT_MS);
    const cms = Buffer.from(r.stdout.trim(), 'base64');
    if (r.err || cms.length < 200) throw new Error(r.stderr.trim().slice(0, 200) || 'Windows gagal menandatangani');
    const hex = cms.toString('hex').toUpperCase();
    if (hex.length > hexLen) throw new Error('Tanda tangan terlalu besar');
    buf.write(hex, at + 1, 'latin1');
    fs.writeFileSync(file, buf);
  } finally {
    try { fs.unlinkSync(tmp); } catch { /* sudah hilang */ }
  }
}

async function digitalSign(file, clean) {
  const c = (await listSignCerts())[0];
  if (!c) return { ok: false, error: 'Buat sertifikat dulu' };
  const prep = await runPdfWorker({ op: 'sigprep', inputs: [file], options: { name: String(c.name), reason: clean.reason || '', visible: clean.visible || 'last' } });
  if (!prep.ok) return prep;
  const out = prep.outputs[0];
  try {
    await signPdfFile(out, c.thumb, Number(prep.hexLen) || 16384);
  } catch (err) {
    try { fs.unlinkSync(out); } catch { /* abaikan */ }
    log(`Tanda tangan digital gagal: ${err.message}`);
    return { ok: false, error: 'Gagal menandatangani: ' + err.message };
  }
  return { ok: true, outputs: [out] };
}

// ---------- Word/Excel/PowerPoint ke PDF (COM lewat PowerShell, skrip tetap) ----------
const OFFICE_TIMEOUT_MS = 3 * 60 * 1000;
// Skrip tetap. Parameter lewat variabel lingkungan: KINA_IN, KINA_OUT, KINA_KIND (word|excel|ppt), KINA_PROGID, KINA_PROC
const PS_OFFICE = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$in = $env:KINA_IN; $out = $env:KINA_OUT; $kind = $env:KINA_KIND
$app = $null; $was = $false; $origSec = $null
try {
  $was = [bool](Get-Process $env:KINA_PROC -ErrorAction SilentlyContinue)
  $app = New-Object -ComObject $env:KINA_PROGID
  try { $origSec = $app.AutomationSecurity; $app.AutomationSecurity = 3 } catch { }
  if (-not $was) { try { $app.Visible = $false } catch { }; try { $app.DisplayAlerts = $false } catch { } }
  if ($kind -eq 'word') {
    $d = $app.Documents.Open($in, $false, $true, $false, 'kina-tanpa-sandi')
    try { $d.ExportAsFixedFormat($out, 17) } finally { $d.Close(0) }
  } elseif ($kind -eq 'excel') {
    $wb = $app.Workbooks.Open($in, 0, $true, [Type]::Missing, 'kina-tanpa-sandi')
    try { $wb.ExportAsFixedFormat(0, $out) } finally { $wb.Close($false) }
  } elseif ($kind -eq 'ppt') {
    $p = $app.Presentations.Open($in, -1, 0, 0)
    try { $p.SaveAs($out, 32) } finally { $p.Close() }
  } else { throw 'Jenis berkas tidak didukung' }
} catch { [Console]::Error.Write([string]$_.Exception.Message); exit 1 }
finally {
  if ($app -and $was -and $null -ne $origSec) { try { $app.AutomationSecurity = $origSec } catch { } }
  if ($app -and -not $was) { try { $app.Quit() } catch { } }
  if ($app) { try { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($app) } catch { } }
}
`;
const PS_ENGINES = `
$ErrorActionPreference = 'SilentlyContinue'
$r = [ordered]@{}
foreach ($k in 'Word.Application','Excel.Application','PowerPoint.Application','KWps.Application','KET.Application','KWPP.Application') { $r[$k] = [bool][type]::GetTypeFromProgID($k) }
$lo = ''
foreach ($c in @("$env:ProgramFiles\\LibreOffice\\program\\soffice.exe", "\${env:ProgramFiles(x86)}\\LibreOffice\\program\\soffice.exe")) { if ($c -and (Test-Path $c)) { $lo = $c; break } }
$r['libre'] = $lo
[Console]::Out.Write((ConvertTo-Json -InputObject $r -Compress))
`;
const OFFICE_KIND_BY_EXT = { doc: 'word', docx: 'word', docm: 'word', rtf: 'word', xls: 'excel', xlsx: 'excel', xlsm: 'excel', ppt: 'ppt', pptx: 'ppt', pptm: 'ppt' };
const MS_ENGINE = { word: ['Word.Application', 'WINWORD'], excel: ['Excel.Application', 'EXCEL'], ppt: ['PowerPoint.Application', 'POWERPNT'] };
const WPS_ENGINE = { word: ['KWps.Application', 'wps'], excel: ['KET.Application', 'et'], ppt: ['KWPP.Application', 'wpp'] };
let officeEngineCache = null;
async function detectOfficeEngines(force) {
  if (officeEngineCache && !force) return officeEngineCache;
  const r = await runPowerShell(PS_ENGINES, {});
  let raw = {};
  try { raw = JSON.parse(r.stdout || '{}'); } catch { raw = {}; }
  const libre = typeof raw.libre === 'string' && raw.libre && path.isAbsolute(raw.libre) && fs.existsSync(raw.libre) ? raw.libre : '';
  officeEngineCache = {
    word: { ms: Boolean(raw['Word.Application']), wps: Boolean(raw['KWps.Application']) },
    excel: { ms: Boolean(raw['Excel.Application']), wps: Boolean(raw['KET.Application']) },
    ppt: { ms: Boolean(raw['PowerPoint.Application']), wps: Boolean(raw['KWPP.Application']) },
    libre
  };
  return officeEngineCache;
}
function pickEngine(kind, eng) {
  if (eng[kind].ms) return 'ms';
  if (eng.libre) return 'libre';
  if (eng[kind].wps) return 'wps';
  return null;
}
function describeEngines(eng) {
  const name = (k) => { const e = pickEngine(k, eng); return e === 'ms' ? 'Microsoft Office' : e === 'libre' ? 'LibreOffice' : e === 'wps' ? 'WPS Office' : null; };
  return { word: name('word'), excel: name('excel'), ppt: name('ppt') };
}
function freeOutName(dir, base, ext) {
  let p = path.join(dir, base + ext);
  for (let i = 2; fs.existsSync(p); i++) p = path.join(dir, `${base} (${i})${ext}`);
  return p;
}
function runLibreOffice(soffice, input, outDir, profileDir) {
  return new Promise((resolve) => {
    require('child_process').execFile(soffice, [
      '--headless', '--norestore', '--nolockcheck', '--nodefault', '--nofirststartwizard',
      `-env:UserInstallation=${require('url').pathToFileURL(profileDir).href}`,
      '--convert-to', 'pdf', '--outdir', outDir, input
    ], { timeout: OFFICE_TIMEOUT_MS, windowsHide: true }, (err, stdout, stderr) => resolve({ err, stderr: String(stderr || '') }));
  });
}
async function convertOneOffice(file, eng) {
  const kind = OFFICE_KIND_BY_EXT[path.extname(file).slice(1).toLowerCase()];
  const which = kind && pickEngine(kind, eng);
  if (!which) return { error: 'tidak ada Office, LibreOffice, atau WPS yang terpasang' };
  const out = freeOutName(currentOutDir || path.dirname(file), path.basename(file, path.extname(file)), '.pdf');
  if (which === 'libre') {
    const tmp = fs.mkdtempSync(path.join(app.getPath('temp'), 'kina-lo-'));
    try {
      const r = await runLibreOffice(eng.libre, file, tmp, path.join(tmp, 'profile'));
      const made = path.join(tmp, path.basename(file, path.extname(file)) + '.pdf');
      if (!r.err && fs.existsSync(made)) { fs.copyFileSync(made, out, fs.constants.COPYFILE_EXCL); return { out }; }
      return { error: r.err && r.err.killed ? 'terlalu lama dan dihentikan' : 'gagal dikonversi', why: r.stderr || (r.err && r.err.message) };
    } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* abaikan */ } }
  }
  const [progid, proc] = (which === 'ms' ? MS_ENGINE : WPS_ENGINE)[kind];
  const r = await runPowerShell(PS_OFFICE, { KINA_IN: file, KINA_OUT: out, KINA_KIND: kind, KINA_PROGID: progid, KINA_PROC: proc });
  if (!r.err && fs.existsSync(out)) return { out };
  try { fs.unlinkSync(out); } catch { /* tidak terbentuk */ }
  const why = String(r.stderr || (r.err && r.err.message) || '');
  if (r.err && r.err.killed) return { error: 'terlalu lama dan dihentikan', why };
  if (/password|sandi|protect/i.test(why)) return { error: 'dilindungi kata sandi', why };
  if (/class not registered|0x80040154|Retrieving the COM class/i.test(why)) return { error: 'aplikasi Office tidak bisa dijalankan', why };
  return { error: 'gagal dikonversi', why };
}
async function convertOfficeFiles(files) {
  const eng = await detectOfficeEngines(false);
  const outputs = [];
  const errors = [];
  for (const f of files) {
    const r = await convertOneOffice(f, eng);
    if (r.out) { outputs.push(r.out); continue; }
    log(`Office ke PDF gagal untuk ${path.basename(f)}: ${String(r.why || r.error).slice(0, 300)}`);
    errors.push(`${path.basename(f)}: ${r.error}`);
  }
  return { ok: outputs.length > 0, outputs, failed: errors.length, error: errors.length ? errors.join('; ') : undefined };
}
ipcMain.handle('office:engines', async (_e, force) => describeEngines(await detectOfficeEngines(Boolean(force))));

// ---------- Tanda tangan tersimpan ----------
const SIG_DIR = path.join(DATA_DIR, 'Signatures');
const SIG_KEEP = 8;
function listSignatures() {
  try {
    return fs.readdirSync(SIG_DIR).filter((f) => /^sig-\d+\.(png|jpg)$/.test(f))
      .sort((a, b) => parseInt(b.slice(4), 10) - parseInt(a.slice(4), 10))
      .map((name) => ({ name, url: require('url').pathToFileURL(path.join(SIG_DIR, name)).href }));
  } catch { return []; }
}
function pruneSignatures() {
  listSignatures().slice(SIG_KEEP).forEach((s) => { try { fs.unlinkSync(path.join(SIG_DIR, s.name)); } catch { /* abaikan */ } });
}
ipcMain.handle('docs:sig-list', () => listSignatures());
ipcMain.handle('docs:sig-save-canvas', (_e, dataUrl) => {
  if (typeof dataUrl !== 'string' || dataUrl.length > 4 * 1024 * 1024 || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) return { ok: false, error: 'Gambar tidak valid' };
  fs.mkdirSync(SIG_DIR, { recursive: true });
  const name = `sig-${Date.now()}.png`;
  fs.writeFileSync(path.join(SIG_DIR, name), Buffer.from(dataUrl.split(',')[1], 'base64'), { flag: 'wx' });
  pruneSignatures();
  return { ok: true, name };
});
ipcMain.handle('docs:sig-import', async () => {
  const res = await runDialog((parent) => dialog.showOpenDialog(parent, {
    title: 'Pilih gambar tanda tangan',
    properties: ['openFile'],
    filters: [{ name: 'Gambar', extensions: ['png', 'jpg', 'jpeg'] }]
  }));
  if (res.canceled) return { canceled: true };
  const v = /\.(png|jpe?g)$/i.test(res.filePaths[0] || '') ? validateImagePaths(res.filePaths) : { accepted: [] };
  if (!v.accepted.length) return { ok: false, error: 'Gambar tidak valid atau terlalu besar' };
  fs.mkdirSync(SIG_DIR, { recursive: true });
  const ext = /\.png$/i.test(v.accepted[0].path) ? 'png' : 'jpg';
  const name = `sig-${Date.now()}.${ext}`;
  fs.copyFileSync(v.accepted[0].path, path.join(SIG_DIR, name), fs.constants.COPYFILE_EXCL);
  pruneSignatures();
  return { ok: true, name };
});
ipcMain.handle('docs:sig-delete', (_e, name) => {
  if (typeof name !== 'string' || !/^sig-\d+\.(png|jpg)$/.test(name)) return false;
  try { fs.unlinkSync(path.join(SIG_DIR, name)); return true; } catch { return false; }
});

// ---------- Pindai lewat WIA (PowerShell, skrip tetap; parameter lewat variabel lingkungan) ----------
const SCAN_DIR = path.join(app.getPath('temp'), 'KinaProScan');
// Halaman scan sisa sesi sebelumnya (app tertutup di tengah scan) berisi dokumen asli: buang saat mulai
try { for (const f of fs.readdirSync(SCAN_DIR)) if (/^scan-\d+\.jpg$/.test(f)) fs.unlinkSync(path.join(SCAN_DIR, f)); } catch { /* folder belum ada */ }
const SCAN_TIMEOUT_MS = 3 * 60 * 1000;
const FEEDER_TIMEOUT_MS = 15 * 60 * 1000; // satu tumpukan sampai 100 lembar
let scanDevices = [];
let scanRunning = false;
const PS_DEVICES = `
$ErrorActionPreference = 'Stop'
try {
  $dm = New-Object -ComObject WIA.DeviceManager
  $out = @()
  foreach ($d in $dm.DeviceInfos) { if ($d.Type -ne 2 -and $d.Type -ne 3) { $out += [pscustomobject]@{ id = [string]$d.DeviceID; name = [string]$d.Properties.Item('Name').Value; port = [string]$d.Properties.Item('Port').Value } } }
  [Console]::Out.Write((ConvertTo-Json -InputObject @($out) -Compress))
} catch { [Console]::Out.Write('[]') }
`;
const PS_ACQUIRE = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try {
$dm = New-Object -ComObject WIA.DeviceManager
$dev = $null
foreach ($d in $dm.DeviceInfos) { if ($d.DeviceID -eq $env:KINA_DEV) { $dev = $d.Connect() } }
if (-not $dev) { throw 'Pemindai tidak ditemukan' }
# ID properti WIA wajib berupa teks: angka dibaca sebagai nomor urut dan gagal diam-diam
# Nilai ditulis lewat InvokeMember: ".Value =" di PowerShell mengingat tipe yang pertama ditulis,
# sehingga setelah menulis angka, menulis teks (format JPEG) gagal "Specified cast is not valid"
function SetV($p, $v) { [void][System.__ComObject].InvokeMember('Value', [System.Reflection.BindingFlags]::SetProperty, $null, $p, [object[]]@($v)) }
$cap = 0; try { $cap = [int]$dev.Properties.Item('3086').Value } catch { }
$feed = [bool]($cap -band 1) -and (($env:KINA_SOURCE -eq 'feeder') -or -not ($cap -band 2))
if ($feed) {
  SetV $dev.Properties.Item('3088') 1
  try { SetV $dev.Properties.Item('3096') 1 } catch { }
} elseif ($cap -band 1) { try { SetV $dev.Properties.Item('3088') 2 } catch { } }
[Console]::Out.Write('src=' + $(if ($feed) { 'feeder' } else { 'flatbed' }) + ';')
$item = $dev.Items.Item(1)
function GetP($n) { try { return [int]$item.Properties.Item($n).Value } catch { return 0 } }
function SetP($n, $v) { try { SetV $item.Properties.Item($n) $v } catch { [Console]::Out.Write('gagal=' + $n + ';') } }
$ox = GetP '6147'; $oy = GetP '6148'; $ow = GetP '6151'; $oh = GetP '6152'
# warna dulu: sebagian driver mengembalikan resolusi ke bawaan saat intent diubah
$intent = 1
if ($env:KINA_COLOR -eq 'gray') { $intent = 2 } elseif ($env:KINA_COLOR -eq 'bw') { $intent = 4 }
SetP '6146' $intent
$dpi = [int]$env:KINA_DPI
SetP '6147' $dpi
SetP '6148' $dpi
# area pindai dalam piksel: ikuti resolusi baru supaya luas kertas yang dipindai tetap sama
function SetArea($n, $old, $oldDpi, $newDpi) {
  if ($old -le 0 -or $oldDpi -le 0 -or $newDpi -le 0 -or $oldDpi -eq $newDpi) { return }
  $v = [int][math]::Floor($old * $newDpi / $oldDpi)
  try { $max = [int]$item.Properties.Item($n).SubTypeMax; if ($max -gt 0 -and $v -gt $max) { $v = $max } } catch { }
  SetP $n $v
}
SetArea '6151' $ow $ox (GetP '6147')
SetArea '6152' $oh $oy (GetP '6148')
[Console]::Out.Write('dpi=' + (GetP '6147') + ';')
$jpg = '{B96B3CAE-0728-11D3-9D7B-0000F81EF32E}'
$max = [int]$env:KINA_MAX
$n = 0
do {
  try { $img = $item.Transfer($jpg) }
  catch {
    $e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }
    $empty = ($e.HResult -eq -2145320957) -or ($e.Message -match '80210003|no documents')
    if ($feed -and $empty) { if ($n -eq 0) { throw '0x80210003 feeder kosong' }; break }
    if ($n -eq 0) { throw }
    [Console]::Out.Write('putus=' + $e.Message + ';'); break
  }
  if ($n -eq 0) { [Console]::Out.Write('fmt=' + [string]$img.FormatID + ';') }
  # Banyak driver (mis. HP) mengabaikan permintaan JPEG dan mengirim BMP/PNG; ubah dulu ke JPEG
  if ([string]$img.FormatID -ne $jpg) {
    $ip = New-Object -ComObject WIA.ImageProcess
    $ip.Filters.Add($ip.FilterInfos.Item('Convert').FilterID)
    SetV $ip.Filters.Item(1).Properties.Item('FormatID') $jpg
    SetV $ip.Filters.Item(1).Properties.Item('Quality') 90
    $img = $ip.Apply($img)
  }
  $img.SaveFile($env:KINA_OUT + ('{0:D3}' -f $n) + '.jpg')
  $n++
} while ($feed -and $n -lt $max)
} catch { [Console]::Error.Write([string]$_.Exception.Message); exit 1 }
`;
function runPowerShell(script, env, timeoutMs) {
  return new Promise((resolve) => {
    const enc = Buffer.from(script, 'utf16le').toString('base64');
    require('child_process').execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', enc],
      { timeout: timeoutMs || SCAN_TIMEOUT_MS, windowsHide: true, env: { ...process.env, ...env }, maxBuffer: 1024 * 1024 },
      (err, stdout, stderr) => resolve({ err, stdout: String(stdout || ''), stderr: String(stderr || '') }));
  });
}
ipcMain.handle('scan:devices', async () => {
  const r = await runPowerShell(PS_DEVICES, {});
  try {
    const list = JSON.parse(r.stdout || '[]');
    scanDevices = (Array.isArray(list) ? list : []).filter((d) => d && typeof d.id === 'string' && typeof d.name === 'string').slice(0, 10)
      .map((d) => ({ id: d.id, name: d.name, link: /^SWD[\\]/i.test(d.id) || /escl|wsd|ws-discovery|tcp|http/i.test(String(d.port)) ? 'jaringan' : (/usb/i.test(String(d.port)) ? 'usb' : '') }));
  } catch { scanDevices = []; }
  return { devices: scanDevices.map((d) => ({ id: d.id, name: d.name, link: d.link })) };
});
const PS_PROBE = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try {
  $dm = New-Object -ComObject WIA.DeviceManager
  $dev = $null
  foreach ($d in $dm.DeviceInfos) { if ($d.DeviceID -eq $env:KINA_DEV) { $dev = $d.Connect() } }
  if (-not $dev) { throw 'Pemindai tidak ditemukan' }
  # 3086: bit 1 = feeder, bit 2 = flatbed
  $cap = 0; try { $cap = [int]$dev.Properties.Item('3086').Value } catch { }
  [Console]::Out.Write('cap=' + $cap)
} catch { [Console]::Error.Write([string]$_.Exception.Message); exit 1 }
`;
// Uji sambungan: Windows butuh ~50 dtk untuk menyerah pada pemindai jaringan yang mati, jadi dibatasi 25 dtk
ipcMain.handle('scan:probe', async (_e, deviceId) => {
  const dev = scanDevices.find((d) => d.id === deviceId);
  if (!dev) return { state: 'unknown' };
  const r = await runPowerShell(PS_PROBE, { KINA_DEV: dev.id }, 25000);
  if (!r.err) {
    const cap = Number((/cap=(\d+)/.exec(r.stdout) || [])[1]) || 0;
    return { state: 'ready', feeder: Boolean(cap & 1), flatbed: Boolean(cap & 2) };
  }
  if (r.err.killed || /not online|0x80210005/i.test(r.stderr)) return { state: 'offline' };
  if (/busy|0x80210006/i.test(r.stderr)) return { state: 'busy' };
  return { state: 'error' };
});
ipcMain.handle('scan:open-settings', () => { shell.openExternal('ms-settings:printers'); return true; });
// DPI tiap halaman scan, cadangan bila berkas tidak membawa penanda DPI
const scanDpi = new Map();
ipcMain.handle('scan:acquire', async (_e, req) => {
  if (scanRunning || docsJobRunning) return { ok: false, error: 'Masih ada pekerjaan berjalan' };
  const dev = scanDevices.find((d) => req && d.id === req.deviceId);
  if (!dev) return { ok: false, error: 'Pilih pemindai dulu (tekan Cari pemindai)' };
  const dpi = [100, 150, 200, 300, 600].includes(Number(req.dpi)) ? Number(req.dpi) : 200;
  const color = ['color', 'gray', 'bw'].includes(req.color) ? req.color : 'color';
  const source = req.source === 'feeder' ? 'feeder' : 'flatbed';
  const max = Math.max(1, Math.min(100, Math.floor(Number(req.max)) || 100));
  fs.mkdirSync(SCAN_DIR, { recursive: true });
  const prefix = `scan-${Date.now()}`;
  scanRunning = true;
  // maskot menampilkan halaman yang sedang dipindai; di feeder dihitung dari berkas yang sudah jadi
  const donePages = 100 - max;
  let shownPage = 0;
  const tellPage = () => {
    let n = 0;
    try { n = fs.readdirSync(SCAN_DIR).filter((f) => f.startsWith(prefix)).length; } catch { /* abaikan */ }
    const page = donePages + (source === 'feeder' ? n : 0) + 1;
    if (page !== shownPage) { shownPage = page; sendToMascot('mascot:action', { type: 'scan_page', page }); }
  };
  tellPage();
  const pageMeter = setInterval(tellPage, 700);
  let scanOk = false;
  try {
    const r = await runPowerShell(PS_ACQUIRE, { KINA_DEV: dev.id, KINA_DPI: String(dpi), KINA_COLOR: color, KINA_SOURCE: source, KINA_MAX: String(max), KINA_OUT: path.join(SCAN_DIR, prefix) },
      source === 'feeder' ? FEEDER_TIMEOUT_MS : SCAN_TIMEOUT_MS);
    const used = /src=feeder/.test(r.stdout) ? 'feeder' : 'flatbed';
    // halaman yang sudah jadi tetap dipakai walau feeder macet atau waktu habis di tengah jalan
    const files = fs.readdirSync(SCAN_DIR).filter((f) => f.startsWith(prefix) && f.endsWith('.jpg')).sort().map((f) => path.join(SCAN_DIR, f));
    const pages = [];
    let thumb = '', bad = '';
    for (const f of files) {
      const chk = checkScanImage(f);
      if (!chk || chk.bad) { bad = chk ? chk.bad : 'tak terbaca'; try { fs.unlinkSync(f); } catch { /* abaikan */ } continue; }
      if (!pages.length) thumb = chk.thumb;
      scanDpi.set(f, dpi);
      pages.push({ path: f, bytes: fs.statSync(f).size });
    }
    log(`Pindai ${used}: ${pages.length} halaman (${r.stdout.trim().slice(0, 200)})`);
    if (!pages.length) {
      if (bad) {
        log(`Hasil scan bukan JPEG (awal berkas ${bad})`);
        return { ok: false, error: 'Format hasil scan tidak dikenali. Ubah Warna atau Resolusi, lalu scan lagi' };
      }
      log(`Pindai gagal: ${(r.stderr || (r.err && r.err.message) || '').slice(0, 300)}`);
      const why = String(r.stderr || '');
      if (/not online|0x80210005/i.test(why)) return { ok: false, error: 'Pemindai tidak online. Nyalakan, cek kabel atau jaringan, lalu coba lagi' };
      if (/feeder kosong/i.test(why)) return { ok: false, error: 'Feeder kosong. Taruh kertas di feeder dulu' };
      if (/paper|0x80210003|0x80210002/i.test(why)) return { ok: false, error: 'Tidak ada kertas di pemindai atau penutupnya terbuka' };
      if (/busy|0x80210006/i.test(why)) return { ok: false, error: 'Pemindai sedang sibuk, coba sebentar lagi' };
      return { ok: false, error: 'Pemindaian gagal. Pastikan kertas terpasang dan pemindai menyala' };
    }
    const cut = Boolean(r.err) || /putus=/.test(r.stdout) || Boolean(bad);
    scanOk = !cut;
    return { ok: true, source: used, pages, thumb, warning: cut ? `Berhenti setelah ${pages.length} halaman. Cek kertas di scanner` : '' };
  } finally {
    scanRunning = false;
    clearInterval(pageMeter);
    sendToMascot('mascot:action', { type: 'scan_end', ok: scanOk });
  }
});
// Mode JPG: tiap halaman disalin ke Results\Pindai-JPG lalu foldernya dibuka
function saveScanJpgs(pages, stamp) {
  const dir = currentOutDir;
  if (!dir) return { ok: false, error: 'Pilih lokasi folder hasil dulu' };
  const outputs = [];
  try {
    pages.forEach((p, i) => {
      const base = pages.length > 1 ? `${stamp} - ${i + 1}` : stamp;
      let f = path.join(dir, base + '.jpg');
      for (let n = 2; fs.existsSync(f); n++) f = path.join(dir, `${base} (${n}).jpg`);
      fs.copyFileSync(p, f, fs.constants.COPYFILE_EXCL);
      outputs.push(f);
    });
  } catch (err) {
    log(`Simpan JPG scan gagal: ${err.message}`);
    return { ok: false, error: 'Gagal menyimpan JPG. Cek folder hasil', outputs };
  }
  pages.forEach((p) => { scanDpi.delete(p); try { fs.unlinkSync(p); } catch { /* sudah hilang */ } });
  outputs.forEach((o) => docsOutputs.add(o));
  log(`Scan ke JPG: ${outputs.length} halaman`);
  shell.openPath(dir).then((e) => { if (e) log(`Folder scan tidak bisa dibuka: ${e}`); });
  return { ok: true, outputs };
}

// Hasil WIA harus benar-benar JPEG; driver yang mengabaikan format diminta sudah dikonversi di PS_ACQUIRE
function checkScanImage(file) {
  let head = Buffer.alloc(0);
  try { const fd = fs.openSync(file, 'r'); head = Buffer.alloc(4); fs.readSync(fd, head, 0, 4, 0); fs.closeSync(fd); } catch { return null; }
  if (head[0] !== 0xFF || head[1] !== 0xD8 || head[2] !== 0xFF) return { bad: head.toString('hex') };
  const img = nativeImage.createFromPath(file);
  if (img.isEmpty()) return { bad: 'kosong' };
  return { thumb: img.resize({ width: 120, quality: 'good' }).toDataURL() };
}

ipcMain.handle('scan:discard', (_e, p) => {
  if (typeof p === 'string' && path.dirname(p) === SCAN_DIR && /^scan-\d+\.jpg$/.test(path.basename(p))) { scanDpi.delete(p); try { fs.unlinkSync(p); } catch { /* abaikan */ } return true; }
  return false;
});

async function pickResultsDir(title, current) {
  const pick = await runDialog((parent) => dialog.showOpenDialog(parent, {
    title, defaultPath: current ? path.dirname(current) : app.getPath('documents'), properties: ['openDirectory', 'createDirectory']
  }));
  return pick.canceled || !pick.filePaths[0] ? null : results.resolve(pick.filePaths[0]);
}
ipcMain.handle('results:get', () => results.get());
// Belum punya lokasi: pilih. Sudah punya: pindahkan beserta isinya.
ipcMain.handle('results:change', async () => {
  if (docsJobRunning || resultsMoving) return { error: 'Masih ada pekerjaan berjalan' };
  resultsMoving = true;
  try {
    const from = results.get();
    const to = await pickResultsDir(from ? 'Pindahkan folder Results ke…' : 'Pilih tempat folder Results', from);
    if (!to || to === from) return { canceled: true, dir: from };
    if (!from || !fs.existsSync(from)) { results.set(to); return { dir: to }; }
    const count = results.list(from).length;
    if (count) {
      const ask = await runDialog((parent) => dialog.showMessageBox(parent, {
        type: 'question', buttons: ['Pindahkan', 'Batal'], defaultId: 0, cancelId: 1, title: 'Pindahkan folder hasil',
        message: `Pindahkan ${count} berkas?`, detail: `Dari: ${from}\nKe: ${to}`
      }));
      if (ask.response !== 0) return { canceled: true, dir: from };
    }
    const r = await results.move(from, to);
    docsOutputs.clear();
    log(`Folder hasil dipindah: ${r.moved} berkas, ${r.left} tertinggal`);
    return { dir: to, moved: r.moved, left: r.left };
  } catch (err) {
    log(`Pindah folder hasil gagal: ${err.message}`);
    return { error: err.message, dir: results.get() };
  } finally {
    resultsMoving = false;
  }
});
ipcMain.handle('results:open', async () => {
  const dir = results.get();
  if (!dir) return false;
  try { fs.mkdirSync(dir, { recursive: true }); } catch { return false; }
  return !(await shell.openPath(dir));
});
ipcMain.handle('docs:reveal', (_e, p) => {
  if (typeof p === 'string' && docsOutputs.has(p)) { shell.showItemInFolder(p); return true; }
  return false;
});

// ------------------------------------------------------------
//  Diagnostik: log, metrik, token /agy
// ------------------------------------------------------------
const LOG_DIR = path.join(DATA_DIR, 'logs');
const KNOWN_TABS = new Set(['control', 'music', 'focus', 'tasks', 'notes', 'calc', 'calendar', 'shelf', 'kode', 'system', 'settings', 'prefs', 'docs']);

ipcMain.handle('clipboard:write-text', (_e, text) => {
  if (typeof text !== 'string' || text.length > 100000) return false;
  clipboard.writeText(text);
  return true;
});
ipcMain.handle('diag:get-log', () => {
  try {
    const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
    const text = read(path.join(LOG_DIR, 'kina.log.old')) + read(path.join(LOG_DIR, 'kina.log'));
    return text.split(/\r?\n/).filter(Boolean).slice(-300).join('\n');
  } catch (err) {
    return `Gagal membaca log: ${err.message}`;
  }
});
ipcMain.handle('diag:open-logs', () => shell.openPath(LOG_DIR));
ipcMain.handle('diag:metrics', () => {
  const rows = app.getAppMetrics().map((m) => ({
    type: m.type,
    cpu: Math.round(m.cpu.percentCPUUsage * 10) / 10,
    privateMB: Math.round((m.memory.privateBytes || 0) / 1024),
    workingMB: Math.round((m.memory.workingSetSize || 0) / 1024)
  }));
  const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
  return { processes: rows, totalPrivateMB: sum('privateMB'), totalWorkingMB: sum('workingMB') };
});
ipcMain.on('diag:report-tab', (_e, { tab, ms, heapMB }) => {
  if (!KNOWN_TABS.has(tab)) return;
  const metrics = app.getAppMetrics();
  const privateMB = Math.round(metrics.reduce((a, m) => a + (m.memory.privateBytes || 0), 0) / 1024);
  log(`Tab ${tab}: dimuat ${Math.round(Number(ms) || 0)} ms, heap ${Math.round(Number(heapMB) || 0)} MB, total privat ${privateMB} MB`);
});
// Potongan "hooks" untuk ~/.claude/settings.json (Claude Code, termasuk tab Code di aplikasi desktop)
ipcMain.handle('agy:claude-snippet', () => {
  const hook = [{ hooks: [{ type: 'http', url: `http://127.0.0.1:${AGY_PORT}/agy`, timeout: 3, headers: { 'X-Kina-Token': agyToken } }] }];
  return JSON.stringify({
    hooks: { UserPromptSubmit: hook, PreToolUse: hook, Notification: hook, Stop: hook }
  }, null, 2);
});
ipcMain.handle('agy:regen-token', () => { regenerateAgyToken(); return true; });

// Mascot interactions
ipcMain.on('mascot:drag-start', () => startMascotDrag());
ipcMain.on('mascot:drag-end', () => stopMascotDrag());
let lastContextMenuAt = 0;
ipcMain.on('mascot:context-menu', () => {
  const now = Date.now();
  if (now - lastContextMenuAt < 180) return;
  lastContextMenuAt = now;
  if (mascotWindow && !mascotWindow.isDestroyed()) {
    // Jangan ikat ke mascotWindow (focusable: false) agar TrackPopupMenu tidak langsung ter-cancel setelah showInactive
    buildContextMenu().popup();
  }
});

// Mascot live state & contextual menu reaction triggers
ipcMain.on('mascot:update-state', (_e, state) => {
  if (typeof state.pomoRunning === 'boolean') hubState.pomoRunning = state.pomoRunning;
  if (typeof state.pomoTimeStr === 'string') hubState.pomoTimeStr = state.pomoTimeStr;
  if (state.pomo && typeof state.pomo === 'object') hubState.pomo = state.pomo;
  if (state.ambientLabel !== undefined) hubState.ambientLabel = state.ambientLabel;
  sendToMascot('mascot:state', state);
});
ipcMain.on('mascot:trigger-celebrate', (_e, badge) => {
  sendToMascot('mascot:celebrate');
  if (badge && badge.text) {
    sendToMascot('mascot:flash-badge', badge);
  }
});
ipcMain.on('mascot:trigger-action', (_e, payload) => {
  sendToMascot('mascot:action', payload);
});

// Media (SMTC), Multi-Platform Launcher, & Hardware Pusat Kontrol
ipcMain.handle('media:get-state', () => smtcState);
ipcMain.on('media:cmd', (_e, cmd) => sendSmtcCommand(cmd));
ipcMain.on('media:launch-ytm', () => launchMediaPlatform('ytm'));
ipcMain.on('media:launch-platform', (_e, platform) => launchMediaPlatform(platform));

ipcMain.handle('control:get-state', () => controlState);
ipcMain.on('control:cmd', (_e, cmd) => sendSmtcCommand(cmd));

// Hub navigation, Genie handshake, sleep & smooth sizing
ipcMain.on('hub:prepared', (_e, reqId) => {
  const fn = pendingHubPrepareResolvers.get(reqId);
  if (fn) {
    pendingHubPrepareResolvers.delete(reqId);
    fn();
  }
});
ipcMain.on('genie:started', (_e, reqId) => {
  if (typeof onGenieStartedCb === 'function') {
    const fn = onGenieStartedCb;
    onGenieStartedCb = null;
    fn(reqId);
  }
});
ipcMain.on('genie:finished', (_e, reqId) => {
  if (typeof onGenieFinishedCb === 'function') {
    const fn = onGenieFinishedCb;
    onGenieFinishedCb = null;
    fn(reqId);
  }
});
ipcMain.on('hub:close-req', () => closeHub());
ipcMain.on('hub:sleep-req', () => enterDeepSleepMode());
ipcMain.on('hub:quit-req', () => quitKinaWithGrenade());
ipcMain.on('hub:uninstall-req', () => triggerUninstallKina());
ipcMain.on('hub:peek', (_e, h) => {
  hubHitPrev = { rect: cardScreenRect(), until: Date.now() + 420 };
  hubState.peek = Number(h) === 56 ? 56 : 0;
});
ipcMain.on('hub:set-tab', (_e, { tab, expanded }) => {
  hubHitPrev = { rect: cardScreenRect(), until: Date.now() + 420 };
  hubState.tab = tab;
  if (Array.isArray(expanded)) hubState.expanded = expanded;
  setPref('hub.page', tab);
});
ipcMain.on('hub:capsule-drag', (_e, dragging) => {
  isDraggingCapsule = Boolean(dragging);
  updateMouseThrough();
});



// Settings actions
ipcMain.handle('settings:set-mascot-visible', (_e, v) => {
  setMascotVisible(v);
  return prefs['mascot.visible'];
});
ipcMain.handle('settings:set-mascot-scale', (_e, s) => {
  setMascotScale(s);
  return prefs['mascot.scale'];
});
ipcMain.handle('settings:get-login-item', () => {
  return getAutoStartStatus();
});
ipcMain.handle('settings:set-login-item', (_e, openAtLogin) => {
  return configureAutoStart(openAtLogin);
});
ipcMain.handle('settings:pick-custom-mascot', async () => {
  const res = await runDialog((parent) => dialog.showOpenDialog(parent, {
    title: 'Pilih Gambar / GIF / Sprite / Video Karakter Kina',
    filters: [
      { name: 'Media Karakter (PNG, GIF, WebP, APNG, WebM)', extensions: ['png', 'gif', 'webp', 'apng', 'jpg', 'jpeg', 'svg', 'webm', 'mp4'] }
    ],
    properties: ['openFile']
  }));
  if (res.canceled || !res.filePaths.length) return null;
  const src = res.filePaths[0];
  const ext = path.extname(src).toLowerCase();
  const destName = 'custom_avatar' + ext;
  const dest = path.join(MASCOT_DIR, destName);
  if (path.resolve(src) !== path.resolve(dest)) {
    dataOps.keepImages(); // karakter lama masuk cadangan hari ini sebelum diganti
    try { fs.rmSync(dest, { force: true }); } catch { /* abaikan */ }
    fs.copyFileSync(src, dest);
  }
  const isVideo = ['.webm', '.mp4'].includes(ext);
  setPref('mascot.mode', 'custom');
  setPref('mascot.customPath', dest);
  setPref('mascot.customType', isVideo ? 'video' : 'image');
  sendToMascot('prefs:updated', prefs);
  sendToHub('prefs:updated', prefs);
  return { mode: 'custom', customPath: dest, customType: isVideo ? 'video' : 'image' };
});

// Notes export .txt
ipcMain.handle('notes:export-txt', async (_e, { title, text, dayKey }) => {
  try {
    const safeTitle = (title || 'Catatan').replace(/[/:\\?%*|"<>\r\n]/g, '-').trim() || 'Catatan';
    const safeDay = String(dayKey || '').replace(/[^0-9-]/g, '').slice(0, 10);
    const last = prefs['notes.exportDir'];
    const dir = typeof last === 'string' && last && fs.existsSync(last) ? last : app.getPath('documents');
    // nama bawaan yang belum dipakai; menimpa berkas lama hanya bila dipilih sendiri di jendela simpan
    const base = `${safeTitle.slice(0, 80)} ${safeDay}`.trim();
    let name = base + '.txt';
    for (let i = 2; fs.existsSync(path.join(dir, name)); i++) name = `${base} (${i}).txt`;
    const res = await runDialog((parent) => dialog.showSaveDialog(parent, { title: 'Simpan catatan', defaultPath: path.join(dir, name), filters: [{ name: 'Teks', extensions: ['txt'] }] }));
    if (res.canceled || !res.filePath) return { canceled: true };
    fs.writeFileSync(res.filePath, `${title}\n\n${text}`, 'utf8');
    setPref('notes.exportDir', path.dirname(res.filePath));
    return { path: res.filePath, name: path.basename(res.filePath), folder: path.basename(path.dirname(res.filePath)) || path.dirname(res.filePath) };
  } catch (err) {
    log(`Ekspor catatan gagal: ${err.message}`);
    return { error: true };
  }
});

// Rak Paste: teks (paste_main.js), halaman Kode, dan tombol di kartu Privasi
createPaste({ ipcMain, clipboard, loadJSON, saveJSON });
// Jendela Windows Hello harus di atas: panel dan maskot diturunkan dulu, dan panel jangan menutup sendiri
const helloPs = createHello({ runPowerShell: (s, env, ms) => runPowerShell(s, env, ms), log });
const withHelloOnTop = (fn) => runDialog(async () => {
  const lower = [hubWindow, mascotWindow].filter((w) => w && !w.isDestroyed());
  helloOpen = true;
  for (const w of lower) w.setAlwaysOnTop(false);
  try {
    return await fn();
  } finally {
    helloOpen = false;
    if (hubWindow && !hubWindow.isDestroyed()) hubWindow.setAlwaysOnTop(true, 'pop-up-menu', 1);
    if (mascotWindow && !mascotWindow.isDestroyed()) mascotWindow.setAlwaysOnTop(true, 'screen-saver', 2);
  }
});
kodeApi = createKode({
  ipcMain, dataDir: DATA_DIR, clipboard, safeStorage, log,
  hello: {
    supported: () => helloPs.supported(),
    create: (name, c) => withHelloOnTop(() => helloPs.create(name, c)),
    sign: (name, c) => withHelloOnTop(() => helloPs.sign(name, c)),
    remove: (name) => helloPs.remove(name)
  },
  pickFile: async () => {
    const r = await runDialog((parent) => dialog.showOpenDialog(parent, {
      title: 'Pilih authenticator.txt', properties: ['openFile'], filters: [{ name: 'Backup authenticator', extensions: ['txt'] }]
    }));
    return r.canceled ? null : r.filePaths[0];
  },
  confirm: async (message, detail, yes) => {
    const r = await runDialog((parent) => dialog.showMessageBox(parent, {
      type: 'warning', buttons: [yes, 'Batal'], defaultId: 1, cancelId: 1, title: 'Kina Pro', message: String(message).slice(0, 200), detail
    }));
    return r.response === 0;
  }
});
ipcMain.handle('privacy:policy', () => shell.openExternal('https://sikoteng1.github.io/KinaPro-Release/privacy.html'));
ipcMain.handle('privacy:code', () => shell.openPath(__dirname));

// Rak: gambar
ipcMain.handle('shelf:list', () => {
  const saved = loadJSON('shelf.json', []);
  const valid = saved.filter(it => fs.existsSync(path.join(SHELF_DIR, it.fileName)));
  return valid.map(it => ({
    ...it,
    filePath: path.join(SHELF_DIR, it.fileName)
  }));
});
const SHELF_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg']);
ipcMain.handle('shelf:add-data-url', (_e, { dataUrl, ext }) => {
  try {
    const match = /^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/.exec(dataUrl);
    if (!match) return null;
    const safeExt = String(ext || match[1] || 'png').toLowerCase().replace('svg+xml', 'svg').replace(/[^a-z0-9]/g, '');
    if (!SHELF_EXT.has(safeExt)) return null;
    const fileName = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${safeExt}`;
    const filePath = path.join(SHELF_DIR, fileName);
    fs.writeFileSync(filePath, Buffer.from(match[2], 'base64'));
    const saved = loadJSON('shelf.json', []);
    const item = { id: fileName, fileName, added: new Date().toISOString() };
    saved.unshift(item);
    saveJSON('shelf.json', saved);
    return { ...item, filePath };
  } catch {
    return null;
  }
});
ipcMain.handle('shelf:add-file-path', (_e, srcPath) => {
  try {
    if (!srcPath || !fs.existsSync(srcPath)) return null;
    const ext = path.extname(srcPath).slice(1).toLowerCase();
    if (!SHELF_EXT.has(ext)) return null;
    const fileName = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const filePath = path.join(SHELF_DIR, fileName);
    fs.copyFileSync(srcPath, filePath);
    const saved = loadJSON('shelf.json', []);
    const item = { id: fileName, fileName, added: new Date().toISOString() };
    saved.unshift(item);
    saveJSON('shelf.json', saved);
    return { ...item, filePath };
  } catch {
    return null;
  }
});
ipcMain.handle('shelf:paste-clipboard', () => {
  try {
    const img = clipboard.readImage();
    if (img && !img.isEmpty()) {
      const png = img.toPNG();
      const fileName = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.png`;
      const filePath = path.join(SHELF_DIR, fileName);
      fs.writeFileSync(filePath, png);
      const saved = loadJSON('shelf.json', []);
      const item = { id: fileName, fileName, added: new Date().toISOString() };
      saved.unshift(item);
      saveJSON('shelf.json', saved);
      return { ...item, filePath };
    }
    return null;
  } catch {
    return null;
  }
});
// Windows hanya bisa langsung memakai PNG dan JPG; WEBP, GIF, dan BMP diubah ke PNG dulu lewat pengolah gambar
async function shelfImage(p) {
  const img = nativeImage.createFromPath(p);
  if (!img.isEmpty()) return img;
  const v = validateImagePaths([p]);
  if (v.accepted.length !== 1) return img;
  const work = fs.mkdtempSync(path.join(app.getPath('temp'), 'kina-img-'));
  try {
    const res = await processImages(v.accepted, () => ({ target: 'png', flat: false }), imgOptions({}), work);
    return res[0].ok ? nativeImage.createFromBuffer(fs.readFileSync(res[0].out)) : img;
  } finally {
    try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* abaikan */ }
  }
}
ipcMain.handle('shelf:copy-item', async (_e, fileName) => {
  if (!isShelfFile(fileName)) return false;
  try {
    const p = path.join(SHELF_DIR, fileName);
    if (!fs.existsSync(p)) return false;
    const img = await shelfImage(p);
    if (img.isEmpty()) return false;
    clipboard.writeImage(img);
    return true;
  } catch {
    return false;
  }
});
ipcMain.handle('shelf:remove-item', (_e, fileName) => {
  if (!isShelfFile(fileName)) return false;
  dataOps.keepImages(); // gambarnya masih ada di cadangan hari ini
  try {
    const p = path.join(SHELF_DIR, fileName);
    if (fs.existsSync(p)) fs.unlinkSync(p);
  } catch {}
  const saved = loadJSON('shelf.json', []).filter(it => it.fileName !== fileName);
  saveJSON('shelf.json', saved);
  return true;
});
ipcMain.handle('shelf:clear', () => {
  dataOps.keepImages();
  const saved = loadJSON('shelf.json', []);
  for (const it of saved) {
    try {
      const p = path.join(SHELF_DIR, it.fileName);
      if (fs.existsSync(p)) fs.unlinkSync(p);
    } catch {}
  }
  saveJSON('shelf.json', []);
  return true;
});
ipcMain.on('shelf:drag-start', (event, fileName) => {
  if (!isShelfFile(fileName)) return;
  const p = path.join(SHELF_DIR, fileName);
  if (!fs.existsSync(p)) return;
  // ikon wajib berisi; format yang tidak bisa dibaca langsung memakai ikon Kina
  let icon = nativeImage.createFromPath(p);
  if (icon.isEmpty()) icon = nativeImage.createFromPath(ICON_PATH);
  if (icon.isEmpty()) icon = createEyeglassesTrayIcon();
  try { event.sender.startDrag({ file: p, icon: icon.resize({ width: 64 }) }); } catch (err) { log('Seret dari rak gagal: ' + err.message); }
});

// System & network helpers
ipcMain.handle('system:sample', () => getSystemSample());
ipcMain.handle('net:fetch-text', (_e, urlStr) => fetchUrlText(urlStr));
ipcMain.handle('calendar:pick-ics', async () => {
  const res = await runDialog((parent) => dialog.showOpenDialog(parent, {
    title: 'Impor File Kalender (.ics)',
    filters: [{ name: 'iCalendar (.ics)', extensions: ['ics'] }],
    properties: ['openFile']
  }));
  if (res.canceled || !res.filePaths.length) return null;
  try {
    const content = fs.readFileSync(res.filePaths[0], 'utf8');
    return { name: path.basename(res.filePaths[0]), content };
  } catch {
    return null;
  }
});
ipcMain.on('notify:show', (_e, { title, body }) => {
  try {
    if (Notification.isSupported()) {
      new Notification({ title, body }).show();
    }
  } catch {}
});

// ------------------------------------------------------------
//  Siklus Hidup Aplikasi
// ------------------------------------------------------------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.exit(0);
} else {
  app.on('second-instance', () => {
    if (isDeepSleeping) {
      wakeFromDeepSleepAndOpenHub();
    } else {
      openHub();
    }
  });

  app.whenReady().then(() => {
    // Hanya versi terpasang yang mendaftar startup; npm start tidak menyentuh Registry
    if (!prefs['login.autoRegistered'] && fs.existsSync(path.join(INSTALL_ROOT, 'KinaPro.exe'))) {
      configureAutoStart(true);
      setPref('login.autoRegistered', true);
    }

    updStartup = readUpdateMarker();
    // daftar diambil sekarang (unduhan baru tidak ikut), dihapus nanti setelah installer pasti sudah selesai
    if (updCanInstall()) {
      const old = listOldUpdates(app.getPath('temp'));
      if (old.length) setTimeout(() => { const n = removeOldUpdates(old); if (n) log(`Installer sisa update dihapus: ${n} folder`); }, 60000);
    }
    setupSync();
    powerMonitor.on('lock-screen', () => kodeApi.lock());
    netUi = createNetUi({
      ipcMain, getHub: () => hubWindow, sendToHub, log,
      askCounters: () => { try { if (smtcProc) smtcProc.stdin.write('NET\n'); } catch { /* jembatan sedang dimulai ulang */ } },
      setSpeedOpen: (on) => {
        if (Boolean(hubState.speed) === on) return;
        hubHitPrev = { rect: cardScreenRect(), until: Date.now() + 420 };
        hubState.speed = on;
      }
    });
    createMascotWindow();
    createGenieWindow();
    createHubWindow();
    setupTray();
    startSmtcBridge();
    startAgyServer();
    startUpdateChecks();
    // gambar rak dan karakter ikut cadangan harian (diperiksa tiap jam, menumpang berkas aslinya jadi hampir tanpa ruang tambahan)
    setTimeout(() => dataOps.keepImages(), 45000);
    setInterval(() => dataOps.keepImages(), 60 * 60 * 1000);
    alertMonitor = createMonitor({
      getPrefs: () => prefs, loadJSON, saveJSON, sendToMascot, sendToHub, runPowerShell, Notification, log, ipcMain,
      openHub: (tab) => openHub(tab)
    });
    alertMonitor.start();

    topmostTimer = setInterval(() => {
      if (!isDraggingMascot) {
        enforceMascotTopmost();
      }
    }, 2500);

    // 40 ms hanya saat panel terbuka atau drag; selain itu 80 ms
    const pollMouse = () => {
      updateMouseThrough();
      const busy = hubState.isOpen || isDraggingMascot || isDraggingCapsule;
      mousePollTimer = setTimeout(pollMouse, busy ? 40 : 80);
    };
    pollMouse();

    globalShortcut.register('CommandOrControl+Alt+P', () => {
      toggleHub();
    });
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    if (topmostTimer) clearInterval(topmostTimer);
    if (mousePollTimer) clearTimeout(mousePollTimer);
    if (mascotScaleSettleTimer) clearTimeout(mascotScaleSettleTimer);
    clearAgyTimers();
    if (agyServer) {
      try { agyServer.close(); } catch {}
      agyServer = null;
    }
    cancelWindowTween(mascotWindow);
    cancelWindowTween(hubWindow);
    stopSmtcBridge();
    if (alertMonitor) alertMonitor.stop();
  });

  app.on('window-all-closed', (e) => {
    if (!isQuitting && e && typeof e.preventDefault === 'function') {
      e.preventDefault();
    }
  });
}

'use strict';
// Pemantau latar belakang Kina Pro (proses utama):
//  - pengingat tugas (membaca todos.json, tanpa bergantung pada panel yang terbuka)
//  - peringatan disk dan RAM dengan jeda ulang, kesehatan disk dari Windows
//  - lokasi GPS untuk cuaca
// Semua pengaturan dibaca ulang tiap putaran, jadi perubahan di kartu Pengaturan langsung berlaku.
// Beban: satu pembacaan file kecil tiap 30 detik, dan statfs per drive tiap beberapa menit.

const fs = require('fs');
const os = require('os');
const { localDay } = require('./storage');

const TASK_TICK_MS = 30000;
const HEALTH_EVERY_MS = 6 * 3600 * 1000;
const DRIVES_REFRESH_MS = 30 * 60 * 1000;
const STALE_REMINDER_MS = 12 * 3600 * 1000; // pengingat yang terlambat lebih dari ini dilewati

const PS_DRIVES = `
$ErrorActionPreference = 'SilentlyContinue'
$r = @(Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | ForEach-Object { $_.DeviceID })
ConvertTo-Json -Compress -InputObject $r
`;

const PS_HEALTH = `
$ErrorActionPreference = 'SilentlyContinue'
$r = @(Get-PhysicalDisk | ForEach-Object { [pscustomobject]@{ name = [string]$_.FriendlyName; type = [string]$_.MediaType; health = [string]$_.HealthStatus; op = [string]$_.OperationalStatus; size = [double]$_.Size } })
ConvertTo-Json -Compress -InputObject $r
`;

const PS_GEO = `
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName System.Device
  $w = New-Object System.Device.Location.GeoCoordinateWatcher([System.Device.Location.GeoPositionAccuracy]::Default)
  $started = $w.TryStart($false, [TimeSpan]::FromSeconds(10))
  for ($i = 0; $i -lt 20 -and $w.Position.Location.IsUnknown; $i++) { Start-Sleep -Milliseconds 500 }
  $p = $w.Position
  if ($started -and -not $p.Location.IsUnknown) {
    ConvertTo-Json -Compress -InputObject @{ ok = $true; lat = $p.Location.Latitude; lon = $p.Location.Longitude; acc = $p.Location.HorizontalAccuracy }
  } else {
    ConvertTo-Json -Compress -InputObject @{ ok = $false; reason = [string]$w.Permission }
  }
} catch { ConvertTo-Json -Compress -InputObject @{ ok = $false; reason = 'error' } }
`;

function createMonitor(ctx) {
  const { getPrefs, loadJSON, saveJSON, sendToMascot, sendToHub, runPowerShell, Notification, log, ipcMain, openHub } = ctx;
  const pref = (k, d) => { const v = getPrefs()[k]; return v === undefined || v === null ? d : v; };
  const num = (k, d, min, max) => Math.min(max, Math.max(min, Number(pref(k, d)) || d));

  let state = loadJSON('alerts-state.json', {});
  if (!state || typeof state !== 'object') state = {};
  state.disk = state.disk || {};
  state.tasks = state.tasks || {};
  state.events = state.events || {};
  state.winCount = Number(state.winCount) || 0;
  const save = () => saveJSON('alerts-state.json', state);

  const active = new Map(); // key -> { kind, text, critical, ts }
  let ramBreachSince = 0;
  let drives = [];
  let drivesAt = 0;
  let healthAt = 0;
  let lastHealth = null;
  let checkTimer = null;
  let taskTimer = null;
  let stopped = false;

  const dayKey = () => localDay();

  function publish() {
    sendToHub('alerts:update', Array.from(active.values()));
  }

  function toMascot(kind, critical, title) {
    if (pref('al.mascot', true) === false) return;
    sendToMascot('mascot:action', { type: 'alert', kind, critical: Boolean(critical), title: title ? String(title).slice(0, 80) : '' });
  }

  // Notifikasi Windows: hanya bila diizinkan, kritis, di luar jeda, dan belum melewati batas harian
  function winNotify(title, body, tab) {
    try {
      if (!Notification.isSupported()) return false;
      const n = new Notification({ title, body });
      n.on('click', () => openHub(tab || 'system'));
      n.show();
      return true;
    } catch { return false; }
  }

  function maybeWindows(text, critical) {
    if (!critical || pref('al.win', false) !== true) return;
    const today = dayKey();
    if (state.winDay !== today) { state.winDay = today; state.winCount = 0; }
    const gapMs = num('al.winGapMin', 60, 5, 1440) * 60000;
    if (state.winCount >= num('al.winMaxDay', 3, 1, 50)) return;
    if (Date.now() - (state.lastWinAt || 0) < gapMs) return;
    if (winNotify('Peringatan kritis', text, 'system')) {
      state.winCount += 1;
      state.lastWinAt = Date.now();
      save();
    }
  }

  function setActive(key, kind, text, critical) {
    const prev = active.get(key);
    active.set(key, { kind, text, critical, ts: prev ? prev.ts : Date.now() });
    if (!prev || prev.text !== text || prev.critical !== critical) publish();
  }
  function clearActive(key) {
    if (active.delete(key)) publish();
  }

  // ---------- Disk dan RAM ----------
  async function refreshDrives() {
    if (Date.now() - drivesAt < DRIVES_REFRESH_MS && drives.length) return;
    drivesAt = Date.now();
    const r = await runPowerShell(PS_DRIVES, {}, 15000);
    try {
      const list = JSON.parse(r.stdout || '[]');
      const arr = Array.isArray(list) ? list : [list];
      const found = arr.filter((d) => typeof d === 'string' && /^[A-Z]:$/i.test(d)).map((d) => d.toUpperCase());
      if (found.length) drives = found;
    } catch { /* pakai daftar lama */ }
    if (!drives.length) drives = [process.env.SystemDrive || 'C:'];
  }

  function driveStat(letter) {
    try {
      const st = fs.statfsSync(letter + '\\');
      const total = Number(st.blocks) * Number(st.bsize);
      const free = Number(st.bavail) * Number(st.bsize);
      if (total > 0) return { total, free };
    } catch { /* drive tidak siap */ }
    return null;
  }

  const gb = (b) => (b / 1073741824 >= 100 ? (b / 1073741824).toFixed(0) : (b / 1073741824).toFixed(1)) + ' GB';

  function checkDisks() {
    if (pref('al.disk', true) === false) {
      for (const k of Array.from(active.keys())) if (k.startsWith('disk:')) clearActive(k);
      return;
    }
    const warnPct = num('al.diskPct', 10, 2, 50);
    const critPct = num('al.diskCrit', 5, 1, 30);
    const gapMs = num('al.diskGapH', 12, 1, 168) * 3600000;
    for (const d of drives) {
      const st = driveStat(d);
      const key = 'disk:' + d;
      if (!st) { clearActive(key); continue; }
      const pct = (st.free / st.total) * 100;
      if (pct < warnPct) {
        const critical = pct < critPct;
        const text = `Disk ${d} hampir penuh, sisa ${gb(st.free)} (${pct.toFixed(1).replace('.', ',')}%)`;
        setActive(key, 'disk', text, critical);
        const last = state.disk[d] || 0;
        if (Date.now() - last >= gapMs) {
          state.disk[d] = Date.now();
          save();
          toMascot('disk', critical);
          maybeWindows(text, critical);
          log('Peringatan: ' + text);
        } else if (critical) {
          maybeWindows(text, true); // kritis tetap tunduk pada jeda dan batas notifikasi Windows
        }
      } else {
        clearActive(key);
      }
    }
  }

  function checkRam() {
    if (pref('al.ram', true) === false) { ramBreachSince = 0; clearActive('ram'); return; }
    const total = os.totalmem();
    const used = total - os.freemem();
    const pct = (used / total) * 100;
    const warn = num('al.ramPct', 90, 50, 99);
    if (pct <= warn) { ramBreachSince = 0; clearActive('ram'); return; }
    if (!ramBreachSince) ramBreachSince = Date.now();
    if (Date.now() - ramBreachSince < num('al.ramMin', 3, 1, 60) * 60000) return;
    const critical = pct > num('al.ramCrit', 95, 60, 100);
    const text = `RAM hampir penuh: ${Math.round(pct)}% (${gb(used)} dari ${gb(total)})`;
    setActive('ram', 'ram', text, critical);
    const gapMs = num('al.ramGapMin', 30, 5, 720) * 60000;
    if (Date.now() - (state.ramAt || 0) >= gapMs) {
      state.ramAt = Date.now();
      save();
      toMascot('ram', critical);
      maybeWindows(text, critical);
      log('Peringatan: ' + text);
    } else if (critical) {
      maybeWindows(text, true);
    }
  }

  async function readHealth() {
    const r = await runPowerShell(PS_HEALTH, {}, 20000);
    try {
      const list = JSON.parse(r.stdout || '[]');
      const arr = (Array.isArray(list) ? list : [list]).filter((d) => d && typeof d.name === 'string').slice(0, 12);
      lastHealth = arr.map((d) => ({ name: d.name, type: String(d.type || ''), health: String(d.health || ''), op: String(d.op || ''), size: Number(d.size) || 0 }));
    } catch { lastHealth = []; }
    healthAt = Date.now();
    return lastHealth;
  }

  async function checkHealth(force) {
    if (!force && Date.now() - healthAt < HEALTH_EVERY_MS) return;
    const list = await readHealth();
    if (pref('al.health', true) === false) { clearActive('health'); return; }
    const bad = list.filter((d) => d.health && !/^healthy$/i.test(d.health));
    if (!bad.length) { clearActive('health'); return; }
    const text = 'Kesehatan disk: ' + bad.map((d) => `${d.name} (${d.health})`).join(', ');
    setActive('health', 'health', text, true);
    if (Date.now() - (state.healthAt || 0) >= 24 * 3600000) {
      state.healthAt = Date.now();
      save();
      toMascot('health', true);
      maybeWindows(text, true);
      log('Peringatan: ' + text);
    }
  }

  async function checkTick() {
    if (stopped) return;
    try {
      await refreshDrives();
      checkDisks();
      checkRam();
      if (pref('al.health', true) !== false) await checkHealth(false);
    } catch (err) { log('Pemantau gagal: ' + err.message); }
    if (!stopped) checkTimer = setTimeout(checkTick, num('al.checkMin', 2, 1, 30) * 60000);
  }

  // ---------- Pengingat tugas ----------
  function reminderTime(item) {
    if (!item || item.done || !item.due || item.remind === null || item.remind === undefined) return null;
    const due = new Date(item.due).getTime();
    if (!Number.isFinite(due)) return null;
    const remind = Number(item.remind);
    if (!Number.isFinite(remind) || remind < 0) return null;
    if (item.hasTime) return due - remind * 60000;
    // Tugas tanpa jam: diingatkan pukul 09.00 pada harinya
    const d = new Date(item.due);
    d.setHours(9, 0, 0, 0);
    return d.getTime();
  }

  // Pengingat acara kalender buatan sendiri; acara seharian diingatkan pukul 09.00 seperti tugas tanpa jam
  function eventTick() {
    const items = loadJSON('events.json', []);
    if (!Array.isArray(items)) return;
    const now = Date.now();
    const ids = new Set();
    let dirty = false;
    for (const it of items) {
      if (!it || typeof it.id !== 'string') continue;
      ids.add(it.id);
      const at = reminderTime({ due: it.start, remind: it.remind, hasTime: !it.allDay });
      if (at === null || now < at) continue;
      const stamp = it.start + '|' + it.remind;
      if (state.events[it.id] === stamp) continue;
      state.events[it.id] = stamp;
      dirty = true;
      if (now - at > STALE_REMINDER_MS) continue;
      const title = String(it.title || 'Acara').slice(0, 120);
      const when = it.allDay ? 'hari ini' : new Date(it.start).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }).replace(':', '.');
      toMascot('event', false, title);
      if (pref('al.winTask', true) !== false) winNotify('Acara: ' + title, `Mulai ${when}`, 'calendar');
      log('Pengingat acara: ' + title);
    }
    for (const id of Object.keys(state.events)) if (!ids.has(id)) { delete state.events[id]; dirty = true; }
    if (dirty) save();
  }

  function taskTick() {
    if (stopped) return;
    try {
      if (pref('al.task', true) !== false) {
        const items = loadJSON('todos.json', []);
        if (Array.isArray(items)) {
          const now = Date.now();
          let dirty = false;
          const ids = new Set();
          for (const it of items) {
            if (!it || typeof it.id !== 'string') continue;
            ids.add(it.id);
            const at = reminderTime(it);
            if (at === null || now < at) continue;
            const stamp = it.due + '|' + it.remind;
            if (state.tasks[it.id] === stamp) continue;
            state.tasks[it.id] = stamp;
            dirty = true;
            if (now - at > STALE_REMINDER_MS) continue; // sudah lama lewat, jangan membanjiri
            const when = it.hasTime
              ? new Date(it.due).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }).replace(':', '.')
              : 'hari ini';
            const title = String(it.title || 'Tugas').slice(0, 120);
            toMascot('task', false, title);
            if (pref('al.winTask', true) !== false) winNotify('Pengingat: ' + title, `Jatuh tempo ${when}`, 'tasks');
            log('Pengingat tugas: ' + title);
          }
          for (const id of Object.keys(state.tasks)) if (!ids.has(id)) { delete state.tasks[id]; dirty = true; }
          if (dirty) save();
        }
        eventTick();
      }
    } catch (err) { log('Pengingat gagal: ' + err.message); }
    if (!stopped) taskTimer = setTimeout(taskTick, TASK_TICK_MS);
  }

  // ---------- IPC ----------
  ipcMain.handle('alerts:get', () => Array.from(active.values()));
  ipcMain.handle('system:disk-health', async () => (lastHealth && Date.now() - healthAt < 60000 ? lastHealth : readHealth()));
  ipcMain.handle('geo:locate', async () => {
    const r = await runPowerShell(PS_GEO, {}, 20000);
    try {
      const j = JSON.parse(r.stdout || '{}');
      if (j && j.ok && Number.isFinite(j.lat) && Number.isFinite(j.lon)) {
        return { ok: true, lat: Math.round(j.lat * 1e4) / 1e4, lon: Math.round(j.lon * 1e4) / 1e4, acc: Math.round(Number(j.acc) || 0) };
      }
      return { ok: false, reason: String((j && j.reason) || 'unknown') };
    } catch { return { ok: false, reason: 'error' }; }
  });

  return {
    start() {
      // Tunda putaran pertama supaya tidak menambah beban saat aplikasi baru menyala
      checkTimer = setTimeout(checkTick, 20000);
      taskTimer = setTimeout(taskTick, 8000);
    },
    stop() { stopped = true; clearTimeout(checkTimer); clearTimeout(taskTimer); }
  };
}

module.exports = { createMonitor };

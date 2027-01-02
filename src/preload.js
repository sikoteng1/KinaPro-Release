const { contextBridge, ipcRenderer, webUtils } = require('electron');

// Nomor hasil sync terakhir yang sudah dimuat panel. Ikut dikirim saat menyimpan, supaya data dari PC lain
// yang belum sempat dimuat tidak dikira dihapus.
let storageRev = 0;

contextBridge.exposeInMainWorld('kacaAPI', {
  // Storage & Prefs
  loadStorage: (fileName, fallback) => ipcRenderer.invoke('storage:load', fileName, fallback),
  saveStorage: (fileName, data) => ipcRenderer.invoke('storage:save', fileName, data, storageRev),
  netWatch: (on) => ipcRenderer.send('net:watch', on),
  onNetStat: (cb) => ipcRenderer.on('net:stat', (_e, s) => cb(s)),
  speedOpen: (rect) => ipcRenderer.invoke('speed:open', rect),
  speedBounds: (rect) => ipcRenderer.send('speed:bounds', rect),
  speedClose: () => ipcRenderer.send('speed:close'),
  onSpeedResult: (cb) => ipcRenderer.on('speed:result', (_e, r) => cb(r)),
  onSpeedFailed: (cb) => ipcRenderer.on('speed:failed', () => cb()),
  syncStatus: () => ipcRenderer.invoke('sync:status'),
  syncRev: () => ipcRenderer.invoke('sync:rev'),
  setSyncRev: (n) => { storageRev = Number(n) || 0; },
  syncNow: () => ipcRenderer.invoke('sync:now'),
  syncLogin: () => ipcRenderer.invoke('sync:login'),
  syncCancel: () => ipcRenderer.invoke('sync:cancel'),
  syncLogout: () => ipcRenderer.invoke('sync:logout'),
  onSyncStatus: (cb) => ipcRenderer.on('sync:status', (_e, s) => cb(s)),
  onSyncApplied: (cb) => ipcRenderer.on('sync:applied', (_e, d) => cb(d)),
  getPrefs: () => ipcRenderer.invoke('prefs:get-all'),
  setPref: (key, value) => ipcRenderer.invoke('prefs:set', key, value),
  lowRamActive: () => ipcRenderer.invoke('perf:low-ram-active'),
  restartApp: () => ipcRenderer.invoke('app:restart'),
  onPrefsUpdated: (cb) => ipcRenderer.on('prefs:updated', (_e, prefs) => cb(prefs)),

  // Mascot Window Actions
  mascotDragStart: () => ipcRenderer.send('mascot:drag-start'),
  mascotDragEnd: () => ipcRenderer.send('mascot:drag-end'),
  mascotContextMenu: () => ipcRenderer.send('mascot:context-menu'),
  updateMascotState: (state) => ipcRenderer.send('mascot:update-state', state),
  pomoAfterSleep: () => ipcRenderer.invoke('pomo:after-sleep'),
  triggerCelebrate: (badge) => ipcRenderer.send('mascot:trigger-celebrate', badge),
  triggerMascotAction: (payload) => ipcRenderer.send('mascot:trigger-action', payload),

  // Mascot Listeners
  onMascotCelebrate: (cb) => ipcRenderer.on('mascot:celebrate', () => cb()),
  onMascotSquish: (cb) => ipcRenderer.on('mascot:squish', () => cb()),
  onMascotFlashBadge: (cb) => ipcRenderer.on('mascot:flash-badge', (_e, d) => cb(d)),
  onMascotSetOpen: (cb) => ipcRenderer.on('mascot:set-open', (_e, d) => cb(d)),
  onMascotSetScale: (cb) => ipcRenderer.on('mascot:set-scale', (_e, s) => cb(s)),
  onMascotState: (cb) => ipcRenderer.on('mascot:state', (_e, s) => cb(s)),
  onMascotAction: (cb) => ipcRenderer.on('mascot:action', (_e, d) => cb(d)),
  onMascotSleepStart: (cb) => ipcRenderer.on('mascot:sleep-start', () => cb()),
  onMascotSleepWake: (cb) => ipcRenderer.on('mascot:sleep-wake', () => cb()),
  onMascotAgyState: (cb) => ipcRenderer.on('mascot:agy-state', (_e, d) => cb(d)),
  onMascotGrenadeExit: (cb) => ipcRenderer.on('mascot:grenade-exit', () => cb()),
  onMascotUpdate: (cb) => ipcRenderer.on('mascot:update', (_e, d) => cb(d)),

  // Windows Background Media (SMTC) & Multi-Platform Media Launcher
  getMediaState: () => ipcRenderer.invoke('media:get-state'),
  sendMediaCmd: (cmd) => ipcRenderer.send('media:cmd', cmd),
  launchLocalYtm: () => ipcRenderer.send('media:launch-ytm'),
  launchMediaPlatform: (platform) => ipcRenderer.send('media:launch-platform', platform),
  onMediaUpdated: (cb) => ipcRenderer.on('media:updated', (_e, d) => cb(d)),

  // Pusat Kontrol Hardware (Volume, Brightness, Wi-Fi, Bluetooth)
  getControlState: () => ipcRenderer.invoke('control:get-state'),
  sendControlCmd: (cmd) => ipcRenderer.send('control:cmd', cmd),
  onControlUpdated: (cb) => ipcRenderer.on('control:updated', (_e, d) => cb(d)),

  // Hub Window Actions
  closeHub: () => ipcRenderer.send('hub:close-req'),
  sleepApp: () => ipcRenderer.send('hub:sleep-req'),
  quitApp: () => ipcRenderer.send('hub:quit-req'),
  uninstallApp: () => ipcRenderer.send('hub:uninstall-req'),
  setHubTab: (tab, expanded) => ipcRenderer.send('hub:set-tab', { tab, expanded }),
  setCapsuleDrag: (dragging) => ipcRenderer.send('hub:capsule-drag', Boolean(dragging)),

  // Cek versi (membuka GitHub Releases, tanpa hot-update)
  checkUpdate: () => ipcRenderer.invoke('app:check-update'),
  openReleases: () => ipcRenderer.invoke('app:open-releases'),
  updateState: () => ipcRenderer.invoke('update:state'),
  updateDownload: () => ipcRenderer.invoke('update:download'),
  updateInstall: () => ipcRenderer.invoke('update:install'),
  onUpdateState: (cb) => ipcRenderer.on('update:state', (_e, s) => cb(s)),
  updPeek: () => ipcRenderer.invoke('update:peek'),
  updPeekResult: () => ipcRenderer.invoke('update:peek-result'),
  updSeen: (v) => ipcRenderer.send('update:seen', v),
  updHoldState: () => ipcRenderer.invoke('update:hold'),
  setHubPeek: (h) => ipcRenderer.send('hub:peek', h),

  // Data: ekspor, impor, pemulihan
  exportData: () => ipcRenderer.invoke('data:export'),
  importData: () => ipcRenderer.invoke('data:import'),
  listBackups: () => ipcRenderer.invoke('data:list-backups'),
  restoreBackup: (id) => ipcRenderer.invoke('data:restore', id),

  // Dokumen: PDF dilepas ke maskot, dan sinyal sibuk dari tab Dokumen
  mascotDropFiles: (paths) => ipcRenderer.invoke('docs:mascot-drop', paths),
  docsPick: (kind) => ipcRenderer.invoke('docs:pick', kind),
  pdfPreview: (p, n) => ipcRenderer.invoke('pdf:preview', p, n),
  wmPick: () => ipcRenderer.invoke('docs:wm-pick'),
  imgCaps: () => ipcRenderer.invoke('img:caps'),
  imgPreview: (p, side) => ipcRenderer.invoke('img:preview', p, side),
  imgEstimate: (req) => ipcRenderer.invoke('img:estimate', req),
  docsValidate: (kind, paths) => ipcRenderer.invoke('docs:validate', { kind, paths }),
  docsRun: (req) => ipcRenderer.invoke('docs:run', req),
  resultsGet: () => ipcRenderer.invoke('results:get'),
  resultsChange: () => ipcRenderer.invoke('results:change'),
  resultsOpen: () => ipcRenderer.invoke('results:open'),
  docsReveal: (p) => ipcRenderer.invoke('docs:reveal', p),
  sigList: () => ipcRenderer.invoke('docs:sig-list'),
  sigSaveCanvas: (d) => ipcRenderer.invoke('docs:sig-save-canvas', d),
  sigImport: () => ipcRenderer.invoke('docs:sig-import'),
  sigDelete: (n) => ipcRenderer.invoke('docs:sig-delete', n),
  certGet: () => ipcRenderer.invoke('docs:cert-get'),
  certCreate: (name) => ipcRenderer.invoke('docs:cert-create', name),
  certExport: () => ipcRenderer.invoke('docs:cert-export'),
  certDelete: () => ipcRenderer.invoke('docs:cert-delete'),
  scanDevices: () => ipcRenderer.invoke('scan:devices'),
  scanProbe: (id) => ipcRenderer.invoke('scan:probe', id),
  scanOpenSettings: () => ipcRenderer.invoke('scan:open-settings'),
  scanAcquire: (r) => ipcRenderer.invoke('scan:acquire', r),
  scanDiscard: (p) => ipcRenderer.invoke('scan:discard', p),
  officeEngines: (force) => ipcRenderer.invoke('office:engines', force),
  docsTakeInbox: () => ipcRenderer.invoke('docs:take-inbox'),
  onDocsInbox: (cb) => ipcRenderer.on('docs:inbox', (_e, d) => cb(d)),

  // Diagnostik & jembatan /agy
  copyText: (text) => ipcRenderer.invoke('clipboard:write-text', text),
  getLog: () => ipcRenderer.invoke('diag:get-log'),
  openLogs: () => ipcRenderer.invoke('diag:open-logs'),
  getMetrics: () => ipcRenderer.invoke('diag:metrics'),
  reportTab: (tab, ms, heapMB) => ipcRenderer.send('diag:report-tab', { tab, ms, heapMB }),
  agyStatus: () => ipcRenderer.invoke('agy:status'),
  onAgyStatus: (cb) => ipcRenderer.on('agy:status', (_e, s) => cb(s)),
  getClaudeHookSnippet: () => ipcRenderer.invoke('agy:claude-snippet'),
  regenAgyToken: () => ipcRenderer.invoke('agy:regen-token'),

  // Hub Listeners
  onHubPrepareOpen: (cb) => ipcRenderer.on('hub:prepare-open', (_e, d) => cb(d)),
  hubPrepared: (reqId) => ipcRenderer.send('hub:prepared', reqId),
  onHubOpen: (cb) => ipcRenderer.on('hub:open', (_e, d) => cb(d)),
  onHubClose: (cb) => ipcRenderer.on('hub:close', (_e, d) => cb(d)),
  onHubHidden: (cb) => ipcRenderer.on('hub:hidden', () => cb()),
  onHubLayoutMeta: (cb) => ipcRenderer.on('hub:layout-meta', (_e, d) => cb(d)),
  onHubSwitchTab: (cb) => ipcRenderer.on('hub:switch-tab', (_e, tab) => cb(tab)),
  onMenuTogglePomo: (cb) => ipcRenderer.on('menu:toggle-pomo', () => cb()),
  onMenuStopAmbient: (cb) => ipcRenderer.on('menu:stop-ambient', () => cb()),

  // Genie Liquid Overlay
  onGeniePlay: (cb) => ipcRenderer.on('genie:play', (_e, d) => cb(d)),
  onGenieCancel: (cb) => ipcRenderer.on('genie:cancel', () => cb()),
  genieStarted: (reqId) => ipcRenderer.send('genie:started', reqId),
  genieFinished: (reqId) => ipcRenderer.send('genie:finished', reqId),

  // Settings
  setMascotVisible: (v) => ipcRenderer.invoke('settings:set-mascot-visible', v),
  setMascotScale: (s) => ipcRenderer.invoke('settings:set-mascot-scale', s),
  getLoginItem: () => ipcRenderer.invoke('settings:get-login-item'),
  setLoginItem: (on) => ipcRenderer.invoke('settings:set-login-item', on),
  pickCustomMascot: () => ipcRenderer.invoke('settings:pick-custom-mascot'),

  confirmBox: (m) => ipcRenderer.invoke('ui:confirm', m),

  // Notes
  exportNoteTxt: (payload) => ipcRenderer.invoke('notes:export-txt', payload),

  // Shelf (Rak Gambar)
  pasteList: () => ipcRenderer.invoke('paste:list'),
  pasteAdd: (text) => ipcRenderer.invoke('paste:add', text),
  pasteAddClipboard: () => ipcRenderer.invoke('paste:add-clipboard'),
  pasteCopy: (id) => ipcRenderer.invoke('paste:copy', id),
  pastePin: (id) => ipcRenderer.invoke('paste:pin', id),
  pasteLabel: (id, label) => ipcRenderer.invoke('paste:label', id, label),
  pasteRemove: (id) => ipcRenderer.invoke('paste:remove', id),
  pasteClear: () => ipcRenderer.invoke('paste:clear'),
  kodeState: () => ipcRenderer.invoke('kode:state'),
  kodeSetup: (pin) => ipcRenderer.invoke('kode:setup', pin),
  kodeUnlock: (pin) => ipcRenderer.invoke('kode:unlock', pin),
  kodeLock: () => ipcRenderer.invoke('kode:lock'),
  kodeCodes: () => ipcRenderer.invoke('kode:codes'),
  kodeCopy: (id) => ipcRenderer.invoke('kode:copy', id),
  kodeImport: () => ipcRenderer.invoke('kode:import'),
  kodeScan: (text) => ipcRenderer.invoke('kode:scan', text),
  kodeRemove: (id) => ipcRenderer.invoke('kode:remove', id),
  kodeReset: () => ipcRenderer.invoke('kode:reset'),
  kodeHelloState: () => ipcRenderer.invoke('kode:hello-state'),
  kodeHelloEnable: () => ipcRenderer.invoke('kode:hello-enable'),
  kodeHelloUnlock: () => ipcRenderer.invoke('kode:hello-unlock'),
  kodeHelloDisable: () => ipcRenderer.invoke('kode:hello-disable'),
  privacyPolicy: () => ipcRenderer.invoke('privacy:policy'),
  privacyCode: () => ipcRenderer.invoke('privacy:code'),
  shelfList: () => ipcRenderer.invoke('shelf:list'),
  shelfAddDataUrl: (dataUrl, ext) => ipcRenderer.invoke('shelf:add-data-url', { dataUrl, ext }),
  shelfAddFilePath: (srcPath) => ipcRenderer.invoke('shelf:add-file-path', srcPath),
  shelfPasteClipboard: () => ipcRenderer.invoke('shelf:paste-clipboard'),
  shelfCopyItem: (fileName) => ipcRenderer.invoke('shelf:copy-item', fileName),
  shelfRemoveItem: (fileName) => ipcRenderer.invoke('shelf:remove-item', fileName),
  shelfClear: () => ipcRenderer.invoke('shelf:clear'),
  shelfDragStart: (fileName) => ipcRenderer.send('shelf:drag-start', fileName),
  getFilePathForFile: (file) => {
    try {
      return webUtils && webUtils.getPathForFile ? webUtils.getPathForFile(file) : (file.path || '');
    } catch {
      return file.path || '';
    }
  },

  // System, Network, Calendar & Notification
  sampleSystem: () => ipcRenderer.invoke('system:sample'),
  fetchText: (url) => ipcRenderer.invoke('net:fetch-text', url),
  pickIcsFile: () => ipcRenderer.invoke('calendar:pick-ics'),
  notify: (title, body) => ipcRenderer.send('notify:show', { title, body }),
  getAlerts: () => ipcRenderer.invoke('alerts:get'),
  onAlertsUpdate: (cb) => ipcRenderer.on('alerts:update', (_e, d) => cb(d)),
  getDiskHealth: () => ipcRenderer.invoke('system:disk-health'),
  geoLocate: () => ipcRenderer.invoke('geo:locate')
});

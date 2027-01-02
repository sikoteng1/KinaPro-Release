// Rak Paste bagian teks: potongan teks yang dipilih sendiri, disimpan di PC ini (paste.json)
const MAX_ITEMS = 100;
const MAX_TEXT = 20000;
const MAX_LABEL = 40;

function createPaste({ ipcMain, clipboard, loadJSON, saveJSON }) {
  const load = () => {
    const list = loadJSON('paste.json', []);
    return Array.isArray(list) ? list.filter((it) => it && typeof it.text === 'string' && typeof it.id === 'string') : [];
  };
  const save = (list) => saveJSON('paste.json', list);

  // Yang disematkan di atas, sisanya terbaru dulu
  const sorted = (list) => [...list].sort((a, b) => (Boolean(b.pinned) - Boolean(a.pinned)) || (b.at - a.at));

  function add(raw) {
    if (typeof raw !== 'string' || !raw.trim()) return { error: 'kosong' };
    if (raw.length > MAX_TEXT) return { error: 'panjang' };
    const list = load();
    const same = list.find((it) => it.text === raw);
    if (same) {
      same.at = Date.now();
    } else {
      if (list.length >= MAX_ITEMS) {
        // penuh: buang yang paling lama dan tidak disematkan
        const old = [...list].filter((it) => !it.pinned).sort((a, b) => a.at - b.at)[0];
        if (!old) return { error: 'penuh' };
        list.splice(list.indexOf(old), 1);
      }
      list.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7), text: raw, label: '', pinned: false, at: Date.now() });
    }
    save(list);
    return { ok: true, again: Boolean(same) };
  }

  const change = (id, fn) => {
    const list = load();
    const i = list.findIndex((it) => it.id === id);
    if (i < 0) return false;
    fn(list, i);
    save(list);
    return true;
  };

  ipcMain.handle('paste:list', () => sorted(load()));
  ipcMain.handle('paste:add', (_e, text) => add(text));
  ipcMain.handle('paste:add-clipboard', () => add(clipboard.readText()));
  ipcMain.handle('paste:copy', (_e, id) => {
    const it = load().find((x) => x.id === id);
    if (!it) return false;
    clipboard.writeText(it.text);
    return true;
  });
  ipcMain.handle('paste:pin', (_e, id) => change(id, (list, i) => { list[i].pinned = !list[i].pinned; }));
  ipcMain.handle('paste:label', (_e, id, label) => change(id, (list, i) => { list[i].label = String(label || '').trim().slice(0, MAX_LABEL); }));
  ipcMain.handle('paste:remove', (_e, id) => change(id, (list, i) => { list.splice(i, 1); }));
  // Hapus semua membiarkan yang disematkan
  ipcMain.handle('paste:clear', () => { save(load().filter((it) => it.pinned)); return true; });
}

module.exports = { createPaste };

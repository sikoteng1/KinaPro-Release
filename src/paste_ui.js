// Rak Paste: pilihan Gambar | Teks. Bagian gambar tetap di app.js, bagian teks di sini.
(function () {
  const api = window.kacaAPI;
  const $ = (id) => document.getElementById(id);
  let mode = localStorage.getItem('rakMode') === 'teks' ? 'teks' : 'gambar';
  let items = [];
  let noteTimer = null;
  let armed = null;

  const HINT = { gambar: 'Seret sekali, tempel kapan saja', teks: 'Klik kartu untuk menyalin' };

  function note(msg, color = 'var(--mint)', ms = 2400) {
    const el = $('pasteFeedback');
    el.textContent = msg;
    el.style.color = color;
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => { el.style.color = 'var(--sub-text)'; el.textContent = HINT.teks; }, ms);
  }

  function setMode(next) {
    mode = next;
    localStorage.setItem('rakMode', mode);
    for (const b of document.querySelectorAll('[data-rak]')) {
      const on = b.dataset.rak === mode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    }
    $('rakImages').hidden = mode !== 'gambar';
    $('rakText').hidden = mode !== 'teks';
    if (mode === 'teks') refresh();
  }

  function button(label, title, onClick, cls) {
    const b = document.createElement('button');
    b.className = 'paste-act' + (cls ? ' ' + cls : '');
    b.type = 'button';
    b.textContent = label;
    b.title = title;
    b.setAttribute('aria-label', title);
    b.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
    return b;
  }

  // Nama kartu diubah langsung di tempatnya; Enter menyimpan, Esc membatalkan
  function editLabel(it, nameEl) {
    const input = document.createElement('input');
    input.className = 'paste-name-input';
    input.maxLength = 40;
    input.value = it.label || '';
    input.placeholder = 'Nama kartu';
    let done = false;
    const finish = async (keep) => {
      if (done) return;
      done = true;
      if (keep) await api.pasteLabel(it.id, input.value);
      refresh();
    };
    input.addEventListener('click', (e) => e.stopPropagation());
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') finish(true);
      if (e.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
    nameEl.replaceWith(input);
    input.focus();
  }

  function card(it) {
    const el = document.createElement('div');
    el.className = 'paste-card';
    el.tabIndex = 0;
    el.setAttribute('role', 'button');
    const head = document.createElement('div');
    head.className = 'paste-head';
    const name = document.createElement('span');
    name.className = 'paste-name';
    name.textContent = (it.pinned ? '📌 ' : '') + (it.label || (/^https?:\/\/\S+$/i.test(it.text.trim()) ? 'Link' : 'Teks'));
    const acts = document.createElement('span');
    acts.className = 'paste-acts';
    acts.append(
      button('✎', 'Beri nama', () => editLabel(it, name)),
      button('📌', it.pinned ? 'Lepas sematan' : 'Sematkan', async () => { await api.pastePin(it.id); refresh(); }, it.pinned ? 'on' : ''),
      button('✕', 'Hapus', async () => { await api.pasteRemove(it.id); refresh(); })
    );
    head.append(name, acts);
    const body = document.createElement('div');
    body.className = 'paste-body';
    body.textContent = it.text.slice(0, 300);
    el.append(head, body);
    const copy = async () => { if (await api.pasteCopy(it.id)) note('Disalin, tinggal Ctrl+V'); };
    el.addEventListener('click', copy);
    el.addEventListener('keydown', (e) => {
      if (e.target === el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); copy(); }
    });
    return el;
  }

  async function refresh() {
    items = await api.pasteList();
    const list = $('pasteList');
    list.textContent = '';
    for (const it of items) list.appendChild(card(it));
    $('pasteEmpty').hidden = items.length > 0;
    $('pasteListWrap').hidden = items.length === 0;
    $('pasteClearBtn').hidden = !items.some((it) => !it.pinned);
  }

  function report(res) {
    if (res && res.ok) {
      api.triggerMascotAction({ type: 'shelf_drop' });
      note(res.again ? 'Sudah ada, dinaikkan ke atas' : 'Teks disimpan ✓');
      refresh();
    } else if (res && res.error === 'panjang') note('Teksnya terlalu panjang', 'var(--red)', 3500);
    else if (res && res.error === 'penuh') note('Rak penuh. Lepas sematan atau hapus dulu', 'var(--red)', 3500);
    else note('Clipboard tidak berisi teks', 'var(--red)');
  }

  const paste = async () => report(await api.pasteAddClipboard());

  function disarm() {
    clearTimeout(armed);
    armed = null;
    $('pasteClearBtn').classList.remove('armed');
  }

  for (const b of document.querySelectorAll('[data-rak]')) b.addEventListener('click', () => setMode(b.dataset.rak));
  $('pasteAddBtn').addEventListener('click', paste);
  $('pasteClearBtn').addEventListener('click', async () => {
    if (!armed) {
      $('pasteClearBtn').classList.add('armed');
      note('Klik lagi untuk hapus yang tidak disematkan', 'var(--red)', 3500);
      armed = setTimeout(disarm, 3500);
      return;
    }
    disarm();
    await api.pasteClear();
    refresh();
  });

  const drop = $('rakText');
  drop.addEventListener('dragover', (e) => { e.preventDefault(); $('pasteEmpty').classList.add('targeted'); });
  drop.addEventListener('dragleave', () => $('pasteEmpty').classList.remove('targeted'));
  drop.addEventListener('drop', async (e) => {
    e.preventDefault();
    $('pasteEmpty').classList.remove('targeted');
    const text = e.dataTransfer && e.dataTransfer.getData('text/plain');
    if (text) report(await api.pasteAdd(text));
    else note('Di sini hanya teks. Gambar ada di pilihan Gambar', 'var(--red)', 3500);
  });

  window.KinaPaste = { isText: () => mode === 'teks', paste };
  setMode(mode);
})();

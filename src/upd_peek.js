// Tombol update di atas tanggal: sekali per ganti hari kepala Kina berputar sambil cek.
// Tidak ada update: menciut lalu pecah jadi percikan petasan. Ada update: membal dan mengeluarkan kardus.
(() => {
  const api = window.kacaAPI;
  const zone = document.getElementById('updPeek');
  if (!zone || !api.updPeek) return;

  zone.innerHTML = `
    <div class="up-pill"></div><div class="up-fill"></div>
    <div class="up-head"><svg viewBox="10 6 92 92" width="48" height="48">
      <path d="M26 36 19 14Q19 11 22 12L40 28Z" fill="#2b3142" stroke="var(--robot-color)" stroke-width="2.4"/>
      <path d="M86 36 93 14Q93 11 90 12L72 28Z" fill="#2b3142" stroke="var(--robot-color)" stroke-width="2.4"/>
      <path d="M27 31 23 17 36 28ZM85 31 89 17 76 28Z" fill="var(--robot-color)" opacity=".45"/>
      <rect x="22" y="28" width="68" height="66" rx="24" fill="#2b3142" stroke="var(--robot-color)" stroke-width="2.4"/>
      <rect x="33" y="33" width="30" height="7" rx="3.5" fill="#fff" opacity=".14"/>
      <path d="M36 71Q26 68 15 67M36 75Q26 76 16 78M76 71Q86 68 97 67M76 75Q86 76 96 78" stroke="var(--robot-color)" stroke-width="2" fill="none" stroke-linecap="round"/>
      <path d="M29 51Q29 44 37 44H75Q83 44 83 51L81.5 58Q80 65 72 65H63Q58.5 65 56 59.5Q53.5 65 49 65H40Q32 65 30.5 58Z" fill="#05070a"/>
      <g class="up-open"><ellipse cx="42" cy="54" rx="4.3" ry="5.3" fill="var(--robot-light, #7AE8F8)"/><ellipse cx="70" cy="54" rx="4.3" ry="5.3" fill="var(--robot-light, #7AE8F8)"/><circle cx="40.8" cy="52" r="1.5" fill="#fff"/><circle cx="68.8" cy="52" r="1.5" fill="#fff"/></g>
      <path class="up-happy" d="M36 57Q42 47 48 57M64 57Q70 47 76 57" stroke="var(--robot-light, #7AE8F8)" stroke-width="3.4" fill="none" stroke-linecap="round"/>
      <ellipse cx="33" cy="69" rx="4" ry="2.2" fill="#ff375f" opacity=".65"/><ellipse cx="79" cy="69" rx="4" ry="2.2" fill="#ff375f" opacity=".65"/>
      <path class="up-tongue" d="M50 76Q56 88 62 76Z" fill="#ff6b8b"/>
      <path d="M47.5 75C47.5 81 55.4 81 56 76C56.6 81 64.5 81 64.5 75" stroke="#eef" stroke-width="2.6" fill="none" stroke-linecap="round"/>
    </svg></div>
    <div class="up-box"><svg viewBox="0 0 52 44" width="52" height="44">
      <path d="M6 14 1 6 22 4 26 14Z" fill="#d9a066" stroke="#8a5a2b"/><path d="M46 14 51 6 30 4 26 14Z" fill="#d9a066" stroke="#8a5a2b"/>
      <rect x="6" y="14" width="40" height="28" rx="3" fill="#c98d4f" stroke="#8a5a2b" stroke-width="1.2"/>
      <rect x="22" y="14" width="8" height="7" fill="#e7c08a"/><rect x="9" y="23" width="34" height="15" rx="2" fill="#fff"/>
      <text x="26" y="29.5" text-anchor="middle" font-size="5.6" font-weight="800" fill="#1c1c1e" font-family="Segoe UI,sans-serif">UPDATE</text>
      <text class="up-ver" x="26" y="36" text-anchor="middle" font-size="6.6" font-weight="800" fill="#0a63d8" font-family="Segoe UI,sans-serif"></text>
    </svg></div>
    <div class="up-label"><b></b><span></span></div>
    <div class="up-hint">cek update…</div>`;

  const q = (s) => zone.querySelector(s);
  const head = q('.up-head'), box = q('.up-box'), label = q('.up-label'), hint = q('.up-hint'), fill = q('.up-fill');
  let token = 0, showing = false, playing = false, opened = false, manual = false, version = '', canInstall = false, clicking = false;

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const anim = (el, frames, o) => {
    const a = el.animate(frames, { fill: 'forwards', ...o });
    return a.finished.then(() => { try { a.commitStyles(); a.cancel(); } catch {} }).catch(() => {});
  };
  const room = (on) => {
    window.KinaPeekH = on ? 56 : 0;
    zone.classList.toggle('open', on);
    api.setHubPeek(window.KinaPeekH);
    applyCardGeometry(false);
  };
  const face = (happy) => zone.classList.toggle('happy', happy);
  const say = (title, sub, tone) => {
    label.querySelector('b').textContent = title;
    const s = label.querySelector('span'); s.textContent = sub; s.className = tone || '';
  };

  function clear() {
    zone.querySelectorAll('.up-spark').forEach((e) => e.remove());
    [head, box, label, hint].forEach((e) => { e.getAnimations().forEach((a) => a.cancel()); e.removeAttribute('style'); });
    fill.style.width = '0';
    zone.classList.remove('has-update');
    face(false);
  }
  function hide() {
    token++; showing = false; playing = false;
    clear(); room(false);
  }

  function burst() {
    const colors = ['#ffd60a', '#ff453a', '#0a84ff', '#30d158', '#ff9f0a', '#ffffff'];
    const spark = (css) => { const d = document.createElement('i'); d.className = 'up-spark'; d.style.cssText = css; zone.appendChild(d); return d; };
    anim(spark('width:16px;height:16px;margin:-8px;border-radius:50%;border:2px solid #fff'), [{ transform: 'scale(.2)', opacity: 1 }, { transform: 'scale(3.2)', opacity: 0 }], { duration: 380, easing: 'ease-out' });
    const plop = spark('margin:-24px 0 0 12px;font:800 12px "Segoe UI",sans-serif;color:#ffd60a');
    plop.textContent = 'plop';
    anim(plop, [{ transform: 'translateY(4px) scale(.5)', opacity: 0 }, { transform: 'translateY(-4px) scale(1.15)', opacity: 1, offset: 0.3 }, { transform: 'translateY(-10px) scale(1)', opacity: 0 }], { duration: 650 });
    for (let i = 0; i < 22; i++) {
      const c = colors[i % colors.length], a = (Math.PI * 2 * i) / 22 + Math.random() * 0.3, r = 26 + Math.random() * 44;
      const d = spark(`width:${i % 3 ? 3 : 5}px;height:${i % 3 ? 9 : 5}px;margin:-3px 0 0 -2px;border-radius:3px;background:${c};box-shadow:0 0 6px ${c}`);
      const x = Math.cos(a) * r * 1.5, y = Math.sin(a) * r * 0.6, deg = (a * 180) / Math.PI + 90;
      anim(d, [
        { transform: `translate(0,0) rotate(${deg}deg)`, opacity: 1 },
        { transform: `translate(${x}px,${y}px) rotate(${deg}deg)`, opacity: 1, offset: 0.6 },
        { transform: `translate(${x * 1.15}px,${y + 14}px) rotate(${deg}deg) scale(.2)`, opacity: 0 }
      ], { duration: 600 + Math.random() * 250, easing: 'cubic-bezier(.2,.7,.4,1)' });
    }
  }

  const BOXED = 'translateX(-52px)';
  function offer() {
    box.querySelector('.up-ver').textContent = 'v' + version;
    zone.classList.add('has-update');
    say('Update tersedia', canInstall ? 'Ketuk untuk pasang' : 'Ketuk untuk unduh');
  }
  function bobBox() {
    box.animate([{ transform: BOXED }, { transform: BOXED + ' translateY(-3px)' }, { transform: BOXED }], { duration: 1400, iterations: Infinity });
  }
  // Update yang sudah diketahui: tampil langsung tanpa berputar lagi
  function showPending() {
    token++; showing = true; playing = false;
    clear(); room(true); face(true);
    head.style.transform = 'translateX(-108px)';
    box.style.cssText = 'opacity:1;transform:' + BOXED;
    label.style.opacity = '1';
    offer(); bobBox();
    api.updSeen(version);
    api.updateState().then(paintState);
  }

  // hasil cek dari tombol Cek Pembaruan dibuat sama bentuknya dengan hasil cek harian
  const asResult = (s) => (s && (s.status === 'available' || s.status === 'ready'))
    ? { result: 'available', version: s.latest, canInstall: s.canInstall }
    : { result: s && s.status === 'latest' ? 'latest' : 'error' };

  async function play(check) {
    const my = ++token; showing = true; playing = true; manual = Boolean(check);
    const stale = () => my !== token;
    clear(); room(true);
    await wait(380); if (stale()) return;
    await anim(head, [{ transform: 'scale(0)' }, { transform: 'scale(1.2)' }, { transform: 'scale(1)' }], { duration: 380, easing: 'ease-out' }); if (stale()) return;
    face(true); anim(hint, [{ opacity: 0 }, { opacity: 1 }], { duration: 250 });
    const spin = head.animate([{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], { duration: 650, iterations: Infinity });
    const source = check ? check.then(asResult) : api.updPeekResult();
    const asked = Promise.race([source, wait(10000).then(() => ({ result: 'error' }))]).catch(() => ({ result: 'error' }));
    const [res] = await Promise.all([asked, wait(1500)]);
    spin.cancel(); if (stale()) return;
    await anim(head, [{ transform: 'rotate(0deg)' }, { transform: 'rotate(720deg)' }], { duration: 900, easing: 'cubic-bezier(.2,.6,.2,1)' }); if (stale()) return;
    head.style.transform = 'scale(1)';
    anim(hint, [{ opacity: 1 }, { opacity: 0 }], { duration: 150 });

    if (res.result === 'error') { // tanpa internet: hilang pelan, tanpa petasan
      await anim(head, [{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(.6)', opacity: 0 }], { duration: 600 });
      if (!stale()) hide();
      return;
    }
    if (res.result === 'latest') {
      await anim(head, [{ transform: 'scale(1)' }, { transform: 'scale(1.22)', offset: 0.3 }, { transform: 'scale(.5) rotate(200deg)', offset: 0.75 }, { transform: 'scale(0) rotate(360deg)' }], { duration: 560, easing: 'ease-in' }); if (stale()) return;
      burst();
      await wait(900); if (!stale()) hide();
      return;
    }
    version = res.version; canInstall = res.canInstall;
    await anim(head, [
      { transform: 'translateY(0) scale(1,1)' }, { transform: 'translateY(-14px) scale(.9,1.12)', offset: 0.2 },
      { transform: 'translateY(5px) scale(1.22,.78)', offset: 0.42 }, { transform: 'translateY(-7px) scale(.94,1.07)', offset: 0.62 },
      { transform: 'translateY(2px) scale(1.07,.94)', offset: 0.8 }, { transform: 'translateY(0) scale(1,1)' }
    ], { duration: 750, easing: 'ease-out' }); if (stale()) return;
    zone.classList.add('has-update');
    await anim(head, [{ transform: 'translateX(0)' }, { transform: 'translateX(-108px)' }], { duration: 340, easing: 'cubic-bezier(.3,1.3,.5,1)' }); if (stale()) return;
    box.style.opacity = '1';
    await anim(box, [
      { transform: 'translateX(-108px) scale(.1) rotate(-30deg)' },
      { transform: BOXED + ' translateY(-10px) scale(1.18) rotate(8deg)', offset: 0.65 },
      { transform: BOXED + ' scale(1) rotate(0)' }
    ], { duration: 620, easing: 'ease-out' }); if (stale()) return;
    playing = false;
    offer(); bobBox();
    anim(label, [{ opacity: 0, transform: 'translate(10px,-50%)' }, { opacity: 1, transform: 'translate(0,-50%)' }], { duration: 280 });
    api.updSeen(version);
    api.updateState().then(paintState);
  }

  // Unduhan dan pemasangan memakai alur yang sama dengan kartu Pembaruan di Pengaturan
  function paintState(s) {
    if (!s || !showing || playing) return;
    if (s.status === 'downloading') {
      fill.style.width = Math.max(0, Math.min(100, s.progress || 0)) + '%';
      say(s.progress >= 100 ? 'Memeriksa…' : 'Mengunduh…', s.progress >= 100 ? 'tanda tangan berkas' : s.progress + '%');
    } else if (s.status === 'ready') {
      fill.style.width = '100%';
      say('Siap dipasang', 'Ketuk untuk pasang', 'ok');
    } else if (s.status === 'installing') {
      say('Memasang…', 'Kina Pro dibuka lagi nanti');
    } else if (s.status === 'error') {
      fill.style.width = '0';
      say('Gagal', 'Ketuk untuk coba lagi', 'bad');
    } else if (s.status === 'latest') {
      hide();
    }
  }

  zone.addEventListener('click', async () => {
    if (!showing || playing || clicking || !zone.classList.contains('has-update')) return;
    clicking = true;
    try {
      let s = await api.updateState();
      if (s.status === 'downloading' || s.status === 'installing' || s.status === 'checking') return;
      if (s.status === 'ready') { paintState(await api.updateInstall()); return; }
      if (s.status !== 'available' && s.status !== 'error') { say('Memeriksa…', 'menghubungi GitHub'); s = await api.checkUpdate(); }
      if (s.status === 'latest') { hide(); return; }
      if (!s.canInstall) { api.openReleases(); offer(); return; }
      if (s.status === 'error') s = await api.checkUpdate();
      if (s.status === 'available') paintState(await api.updateDownload());
      else paintState(s);
    } finally { clicking = false; }
  });

  async function onOpen() {
    if (playing) return;
    const st = await api.updPeek();
    if (st.mode === 'play') play();
    else if (st.mode === 'pending') { version = st.version; canInstall = st.canInstall; if (!showing) showPending(); else api.updSeen(version); }
    else if (showing && !(st.mode === 'off' && manual)) hide(); // hasil cek manual tetap tampil walau cek otomatis mati
  }

  // Dipanggil tombol Cek Pembaruan di Pengaturan, juga saat cek otomatis mati
  window.KinaUpdPeek = (check) => {
    if (playing) return;
    api.updPeek().catch(() => {}); // animasi hari ini dianggap sudah tampil, tidak diulang saat panel dibuka lagi
    play(check).catch(() => hide());
  };

  api.setHubPeek(0);
  api.onHubOpen(() => { opened = true; onOpen().catch(() => {}); });
  api.onHubHidden(() => { opened = false; if (playing) hide(); });
  api.onUpdateState((s) => {
    if (showing) paintState(s);
    else if (s.status === 'available' && opened) onOpen().catch(() => {});
  });
})();

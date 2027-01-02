// ------------------------------------------------------------
//  MascotView Controller — Kina Neko (Mulut Kucing, Kumis, 2 Paw,
//  Idle Garuk-Garuk, Proyeksi Hologram Mata, Headphone, & Interaksi 9 Menu)
// ------------------------------------------------------------
const stage = document.getElementById('stage');
const jumpLayer = document.getElementById('jumpLayer');
const squishLayer = document.getElementById('squishLayer');
const visorGroup = document.getElementById('visorGroup');
const mouthPath = document.getElementById('mouthPath');
const catTongue = document.getElementById('catTongue');
const pawLeft = document.getElementById('pawLeft');
const pawRight = document.getElementById('pawRight');
const shineBar = document.getElementById('shineBar');
const glintLine = document.getElementById('glintLine');
const badgeEl = document.getElementById('badge');
const actionPropBadge = document.getElementById('actionPropBadge');

const vectorMascot = document.getElementById('vectorMascot');
const eyesNormal = document.getElementById('eyesNormal');
const eyesExpressive = document.getElementById('eyesExpressive');
const expEyeL = document.getElementById('expEyeL');
const expEyeR = document.getElementById('expEyeR');
const pupilL = document.getElementById('pupilL');
const pupilR = document.getElementById('pupilR');
const sysScanLine = document.getElementById('sysScanLine');

const propHeadphones = document.getElementById('propHeadphones');
const propHeadband = document.getElementById('propHeadband');
const propMug = document.getElementById('propMug');
const propUmbrella = document.getElementById('propUmbrella');
const propCrown = document.getElementById('propCrown');
const propSleepCap = document.getElementById('propSleepCap');
const propGrenade = document.getElementById('propGrenade');
const smokeOverlaySvg = document.getElementById('smokeOverlaySvg');
const bobLayer = document.getElementById('bobLayer');
const shadowEl = document.getElementById('shadow');

const bodyRimIdle = document.getElementById('bodyRimIdle');
const pomoRingSvg = document.getElementById('pomoRingSvg');
const bodyRimProgress = document.getElementById('bodyRimProgress');

const customContainer = document.getElementById('customContainer');
const customImg = document.getElementById('customImg');
const customVideo = document.getElementById('customVideo');

let isOpen = false;
let opensToRight = true;
let mascotMode = 'kina';
let isSleeping = false;
let headphonesOn = false;
let pendingBadgeText = null;
let pendingBadgeTint = null;
let transientUntil = 0;
let propTimer = null;
let eyeTimer = null;
let typeTimer = null;

function intToHexColor(num) {
  const n = (Number(num) || 0x22D3EE) & 0xFFFFFF;
  return '#' + n.toString(16).padStart(6, '0').toUpperCase();
}

function mixHex(num, targetRgb, frac) {
  const n = (Number(num) || 0x22D3EE) & 0xFFFFFF;
  const r = Math.round(((n >> 16) & 0xFF) * (1 - frac) + targetRgb[0] * frac);
  const g = Math.round(((n >> 8) & 0xFF) * (1 - frac) + targetRgb[1] * frac);
  const b = Math.round((n & 0xFF) * (1 - frac) + targetRgb[2] * frac);
  return '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1).toUpperCase();
}

function setRobotAndBodyColors(accentInt, bodyInt) {
  const hex = intToHexColor(accentInt);
  const light = mixHex(accentInt, [255, 255, 255], 0.35);
  document.documentElement.style.setProperty('--robot-color', hex);
  document.documentElement.style.setProperty('--robot-light', light);
  document.getElementById('vtStop0')?.setAttribute('stop-color', hex);
  document.getElementById('vtStop1')?.setAttribute('stop-color', hex);
  document.getElementById('shineMid')?.setAttribute('stop-color', light);
  badgeEl.style.borderColor = hex + '73';

  // Warna Badan Keseluruhan (Gradasi 3D otomatis dari warna yang dipilih Player)
  const bVal = (bodyInt !== undefined && bodyInt !== null) ? bodyInt : 0x2B3548;
  const topStop = mixHex(bVal, [255, 255, 255], 0.16);
  const botStop = mixHex(bVal, [8, 12, 20], 0.52);
  document.getElementById('bodyStop0')?.setAttribute('stop-color', topStop);
  document.getElementById('bodyStop1')?.setAttribute('stop-color', botStop);
}

let currentAnimSpeed = 0.85;

function applyMascotPrefs(prefs) {
  if (!prefs) return;
  const s = Number(prefs['mascot.scale']) || 1.0;
  currentAnimSpeed = Math.max(0.4, Math.min(1.6, Number(prefs['mascot.animSpeed']) || 0.85));
  stage.style.setProperty('--cur-scale', String(s));
  stage.style.setProperty('--anim-speed', String(currentAnimSpeed));
  stage.style.transform = `scale(${s})`;
  setRobotAndBodyColors(prefs['theme.robot'] ?? 0x22D3EE, prefs['theme.body'] ?? 0x2B3548);

  mascotMode = prefs['mascot.mode'] || 'kina';
  if (mascotMode === 'custom' && prefs['mascot.customPath']) {
    vectorMascot.style.display = 'none';
    customContainer.style.display = 'flex';
    const fileUrl = 'file:///' + prefs['mascot.customPath'].replace(/\\/g, '/') + '?t=' + Date.now();
    if (prefs['mascot.customType'] === 'video') {
      customImg.style.display = 'none';
      customVideo.style.display = 'block';
      if (customVideo.src !== fileUrl) customVideo.src = fileUrl;
    } else {
      customVideo.style.display = 'none';
      customImg.style.display = 'block';
      customImg.src = fileUrl;
    }
  } else {
    customContainer.style.display = 'none';
    vectorMascot.style.display = 'block';
    setMouth(isOpen, isOpen);
  }
}

// ------------------------------------------------------------
//  Mulut Kucing (ω) & Ekspresi Mata
// ------------------------------------------------------------
function setMouth(happy, openSlightly = false) {
  // Bentuk mulut kucing klasik dua lengkungan (ω)
  mouthPath.setAttribute('d', happy
    ? 'M 47 75 Q 51.5 80.2 56 75.8 Q 60.5 80.2 65 75'
    : 'M 48 75.5 Q 52 79.5 56 76 Q 60 79.5 64 75.5');
  catTongue.style.display = openSlightly ? 'block' : 'none';
}

function showExpressiveEyes(type, durationMs = 1300) {
  if (eyeTimer) clearTimeout(eyeTimer);
  eyesNormal.style.display = 'none';
  eyesExpressive.style.display = 'block';

  if (type === 'happy') {
    // ^ ω ^
    expEyeL.setAttribute('d', 'M 37 55 Q 42 48 47 55');
    expEyeR.setAttribute('d', 'M 65 55 Q 70 48 75 55');
  } else if (type === 'winkR') {
    // ● ω < (saat garuk-garuk atau hormat)
    expEyeL.setAttribute('d', 'M 38 54 Q 42 50 46 54');
    expEyeR.setAttribute('d', 'M 74 50 L 66 54 L 74 58');
  } else if (type === 'sleep') {
    // ︶ ω ︶
    expEyeL.setAttribute('d', 'M 37 53 Q 42 58 47 53');
    expEyeR.setAttribute('d', 'M 65 53 Q 70 58 75 53');
  } else if (type === 'dizzy') {
    // > ω <
    expEyeL.setAttribute('d', 'M 38 50 L 46 54 L 38 58');
    expEyeR.setAttribute('d', 'M 74 50 L 66 54 L 74 58');
  }

  if (durationMs > 0) {
    eyeTimer = setTimeout(() => {
      if (!isSleeping) {
        eyesExpressive.style.display = 'none';
        eyesNormal.style.display = 'block';
      }
    }, durationMs);
  }
}

function showFloatingProp(emoji, durationMs = 1500) {
  if (propTimer) {
    clearTimeout(propTimer);
    propTimer = null;
  }
  actionPropBadge.textContent = emoji;
  actionPropBadge.classList.add('show');
  if (durationMs > 0) {
    propTimer = setTimeout(() => {
      actionPropBadge.classList.remove('show');
      propTimer = null;
    }, durationMs);
  }
}

function clearFloatingProp() {
  if (propTimer) {
    clearTimeout(propTimer);
    propTimer = null;
  }
  actionPropBadge.classList.remove('show');
}

function setAgyBadge(text) {
  transientUntil = Infinity;
  applyBadge(text, null);
}

function clearAgyBadge() {
  transientUntil = 0;
  applyBadge(pendingBadgeText, pendingBadgeTint);
}

const AGY_CLASSES = ['agy-thinking', 'agy-typing', 'agy-detective', 'agy-attention'];
let pomoMugWanted = false;

function hasActiveAgyClass() {
  if (/doc-(waiting|eating|shown|reject|scan|spit)/.test(stage.className)) return true; // animasi dokumen
  return AGY_CLASSES.some(c => stage.classList.contains(c));
}

function applyAgyState(payload) {
  if (isSleeping || isExitingWithGrenade) return;
  const mode = (payload && payload.mode) || 'idle';
  AGY_CLASSES.forEach(c => stage.classList.remove(c));
  propMug.style.display = pomoMugWanted ? 'block' : 'none';

  switch (mode) {
    case 'thinking':
      stage.classList.add('agy-thinking');
      showFloatingProp('💭', 0);
      setAgyBadge('Mikir…');
      break;
    case 'typing':
      stage.classList.add('agy-typing');
      showFloatingProp('⌨️', 0);
      setAgyBadge('Ngetik…');
      sweepShine();
      break;
    case 'detective':
      stage.classList.add('agy-detective');
      showFloatingProp('🔍', 0);
      setAgyBadge('Baca file…');
      break;
    case 'busy':
      stage.classList.add('agy-typing');
      showFloatingProp('⚙️', 0);
      setAgyBadge('Jalanin perintah…');
      break;
    case 'attention':
      stage.classList.add('agy-attention');
      showExpressiveEyes('dizzy', 1200);
      showFloatingProp('❓', 0);
      setAgyBadge('Cek Claude ya?');
      break;
    case 'done':
      clearFloatingProp();
      celebrate();
      showExpressiveEyes('happy', 1600);
      pawRight.classList.add('saluting');
      setTimeout(() => pawRight.classList.remove('saluting'), 1300);
      showFloatingProp('✨', 1500);
      clearAgyBadge();
      flashBadge('Siap, Player! 😸', 3);
      break;
    default:
      clearFloatingProp();
      clearAgyBadge();
      break;
  }
}

// ------------------------------------------------------------
//  Idle Animasi Garuk-Garuk Badan oleh Paw Kanan (Tiap ~10 Detik)
// ------------------------------------------------------------
setInterval(() => {
  if (isSleeping || isOpen || isDown || headphonesOn || hasActiveAgyClass()) return;
  if (pawRight.classList.contains('scratching') || pawRight.classList.contains('reaching-hp')) return;
  pawRight.classList.add('scratching');
  showExpressiveEyes('winkR', 1300);
  setTimeout(() => {
    pawRight.classList.remove('scratching');
  }, 1400);
}, 10500);

// ------------------------------------------------------------
//  Pose Saat Panel Buka / Tutup (Tanpa Sinar Hologram)
// ------------------------------------------------------------
function setOpenState(open, toRight) {
  isOpen = open;
  opensToRight = toRight;
  stage.classList.toggle('panel-open', Boolean(open));

  if (open) {
    visorGroup.style.transform = `translate(${toRight ? 1.8 : -1.8}px, -1.0px)`;
  } else {
    visorGroup.style.transform = 'translate(0px, 0px)';
  }
  setMouth(open, open);
}

// ------------------------------------------------------------
//  Animasi Pasang / Lepas Headphone & Variasi Joget Musik Berkala
// ------------------------------------------------------------
let musicStopTimer = null;
let musicVibeTimer = null;
let musicVibeClearTimer = null;
let musicVibeLiftTimer = null;
let musicVibeLowerTimer = null;
let musicVibeStep = 0;

function clearMusicVibes(immediate = false) {
  if (musicVibeClearTimer) { clearTimeout(musicVibeClearTimer); musicVibeClearTimer = null; }
  if (musicVibeLiftTimer) { clearTimeout(musicVibeLiftTimer); musicVibeLiftTimer = null; }
  if (musicVibeLowerTimer) { clearTimeout(musicVibeLowerTimer); musicVibeLowerTimer = null; }
  stage.classList.remove('music-sway', 'music-headbang');
  pawLeft.classList.remove('paw-dance-l', 'paw-headbang-l');
  pawRight.classList.remove('paw-dance-r', 'paw-headbang-r');
  if (immediate) {
    pawLeft.classList.remove('paw-hp-hold');
    pawRight.classList.remove('paw-hp-hold');
  } else {
    // Turunkan paw mulus kembali ke sisi badan lewat CSS transition
    musicVibeLowerTimer = setTimeout(() => {
      musicVibeLowerTimer = null;
      pawLeft.classList.remove('paw-hp-hold');
      pawRight.classList.remove('paw-hp-hold');
    }, 18);
  }
}

// Ganti gaya joget hanya di akhir satu ayunan (badan di posisi tengah) supaya tidak patah
function atBeat(fn) {
  let done = false;
  const go = (e) => {
    if (done || (e && e.target !== bobLayer)) return;
    done = true;
    bobLayer.removeEventListener('animationiteration', go);
    clearTimeout(fallback);
    if (stage.classList.contains('music-grooving') && !isSleeping && !isDown && !hasActiveAgyClass()) fn();
  };
  const fallback = setTimeout(go, 3500);
  bobLayer.addEventListener('animationiteration', go);
}

function scheduleNextMusicVibe() {
  if (musicVibeTimer) {
    clearTimeout(musicVibeTimer);
    musicVibeTimer = null;
  }
  if (!stage.classList.contains('music-grooving')) return;
  const spd = Math.max(0.4, Math.min(1.6, Number(currentAnimSpeed) || 0.85));
  const delay = Math.round((7000 + Math.floor(Math.random() * 2600)) / spd);
  musicVibeTimer = setTimeout(() => {
    musicVibeTimer = null;
    if (!stage.classList.contains('music-grooving')) return;
    if (!isSleeping && !isDown && !hasActiveAgyClass()) {
      clearMusicVibes(true);
      const curSpd = Math.max(0.4, Math.min(1.6, Number(currentAnimSpeed) || 0.85));
      const mode = musicVibeStep % 3;
      musicVibeStep++;
      if (mode === 0) {
        // Mata n n (^ w ^) + goyang kiri-kanan santai (2 siklus x 1550ms -> balik 0,0 tanpa snap)
        const dur = Math.round(3100 / curSpd);
        atBeat(() => {
          showExpressiveEyes('happy', dur);
          stage.classList.add('music-sway');
          musicVibeClearTimer = setTimeout(() => clearMusicVibes(false), dur);
        });
      } else if (mode === 1) {
        // Angkat paw mulus ke headphone, lalu headbang santai (3 x 1120ms), lalu turunkan mulus
        const liftMs = Math.round(580 / curSpd);
        const loopMs = Math.round(3360 / curSpd);
        showExpressiveEyes('sleep', liftMs + loopMs + 600);
        pawLeft.classList.add('paw-hp-hold');
        pawRight.classList.add('paw-hp-hold');
        musicVibeLiftTimer = setTimeout(() => {
          musicVibeLiftTimer = null;
          atBeat(() => {
            stage.classList.add('music-headbang');
            pawLeft.classList.add('paw-headbang-l');
            pawRight.classList.add('paw-headbang-r');
            musicVibeClearTimer = setTimeout(() => clearMusicVibes(false), loopMs);
          });
        }, liftMs);
      } else {
        // Mata n n + paw naik-turun lembut (3 siklus x 1550ms, seirama goyang badan -> balik 0,0 tanpa snap)
        const dur = Math.round(4650 / curSpd);
        atBeat(() => {
          showExpressiveEyes('happy', dur);
          stage.classList.add('music-sway');
          pawLeft.classList.add('paw-dance-l');
          pawRight.classList.add('paw-dance-r');
          musicVibeClearTimer = setTimeout(() => clearMusicVibes(false), dur);
        });
      }
    }
    scheduleNextMusicVibe();
  }, delay);
}

function setMusicState(playing, ambientOn, rainOn) {
  const anyAudio = Boolean(playing || ambientOn);
  stage.classList.toggle('music-on', anyAudio);
  stage.classList.toggle('music-grooving', Boolean(playing));
  propUmbrella.style.display = rainOn ? 'block' : 'none';

  if (playing) {
    if (musicStopTimer) {
      clearTimeout(musicStopTimer);
      musicStopTimer = null;
    }
    if (!musicVibeTimer) {
      scheduleNextMusicVibe();
    }
    // Pasang headphone hanya sekali saat musik baru mulai; jangan lepas-pasang saat ganti lagu
    if (!headphonesOn) {
      headphonesOn = true;
      pawRight.classList.remove('reaching-hp');
      pawLeft.classList.remove('reaching-hp');
      propHeadphones.classList.remove('putting-on');
      void pawRight.offsetWidth;
      propHeadphones.style.display = 'block';
      pawRight.classList.add('reaching-hp');
      pawLeft.classList.add('reaching-hp');
      propHeadphones.classList.add('putting-on');
      showExpressiveEyes('happy', 1400);
      setTimeout(() => {
        pawRight.classList.remove('reaching-hp');
        pawLeft.classList.remove('reaching-hp');
      }, 1500);
    }
  } else {
    if (musicVibeTimer) {
      clearTimeout(musicVibeTimer);
      musicVibeTimer = null;
    }
    clearMusicVibes();
    // Tunggu 2.4 detik sebelum lepas headphone agar transisi ganti lagu tidak lepas-pasang
    if (headphonesOn && !musicStopTimer) {
      musicStopTimer = setTimeout(() => {
        musicStopTimer = null;
        if (stage.classList.contains('music-grooving') || !headphonesOn) return;
        headphonesOn = false;
        pawRight.classList.add('reaching-hp');
        setTimeout(() => {
          if (!headphonesOn) {
            propHeadphones.style.display = 'none';
            propHeadphones.classList.remove('putting-on');
          }
        }, 550);
        setTimeout(() => {
          pawRight.classList.remove('reaching-hp');
        }, 1200);
      }, 2400);
    }
  }
}

// ------------------------------------------------------------
//  Katalog Reaksi Kontekstual 9 Menu (1-2 Detik)
// ------------------------------------------------------------
function triggerMenuAction(payload) {
  if (isExitingWithGrenade) return;
  if (!payload || isSleeping) return;
  const type = payload.type;

  switch (type) {
    case 'task_done':
      // Centang tugas selesai: lompat + mata bahagia + paw jempol/bintang
      celebrate();
      showExpressiveEyes('happy', 1400);
      showFloatingProp('🐾✨', 1500);
      break;

    case 'task_all_done':
      // Semua tugas hari ini beres: mahkota emas
      celebrate();
      propCrown.style.display = 'block';
      showFloatingProp('👑🎉', 2800);
      setTimeout(() => { propCrown.style.display = 'none'; }, 3200);
      break;

    case 'task_typing':
      // Mata melirik kiri-kanan mengikuti ketikan
      const shift = (Date.now() % 2 === 0) ? 1.5 : -1.5;
      pupilL.setAttribute('cx', String(40.8 + shift));
      pupilR.setAttribute('cx', String(68.8 + shift));
      if (typeTimer) clearTimeout(typeTimer);
      typeTimer = setTimeout(() => {
        pupilL.setAttribute('cx', '40.8');
        pupilR.setAttribute('cx', '68.8');
      }, 600);
      break;

    case 'note_typing':
      // Kedua paw mengetik cepat di udara
      stage.classList.add('typing-notes');
      if (typeTimer) clearTimeout(typeTimer);
      typeTimer = setTimeout(() => {
        stage.classList.remove('typing-notes');
      }, 750);
      break;

    case 'note_saved':
      // Hormat (salute) + kedip mata
      pawRight.classList.add('saluting');
      showExpressiveEyes('winkR', 1200);
      showFloatingProp('💾✓', 1300);
      setTimeout(() => pawRight.classList.remove('saluting'), 1200);
      break;

    case 'note_delete_warn':
      // Kaget + kedua paw tutup mulut
      stage.classList.add('shock-delete');
      showFloatingProp('🙀❗', 1600);
      setTimeout(() => stage.classList.remove('shock-delete'), 1600);
      break;

    case 'calc_key':
      // Mengetuk hitung
      squish();
      showFloatingProp(payload.symbol || '🧮', 700);
      break;

    case 'calc_eq':
      // Hasil '=' -> Lampu ide menyala
      squish();
      showExpressiveEyes('happy', 1100);
      showFloatingProp('💡✨', 1400);
      break;

    case 'calc_err':
      // Bagi 0 -> Mata pusing + geleng kepala
      jumpLayer.classList.remove('shaking');
      void jumpLayer.offsetWidth;
      jumpLayer.classList.add('shaking');
      showExpressiveEyes('dizzy', 1500);
      showFloatingProp('🌀❓', 1500);
      break;

    case 'alert': {
      // Peringatan sistem atau pengingat tugas: ikon bertahan lebih lama, kritis lebih lama lagi
      const icons = { disk: '💽❗', ram: '🧠🔥', health: '🩺❗', task: '🔔📌', event: '🔔📅' };
      showFloatingProp(icons[payload.kind] || '❗', payload.critical ? 9000 : 6000);
      if (payload.title) flashBadge(payload.title.length > 34 ? payload.title.slice(0, 33) + '…' : payload.title, 10, 'rgba(10, 100, 210, 0.94)');
      if (payload.kind === 'task' || payload.kind === 'event') {
        squish();
        showExpressiveEyes('happy', 1600);
      } else {
        jumpLayer.classList.remove('shaking');
        void jumpLayer.offsetWidth;
        jumpLayer.classList.add('shaking');
        showExpressiveEyes('dizzy', 1800);
      }
      break;
    }

    case 'cal_inspect':
      // Cek tanggal -> Kaca pembesar
      showFloatingProp('🔍📅', 1300);
      break;

    case 'cal_saved':
      // Simpan acara -> Lonceng berbunyi
      celebrate();
      showFloatingProp('🔔✨', 1500);
      break;

    case 'shelf_drag':
      // Siap menangkap gambar
      stage.classList.toggle('shelf-catching', Boolean(payload.active));
      setMouth(true, Boolean(payload.active));
      break;

    case 'shelf_drop':
      // Memeluk gambar yang masuk
      stage.classList.remove('shelf-catching');
      stage.classList.add('shelf-hugging');
      squish();
      showExpressiveEyes('happy', 1300);
      showFloatingProp('🖼💖', 1400);
      setTimeout(() => stage.classList.remove('shelf-hugging'), 1300);
      break;

    case 'sys_scan':
      // Garis laser scanner di visor saat buka tab Sistem
      sysScanLine.style.display = 'block';
      sysScanLine.animate(
        [{ transform: 'translateY(0px)' }, { transform: 'translateY(18px)' }, { transform: 'translateY(0px)' }],
        { duration: 1200, easing: 'ease-in-out' }
      );
      setTimeout(() => { sysScanLine.style.display = 'none'; }, 1250);
      break;

    case 'sys_hot':
      // CPU bekerja sangat berat -> Elap keringat
      showFloatingProp('💦⚙️', 1600);
      break;

    case 'set_color':
      // Sapuan kuas cat + kilau warna baru
      squish();
      showExpressiveEyes('happy', 1200);
      showFloatingProp('🖌✨', 1300);
      break;

    case 'set_scale':
      // Stretching halus ganti ukuran tanpa keluar frame
      showExpressiveEyes('happy', 900);
      showFloatingProp('🐾↕', 1100);
      break;

    case 'ctrl_bright_high':
      // Kecerahan tinggi -> kacamata hitam keren
      showExpressiveEyes('happy', 1100);
      showFloatingProp('😎☀️', 1200);
      break;

    case 'ctrl_bright_low':
      // Kecerahan rendah -> mode redup nyaman
      showFloatingProp('🌙✨', 1200);
      break;

    case 'ctrl_vol':
      // Geser volume -> telinga goyang & speaker
      squish();
      showFloatingProp('🔊🐾', 900);
      break;

    case 'ctrl_radio':
      // Toggle Wi-Fi / Bluetooth -> pancaran sinyal
      squish();
      showFloatingProp('📡✨', 1300);
      break;
  }
}

// ------------------------------------------------------------
//  Animasi Ambil Topi Tidur & Stay Tidur di Layar (Tidak Menghilang!)
// ------------------------------------------------------------
function playSleepStartAnimation() {
  if (isSleeping) return;
  applyAgyState({ mode: 'idle' });
  isSleeping = true;
  stage.classList.remove('panel-open', 'music-grooving', 'sleeping-fade');

  // 1. Paw kanan merogoh ke balik badan & memasangkan Topi Tidur ke kepala
  pawRight.classList.remove('reaching-cap', 'scratching', 'reaching-hp');
  propSleepCap.classList.remove('putting-on-cap', 'taking-off-cap');
  void pawRight.offsetWidth;

  propSleepCap.style.display = 'block';
  pawRight.classList.add('reaching-cap');
  propSleepCap.classList.add('putting-on-cap');
  setMouth(false, false);

  // 2. Saat topi tidur mendarat di kepala (750ms), mata menutup & balon Zzz muncul
  setTimeout(() => {
    if (!isSleeping) return;
    showExpressiveEyes('sleep', 0);
    stage.classList.add('sleeping');
    flashBadge('Zzz… 💤', 3.0);
  }, 750);

  setTimeout(() => {
    pawRight.classList.remove('reaching-cap');
  }, 1400);
}

function playSleepWakeAnimation() {
  if (!isSleeping) return;
  isSleeping = false;
  stage.classList.remove('sleeping', 'sleeping-fade');

  // Paw kanan melepas Topi Tidur & menyimpannya kembali ke balik badan
  pawRight.classList.add('reaching-cap');
  propSleepCap.classList.remove('putting-on-cap');
  propSleepCap.classList.add('taking-off-cap');

  eyesExpressive.style.display = 'none';
  eyesNormal.style.display = 'block';
  showExpressiveEyes('happy', 1300);
  celebrate();
  flashBadge('Mrrreowh~ 😸', 3.2);

  setTimeout(() => {
    if (!isSleeping) {
      propSleepCap.style.display = 'none';
      propSleepCap.classList.remove('taking-off-cap');
    }
    pawRight.classList.remove('reaching-cap');
  }, 780);
}

function squish() {
  squishLayer.classList.remove('squishing');
  void squishLayer.offsetWidth;
  squishLayer.classList.add('squishing');
}

function celebrate() {
  jumpLayer.classList.remove('jumping');
  void jumpLayer.offsetWidth;
  jumpLayer.classList.add('jumping');
  setTimeout(() => squish(), 450);
  setMouth(true, true);
  setTimeout(() => setMouth(isOpen, isOpen), 2000);
}

function sweepShine() {
  if (isSleeping) return;
  shineBar.animate(
    [
      { transform: 'skewX(-25deg) translateX(0px)' },
      { transform: 'skewX(-25deg) translateX(155px)' }
    ],
    { duration: 620, easing: 'ease-in-out' }
  );
}
setInterval(sweepShine, 5500);

stage.addEventListener('mouseenter', () => {
  glintLine.setAttribute('opacity', '1.0');
  sweepShine();
});
stage.addEventListener('mouseleave', () => {
  glintLine.setAttribute('opacity', '0.8');
});

function setProgress(p, colorHex, pomoMode, pomoRunning) {
  if (typeof p === 'number' && p >= 0) {
    const clamped = Math.min(Math.max(p, 0.005), 1);
    bodyRimIdle.style.display = 'none';
    pomoRingSvg.style.display = 'block';
    bodyRimProgress.setAttribute('stroke', colorHex || '#FF453A');
    bodyRimProgress.style.color = colorHex || '#FF453A';
    bodyRimProgress.setAttribute('stroke-dashoffset', String(1 - clamped));

    propHeadband.style.display = (pomoRunning && pomoMode === 'focus') ? 'block' : 'none';
    pomoMugWanted = Boolean(pomoRunning && pomoMode !== 'focus');
    propMug.style.display = pomoMugWanted ? 'block' : 'none';
  } else {
    pomoRingSvg.style.display = 'none';
    bodyRimIdle.style.display = 'block';
    propHeadband.style.display = 'none';
    pomoMugWanted = false;
    propMug.style.display = 'none';
  }
}

function applyBadge(text, tint) {
  if (!text) {
    badgeEl.classList.remove('visible');
    return;
  }
  badgeEl.textContent = text;
  badgeEl.classList.toggle('two-line', text.length > 22);
  badgeEl.style.backgroundColor = tint || 'rgba(15, 23, 42, 0.92)';
  badgeEl.classList.add('visible');
}

function setBadge(text, tint = null) {
  pendingBadgeText = text;
  pendingBadgeTint = tint;
  if (Date.now() < transientUntil) return;
  applyBadge(text, tint);
}

function flashBadge(text, seconds = 3, tint = null) {
  transientUntil = Date.now() + seconds * 1000;
  applyBadge(text, tint);
  setTimeout(() => {
    if (Date.now() >= transientUntil) {
      applyBadge(pendingBadgeText, pendingBadgeTint);
    }
  }, seconds * 1000 + 50);
}

// ------------------------------------------------------------
//  Pointer Drag & Click (Win32 SetCapture + Main Process 1:1 Tracking)
// ------------------------------------------------------------
let isDown = false;
let activePointerId = null;

stage.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  window.kacaAPI.mascotContextMenu();
});

stage.addEventListener('pointerdown', (e) => {
  if (e.button === 2) {
    e.preventDefault();
    return;
  }
  if (e.button !== 0) return;
  isDown = true;
  activePointerId = e.pointerId;
  try {
    stage.setPointerCapture(e.pointerId);
  } catch {}
  window.kacaAPI.mascotDragStart();
});

function finishPointerDrag() {
  if (!isDown) return;
  isDown = false;
  if (activePointerId !== null) {
    try {
      if (stage.hasPointerCapture(activePointerId)) {
        stage.releasePointerCapture(activePointerId);
      }
    } catch {}
    activePointerId = null;
  }
  window.kacaAPI.mascotDragEnd();
}

stage.addEventListener('pointerup', (e) => {
  if (e.button !== 0) return;
  finishPointerDrag();
});

stage.addEventListener('pointercancel', finishPointerDrag);
stage.addEventListener('lostpointercapture', finishPointerDrag);
window.addEventListener('blur', finishPointerDrag);

// ------------------------------------------------------------
//  Bindings ke Main Process
// ------------------------------------------------------------
let lastMascotPrefSig = '';
window.kacaAPI.getPrefs().then((p) => {
  lastMascotPrefSig = `${p?.['mascot.mode']}|${p?.['theme.robot']}|${p?.['theme.body']}|${p?.['mascot.customPath']}`;
  applyMascotPrefs(p);
});
window.kacaAPI.onPrefsUpdated((prefs) => {
  const sig = `${prefs?.['mascot.mode']}|${prefs?.['theme.robot']}|${prefs?.['theme.body']}|${prefs?.['mascot.customPath']}`;
  applyMascotPrefs(prefs);
  if (sig !== lastMascotPrefSig) {
    lastMascotPrefSig = sig;
    squish();
  }
});
window.kacaAPI.onMascotCelebrate(() => celebrate());
window.kacaAPI.onMascotSquish(() => squish());
window.kacaAPI.onMascotFlashBadge(({ text, seconds, tint }) => flashBadge(text, seconds, tint));
window.kacaAPI.onMascotSetOpen(({ open, toRight }) => setOpenState(open, toRight));
let scaleAnimTimer = null;
window.kacaAPI.onMascotSetScale((payload) => {
  const isObj = payload && typeof payload === 'object';
  const s = Number(isObj ? payload.scale : payload) || 1.0;
  const animate = isObj ? Boolean(payload.animate) : false;
  stage.style.setProperty('--cur-scale', String(s));

  if (scaleAnimTimer) {
    clearTimeout(scaleAnimTimer);
    scaleAnimTimer = null;
  }
  if (animate) {
    stage.classList.add('scale-animating');
    void stage.offsetWidth;
    stage.style.transform = `scale(${s})`;
    scaleAnimTimer = setTimeout(() => {
      stage.classList.remove('scale-animating');
      scaleAnimTimer = null;
    }, 480);
  } else {
    stage.classList.remove('scale-animating');
    stage.style.transform = `scale(${s})`;
  }
});
window.kacaAPI.onMascotState((st) => {
  if ('badgeText' in st) setBadge(st.badgeText, st.badgeTint || null);
  if ('progress' in st) setProgress(st.progress, st.progressColor, st.pomoMode, st.pomoRunning);
  if ('musicPlaying' in st || 'ambientOn' in st) {
    setMusicState(Boolean(st.musicPlaying), Boolean(st.ambientOn), Boolean(st.rainOn));
  }
});
window.kacaAPI.onMascotAction((payload) => triggerMenuAction(payload));
// Asap: lapisan HTML yang dianimasikan lewat transform dan opacity agar mulus (tidak dilukis ulang tiap frame)
const SMOKE_PUFFS = [
  // x, y, r (koordinat SVG maskot), arah geser, jeda, warna
  [56, 74, 28, 0, -14, 0, 1], [40, 72, 23, -12, -15, 20, 2], [72, 72, 23, 12, -15, 40, 2],
  [38, 86, 21, -14, -4, 50, 1], [74, 86, 21, 14, -4, 70, 1], [46, 56, 22, -8, -20, 80, 1], [66, 56, 22, 8, -20, 100, 2]
];
function playSmoke() {
  const layer = document.getElementById('smokeLayer');
  layer.textContent = '';
  layer.style.display = 'block';
  for (const [x, y, r, sx, sy, delay, kind] of SMOKE_PUFFS) {
    const el = document.createElement('div');
    el.className = 'puff puff' + kind;
    el.style.cssText = `left:${x + 6 - r}px;top:${y + 26 - r}px;width:${r * 2}px;height:${r * 2}px`;
    layer.appendChild(el);
    el.animate([
      { opacity: 0, transform: 'translate3d(0,10px,0) scale(0.22)' },
      { opacity: 1, transform: `translate3d(${sx * 0.35}px,${sy * 0.35}px,0) scale(0.96)`, offset: 0.16 },
      { opacity: 0.85, transform: `translate3d(${sx * 0.7}px,${sy * 0.7}px,0) scale(1.1)`, offset: 0.45 },
      { opacity: 0, transform: `translate3d(${sx}px,${sy}px,0) scale(1.26)` }
    ], { duration: 1500, delay, easing: 'cubic-bezier(0.22, 0.75, 0.35, 1)', fill: 'both' });
  }
}

let isExitingWithGrenade = false;
function playGrenadeExitAnimation() {
  if (isExitingWithGrenade) return;
  isExitingWithGrenade = true;
  isSleeping = false;
  // Hentikan semua animasi lain (ngetik, musik, dokumen, dll) supaya hanya banting granat yang berjalan
  stage.classList.add('grenade-exit');
  [...stage.classList].forEach((c) => {
    if (c !== 'grenade-exit' && /^(agy-|doc-|music-|typing-notes|shock-delete|shelf-|panel-open|sleeping|scale-animating)/.test(c)) stage.classList.remove(c);
  });
  [pawLeft, pawRight, jumpLayer, squishLayer].forEach((el) => el.setAttribute('class', ''));
  propMug.style.display = 'none';
  clearFloatingProp();
  clearAgyBadge();

  // 1. Ekspresi fokus/nakal (> w <) sambil paw kanan mengambil granat & membantingnya ke lantai
  showExpressiveEyes('dizzy', 0);
  setMouth(true, true);
  pawRight.classList.remove('reaching-cap', 'scratching', 'reaching-hp', 'throwing-grenade');
  propGrenade.classList.remove('throwing-grenade');
  void pawRight.offsetWidth;

  pawRight.classList.add('throwing-grenade');
  propGrenade.classList.add('throwing-grenade');

  // 2. Saat granat menghantam lantai (580ms): getaran impact + ledakan kartun & kepulan asap tebal
  setTimeout(() => {
    stage.classList.add('grenade-impact');
    smokeOverlaySvg.classList.add('active');
    playSmoke();
  }, 580);

  // 3. Saat asap sedang paling tebal (740ms): Kina lenyap di balik kepulan asap, sementara asap memudar perlahan
  setTimeout(() => {
    bobLayer.classList.add('vanished-in-smoke');
    shadowEl.classList.add('vanished-in-smoke');
    badgeEl.classList.add('vanished-in-smoke');
  }, 740);
}

window.kacaAPI.onMascotSleepStart(() => playSleepStartAnimation());
window.kacaAPI.onMascotSleepWake(() => playSleepWakeAnimation());
window.kacaAPI.onMascotAgyState((payload) => applyAgyState(payload));
window.kacaAPI.onMascotGrenadeExit(() => playGrenadeExitAnimation());

// ---------- Animasi update: unduh, berkemas sebelum dipasang, keluar kardus setelah dibuka lagi ----------
const updRingSvg = document.getElementById('updRingSvg');
const updRim = document.getElementById('updRim');
const updChip = document.getElementById('updChip');
const updBoxLabel = document.getElementById('updBoxLabel');
let updBusy = false;

function updStopOthers() {
  isSleeping = false;
  [...stage.classList].forEach((c) => {
    if (/^(agy-|doc-|music-|typing-notes|shock-delete|shelf-|panel-open|sleeping|scale-animating)/.test(c)) stage.classList.remove(c);
  });
  [pawLeft, pawRight, jumpLayer, squishLayer].forEach((el) => el.setAttribute('class', ''));
  propMug.style.display = 'none';
  clearFloatingProp();
}

function updHideProgress() {
  updRingSvg.classList.remove('show');
  updChip.className = '';
}

function playUpdateUnpack(version, ok) {
  updHideProgress();
  updStopOthers();
  updBoxLabel.textContent = ok && version ? 'v' + version : 'UPDATE';
  stage.classList.remove('upd-packing', 'upd-out');
  void stage.offsetWidth;
  stage.classList.add('upd-unpacking');
  updBusy = true;
  setTimeout(() => stage.classList.add('upd-out'), 900);
  setTimeout(() => {
    stage.classList.remove('upd-unpacking', 'upd-out');
    updBusy = false;
    if (ok) {
      celebrate();
      flashBadge(version ? 'Sudah v' + version + '!' : 'Update selesai!', 5, 'rgba(22, 128, 74, 0.94)');
    } else {
      showExpressiveEyes('dizzy', 1800);
      flashBadge('Update gagal dipasang', 6, 'rgba(185, 28, 28, 0.94)');
    }
  }, 1900);
}

function applyUpdHold(h) {
  const box = document.getElementById('updHold');
  if (!box || !h) return;
  if (h.on && h.version) document.getElementById('updHoldLabel').textContent = 'v' + h.version;
  box.classList.toggle('show', Boolean(h.on));
}
window.kacaAPI.updHoldState().then(applyUpdHold);

function applyUpdateState(d) {
  if (!d || isExitingWithGrenade) return;
  const phase = d.phase;
  if (phase === 'hold') { applyUpdHold(d); return; }
  if (phase === 'download' || phase === 'verify') {
    if (updBusy) return;
    const p = Math.max(0, Math.min(100, Number(d.progress) || 0));
    updRingSvg.classList.add('show');
    updRim.setAttribute('stroke-dashoffset', String(phase === 'verify' ? 0 : 1 - Math.max(p, 1) / 100));
    updChip.className = 'show ' + (phase === 'verify' ? 'verify' : 'down');
    setAgyBadge(phase === 'verify' ? 'Cek keaslian…' : 'Unduh ' + p + '%');
  } else if (phase === 'ready') {
    updRim.setAttribute('stroke-dashoffset', '0');
    setTimeout(updHideProgress, 450);
    clearAgyBadge();
    celebrate();
    flashBadge('Update siap dipasang', 4, 'rgba(10, 100, 210, 0.94)');
  } else if (phase === 'available') {
    if (updBusy) return;
    flashBadge('Ada update v' + d.version, 4, 'rgba(10, 100, 210, 0.94)');
  } else if (phase === 'error') {
    updHideProgress();
    clearAgyBadge();
    showExpressiveEyes('dizzy', 1500);
    flashBadge('Update gagal', 5, 'rgba(185, 28, 28, 0.94)');
  } else if (phase === 'install') {
    updBusy = true;
    updStopOthers();
    updRingSvg.classList.remove('show');
    updChip.className = 'show gear';
    updBoxLabel.textContent = d.version ? 'v' + d.version : 'UPDATE';
    setAgyBadge('Memasang v' + (d.version || ''));
    setMouth(true, true);
    stage.classList.remove('upd-unpacking', 'upd-out');
    void stage.offsetWidth;
    stage.classList.add('upd-packing');
    setTimeout(() => { updChip.className = ''; }, 1250);
  } else if (phase === 'unpack') {
    // Dibuka lagi setelah dipasang, atau installer gagal jalan sehingga Kina keluar lagi dari kardus
    clearAgyBadge();
    playUpdateUnpack(d.version, Boolean(d.ok));
  }
}
window.kacaAPI.onMascotUpdate((d) => applyUpdateState(d));

// Dibuka oleh installer: langsung mulai dari dalam kardus supaya tidak terlihat berkedip
(function () {
  const q = new URLSearchParams(location.search);
  if (!q.has('upd')) return;
  stage.classList.add('upd-unpacking');
  setTimeout(() => playUpdateUnpack(q.get('upd'), q.get('ok') === '1'), 0);
})();

// Mode pelangi di maskot; berhenti saat Kina tidur
(() => {
  let current = null;
  let timer = null;
  let asleep = false;

  function paint() {
    const c = KinaRGB.settings(current);
    const robot = c.targets.includes('robot') ? KinaRGB.color(c.period, 55) : (current['theme.robot'] ?? 0x22D3EE);
    const body = c.targets.includes('body') ? KinaRGB.color(c.period, 28) : (current['theme.body'] ?? 0x2B3548);
    setRobotAndBodyColors(robot, body);
  }
  function sync() {
    clearInterval(timer);
    if (!current) return;
    if (!asleep && KinaRGB.settings(current).on) timer = setInterval(paint, 100);
    else setRobotAndBodyColors(current['theme.robot'] ?? 0x22D3EE, current['theme.body'] ?? 0x2B3548);
  }
  window.kacaAPI.onPrefsUpdated((p) => { current = p; sync(); });
  window.kacaAPI.onMascotSleepStart(() => { asleep = true; sync(); });
  window.kacaAPI.onMascotSleepWake(() => { asleep = false; sync(); });
  window.kacaAPI.getPrefs().then((p) => { current = p; sync(); });
})();

'use strict';
// Ikon Wi-Fi + kecepatan di baris atas, kotak info jaringan, dan halaman speed test (Fast.com di dalam panel).
(() => {
  const api = window.kacaAPI;
  const $ = (id) => document.getElementById(id);
  const chip = $('netChip'), pop = $('netPop'), page = $('speedPage'), web = $('speedWeb');
  let stat = null, rectTimer = null, lastRect = '';

  // Byte per detik ke Mbps, satuan yang sama dengan Fast.com dan paket internet
  function rate(v) {
    const m = v * 8 / 1e6;
    return (m >= 10 ? String(Math.round(m)) : m.toFixed(m >= 1 ? 1 : 2).replace('.', ',')) + ' Mbps';
  }
  // Hasil speed test terakhir (kemampuan internet), bukan pemakaian saat ini
  function paintLast() {
    let r = null;
    try { r = JSON.parse(localStorage.getItem('speedLast')); } catch { /* belum ada */ }
    if (!r || !r.down) { $('netLast').textContent = 'Belum dites'; $('netLastWhen').textContent = ''; return; }
    const at = new Date(r.at), today = at.toDateString() === new Date().toDateString();
    $('netLast').textContent = '↓ ' + r.down + (r.up ? '  ↑ ' + r.up : '');
    $('netLastWhen').textContent = 'Dites ' + (today ? '' : at.getDate() + '/' + (at.getMonth() + 1) + ' ') + AppCal.headerTime(at);
  }
  function paint() {
    const on = Boolean(stat && stat.online);
    chip.classList.toggle('off', Boolean(stat) && !on);
    $('netChipRate').textContent = !stat ? '…' : on ? '↓ ' + rate(stat.down) : 'Offline';
    if (!stat) return;
    $('netName').textContent = !on ? 'Tidak tersambung' : stat.ssid || 'Kabel';
    $('netSignal').textContent = on && stat.signal !== null ? (stat.signal >= 66 ? 'Kuat' : stat.signal >= 40 ? 'Sedang' : 'Lemah') + ' · ' + stat.signal + '%' : '–';
    $('netDown').textContent = on ? rate(stat.down) : '–';
    $('netUp').textContent = on ? rate(stat.up) : '–';
  }

  const rectOf = () => {
    const r = web.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  };
  function closeSpeed() {
    if (!window.KinaSpeed) return;
    window.KinaSpeed = false;
    clearInterval(rectTimer);
    page.hidden = true;
    api.speedClose();
    applyCardGeometry(false);
  }
  function openSpeed() {
    pop.hidden = true;
    window.KinaSpeed = true;
    page.hidden = false;
    const head = document.querySelector('.hub-header');
    page.style.top = (head.offsetTop + head.offsetHeight + 10) + 'px'; // ikut turun bila ruang update terbuka
    $('speedMsg').textContent = 'Memuat Fast.com…';
    applyCardGeometry(false);
    // halaman mulai dimuat sekarang juga (tersembunyi), lalu ditampilkan setelah kartu selesai membesar
    api.speedOpen(rectOf());
    setTimeout(() => {
      if (!window.KinaSpeed) return;
      const r = rectOf();
      lastRect = JSON.stringify(r);
      api.speedBounds(r);
      clearInterval(rectTimer);
      rectTimer = setInterval(() => {
        const now = rectOf(), s = JSON.stringify(now);
        if (s !== lastRect) { lastRect = s; api.speedBounds(now); }
      }, 400);
    }, 420);
  }

  chip.addEventListener('click', (e) => {
    e.stopPropagation();
    if (window.KinaSpeed) return closeSpeed();
    pop.hidden = !pop.hidden;
    paint();
    paintLast();
  });
  document.addEventListener('click', (e) => { if (!pop.hidden && !pop.contains(e.target)) pop.hidden = true; });
  $('speedOpenBtn').addEventListener('click', openSpeed);
  $('speedBackBtn').addEventListener('click', closeSpeed);

  api.onSpeedResult((r) => {
    localStorage.setItem('speedLast', JSON.stringify({ down: r.down, up: r.up, at: Date.now() }));
    paintLast();
  });
  api.onNetStat((s) => { stat = s; paint(); });
  api.onSpeedFailed(() => {
    clearInterval(rectTimer);
    $('speedMsg').textContent = 'Fast.com tidak bisa dimuat. Cek koneksi, lalu coba lagi.';
  });
  api.onHubOpen(() => api.netWatch(true));
  api.onHubHidden(() => { pop.hidden = true; closeSpeed(); api.netWatch(false); });
  api.onHubClose(() => { pop.hidden = true; closeSpeed(); });
  window.KinaNet = { closeSpeed };
})();

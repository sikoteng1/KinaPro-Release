// ------------------------------------------------------------
//  AppCal, QuickParse (NLP Bahasa Indonesia), IDFormat, CalcEngine, & iCal Parser
// ------------------------------------------------------------

const AppCal = {
  monthsLong: ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'],
  monthsShort: ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'],
  daysLong: ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'],
  daysShort: ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'],
  weekdaySymbols: ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'],

  startOfDay(d = new Date()) {
    const x = new Date(d);
    x.setHours(0, 0, 0, 0);
    return x;
  },

  addDays(d, n) {
    const x = this.startOfDay(d);
    x.setDate(x.getDate() + n);
    return x;
  },

  isSameDay(a, b) {
    if (!a || !b) return false;
    const da = new Date(a);
    const db = new Date(b);
    return da.getFullYear() === db.getFullYear() &&
           da.getMonth() === db.getMonth() &&
           da.getDate() === db.getDate();
  },

  isToday(d) {
    return this.isSameDay(d, new Date());
  },

  dayKey(d = new Date()) {
    const x = new Date(d);
    const y = x.getFullYear();
    const m = String(x.getMonth() + 1).padStart(2, '0');
    const day = String(x.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  },

  headerDate(d = new Date()) {
    const x = new Date(d);
    return `${this.daysShort[x.getDay()]} ${x.getDate()} ${this.monthsShort[x.getMonth()]} ${x.getFullYear()}`;
  },

  headerTime(d = new Date()) {
    const x = new Date(d);
    return `${String(x.getHours()).padStart(2, '0')}.${String(x.getMinutes()).padStart(2, '0')}`;
  },

  timeColon(d = new Date()) {
    const x = new Date(d);
    return `${String(x.getHours()).padStart(2, '0')}:${String(x.getMinutes()).padStart(2, '0')}`;
  },

  dayMonth(d = new Date()) {
    const x = new Date(d);
    return `${x.getDate()} ${this.monthsShort[x.getMonth()]}`;
  },

  dayMonthYear(d = new Date()) {
    const x = new Date(d);
    return `${x.getDate()} ${this.monthsShort[x.getMonth()]} ${x.getFullYear()}`;
  },

  dayLong(d = new Date()) {
    const x = new Date(d);
    return `${this.daysLong[x.getDay()]}, ${x.getDate()} ${this.monthsLong[x.getMonth()]}`;
  },

  monthYear(d = new Date()) {
    const x = new Date(d);
    return `${this.monthsLong[x.getMonth()]} ${x.getFullYear()}`;
  },

  nextWeekday(targetDow, from = new Date()) {
    // targetDow: 0=Minggu .. 6=Sabtu
    const cur = from.getDay();
    let diff = (targetDow - cur + 7) % 7;
    if (diff === 0) diff = 7;
    return this.addDays(from, diff);
  },

  dueBucket(dueIso, now = new Date()) {
    if (!dueIso) return 'noDate';
    const d = this.startOfDay(new Date(dueIso));
    const today = this.startOfDay(now);
    const diff = Math.round((d - today) / 86400000);
    if (diff < 0) return 'overdue';
    if (diff === 0) return 'today';
    if (diff === 1) return 'tomorrow';
    if (diff <= 7) return 'week';
    return 'later';
  },

  isOverdue(item, now = new Date()) {
    if (!item.due || item.done) return false;
    const d = new Date(item.due);
    return item.hasTime ? (d < now) : (this.startOfDay(d) < this.startOfDay(now));
  },

  dueLabel(dueIso, hasTime, now = new Date()) {
    const d = new Date(dueIso);
    const diff = Math.round((this.startOfDay(d) - this.startOfDay(now)) / 86400000);
    let s = '';
    if (diff === 0) s = 'Hari ini';
    else if (diff === 1) s = 'Besok';
    else if (diff === -1) s = 'Kemarin';
    else if (diff >= 2 && diff <= 6) s = this.daysLong[d.getDay()];
    else s = (d.getFullYear() === now.getFullYear()) ? this.dayMonth(d) : this.dayMonthYear(d);
    if (hasTime) s += ' ' + this.timeColon(d);
    return s;
  }
};

// ------------------------------------------------------------
//  QuickParse — Parser Bahasa Alami Tugas
//  Contoh: "Kirim proposal besok jam 14 !tinggi #kerja"
// ------------------------------------------------------------
const QuickParse = {
  // baseDay: tanggal yang dipakai bila tulisan hanya menyebut jam (mis. hari yang dipilih di Kalender)
  parse(input, projects = [], now = new Date(), baseDay = null) {
    let s = ' ' + input + ' ';
    const result = {
      title: input.trim(),
      due: null,
      hasTime: false,
      priority: null,
      projectID: null
    };
    const today = AppCal.startOfDay(now);

    // 1. Prioritas: !tinggi !sedang !rendah, !!! !! !, p1 p2 p3
    const prioRe = /(?<!\S)(!tinggi|!sedang|!rendah|!!!|!!|!|p1|p2|p3)(?!\S)/i;
    const pm = prioRe.exec(s);
    if (pm) {
      const tok = pm[1].toLowerCase();
      if (tok === '!tinggi' || tok === '!!!' || tok === 'p1') result.priority = 3;
      else if (tok === '!sedang' || tok === '!!' || tok === 'p2') result.priority = 2;
      else result.priority = 1;
      s = s.replace(pm[0], ' ');
    }

    // 2. Proyek: #nama
    const projRe = /(?<!\S)#([\p{L}\p{N}_\-]+)(?!\S)/iu;
    const prm = projRe.exec(s);
    if (prm) {
      const tok = prm[1].toLowerCase();
      const norm = (x) => (x || '').toLowerCase().replace(/\s+/g, '');
      const found = projects.find(p => norm(p.name) === tok) ||
                    projects.find(p => norm(p.name).startsWith(tok));
      if (found) {
        result.projectID = found.id;
        s = s.replace(prm[0], ' ');
      }
    }

    // 3. Jam: "jam 14", "pukul 9.30", "14:00", "jam 7 malam"
    let hour = null;
    let minute = 0;
    let afterMidnight = false; // "jam 12 malam" dan "jam 1 malam" jatuh di tanggal berikutnya
    const tRe1 = /(?<!\S)(?:jam|pukul|pkl)\s*(\d{1,2})(?:[:.](\d{2}))?(?:\s+(pagi|siang|sore|malam|dini\s+hari|subuh))?(?!\S)/i;
    const tRe2 = /(?<!\S)(\d{1,2})[:.](\d{2})(?:\s+(pagi|siang|sore|malam|dini\s+hari|subuh))?(?!\S)/i;
    const tm = tRe1.exec(s) || tRe2.exec(s);
    if (tm) {
      let hh = parseInt(tm[1], 10);
      const mm = tm[2] ? parseInt(tm[2], 10) : 0;
      const period = (tm[3] || '').toLowerCase();
      if (hh < 24 && mm < 60) {
        if (period === 'malam' && (hh === 12 || hh <= 4)) { hh %= 12; afterMidnight = true; }
        else if ((period === 'sore' || period === 'malam') && hh < 12) hh += 12;
        if (period === 'siang' && hh < 6) hh += 12;
        if (period === 'pagi' && hh === 12) hh = 0;
        hour = hh;
        minute = mm;
        s = s.replace(tm[0], ' ');
      }
    }

    // 4. Tanggal
    let day = null;
    let part = ''; // "besok pagi", "nanti malam": bagian hari tanpa angka jam
    const PART = '(?:\\s+(pagi|siang|sore|malam))?';
    const DOW = "senin|selasa|rabu|kamis|jumat|jum'at|sabtu|minggu";
    const dowOf = (n) => ({ minggu: 0, senin: 1, selasa: 2, rabu: 3, kamis: 4, jumat: 5, "jum'at": 5, sabtu: 6 }[n.toLowerCase()]);
    const word = (re) => new RegExp('(?<!\\S)' + re + '(?!\\S)', 'i');
    const dLater = word('(?:dalam\\s+)?(\\d{1,3}|se)\\s*(hari|minggu|bulan)\\s+(?:lagi|ke\\s*depan)' + PART);
    const dIn = word('dalam\\s+(\\d{1,3})\\s*(hari|minggu|bulan)' + PART);
    const dNanti = word('nanti\\s+(siang|sore|malam)');
    const dEve = word('malam\\s+(' + DOW + ')');
    const dToday = word('(?:hari\\s*ini|sekarang)' + PART);
    const dTom = word('(?:besok|bsk)' + PART);
    const dLusa = word('lusa' + PART);
    const dNextW = /(?<!\S)minggu\s+depan(?!\S)/i;
    const dNextM = /(?<!\S)bulan\s+depan(?!\S)/i;
    // "1/2 kg" dan "2-3 orang" bukan tanggal: pecahan diikuti satuan dilewati, dan tanda "-" butuh tahun atau kata tgl
    const dSlash = /(?<!\S)(?:(?:tgl|tanggal)\s*(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?|(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})|(\d{1,2})\/(\d{1,2})(?!\s*(?:kg|kilo|gram|gr|g|ons|liter|l|ml|meter|m|cm|lusin|porsi|sdm|sdt|gelas|botol|butir|tablet|potong|loyang|bagian|hari|dosis|jam(?!\s*\d))(?!\S)))(?!\S)/i;
    const dMonthName = /(?<!\S)(?:(?:tgl|tanggal)\s*)?(\d{1,2})\s+(januari|februari|maret|april|mei|juni|juli|agustus|september|oktober|november|desember|jan|feb|mar|apr|jun|jul|agu|agt|ags|sep|sept|okt|nov|des)(?:\s+(\d{4}))?(?!\S)/i;
    const dTgl = /(?<!\S)(?:tgl|tanggal)\s*(\d{1,2})(?!\S)/i;
    const dDow = word('(?:hari\\s+)?(' + DOW + ')(?:\\s+(depan))?' + PART);

    let m = null;
    if ((m = dLater.exec(s)) || (m = dIn.exec(s))) {
      const n = /^se$/i.test(m[1]) ? 1 : parseInt(m[1], 10);
      const unit = m[2].toLowerCase();
      if (unit === 'bulan') {
        const last = new Date(today.getFullYear(), today.getMonth() + n + 1, 0).getDate();
        day = new Date(today.getFullYear(), today.getMonth() + n, Math.min(today.getDate(), last));
      } else day = AppCal.addDays(now, unit === 'minggu' ? n * 7 : n);
      part = m[3]; s = s.replace(m[0], ' ');
    } else if ((m = dNanti.exec(s))) {
      day = today; part = m[1]; s = s.replace(m[0], ' ');
    } else if ((m = dEve.exec(s))) {
      day = AppCal.addDays(AppCal.nextWeekday(dowOf(m[1]), AppCal.addDays(now, 1)), -1); // "malam minggu" = Sabtu malam
      if (now.getDay() === (dowOf(m[1]) + 6) % 7) day = today;
      part = 'malam'; s = s.replace(m[0], ' ');
    } else if ((m = dToday.exec(s))) {
      day = today; part = m[1]; s = s.replace(m[0], ' ');
    } else if ((m = dTom.exec(s))) {
      day = AppCal.addDays(now, 1); part = m[1]; s = s.replace(m[0], ' ');
    } else if ((m = dLusa.exec(s))) {
      day = AppCal.addDays(now, 2); part = m[1]; s = s.replace(m[0], ' ');
    } else if ((m = dNextW.exec(s))) {
      day = AppCal.nextWeekday(1, now); s = s.replace(m[0], ' ');
    } else if ((m = dNextM.exec(s))) {
      const last = new Date(today.getFullYear(), today.getMonth() + 2, 0).getDate(); // 31 Januari + 1 bulan = akhir Februari
      day = new Date(today.getFullYear(), today.getMonth() + 1, Math.min(today.getDate(), last)); s = s.replace(m[0], ' ');
    } else if ((m = dSlash.exec(s))) {
      const g = m.slice(1).filter((x) => x !== undefined); // tanggal, bulan, dan mungkin tahun
      const dd = parseInt(g[0], 10);
      const mo = parseInt(g[1], 10);
      let yy = g[2] ? parseInt(g[2], 10) : now.getFullYear();
      if (yy < 100) yy += 2000;
      const cand = new Date(yy, mo - 1, dd);
      if (cand.getMonth() === mo - 1 && cand.getDate() === dd) {
        if (!g[2] && cand < today) cand.setFullYear(cand.getFullYear() + 1);
        day = cand;
        s = s.replace(m[0], ' ');
      }
    } else if ((m = dMonthName.exec(s))) {
      const dd = parseInt(m[1], 10);
      const pref = m[2].toLowerCase().slice(0, 3);
      const map = { jan: 1, feb: 2, mar: 3, apr: 4, mei: 5, jun: 6, jul: 7, agu: 8, agt: 8, ags: 8, sep: 9, okt: 10, nov: 11, des: 12 };
      const mo = map[pref];
      const yy = m[3] ? parseInt(m[3], 10) : now.getFullYear();
      if (mo) {
        const cand = new Date(yy, mo - 1, dd);
        if (cand.getMonth() === mo - 1 && cand.getDate() === dd) {
          if (!m[3] && cand < today) cand.setFullYear(cand.getFullYear() + 1);
          day = cand;
          s = s.replace(m[0], ' ');
        }
      }
    } else if ((m = dTgl.exec(s))) {
      const dd = parseInt(m[1], 10);
      const cand = new Date(now.getFullYear(), now.getMonth(), dd);
      if (cand.getDate() === dd) {
        if (cand < today) cand.setMonth(cand.getMonth() + 1);
        day = cand;
        s = s.replace(m[0], ' ');
      }
    } else if ((m = dDow.exec(s))) {
      day = AppCal.nextWeekday(dowOf(m[1]), now);
      // "jumat depan" = Jumat di minggu berikutnya (minggu dimulai Senin), bukan yang tinggal beberapa hari
      if (m[2]) { const monday = AppCal.addDays(now, 7 - ((now.getDay() + 6) % 7)); if (day < monday) day = AppCal.addDays(day, 7); }
      part = m[3];
      s = s.replace(m[0], ' ');
    }

    part = (part || '').toLowerCase();
    if (hour === null && part) hour = { pagi: 8, siang: 13, sore: 16, malam: 19 }[part]; // jam lazim, bisa diubah lewat pemilih jam
    else if (part && tm && !tm[3]) { // "jam 9 besok malam"
      if (part === 'malam' && (hour === 12 || hour <= 4)) { hour %= 12; afterMidnight = true; }
      else if ((part === 'sore' || part === 'malam') && hour < 12) hour += 12;
      else if (part === 'siang' && hour < 6) hour += 12;
    }

    if (hour !== null) {
      if (!day && baseDay) day = AppCal.startOfDay(baseDay);
      const base = day ? new Date(day) : new Date(today);
      if (day && afterMidnight) base.setDate(base.getDate() + 1);
      base.setHours(hour, minute, 0, 0);
      if (!day && base < now) {
        base.setDate(base.getDate() + 1);
      }
      result.due = base.toISOString();
      result.hasTime = true;
    } else if (day) {
      result.due = AppCal.startOfDay(day).toISOString();
    }

    result.title = s.trim().replace(/\s+/g, ' ');
    return result;
  }
};

// ------------------------------------------------------------
//  IDFormat & CalcEngine
//  Format Angka Indonesia: 1.234.567,89
// ------------------------------------------------------------
const IDFormat = {
  group(digits) {
    const chars = String(digits).split('');
    let out = '';
    for (let i = 0; i < chars.length; i++) {
      if (i > 0 && (chars.length - i) % 3 === 0) out += '.';
      out += chars[i];
    }
    return out;
  },

  round(num, scale = 8) {
    if (!Number.isFinite(num)) return NaN;
    const f = Math.pow(10, scale);
    return Math.round((num + Number.EPSILON) * f) / f;
  },

  parts(num, maxFraction = 8) {
    if (!Number.isFinite(num)) return null;
    // angka double hanya akurat ~15 digit: kurangi desimal untuk angka besar agar tidak muncul angka palsu (mis. ,125)
    const intDigits = Math.floor(Math.log10(Math.max(1, Math.abs(num)))) + 1;
    maxFraction = Math.max(0, Math.min(maxFraction, 15 - intDigits));
    const r = this.round(num, maxFraction);
    const neg = r < 0 && Math.abs(r) > 1e-12;
    const abs = Math.abs(r);
    const fixed = abs >= 1e21 ? BigInt(abs).toString() : abs.toFixed(maxFraction); // toFixed berubah jadi notasi e+ mulai 1e21
    const [intStr, rawFrac = ''] = fixed.split('.');
    const frac = rawFrac.replace(/0+$/, '');
    return { neg, int: intStr || '0', frac };
  },

  // 1234567890123456789 -> "1,23456789 × 10¹⁸"
  power(num) {
    const [m, e] = Math.abs(num).toExponential(8).split('e');
    const sup = String(parseInt(e, 10)).replace(/[-0-9]/g, (c) => '⁻⁰¹²³⁴⁵⁶⁷⁸⁹'['-0123456789'.indexOf(c)]);
    return (num < 0 ? '−' : '') + m.replace(/\.?0+$/, '').replace('.', ',') + ' × 10' + sup;
  },

  string(num, maxFraction = 8, minFraction = 0) {
    if (Number.isFinite(num) && Math.abs(num) >= 1e15) return this.power(num);
    const p = this.parts(num, maxFraction);
    if (!p) return '–';
    while (p.frac.length < minFraction) p.frac += '0';
    let out = this.group(p.int);
    if (p.frac.length > 0) out += ',' + p.frac;
    return (p.neg ? '−' : '') + out;
  },

  idr(num) {
    if (Math.abs(num) >= 1000) return this.string(num, 0);
    const cents = this.round(num, 2);
    return cents === this.round(cents, 0) ? this.string(num, 0) : this.string(num, 2, 2);
  },

  usd(num) {
    const a = Math.abs(num);
    if (a > 0 && a < 1) return this.string(num, 4, 2);
    return this.string(num, 2, 2);
  },

  typing(raw) {
    let s = String(raw);
    let neg = false;
    if (s.startsWith('-')) {
      neg = true;
      s = s.slice(1);
    }
    const p = s.split(',');
    const intPart = p[0] || '';
    let out = intPart === '' ? (p.length > 1 ? '0' : '') : this.group(intPart);
    if (p.length > 1) out += ',' + p[1];
    return (neg ? '−' : '') + out;
  },

  raw(num) {
    const p = this.parts(num, 10);
    if (!p) return '';
    let out = p.int;
    if (p.frac) out += ',' + p.frac;
    return (p.neg ? '-' : '') + out;
  },

  toNumber(raw) {
    let s = String(raw).replace(',', '.');
    if (s.endsWith('.')) s = s.slice(0, -1);
    if (!s || s === '-') return null;
    const v = Number(s);
    return Number.isFinite(v) ? v : null;
  },

  parseClipboard(text) {
    if (!text) return null;
    let s = String(text).trim();
    for (const junk of ['US$', 'USD', 'IDR', 'Rp.', 'Rp', 'rp', 'RP', '$', ' ', '\u00A0', '\u202F', "'", '_']) {
      s = s.split(junk).join('');
    }
    s = s.replace(/−/g, '-');
    if (s.endsWith(',-') || s.endsWith('.-')) s = s.slice(0, -2);
    let neg = false;
    if (s.startsWith('-')) {
      neg = true;
      s = s.slice(1);
    }
    if (!s || !/^[0-9.,]+$/.test(s)) return null;

    let decimalSep = null;
    const lastDot = s.lastIndexOf('.');
    const lastComma = s.lastIndexOf(',');
    if (lastDot !== -1 && lastComma !== -1) {
      decimalSep = lastDot > lastComma ? '.' : ',';
    } else if (lastComma !== -1) {
      const count = (s.match(/,/g) || []).length;
      decimalSep = count === 1 ? ',' : null;
    } else if (lastDot !== -1) {
      const count = (s.match(/\./g) || []).length;
      const after = s.length - 1 - lastDot;
      decimalSep = (count === 1 && after !== 3) ? '.' : null;
    }

    let intPart = s;
    let frac = '';
    if (decimalSep) {
      const idx = s.lastIndexOf(decimalSep);
      intPart = s.slice(0, idx);
      frac = s.slice(idx + 1);
    }
    intPart = intPart.replace(/[^0-9]/g, '');
    frac = frac.replace(/[^0-9]/g, '');
    if (!intPart && !frac) return null;
    const numStr = (neg ? '-' : '') + (intPart || '0') + (frac ? '.' + frac : '');
    const v = Number(numStr);
    return Number.isFinite(v) ? v : null;
  }
};

const CalcEngine = {
  opSymbol(op) {
    switch (op) {
      case 'add': return '+';
      case 'sub': return '−';
      case 'mul': return '×';
      case 'div': return '÷';
      default: return '';
    }
  },

  evaluate(items) {
    const nums = [];
    const ops = [];
    for (const t of items) {
      if (t.type === 'op') {
        ops.push(t.op);
      } else if (t.type === 'num') {
        let val = t.value;
        if (t.pct) {
          const lastOp = ops[ops.length - 1];
          if ((lastOp === 'add' || lastOp === 'sub') && nums.length > 0 && nums.length === ops.length) {
            const base = this.reduce(nums, ops.slice(0, -1));
            val = (base * val) / 100;
          } else {
            val = val / 100;
          }
        }
        nums.push(val);
      }
    }
    while (ops.length > 0 && ops.length >= nums.length) ops.pop();
    return this.reduce(nums, ops);
  },

  reduce(nums, ops) {
    if (!nums.length) return 0;
    const terms = [nums[0]];
    const signs = [];
    for (let i = 0; i < ops.length && i + 1 < nums.length; i++) {
      const o = ops[i];
      const n = nums[i + 1];
      if (o === 'mul') {
        terms[terms.length - 1] *= n;
      } else if (o === 'div') {
        if (Math.abs(n) < 1e-15) throw new Error('DIV_ZERO');
        terms[terms.length - 1] /= n;
      } else {
        signs.push(o);
        terms.push(n);
      }
    }
    let res = terms[0];
    for (let i = 0; i < signs.length; i++) {
      res = signs[i] === 'add' ? (res + terms[i + 1]) : (res - terms[i + 1]);
    }
    if (!Number.isFinite(res)) throw new Error('OVERFLOW');
    return res;
  },

  describe(items) {
    return items.map(t => {
      if (t.type === 'num') return IDFormat.string(t.value) + (t.pct ? '%' : '');
      return this.opSymbol(t.op);
    }).join(' ');
  }
};

// ------------------------------------------------------------
//  iCal (.ics) Parser untuk Tab Kalender Windows
// ------------------------------------------------------------
const ICalParser = {
  // Nama zona waktu Outlook ke nama IANA (yang umum); sisanya memakai selisih jam dari VTIMEZONE berkasnya
  WINDOWS_TZ: {
    'SE Asia Standard Time': 'Asia/Jakarta', 'Singapore Standard Time': 'Asia/Singapore', 'China Standard Time': 'Asia/Shanghai',
    'Tokyo Standard Time': 'Asia/Tokyo', 'Korea Standard Time': 'Asia/Seoul', 'India Standard Time': 'Asia/Kolkata', 'Arab Standard Time': 'Asia/Riyadh',
    'GMT Standard Time': 'Europe/London', 'W. Europe Standard Time': 'Europe/Berlin', 'Romance Standard Time': 'Europe/Paris',
    'Eastern Standard Time': 'America/New_York', 'Central Standard Time': 'America/Chicago', 'Pacific Standard Time': 'America/Los_Angeles',
    'AUS Eastern Standard Time': 'Australia/Sydney', 'UTC': 'UTC'
  },
  _fmt: new Map(),

  // Selisih zona (ms) pada suatu saat; null bila nama zonanya tidak dikenal
  zoneOffset(zone, ms) {
    try {
      let f = this._fmt.get(zone);
      if (!f) {
        f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
        this._fmt.set(zone, f);
      }
      const p = {};
      for (const x of f.formatToParts(new Date(ms))) p[x.type] = Number(x.value);
      return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
    } catch { return null; }
  },

  // Jam dinding (disimpan seolah UTC) ke waktu sebenarnya. tz: null = jam setempat, 'Z' = UTC, nama IANA, atau angka menit
  wallToMs(wall, tz) {
    if (tz === 'Z') return wall;
    if (typeof tz === 'number') return wall - tz * 60000;
    if (tz) {
      const a = this.zoneOffset(tz, wall);
      if (a !== null) {
        const b = this.zoneOffset(tz, wall - a);
        return wall - (b === null ? a : b);
      }
    }
    const d = new Date(wall);
    return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()).getTime();
  },

  // "20261207T090000" dengan TZID, "...Z", atau tanggal saja
  parseDate(val, params = {}, zones = {}) {
    const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(String(val).trim());
    if (!m) return null;
    const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
    const allDay = m[4] === undefined;
    let tz = null;
    if (!allDay) {
      if (m[7]) tz = 'Z';
      else if (params.TZID) {
        const id = params.TZID;
        const name = this.WINDOWS_TZ[id] || id;
        tz = this.zoneOffset(name, wall) !== null ? name : (id in zones ? zones[id] : null);
      }
    }
    return { wall, tz, allDay };
  },

  parseDuration(v) {
    const m = /^\+?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(v).trim());
    return m ? ((+(m[1] || 0) * 7 + +(m[2] || 0)) * 86400 + +(m[3] || 0) * 3600 + +(m[4] || 0) * 60 + +(m[5] || 0)) * 1000 : null;
  },

  // Bukan berkas kalender: kembalikan null (kalender kosong yang sah tetap array kosong)
  parse(icsText, sourceName = 'iCal') {
    if (!/^\s*BEGIN:VCALENDAR/im.test(String(icsText || ''))) return null;
    const lines = String(icsText).replace(/^\uFEFF/, '').replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
    const text = (v) => v.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1');
    const zones = {};
    const raw = [];
    const stack = [];
    let cur = null, zone = null;
    for (const line of lines) {
      const at = /^((?:[^":]|"[^"]*")*):(.*)$/.exec(line);
      if (!at) continue;
      const [key, ...rest] = at[1].split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/);
      const name = key.trim().toUpperCase();
      const val = at[2];
      if (name === 'BEGIN') {
        const c = val.trim().toUpperCase();
        stack.push(c);
        if (c === 'VEVENT') cur = { ex: [] };
        if (c === 'VTIMEZONE') zone = {};
        continue;
      }
      if (name === 'END') {
        const c = stack.pop();
        if (c === 'VEVENT' && cur) { raw.push(cur); cur = null; }
        if (c === 'VTIMEZONE' && zone) { if (zone.id && zone.off !== undefined) zones[zone.id] = zone.off; zone = null; }
        continue;
      }
      const params = {};
      for (const p of rest) { const i = p.indexOf('='); if (i > 0) params[p.slice(0, i).toUpperCase()] = p.slice(i + 1).replace(/^"|"$/g, ''); }
      const inside = stack[stack.length - 1];
      if (zone) {
        if (name === 'TZID') zone.id = val.trim();
        if (name === 'TZOFFSETTO' && (inside === 'STANDARD' || zone.off === undefined)) {
          const o = /^([+-])(\d{2})(\d{2})/.exec(val.trim());
          if (o) zone.off = (o[1] === '-' ? -1 : 1) * (+o[2] * 60 + +o[3]);
        }
        continue;
      }
      if (!cur || inside !== 'VEVENT') continue; // isi alarm di dalam acara dilewati
      if (name === 'SUMMARY') cur.title = text(val);
      else if (name === 'LOCATION') cur.location = text(val);
      else if (name === 'UID') cur.uid = val.trim();
      else if (name === 'STATUS') cur.cancelled = /^CANCELLED$/i.test(val.trim());
      else if (name === 'DTSTART') cur.start = [val, params];
      else if (name === 'DTEND') cur.end = [val, params];
      else if (name === 'DURATION') cur.duration = val;
      else if (name === 'RRULE') cur.rrule = val.trim();
      else if (name === 'RECURRENCE-ID') cur.recur = [val, params];
      else if (name === 'EXDATE') val.split(',').forEach((v) => cur.ex.push([v, params]));
    }

    // zona waktu bisa ditulis setelah acaranya, jadi tanggal dihitung setelah semua baris terbaca
    const replaced = new Map(); // uid -> kejadian yang dipindah atau dibatalkan satuan
    const stamp = (pair) => { const d = pair && this.parseDate(pair[0], pair[1], zones); return d ? this.wallToMs(d.wall, d.tz) : null; };
    for (const r of raw) {
      const t = stamp(r.recur);
      if (t !== null && r.uid) replaced.set(r.uid, [...(replaced.get(r.uid) || []), t]);
    }
    const events = [];
    raw.forEach((r, i) => {
      const s = r.start && this.parseDate(r.start[0], r.start[1], zones);
      if (!s || r.cancelled) return;
      const startMs = this.wallToMs(s.wall, s.tz);
      let length = r.duration ? this.parseDuration(r.duration) : null;
      const e = r.end && this.parseDate(r.end[0], r.end[1], zones);
      if (e) length = s.allDay ? e.wall - s.wall : this.wallToMs(e.wall, e.tz) - startMs;
      if (length === null || length < 0) length = s.allDay ? 86400000 : (r.end ? 0 : 3600000);
      if (s.allDay && length === 0) length = 86400000;
      const ev = {
        id: (r.uid || 'ics') + '-' + i,
        title: r.title || '(Tanpa judul)',
        location: r.location || '',
        start: new Date(startMs).toISOString(),
        // akhir acara seharian di .ics adalah hari sesudahnya: mundur 1 detik supaya tidak tampil dua hari
        end: new Date(s.allDay ? this.wallToMs(s.wall + length, null) - 1000 : startMs + length).toISOString(),
        allDay: s.allDay,
        source: sourceName,
        color: '#0A84FF'
      };
      if (r.rrule && !r.recur) {
        ev.rule = r.rrule; ev.wall = s.wall; ev.tz = s.tz; ev.length = length;
        ev.skip = [...r.ex.map(stamp).filter((x) => x !== null), ...(replaced.get(r.uid) || [])];
      }
      events.push(ev);
    });
    return events;
  },

  // Kejadian acara berulang yang bersinggungan dengan [from, to) dalam ms
  expand(ev, from, to) {
    if (!ev.rule) return [ev];
    const R = {};
    for (const p of ev.rule.split(';')) { const i = p.indexOf('='); if (i > 0) R[p.slice(0, i).toUpperCase()] = p.slice(i + 1).toUpperCase(); }
    const DAY = 86400000;
    const every = Math.max(1, parseInt(R.INTERVAL, 10) || 1);
    const count = parseInt(R.COUNT, 10) || 0;
    const u = R.UNTIL && this.parseDate(R.UNTIL);
    const until = !u ? Infinity : u.allDay ? this.wallToMs(u.wall + DAY - 1000, ev.tz) : this.wallToMs(u.wall, u.tz || ev.tz);
    const DOW = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
    const byDay = (R.BYDAY || '').split(',').map((x) => /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(x)).filter(Boolean).map((m) => ({ n: parseInt(m[1], 10) || 0, d: DOW[m[2]] }));
    const nums = (k) => (R[k] || '').split(',').map((x) => parseInt(x, 10)).filter(Number.isFinite);
    const byMonth = nums('BYMONTH'), byMonthDay = nums('BYMONTHDAY'), bySet = nums('BYSETPOS');
    const wk = DOW[R.WKST] === undefined ? 1 : DOW[R.WKST];
    const s = new Date(ev.wall), clock = ev.wall % DAY, first = ev.wall - clock;
    const Y = s.getUTCFullYear(), M = s.getUTCMonth(), D = s.getUTCDate();
    const month = (y, m) => { // hari yang cocok di satu bulan
      const len = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      const out = [];
      for (let d = 1; d <= len; d++) {
        const t = Date.UTC(y, m, d), w = new Date(t).getUTCDay();
        if (byMonthDay.length && !byMonthDay.some((x) => (x > 0 ? x === d : len + x + 1 === d))) continue;
        if (byDay.length && !byDay.some((b) => b.d === w && (!b.n || (b.n > 0 ? Math.ceil(d / 7) === b.n : Math.ceil((len - d + 1) / 7) === -b.n)))) continue;
        if (!byMonthDay.length && !byDay.length && d !== D) continue;
        out.push(t);
      }
      return out;
    };
    const weekStart = first - ((s.getUTCDay() - wk + 7) % 7) * DAY;
    const period = (i) => {
      const k = i * every;
      if (R.FREQ === 'DAILY') return [first + k * DAY].filter((t) => { const d = new Date(t); return (!byDay.length || byDay.some((b) => b.d === d.getUTCDay())) && (!byMonth.length || byMonth.includes(d.getUTCMonth() + 1)); });
      if (R.FREQ === 'WEEKLY') { const base = weekStart + k * 7 * DAY; return (byDay.length ? byDay.map((b) => b.d) : [s.getUTCDay()]).map((d) => base + ((d - wk + 7) % 7) * DAY).sort((a, b) => a - b); }
      if (R.FREQ === 'MONTHLY') { const m = new Date(Date.UTC(Y, M + k, 1)); return byMonth.length && !byMonth.includes(m.getUTCMonth() + 1) ? [] : month(m.getUTCFullYear(), m.getUTCMonth()); }
      if (R.FREQ === 'YEARLY') return (byMonth.length ? byMonth.map((x) => x - 1) : [M]).sort((a, b) => a - b).flatMap((m) => month(Y + k, m));
      return i === 0 ? [first] : [];
    };
    const skip = new Set(ev.skip || []);
    const out = [];
    let made = 0;
    for (let i = 0; i < 20000; i++) {
      let days = period(i);
      if (bySet.length) days = days.filter((_, n) => bySet.some((x) => (x > 0 ? x - 1 === n : days.length + x === n)));
      let past = false;
      for (const day of days) {
        const wall = day + clock;
        if (wall < ev.wall) continue;
        const start = this.wallToMs(wall, ev.tz);
        if (start > until || (count && made >= count)) return out;
        made++;
        if (start >= to) { past = true; break; }
        if (skip.has(start)) continue;
        const end = ev.allDay ? this.wallToMs(wall + ev.length, null) - 1000 : start + ev.length;
        if (end >= from) out.push({ ...ev, start: new Date(start).toISOString(), end: new Date(end).toISOString() });
      }
      if (past || !['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(R.FREQ)) return out;
      // berhenti walau periode ini kosong (mis. tanggal 31 di bulan pendek)
      if (weekStart + i * every * DAY * { DAILY: 1, WEEKLY: 7, MONTHLY: 28, YEARLY: 365 }[R.FREQ] > to + 2 * DAY) return out;
    }
    return out;
  }
};

window.AppCal = AppCal;
window.QuickParse = QuickParse;
window.IDFormat = IDFormat;
window.CalcEngine = CalcEngine;
window.ICalParser = ICalParser;

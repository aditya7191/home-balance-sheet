/* Home Balance Sheet - family kharcha/income tracker. Cloud sync via Firebase (firebase-bundle.js); falls back to localStorage if the bundle is missing. */
(function () {
  'use strict';

  var STORAGE_KEY = 'hbs_data_v1';
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
    'August', 'September', 'October', 'November', 'December'];
  var MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var DAYS = ['Ravivar', 'Somvar', 'Mangalvar', 'Budhvar', 'Guruvar', 'Shukravar', 'Shanivar'];

  var PRESET = {
    expense: ['Ghar ka saman / Grocery', 'Doodh', 'Sabzi', 'Petrol', 'Bijli / Light bill',
      'Mobile recharge', 'Kiraya / Rent', 'EMI', 'School / Padhai', 'Doctor / Dawai',
      'Bahar khana', 'Kapde', 'Travel', 'Samaj / Panchayat', 'Other'],
    income: ['Salary', 'Business', 'Side income', 'YouTube', 'Other']
  };

  var PALETTE = ['#0f9d6e', '#2f6fed', '#f5a524', '#e5484d', '#8b5cf6', '#06b6d4', '#ec4899',
    '#84cc16', '#f97316', '#14b8a6', '#6366f1', '#a16207', '#64748b', '#d946ef', '#22c55e', '#0ea5e9'];

  // ---------- helpers ----------
  var $ = function (id) { return document.getElementById(id); };

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function todayStr() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function monthOf(dateStr) { return dateStr.slice(0, 7); }
  function thisMonth() { return todayStr().slice(0, 7); }
  function isValidDate(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var p = s.split('-').map(Number);
    var d = new Date(p[0], p[1] - 1, p[2]);
    return d.getFullYear() === p[0] && d.getMonth() === p[1] - 1 && d.getDate() === p[2];
  }
  function parseLocal(s) { var p = s.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); }
  function monthLabel(ym) { var p = ym.split('-').map(Number); return MONTHS[p[1] - 1] + ' ' + p[0]; }
  function shiftMonth(ym, delta) {
    var p = ym.split('-').map(Number);
    var d = new Date(p[0], p[1] - 1 + delta, 1);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1);
  }
  function daysInMonth(ym) { var p = ym.split('-').map(Number); return new Date(p[0], p[1], 0).getDate(); }

  var inr0 = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
  var inr2 = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function fmt(n) {
    n = Math.round((Number(n) || 0) * 100) / 100;
    var s = Number.isInteger(n) ? inr0.format(n) : inr2.format(n);
    return s.replace(/\u00a0/g, '');
  }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ---------- storage ----------
  function emptyData() {
    return { version: 1, entries: [], customCategories: { expense: [], income: [] } };
  }

  function normalizeEntry(e) {
    if (!e || typeof e !== 'object') return null;
    var type = e.type === 'income' ? 'income' : (e.type === 'expense' ? 'expense' : null);
    var amount = Number(e.amount);
    if (!type || !isFinite(amount) || amount <= 0) return null;
    if (!isValidDate(e.date)) return null;
    var category = (typeof e.category === 'string' && e.category.trim()) ? e.category.trim().slice(0, 40) : 'Other';
    return {
      id: (typeof e.id === 'string' && e.id) ? e.id : uid(),
      type: type,
      amount: Math.round(amount * 100) / 100,
      category: category,
      note: typeof e.note === 'string' ? e.note.slice(0, 200) : '',
      date: e.date,
      createdAt: typeof e.createdAt === 'number' ? e.createdAt : Date.now(),
      updatedAt: typeof e.updatedAt === 'number' ? e.updatedAt : undefined,
      addedBy: (typeof e.addedBy === 'string' && e.addedBy.trim()) ? e.addedBy.trim().slice(0, 60) : undefined,
      addedByUid: typeof e.addedByUid === 'string' ? e.addedByUid : undefined,
      updatedBy: (typeof e.updatedBy === 'string' && e.updatedBy.trim()) ? e.updatedBy.trim().slice(0, 60) : undefined,
      pending: !!e._pending
    };
  }

  function normalizeData(raw) {
    var d = emptyData();
    if (!raw || typeof raw !== 'object') return d;
    var list = Array.isArray(raw) ? raw : (Array.isArray(raw.entries) ? raw.entries : []);
    var seen = {};
    list.forEach(function (e) {
      var n = normalizeEntry(e);
      if (!n) return;
      if (seen[n.id]) n.id = uid();
      seen[n.id] = true;
      d.entries.push(n);
    });
    if (raw.customCategories && typeof raw.customCategories === 'object') {
      ['expense', 'income'].forEach(function (t) {
        var arr = raw.customCategories[t];
        if (Array.isArray(arr)) {
          arr.forEach(function (c) {
            if (typeof c === 'string' && c.trim()) addCustomCategoryTo(d, t, c.trim());
          });
        }
      });
    }
    return d;
  }

  function loadData() {
    try {
      var s = localStorage.getItem(STORAGE_KEY);
      if (!s) return emptyData();
      return normalizeData(JSON.parse(s));
    } catch (err) {
      console.warn('Data load failed', err);
      return emptyData();
    }
  }

  function saveData() {
    if (cloud) return true; // cloud mode: writes go to Firestore directly
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      return true;
    } catch (err) {
      toast('Save nahi ho paya: phone ki storage full ho sakti hai');
      return false;
    }
  }

  function categoriesFor(type) {
    var out = PRESET[type].slice();
    (data.customCategories[type] || []).forEach(function (c) {
      if (out.indexOf(c) === -1) out.push(c);
    });
    return out;
  }

  function addCustomCategoryTo(d, type, name) {
    name = name.trim().slice(0, 30);
    if (!name) return false;
    var all = PRESET[type].concat(d.customCategories[type] || []);
    var exists = all.some(function (c) { return c.toLowerCase() === name.toLowerCase(); });
    if (exists) return false;
    d.customCategories[type].push(name);
    return true;
  }

  // ---------- calculations ----------
  function sum(entries, type) {
    return entries.reduce(function (acc, e) { return e.type === type ? acc + e.amount : acc; }, 0);
  }

  function computeSummary(entries, selectedMonth, today) {
    var monthEntries = entries.filter(function (e) { return monthOf(e.date) === selectedMonth; });
    var todayEntries = entries.filter(function (e) { return e.date === today; });
    var mInc = sum(monthEntries, 'income'), mExp = sum(monthEntries, 'expense');
    var aInc = sum(entries, 'income'), aExp = sum(entries, 'expense');
    return {
      todayIncome: sum(todayEntries, 'income'),
      todayExpense: sum(todayEntries, 'expense'),
      monthIncome: mInc,
      monthExpense: mExp,
      monthSavings: mInc - mExp,
      allTimeIncome: aInc,
      allTimeExpense: aExp,
      allTimeBalance: aInc - aExp,
      monthCount: monthEntries.length
    };
  }

  function categoryTotals(entries, selectedMonth, type) {
    var map = {};
    entries.forEach(function (e) {
      if (e.type !== type || monthOf(e.date) !== selectedMonth) return;
      map[e.category] = (map[e.category] || 0) + e.amount;
    });
    return Object.keys(map).map(function (k) { return { category: k, amount: map[k] }; })
      .sort(function (a, b) { return b.amount - a.amount; });
  }

  function dailyTotals(entries, selectedMonth, type) {
    var n = daysInMonth(selectedMonth);
    var arr = new Array(n).fill(0);
    entries.forEach(function (e) {
      if (e.type !== type || monthOf(e.date) !== selectedMonth) return;
      var day = Number(e.date.slice(8, 10));
      if (day >= 1 && day <= n) arr[day - 1] += e.amount;
    });
    return arr;
  }

  // ---------- state ----------
  var cloud = window.HBSCloud || null;
  var LEGACY_FLAG = 'hbs_legacy_uploaded';
  var legacyData = loadData();            // entries saved on this phone before cloud sync
  var data = cloud ? emptyData() : legacyData;
  var session = { user: null, familyId: null, code: '', familyName: '', members: [], unsub: null, pending: false };
  function inCloud() { return !!(cloud && session.familyId && session.user); }
  var state = {
    month: thisMonth(),
    search: '',
    filter: 'all',
    editingId: null,
    formType: 'expense',
    formCategory: '',
    pendingImport: null
  };

  // ---------- rendering ----------
  function renderSummary() {
    var s = computeSummary(data.entries, state.month, todayStr());
    $('allTimeBalance').textContent = fmt(s.allTimeBalance);
    $('todayExpense').textContent = fmt(s.todayExpense);
    $('todayIncome').textContent = fmt(s.todayIncome);
    $('monthIncome').textContent = fmt(s.monthIncome);
    $('monthExpense').textContent = fmt(s.monthExpense);
    $('monthSavings').textContent = fmt(s.monthSavings);
    var sav = $('monthSavings');
    sav.style.color = s.monthSavings < 0 ? 'var(--red)' : 'var(--green)';
    $('monthTitle').textContent = state.month === thisMonth() ? 'Is mahine' : monthLabel(state.month);
    $('monthLabel').textContent = monthLabel(state.month) + (state.month === thisMonth() ? '' : '');
    $('monthPicker').value = state.month;
  }

  function setupCanvas(canvas, cssW, cssH) {
    var dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    return ctx;
  }

  function renderDonut() {
    var totals = categoryTotals(data.entries, state.month, 'expense');
    var canvas = $('donutChart');
    var legend = $('donutLegend');
    var empty = totals.length === 0;
    $('donutEmpty').classList.toggle('hidden', !empty);
    canvas.parentElement.classList.toggle('hidden', empty);
    legend.innerHTML = '';
    if (empty) { $('donutCenter').innerHTML = ''; return; }

    var size = 220;
    var ctx = setupCanvas(canvas, size, size);
    var total = totals.reduce(function (a, t) { return a + t.amount; }, 0);
    var cx = size / 2, cy = size / 2, rOuter = size / 2 - 4, rInner = rOuter * 0.66;
    var start = -Math.PI / 2;
    var gap = totals.length > 1 ? 0.025 : 0;

    totals.forEach(function (t, i) {
      var angle = (t.amount / total) * Math.PI * 2;
      var a0 = start + gap / 2, a1 = start + angle - gap / 2;
      if (a1 < a0) a1 = a0;
      ctx.beginPath();
      ctx.arc(cx, cy, rOuter, a0, a1);
      ctx.arc(cx, cy, rInner, a1, a0, true);
      ctx.closePath();
      ctx.fillStyle = PALETTE[i % PALETTE.length];
      ctx.fill();
      start += angle;
      t.color = PALETTE[i % PALETTE.length];
      t.pct = total ? (t.amount / total) * 100 : 0;
    });

    $('donutCenter').innerHTML = '<span class="label">Kul kharcha</span><span class="val">' + escapeHtml(fmt(total)) + '</span>';

    legend.innerHTML = totals.map(function (t) {
      return '<li><span class="dot" style="background:' + t.color + '"></span>' +
        '<span>' + escapeHtml(t.category) + '</span>' +
        '<span class="amt">' + escapeHtml(fmt(t.amount)) + '</span>' +
        '<span class="pct">' + t.pct.toFixed(t.pct < 10 ? 1 : 0) + '%</span></li>';
    }).join('');
  }

  function niceMax(v) {
    if (v <= 0) return 100;
    var exp = Math.pow(10, Math.floor(Math.log10(v)));
    var f = v / exp;
    var nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
    return nf * exp;
  }
  function compact(n) {
    if (n >= 1e7) return (n / 1e7).toFixed(n % 1e7 ? 1 : 0) + 'Cr';
    if (n >= 1e5) return (n / 1e5).toFixed(n % 1e5 ? 1 : 0) + 'L';
    if (n >= 1e3) return (n / 1e3).toFixed(n % 1e3 ? 1 : 0) + 'k';
    return String(Math.round(n));
  }

  function renderBars() {
    var daily = dailyTotals(data.entries, state.month, 'expense');
    var canvas = $('barChart');
    var empty = daily.every(function (v) { return v === 0; });
    $('barEmpty').classList.toggle('hidden', !empty);
    canvas.classList.toggle('hidden', empty);
    if (empty) return;

    var cssW = canvas.parentElement.clientWidth || 300;
    var cssH = 200;
    canvas.style.height = cssH + 'px';
    var ctx = setupCanvas(canvas, cssW, cssH);

    var padL = 38, padR = 6, padT = 10, padB = 24;
    var w = cssW - padL - padR, h = cssH - padT - padB;
    var max = niceMax(Math.max.apply(null, daily));
    var n = daily.length;
    var slot = w / n;
    var barW = Math.max(3, Math.min(slot * 0.66, 18));

    ctx.font = '11px -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.fillStyle = '#8a95a1';
    ctx.strokeStyle = '#eef1f4';
    ctx.lineWidth = 1;
    for (var g = 0; g <= 4; g++) {
      var y = padT + h - (h * g / 4);
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + w, y); ctx.stroke();
      ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillText(compact(max * g / 4), padL - 6, y);
    }

    var today = todayStr();
    for (var i = 0; i < n; i++) {
      var v = daily[i];
      var bh = (v / max) * h;
      var x = padL + slot * i + (slot - barW) / 2;
      var yTop = padT + h - bh;
      var dayNum = i + 1;
      var isToday = state.month + '-' + pad(dayNum) === today;
      if (v > 0) {
        ctx.fillStyle = isToday ? '#b3262b' : '#e5484d';
        var r = Math.min(3, barW / 2, bh);
        ctx.beginPath();
        ctx.moveTo(x, padT + h);
        ctx.lineTo(x, yTop + r);
        ctx.quadraticCurveTo(x, yTop, x + r, yTop);
        ctx.lineTo(x + barW - r, yTop);
        ctx.quadraticCurveTo(x + barW, yTop, x + barW, yTop + r);
        ctx.lineTo(x + barW, padT + h);
        ctx.closePath();
        ctx.fill();
      } else if (isToday) {
        ctx.fillStyle = '#f3c3c5';
        ctx.fillRect(x, padT + h - 2, barW, 2);
      }
      if (dayNum === 1 || dayNum === n || (dayNum % 5 === 0 && n - dayNum >= 3)) {
        ctx.fillStyle = isToday ? '#1f2933' : '#8a95a1';
        ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        ctx.fillText(String(dayNum), x + barW / 2, padT + h + 6);
      }
    }
  }

  function dayLabel(dateStr) {
    var today = todayStr();
    var y = new Date(); y.setDate(y.getDate() - 1);
    var yStr = y.getFullYear() + '-' + pad(y.getMonth() + 1) + '-' + pad(y.getDate());
    var d = parseLocal(dateStr);
    var base = d.getDate() + ' ' + MONTHS_SHORT[d.getMonth()] + ' ' + d.getFullYear() + ', ' + DAYS[d.getDay()];
    if (dateStr === today) return 'Aaj · ' + base;
    if (dateStr === yStr) return 'Kal · ' + base;
    return base;
  }

  function firstName(n) { return String(n || '').trim().split(/\s+/)[0] || ''; }

  function renderEntries() {
    var q = state.search.trim().toLowerCase();
    var list = data.entries.filter(function (e) {
      if (monthOf(e.date) !== state.month) return false;
      if (state.filter !== 'all' && e.type !== state.filter) return false;
      if (q) {
        var hay = (e.category + ' ' + (e.note || '') + ' ' + e.amount + ' ' + e.date).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
    list.sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return (b.createdAt || 0) - (a.createdAt || 0);
    });

    $('entryCount').textContent = list.length ? list.length + ' entries' : '';
    $('entriesEmpty').classList.toggle('hidden', list.length > 0);
    if (!list.length && q) $('entriesEmpty').textContent = '"' + state.search + '" ke liye kuch nahi mila.';
    else if (!list.length) $('entriesEmpty').innerHTML = 'Is mahine koi entry nahi hai.<br>Upar "Kharcha jodo" ya "Income jodo" dabao.';

    var groups = [];
    var idx = {};
    list.forEach(function (e) {
      if (idx[e.date] === undefined) { idx[e.date] = groups.length; groups.push({ date: e.date, items: [] }); }
      groups[idx[e.date]].items.push(e);
    });

    var html = groups.map(function (g) {
      var inc = sum(g.items, 'income'), exp = sum(g.items, 'expense');
      var parts = [];
      if (inc) parts.push('<span class="income">+' + escapeHtml(fmt(inc)) + '</span>');
      if (exp) parts.push('<span class="expense">−' + escapeHtml(fmt(exp)) + '</span>');
      return '<div class="day-group"><div class="day-head"><span>' + escapeHtml(dayLabel(g.date)) + '</span><span>' + parts.join(' &nbsp;') + '</span></div>' +
        g.items.map(function (e) {
          var sign = e.type === 'income' ? '+' : '−';
          return '<button type="button" class="entry" data-id="' + escapeHtml(e.id) + '">' +
            '<span class="avatar ' + e.type + '">' + escapeHtml((e.category || '?').charAt(0).toUpperCase()) + '</span>' +
            '<span class="info"><span class="cat">' + escapeHtml(e.category) + '</span>' +
            (e.note ? '<span class="note" style="display:block">' + escapeHtml(e.note) + '</span>' : '') +
            (e.addedBy ? '<span class="by">' + escapeHtml(firstName(e.addedBy)) + ' ne joda' +
              (e.updatedBy && e.updatedBy !== e.addedBy ? ' · ' + escapeHtml(firstName(e.updatedBy)) + ' ne badla' : '') +
              (e.pending ? ' · ⏳' : '') + '</span>' : '') + '</span>' +
            '<span class="amt ' + e.type + '">' + sign + escapeHtml(fmt(e.amount)) + '</span>' +
            '</button>';
        }).join('') + '</div>';
    }).join('');
    $('entriesList').innerHTML = html;
  }

  function renderAll() {
    renderSummary();
    renderDonut();
    renderBars();
    renderEntries();
  }

  // ---------- toast ----------
  var toastTimer;
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2400);
  }

  // ---------- overlays ----------
  function openOverlay(id) { $(id).hidden = false; document.body.classList.add('no-scroll'); }
  function closeOverlay(id) {
    $(id).hidden = true;
    if (!document.querySelector('.overlay:not([hidden])')) document.body.classList.remove('no-scroll');
  }

  // ---------- entry form ----------
  function renderCatGrid() {
    var cats = categoriesFor(state.formType);
    if (state.formCategory && cats.indexOf(state.formCategory) === -1) cats.push(state.formCategory);
    $('catGrid').innerHTML = cats.map(function (c) {
      return '<button type="button" class="cat-chip' + (c === state.formCategory ? ' active' : '') + '" data-cat="' + escapeHtml(c) + '">' + escapeHtml(c) + '</button>';
    }).join('') + '<button type="button" class="cat-chip add" id="addCatChip">+ Nayi category</button>';
  }

  function setFormType(type) {
    state.formType = type;
    Array.prototype.forEach.call(document.querySelectorAll('#typeSeg .seg-btn'), function (b) {
      b.classList.toggle('active', b.dataset.type === type);
    });
    if (state.formCategory && categoriesFor(type).indexOf(state.formCategory) === -1 && !state.editingId) state.formCategory = '';
    $('sheetTitle').textContent = state.editingId ? (type === 'income' ? 'Income edit karo' : 'Kharcha edit karo')
      : (type === 'income' ? 'Income jodo' : 'Kharcha jodo');
    renderCatGrid();
  }

  function openEntryForm(type, entry) {
    state.editingId = entry ? entry.id : null;
    $('formError').hidden = true;
    $('deleteBtn').hidden = !entry;
    $('saveBtn').textContent = entry ? 'Update karo' : 'Save karo';
    $('amountInput').value = entry ? String(entry.amount) : '';
    $('noteInput').value = entry ? (entry.note || '') : '';
    $('dateInput').value = entry ? entry.date : (state.month === thisMonth() ? todayStr() : state.month + '-01');
    state.formCategory = entry ? entry.category : '';
    setFormType(entry ? entry.type : type);
    openOverlay('entryOverlay');
    setTimeout(function () { $('amountInput').focus(); }, 250);
  }

  function parseAmount(s) {
    s = String(s || '').replace(/[₹,\s]/g, '');
    if (!/^\d*\.?\d*$/.test(s) || s === '' || s === '.') return NaN;
    return Math.round(Number(s) * 100) / 100;
  }

  function showError(id, msg) { var e = $(id); e.textContent = msg; e.hidden = false; }

  function submitEntry(ev) {
    ev.preventDefault();
    var amount = parseAmount($('amountInput').value);
    var date = $('dateInput').value;
    if (!isFinite(amount) || amount <= 0) { showError('formError', 'Sahi amount likho (0 se zyada).'); $('amountInput').focus(); return; }
    if (!state.formCategory) { showError('formError', 'Category chuno.'); return; }
    if (!isValidDate(date)) { showError('formError', 'Sahi date chuno.'); return; }
    var note = $('noteInput').value.trim();

    if (state.editingId) {
      var e = data.entries.find(function (x) { return x.id === state.editingId; });
      if (e) {
        var upd = Object.assign({}, e, { type: state.formType, amount: amount, category: state.formCategory,
          note: note, date: date, updatedAt: Date.now() });
        if (inCloud()) {
          cloud.updateEntry(session.familyId, session.user, upd).catch(cloudFail);
        } else {
          e.type = upd.type; e.amount = amount; e.category = upd.category;
          e.note = note; e.date = date; e.updatedAt = upd.updatedAt;
        }
      }
      toast('Entry update ho gayi');
    } else {
      var ne = {
        id: uid(), type: state.formType, amount: amount, category: state.formCategory,
        note: note, date: date, createdAt: Date.now()
      };
      if (inCloud()) {
        ne.addedBy = session.user.name;
        cloud.addEntry(session.familyId, session.user, ne).catch(cloudFail);
      } else {
        data.entries.push(ne);
      }
      toast(state.formType === 'income' ? 'Income jud gayi' : 'Kharcha jud gaya');
    }
    saveData();
    state.month = monthOf(date);
    closeOverlay('entryOverlay');
    renderAll();
  }

  function deleteEditing() {
    if (!state.editingId) return;
    var e = data.entries.find(function (x) { return x.id === state.editingId; });
    if (!e) return;
    var label = (e.type === 'income' ? 'Income' : 'Kharcha') + ' ' + fmt(e.amount) + ' (' + e.category + ')';
    if (!window.confirm('Yeh entry delete karni hai?\n' + label)) return;
    if (inCloud()) cloud.deleteEntry(session.familyId, state.editingId).catch(cloudFail);
    else data.entries = data.entries.filter(function (x) { return x.id !== state.editingId; });
    saveData();
    closeOverlay('entryOverlay');
    renderAll();
    toast('Entry delete ho gayi');
  }

  // ---------- backup ----------
  function download(filename, content, mime) {
    var blob = new Blob([content], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1000);
  }

  function csvCell(v) {
    v = String(v == null ? '' : v);
    if (/^[=+\-@]/.test(v)) v = "'" + v;
    return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }

  function toCSV(entries) {
    var rows = [['Date', 'Type', 'Category', 'Amount', 'Note', 'Kisne joda']];
    entries.slice().sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : (a.createdAt || 0) - (b.createdAt || 0); })
      .forEach(function (e) {
        rows.push([e.date, e.type === 'income' ? 'Income' : 'Kharcha', e.category, e.amount, e.note || '', e.addedBy || '']);
      });
    return '\ufeff' + rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n');
  }

  function exportJSON() {
    var payload = { app: 'home-balance-sheet', version: 1, exportedAt: new Date().toISOString(),
      entries: data.entries.map(function (e) { var c = Object.assign({}, e); delete c.pending; return c; }), customCategories: data.customCategories };
    download('hisab-backup-' + todayStr() + '.json', JSON.stringify(payload, null, 2), 'application/json');
    toast('JSON backup download ho raha hai');
  }
  function exportCSV() {
    download('hisab-' + todayStr() + '.csv', toCSV(data.entries), 'text/csv;charset=utf-8');
    toast('CSV download ho raha hai');
  }

  function handleImportFile(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var raw = JSON.parse(String(reader.result));
        var incoming = normalizeData(raw);
        if (!incoming.entries.length && !(incoming.customCategories.expense.length || incoming.customCategories.income.length)) {
          toast('Is file mein koi entry nahi mili');
          return;
        }
        state.pendingImport = incoming;
        $('importInfo').textContent = 'File mein ' + incoming.entries.length + ' entries hain. Abhi aapke paas ' + data.entries.length + ' entries hain.';
        openOverlay('importOverlay');
      } catch (err) {
        toast('File padh nahi paye. Sahi JSON backup file chuno.');
      }
    };
    reader.onerror = function () { toast('File padh nahi paye'); };
    reader.readAsText(file);
  }

  function applyImport(mode) {
    var inc = state.pendingImport;
    if (!inc) return;
    if (inCloud()) {
      var fid = session.familyId, usr = session.user;
      if (mode === 'replace') {
        if (!window.confirm('Pakka? Family ki saari ' + data.entries.length + ' entries hat jayengi (dono ke phone se) aur backup ki entries aa jayengi.')) return;
        var ids = data.entries.map(function (e) { return e.id; });
        var incIds = {};
        inc.entries.forEach(function (e) { incIds[e.id] = true; });
        cloud.deleteEntries(fid, ids.filter(function (i) { return !incIds[i]; }))
          .then(function () { return cloud.putEntries(fid, usr, inc.entries); })
          .then(function () { toast('Backup restore ho gaya'); })
          .catch(cloudFail);
      } else {
        var byId = {};
        data.entries.forEach(function (e) { byId[e.id] = true; });
        var fresh = inc.entries.filter(function (e) { return !byId[e.id]; });
        if (fresh.length) cloud.putEntries(fid, usr, fresh).catch(cloudFail);
        ['expense', 'income'].forEach(function (t) {
          inc.customCategories[t].forEach(function (c) {
            if (addCustomCategoryTo(data, t, c)) cloud.addCategory(fid, t, c).catch(cloudFail);
          });
        });
        toast(fresh.length + ' nayi entries import hui');
      }
      state.pendingImport = null;
      closeOverlay('importOverlay');
      closeOverlay('backupOverlay');
      return;
    }
    if (mode === 'replace') {
      if (!window.confirm('Pakka? Abhi ki saari ' + data.entries.length + ' entries hat jayengi aur backup ki entries aa jayengi.')) return;
      data = inc;
    } else {
      var byId2 = {};
      data.entries.forEach(function (e) { byId2[e.id] = true; });
      var added = 0;
      inc.entries.forEach(function (e) {
        if (!byId2[e.id]) { data.entries.push(e); byId2[e.id] = true; added++; }
      });
      ['expense', 'income'].forEach(function (t) {
        inc.customCategories[t].forEach(function (c) { addCustomCategoryTo(data, t, c); });
      });
      toast(added + ' nayi entries import hui');
    }
    saveData();
    state.pendingImport = null;
    closeOverlay('importOverlay');
    closeOverlay('backupOverlay');
    if (mode === 'replace') toast('Backup restore ho gaya');
    renderAll();
  }

  function updateBackupStats() {
    $('backupStats').textContent = 'Abhi total ' + data.entries.length + ' entries save hain' + (inCloud() ? ' (family cloud mein).' : '.');
    var n = legacyCount();
    $('uploadLegacyBtn').classList.toggle('hidden', !(inCloud() && n > 0));
    $('uploadLegacyBtn').textContent = '☁️ Is phone ki purani ' + n + ' entries family mein upload karo';
  }

  // ---------- events ----------
  function bind() {
    $('prevMonth').addEventListener('click', function () { state.month = shiftMonth(state.month, -1); renderAll(); });
    $('nextMonth').addEventListener('click', function () { state.month = shiftMonth(state.month, 1); renderAll(); });
    $('monthLabel').addEventListener('click', function () {
      var p = $('monthPicker');
      try { if (p.showPicker) { p.style.pointerEvents = 'auto'; p.showPicker(); return; } } catch (e) { /* ignore */ }
      var v = window.prompt('Mahina likho (YYYY-MM), jaise 2026-11:', state.month);
      if (v && /^\d{4}-\d{2}$/.test(v)) { state.month = v; renderAll(); }
    });
    $('monthPicker').addEventListener('change', function () {
      if (/^\d{4}-\d{2}$/.test(this.value)) { state.month = this.value; renderAll(); }
    });

    $('addExpenseBtn').addEventListener('click', function () { openEntryForm('expense'); });
    $('addIncomeBtn').addEventListener('click', function () { openEntryForm('income'); });
    $('closeSheet').addEventListener('click', function () { closeOverlay('entryOverlay'); });
    $('entryOverlay').addEventListener('click', function (e) { if (e.target === this) closeOverlay('entryOverlay'); });
    $('entryForm').addEventListener('submit', submitEntry);
    $('deleteBtn').addEventListener('click', deleteEditing);

    $('typeSeg').addEventListener('click', function (e) {
      var b = e.target.closest('.seg-btn');
      if (b) setFormType(b.dataset.type);
    });

    $('catGrid').addEventListener('click', function (e) {
      var b = e.target.closest('.cat-chip');
      if (!b) return;
      if (b.id === 'addCatChip') {
        $('newCatInput').value = '';
        $('catError').hidden = true;
        openOverlay('catOverlay');
        setTimeout(function () { $('newCatInput').focus(); }, 200);
        return;
      }
      state.formCategory = b.dataset.cat;
      renderCatGrid();
    });

    $('catCancel').addEventListener('click', function () { closeOverlay('catOverlay'); });
    $('catSave').addEventListener('click', function () {
      var name = $('newCatInput').value.trim();
      if (!name) { showError('catError', 'Category ka naam likho.'); return; }
      var added = addCustomCategoryTo(data, state.formType, name);
      if (!added) {
        // maybe exists already -> just select it
        var found = categoriesFor(state.formType).find(function (c) { return c.toLowerCase() === name.toLowerCase(); });
        state.formCategory = found || name;
      } else {
        state.formCategory = name.slice(0, 30);
        if (inCloud()) cloud.addCategory(session.familyId, state.formType, state.formCategory).catch(cloudFail);
        saveData();
      }
      closeOverlay('catOverlay');
      renderCatGrid();
    });
    $('newCatInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); $('catSave').click(); }
    });

    $('entriesList').addEventListener('click', function (e) {
      var b = e.target.closest('.entry');
      if (!b) return;
      var entry = data.entries.find(function (x) { return x.id === b.dataset.id; });
      if (entry) openEntryForm(entry.type, entry);
    });

    $('searchBox').addEventListener('input', function () { state.search = this.value; renderEntries(); });
    $('typeFilter').addEventListener('click', function (e) {
      var b = e.target.closest('.chip');
      if (!b) return;
      state.filter = b.dataset.type;
      Array.prototype.forEach.call(this.querySelectorAll('.chip'), function (c) { c.classList.toggle('active', c === b); });
      renderEntries();
    });

    $('backupBtn').addEventListener('click', openBackup);
    $('backupLink').addEventListener('click', openBackup);
    $('closeBackup').addEventListener('click', function () { closeOverlay('backupOverlay'); });
    $('backupOverlay').addEventListener('click', function (e) { if (e.target === this) closeOverlay('backupOverlay'); });
    $('exportJsonBtn').addEventListener('click', exportJSON);
    $('exportCsvBtn').addEventListener('click', exportCSV);
    $('importBtn').addEventListener('click', function () { $('importFile').value = ''; $('importFile').click(); });
    $('importFile').addEventListener('change', function () { handleImportFile(this.files && this.files[0]); });
    $('importMerge').addEventListener('click', function () { applyImport('merge'); });
    $('importReplace').addEventListener('click', function () { applyImport('replace'); });
    $('importCancel').addEventListener('click', function () { state.pendingImport = null; closeOverlay('importOverlay'); });

    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      ['catOverlay', 'importOverlay', 'uploadOverlay', 'entryOverlay', 'backupOverlay', 'familyOverlay'].some(function (id) {
        if (!$(id).hidden) { closeOverlay(id); return true; }
        return false;
      });
    });

    var resizeTimer;
    window.addEventListener('resize', function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () { renderDonut(); renderBars(); }, 150);
    });
  }

  function openBackup() { updateBackupStats(); closeOverlay('entryOverlay'); openOverlay('backupOverlay'); }

  // ---------- PWA install ----------
  var deferredPrompt = null;
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferredPrompt = e;
    $('installBtn').hidden = false;
  });
  window.addEventListener('appinstalled', function () { deferredPrompt = null; $('installBtn').hidden = true; toast('Home screen pe add ho gaya'); });

  function setupInstall() {
    $('installBtn').addEventListener('click', function () {
      if (!deferredPrompt) return;
      deferredPrompt.prompt();
      deferredPrompt.userChoice.then(function () { deferredPrompt = null; $('installBtn').hidden = true; });
    });
    var isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
    var standalone = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches;
    if (isIOS && !standalone && !navigator.standalone) $('iosHint').hidden = false;
  }

  if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function (err) { console.warn('SW registration failed', err); });
    });
  }

  // expose for testing
  window.HBS = {
    computeSummary: computeSummary,
    categoryTotals: categoryTotals,
    dailyTotals: dailyTotals,
    normalizeData: normalizeData,
    toCSV: toCSV,
    fmt: fmt,
    getData: function () { return data; },
    reload: function () { data = cloud ? data : loadData(); renderAll(); }
  };

  // ---------- cloud: login, family, sync ----------
  function cloudFail(err) {
    console.warn('Cloud error', err);
    var c = err && err.code;
    if (c === 'permission-denied') toast('Yeh kaam allowed nahi hai (permission nahi mili)');
    else toast('Sync mein dikkat aayi. Internet check karo, phir try karo.');
  }

  function legacyCount() {
    if (localStorage.getItem(LEGACY_FLAG) === '1') return 0;
    return legacyData.entries.length;
  }

  function showGate(view, msg) {
    var gate = $('gate');
    gate.classList.remove('hidden');
    $('topbar').classList.add('hidden');
    $('mainWrap').classList.add('hidden');
    ['gateLoading', 'gateLogin', 'gateFamily', 'gateError'].forEach(function (id) { $(id).classList.add('hidden'); });
    $({ loading: 'gateLoading', login: 'gateLogin', family: 'gateFamily', error: 'gateError' }[view]).classList.remove('hidden');
    if (view === 'error') $('gateErrorText').textContent = msg || 'Kuch gadbad ho gayi.';
    if (view === 'family' && session.user) $('gateHello').textContent = 'Namaste ' + firstName(session.user.name) + '! Ab family set karo.';
    ['loginError', 'familyError'].forEach(function (id) { $(id).hidden = true; });
  }
  function showApp() {
    $('gate').classList.add('hidden');
    $('topbar').classList.remove('hidden');
    $('mainWrap').classList.remove('hidden');
    renderAll();
    updateSyncLine();
  }

  function stopListening() {
    if (session.unsub) { session.unsub(); session.unsub = null; }
    session.familyId = null; session.code = ''; session.members = [];
    data = emptyData();
  }

  function updateSyncLine() {
    var el = $('subLine');
    if (!cloud) return;
    var t;
    if (!session.familyId) t = 'Mera Hisab Kitab';
    else if (!navigator.onLine) t = '📴 Offline · net aate hi sync hoga';
    else if (session.pending) t = '⏳ Sync ho raha hai...';
    else t = '☁️ Family sync chalu';
    el.textContent = t;
    var fs = $('familySyncStatus');
    if (fs) fs.textContent = t;
  }

  function authError(err) {
    var c = err && err.code;
    if (c === 'auth/popup-closed-by-user' || c === 'auth/cancelled-popup-request') return 'Login cancel ho gaya. Dobara try karo.';
    if (c === 'auth/network-request-failed') return 'Internet nahi chal raha. Net chalu karke try karo.';
    if (c === 'auth/unauthorized-domain') return 'Yeh website Firebase mein authorized nahi hai.';
    return 'Login nahi ho paya (' + (c || 'error') + '). Dobara try karo.';
  }

  function startCloud() {
    if (!cloud) { $('gate').classList.add('hidden'); $('topbar').classList.remove('hidden'); $('mainWrap').classList.remove('hidden'); return; }
    showGate('loading');
    cloud.onAuth(function (user) {
      stopListening();
      session.user = user;
      if (!user) { showGate('login'); return; }
      resolveFamily();
    });
  }

  function famCacheKey() { return 'hbs_fam_' + session.user.uid; }

  function resolveFamily() {
    showGate('loading');
    var cached = localStorage.getItem(famCacheKey());
    cloud.getMyFamilyId(session.user.uid).then(function (fid) {
      if (fid) enterFamily(fid);
      else { localStorage.removeItem(famCacheKey()); showGate('family'); }
    }).catch(function (err) {
      console.warn('getMyFamilyId failed', err);
      if (cached) enterFamily(cached);
      else showGate('error', 'Family ki jaankari nahi mil paayi. Internet check karo aur dobara try karo.');
    });
  }

  function enterFamily(fid) {
    stopListening();
    session.familyId = fid;
    localStorage.setItem(famCacheKey(), fid);
    session.unsub = cloud.listen(fid, {
      onHousehold: function (h) {
        if (!h) return;
        session.code = h.inviteCode || '';
        session.familyName = h.name || '';
        data.customCategories = {
          expense: Array.isArray(h.customExpense) ? h.customExpense.slice() : [],
          income: Array.isArray(h.customIncome) ? h.customIncome.slice() : []
        };
        updateSyncLine(); renderFamilyInfo();
        if (state.formCategory !== undefined && !$('entryOverlay').hidden) renderCatGrid();
      },
      onMembers: function (arr) { session.members = arr; renderFamilyInfo(); },
      onEntries: function (arr, meta) {
        data.entries = arr.map(normalizeEntry).filter(Boolean);
        session.pending = !!meta.pending;
        updateSyncLine();
        renderAll();
      },
      onError: function (err) {
        console.warn('listen error', err);
        if (err && err.code === 'permission-denied') {
          localStorage.removeItem(famCacheKey());
          stopListening();
          showGate('error', 'Is Google account ko is family ka access nahi hai. Logout karke sahi account se login karo.');
        }
      }
    });
    showApp();
    maybeOfferUpload();
  }

  function maybeOfferUpload() {
    var n = legacyCount();
    if (n > 0 && inCloud() && !session.offered) {
      session.offered = true;
      $('uploadInfo').textContent = 'Is phone mein pehle se ' + n + ' entries save hain. Kya inhe family mein upload kar dein, taaki dono ko dikhein?';
      openOverlay('uploadOverlay');
    }
  }

  function uploadLegacy() {
    if (!inCloud()) return;
    var have = {};
    data.entries.forEach(function (e) { have[e.id] = true; });
    var list = legacyData.entries.filter(function (e) { return !have[e.id]; });
    var cats = legacyData.customCategories;
    toast('Upload ho raha hai...');
    cloud.putEntries(session.familyId, session.user, list).then(function () {
      localStorage.setItem(LEGACY_FLAG, '1');
      toast(list.length + ' purani entries family mein upload ho gayi');
      updateBackupStats();
    }).catch(cloudFail);
    ['expense', 'income'].forEach(function (t) {
      (cats[t] || []).forEach(function (c) {
        if (addCustomCategoryTo(data, t, c)) cloud.addCategory(session.familyId, t, c).catch(cloudFail);
      });
    });
  }

  function renderFamilyInfo() {
    var codeEl = $('familyCode');
    if (!codeEl) return;
    codeEl.textContent = session.code || '------';
    $('familyUser').textContent = session.user ? session.user.name + ' (' + session.user.email + ')' : '';
    $('memberList').innerHTML = session.members.map(function (m) {
      return '<li><strong>' + escapeHtml(m.name || '') + '</strong> <span class="muted small">' + escapeHtml(m.email || '') +
        (m.role === 'owner' ? ' · Family banane wale' : '') + '</span></li>';
    }).join('');
    $('waitHint').classList.toggle('hidden', session.members.length > 1);
  }

  function bindCloud() {
    $('loginBtn').addEventListener('click', function () {
      $('loginError').hidden = true;
      $('loginBtn').disabled = true;
      cloud.signIn().catch(function (err) {
        showError('loginError', authError(err));
      }).then(function () { $('loginBtn').disabled = false; });
    });

    function guardOnline(errId) {
      if (!navigator.onLine) { showError(errId, 'Is kaam ke liye internet chahiye.'); return false; }
      return true;
    }

    $('createFamilyBtn').addEventListener('click', function () {
      if (!guardOnline('familyError')) return;
      $('createFamilyBtn').disabled = true;
      $('familyError').hidden = true;
      cloud.createFamily(session.user, 'Family').then(function (r) {
        enterFamily(r.familyId);
      }).catch(function (err) {
        console.warn(err);
        showError('familyError', 'Family nahi ban payi. Dobara try karo.');
      }).then(function () { $('createFamilyBtn').disabled = false; });
    });

    $('joinFamilyBtn').addEventListener('click', function () {
      if (!guardOnline('familyError')) return;
      $('familyError').hidden = true;
      $('joinFamilyBtn').disabled = true;
      cloud.joinFamily(session.user, $('joinCodeInput').value).then(function (r) {
        enterFamily(r.familyId);
      }).catch(function (err) {
        console.warn(err);
        if (err && (err.code === 'hbs/bad-code' || err.code === 'permission-denied')) showError('familyError', 'Yeh Family code galat hai. 6 akshar ka code dobara dekho.');
        else showError('familyError', 'Join nahi ho paya. Dobara try karo.');
      }).then(function () { $('joinFamilyBtn').disabled = false; });
    });
    $('joinCodeInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); $('joinFamilyBtn').click(); } });

    ['gateLogout', 'gateLogout2', 'familyLogout'].forEach(function (id) {
      $(id).addEventListener('click', function () { closeOverlay('familyOverlay'); cloud.signOut(); });
    });
    $('gateRetry').addEventListener('click', function () { if (session.user) resolveFamily(); else showGate('login'); });

    $('familyBtn').addEventListener('click', function () { renderFamilyInfo(); updateSyncLine(); openOverlay('familyOverlay'); });
    $('closeFamily').addEventListener('click', function () { closeOverlay('familyOverlay'); });
    $('familyOverlay').addEventListener('click', function (e) { if (e.target === this) closeOverlay('familyOverlay'); });
    $('copyCodeBtn').addEventListener('click', function () {
      var c = session.code;
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(c).then(function () { toast('Code copy ho gaya'); }, function () { toast('Code: ' + c); });
      else toast('Code: ' + c);
    });
    $('shareCodeBtn').addEventListener('click', function () {
      var text = 'Home Balance Sheet mein judo. Family code: ' + session.code + '\nLink: https://aditya7191.github.io/home-balance-sheet/';
      window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank');
    });
    $('leaveFamilyBtn').addEventListener('click', function () {
      if (!inCloud()) return;
      if (!window.confirm('Pakka family chhodni hai? Aapko is family ka hisab nahi dikhega (family ka data bana rahega).')) return;
      var fid = session.familyId;
      cloud.leaveFamily(session.user, fid).then(function () {
        localStorage.removeItem(famCacheKey());
        closeOverlay('familyOverlay');
        session.offered = false;
        stopListening();
        showGate('family');
      }).catch(cloudFail);
    });

    $('uploadYes').addEventListener('click', function () { closeOverlay('uploadOverlay'); uploadLegacy(); });
    $('uploadNo').addEventListener('click', function () { closeOverlay('uploadOverlay'); toast('Theek hai, baad mein Backup se upload kar sakte ho'); });
    $('uploadLegacyBtn').addEventListener('click', function () { closeOverlay('backupOverlay'); uploadLegacy(); });

    window.addEventListener('online', updateSyncLine);
    window.addEventListener('offline', updateSyncLine);
  }

  bind();
  setupInstall();
  if (cloud) {
    bindCloud();
    $('footerText').innerHTML = 'Data Google ke cloud mein family ke saath sync hota hai. Internet na ho toh bhi chalega, net aate hi sync ho jayega. Phir bhi time-time pe <button class="link" id="backupLink2">Backup</button> le lo.';
    $('backupLink2').addEventListener('click', openBackup);
    $('backupWarn').textContent = '☁️ Aapka data family cloud mein save hai (dono ke phone pe same dikhta hai). Phir bhi kabhi-kabhi backup download karke rakho.';
    $('familyBtn').classList.remove('hidden');
  }
  renderAll();
  startCloud();
})();

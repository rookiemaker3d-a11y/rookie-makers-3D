(function () {
  const STORE = 'rookbooks_v1';
  const THEME_KEY = 'rookbooks_theme';
  const E = window.RookBooksEngine;
  let state = null;
  let tab = 'dashboard';
  let edit = { sales: null, expenses: null, products: null, assets: null };
  const $ = (id) => document.getElementById(id);
  const money = (n) => '$' + Number(n || 0).toLocaleString('es-MX', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
  const money2 = (n) => '$' + Number(n || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pct = (n) => (Number(n || 0) * 100).toFixed(1) + '%';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = (p) => p + '_' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
  function showToast(msg, err) {
    const el = $('toast'); el.textContent = msg; el.classList.toggle('err', !!err); el.classList.remove('hidden');
    clearTimeout(showToast._t); showToast._t = setTimeout(() => el.classList.add('hidden'), 2800);
  }
  function loadTheme() {
    const integrated = document.documentElement.classList.contains('erp-integrated');
    const theme = integrated ? localStorage.getItem('rokie-theme') : localStorage.getItem(THEME_KEY);
    document.documentElement.setAttribute('data-theme', theme === 'light' ? 'light' : 'dark');
  }
  function toggleTheme() {
    const cur = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', cur); localStorage.setItem(THEME_KEY, cur);
  }
  window.toggleTheme = toggleTheme;
  function defaultState() {
    return {
      version: 1,
      config: {
        businessName: 'Rookie Makers 3D', year: new Date().getFullYear(),
        workingYear: new Date().getFullYear(), workingMonth: new Date().getMonth() + 1,
        electricityCostPerKwh: 3, printerWatts: 150, laborCostPerHour: 60, scrapRate: 0.05,
        activePrinters: 3, hoursPerPrinterMonth: 400, taxRate: 0, taxBase: 'Utilidad antes de impuestos',
        channels: [
          { name: 'Mercado Libre', commissionPct: 0.17, fixedFee: 0 },
          { name: 'Amazon', commissionPct: 0.15, fixedFee: 0 },
          { name: 'TikTok Shop', commissionPct: 0.08, fixedFee: 0 },
          { name: 'Facebook Marketplace', commissionPct: 0, fixedFee: 0 },
          { name: 'B2B / Venta directa', commissionPct: 0, fixedFee: 0 }
        ],
        materials: [
          { name: 'PLA', costPerKg: 350 }, { name: 'PETG', costPerKg: 300 }, { name: 'TPU', costPerKg: 600 },
          { name: 'ABS', costPerKg: 420 }, { name: 'ASA', costPerKg: 520 }, { name: 'RESINA', costPerKg: 413 }
        ],
        expenseCategories: ['Renta y espacio','Publicidad y marketing','Software y suscripciones','Mantenimiento y refacciones','Sueldos y honorarios','Contabilidad y legal','Transporte y logística','Otros gastos']
      },
      products: [], assets: [], expenses: [], sales: [], directEntries: []
    };
  }
  function save() { localStorage.setItem(STORE, JSON.stringify(state)); }
  async function boot() {
    loadTheme();
    const raw = localStorage.getItem(STORE);
    if (raw) { try { state = JSON.parse(raw); } catch (_) { state = null; } }
    if (!state) {
      try {
        const res = await fetch('seed-data.json?v=1');
        if (res.ok) { state = await res.json(); save(); showToast('Datos del Excel cargados'); }
      } catch (_) {}
    }
    if (!state) state = defaultState();
    if (!state.config) state.config = defaultState().config;
    ensureWorkingPeriod();
    if (!state.config.workingDay) state.config.workingDay = 'all';
    ['products','assets','expenses','sales','directEntries'].forEach((k) => { if (!Array.isArray(state[k])) state[k] = []; });
    (state.products || []).forEach((p) => { if (!Array.isArray(p.extras)) p.extras = []; });
    repairSaleSkus();
    refresh();
  }
  function switchTab(id) {
    tab = id;
    document.body.classList.toggle('tab-pnl', id === 'pnl');
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === id));
    ['dashboard','pnl','sales','expenses','products','assets','archive','config'].forEach((t) => {
      const el = $('view-' + t); if (el) el.classList.toggle('hidden', t !== id);
    });
    refresh();
  }
  window.switchTab = switchTab;
  function ensureWorkingPeriod() {
    const now = new Date();
    if (!state.config.workingYear) state.config.workingYear = now.getFullYear();
    if (!state.config.workingMonth) state.config.workingMonth = now.getMonth() + 1;
  }
  function workingPeriod() {
    ensureWorkingPeriod();
    return { y: +state.config.workingYear, m: +state.config.workingMonth };
  }
  function inWorkingPeriod(row) {
    const wp = workingPeriod();
    const d = E.parseYMD(row && row.date);
    return !!(d && d.y === wp.y && d.m === wp.m);
  }
  function workingDayFilter() {
    const d = state.config.workingDay;
    if (!d || d === 'all') return 'all';
    return String(d).slice(0, 10);
  }
  function inWorkingView(row) {
    if (!inWorkingPeriod(row)) return false;
    const day = workingDayFilter();
    if (day === 'all') return true;
    return String(row.date || '').slice(0, 10) === day;
  }
  function defaultWorkingDate() {
    const day = workingDayFilter();
    if (day !== 'all') return day;
    const wp = workingPeriod();
    const today = new Date();
    if (today.getFullYear() === wp.y && (today.getMonth() + 1) === wp.m) {
      return wp.y + '-' + String(wp.m).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0');
    }
    return wp.y + '-' + String(wp.m).padStart(2, '0') + '-01';
  }
  function workingMonthLabel() {
    const wp = workingPeriod();
    return E.MONTHS[wp.m - 1] + ' ' + wp.y;
  }
  function setWorkingMonth(ym) {
    const m = String(ym || '').match(/^(\d{4})-(\d{2})$/);
    if (!m) return;
    state.config.workingYear = +m[1];
    state.config.workingMonth = +m[2];
    state.config.workingDay = 'all';
    save(); refresh();
  }
  window.setWorkingMonth = setWorkingMonth;
  function shiftWorkingMonth(delta) {
    const wp = workingPeriod();
    const d = new Date(wp.y, wp.m - 1 + (delta || 0), 1);
    state.config.workingYear = d.getFullYear();
    state.config.workingMonth = d.getMonth() + 1;
    state.config.workingDay = 'all';
    save(); refresh();
  }
  window.shiftWorkingMonth = shiftWorkingMonth;
  function setWorkingDay(day) {
    state.config.workingDay = (!day || day === 'all') ? 'all' : String(day).slice(0, 10);
    save(); refresh();
  }
  window.setWorkingDay = setWorkingDay;
  function workingPeriodMenuHtml(kind) {
    const k = kind === 'expenses' ? 'expenses' : 'sales';
    const wp = workingPeriod();
    const cur = wp.y + '-' + String(wp.m).padStart(2, '0');
    const dayCur = workingDayFilter();
    const now = new Date();
    const opts = [];
    // Meses futuros arriba (+6) hasta 24 atrás, para poder "subir" al mes actual
    for (let i = -6; i <= 24; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const y = d.getFullYear();
      const mo = d.getMonth() + 1;
      const v = y + '-' + String(mo).padStart(2, '0');
      opts.push('<option value="' + v + '"' + (v === cur ? ' selected' : '') + '>' + E.MONTHS[mo - 1] + ' ' + y + '</option>');
    }
    const daysInMonth = new Date(wp.y, wp.m, 0).getDate();
    const dayOpts = ['<option value="all"' + (dayCur === 'all' ? ' selected' : '') + '>Todo el mes</option>'];
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = wp.y + '-' + String(wp.m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
      dayOpts.push('<option value="' + iso + '"' + (dayCur === iso ? ' selected' : '') + '>Día ' + d + '</option>');
    }
    return '<div class="year-bar">' +
      '<button type="button" class="btn btn-ghost" title="Mes anterior" onclick="shiftWorkingMonth(-1)">◀</button>' +
      '<label class="lbl" style="margin:0">Mes</label><select class="field" onchange="setWorkingMonth(this.value)">' + opts.join('') + '</select>' +
      '<button type="button" class="btn btn-ghost" title="Mes siguiente (arriba)" onclick="shiftWorkingMonth(1)">▶</button>' +
      '<label class="lbl" style="margin:0">Día</label><select class="field" onchange="setWorkingDay(this.value)">' + dayOpts.join('') + '</select>' +
      '<button type="button" class="btn btn-primary" onclick="downloadViewPdf(\'' + k + '\')">Descargar PDF</button>' +
      '</div>';
  }
  function viewPeriodLabel() {
    const day = workingDayFilter();
    if (day === 'all') return workingMonthLabel();
    return workingMonthLabel() + ' · día ' + day.slice(8);
  }
  function downloadViewPdf(kind) {
    const k = kind === 'expenses' ? 'expenses' : 'sales';
    const cfg = state.config || {};
    const title = k === 'expenses' ? 'Gastos' : 'Ventas';
    const rows = (k === 'expenses' ? state.expenses : state.sales).filter(inWorkingView)
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));
    let html = '<div class="print-report"><h2>RookBooks · ' + esc(title) + '</h2>';
    html += '<p class="sub">' + esc(cfg.businessName || '') + ' · ' + esc(viewPeriodLabel()) + ' · cifras sin IVA</p>';
    if (k === 'sales') {
      let net = 0, cogs = 0;
      html += '<div class="table-wrap"><table class="data"><thead><tr><th>Fecha</th><th>Canal</th><th>Producto</th><th class="num">Cant</th><th class="num">Netas</th><th class="num">COGS</th></tr></thead><tbody>';
      if (!rows.length) html += '<tr><td colspan="6" class="muted">Sin ventas en esta vista</td></tr>';
      rows.forEach((s) => {
        const x = E.enrichSale(cfg, state.products, s);
        net += x.net; cogs += x.cogs;
        html += '<tr><td>' + esc(s.date) + '</td><td>' + esc(s.channel) + '</td><td>' + esc(x.productName || s.sku) +
          '</td><td class="num">' + x.qty + '</td><td class="num">' + money2(x.net) + '</td><td class="num">' + money2(x.cogs) + '</td></tr>';
      });
      html += '</tbody></table></div>';
      html += '<div class="grid-kpi" style="margin-top:12px">' + kpiCard('Ventas netas', money(net), '') + kpiCard('COGS', money(cogs), '') + kpiCard('Filas', String(rows.length), '') + '</div>';
    } else {
      let total = 0;
      html += '<div class="table-wrap"><table class="data"><thead><tr><th>Fecha</th><th>Categoría</th><th>Concepto</th><th class="num">Monto</th></tr></thead><tbody>';
      if (!rows.length) html += '<tr><td colspan="4" class="muted">Sin gastos en esta vista</td></tr>';
      rows.forEach((x) => {
        total += +x.amount || 0;
        html += '<tr><td>' + esc(x.date) + '</td><td>' + esc(x.category) + '</td><td>' + esc(x.concept) +
          '</td><td class="num">' + money2(x.amount) + '</td></tr>';
      });
      html += '</tbody></table></div>';
      html += '<div class="grid-kpi" style="margin-top:12px">' + kpiCard('Total gastos', money(total), '') + kpiCard('Filas', String(rows.length), '') + '</div>';
    }
    html += '<p class="sub" style="margin-top:12px">En el diálogo de impresión elige «Guardar como PDF».</p></div>';
    const host = $('print-root');
    if (!host) { showToast('No se puede imprimir', true); return; }
    host.innerHTML = html;
    host.classList.remove('hidden');
    document.body.classList.add('printing');
    setTimeout(() => {
      window.print();
      setTimeout(() => {
        document.body.classList.remove('printing');
        host.classList.add('hidden');
        host.innerHTML = '';
      }, 300);
    }, 50);
  }
  window.downloadViewPdf = downloadViewPdf;

  function refresh() {
    const cfg = state.config || {};
    ensureWorkingPeriod();
    if ($('hdr-name')) $('hdr-name').textContent = cfg.businessName || 'RookBooks';
    if ($('hdr-sub')) $('hdr-sub').textContent = workingMonthLabel() + ' · Año P&L ' + (cfg.year || '') + ' · sin IVA';
    if (tab === 'dashboard') renderDashboard();
    if (tab === 'pnl') renderPnL();
    if (tab === 'sales') renderSales();
    if (tab === 'expenses') renderExpenses();
    if (tab === 'products') renderProducts();
    if (tab === 'assets') renderAssets();
    if (tab === 'archive') renderArchive();
    if (tab === 'config') renderConfig();
  }
  function kpiCard(label, value, hint) {
    return '<div class="kpi"><div class="l">' + esc(label) + '</div><div class="v">' + value + '</div>' +
      (hint ? '<div class="muted" style="font-size:10px;margin-top:4px">' + esc(hint) + '</div>' : '') + '</div>';
  }

  function renderDashboard() {
    const d = E.buildDashboard(state); const k = d.kpi;
    const maxCh = Math.max(1, ...d.channels.map((c) => c.net));
    let html = '<h2 class="title">Dashboard</h2>' + yearMenuHtml() + '<!--y--><p class="sub">' + esc(d.businessName) + ' · Año ' + d.year + ' · solo lectura</p><div class="grid-kpi">';
    html += kpiCard('Ventas netas', money(k.netSales), 'Ventas - descuentos');
    html += kpiCard('Utilidad bruta', money(k.grossProfit), pct(k.grossMargin) + ' margen');
    html += kpiCard('Utilidad neta', '<span class="' + (k.netProfit >= 0 ? 'pos' : 'neg') + '">' + money(k.netProfit) + '</span>', pct(k.netMargin) + ' margen');
    html += kpiCard('Unidades', String(Math.round(k.units)), '');
    html += kpiCard('Utilización granja', pct(k.utilization), 'Horas impresas / disponibles');
    html += kpiCard('Punto equilibrio / mes', money(k.breakEvenMonth), 'Ventas netas para no perder');
    html += kpiCard('Producto estrella', esc(k.starProduct), 'Mayor utilidad de ventas');
    html += kpiCard('Canal principal', esc(k.topChannel), '');
    html += kpiCard('Gastos de operación', money(k.opex), '');
    html += '</div>';
    html += '<div class="card" style="margin-top:12px"><div class="l" style="margin-bottom:8px">Ventas netas por mes</div>';
    const maxM = Math.max(1, ...d.months.map((m) => m.netSales));
    d.months.forEach((m) => {
      html += '<div style="display:flex;align-items:center;gap:8px;margin:4px 0;font-size:11px"><span style="width:28px">' + m.label +
        '</span><div class="bar" style="flex:1"><i style="width:' + Math.round((m.netSales / maxM) * 100) +
        '%"></i></div><span style="width:72px;text-align:right">' + money(m.netSales) + '</span></div>';
    });
    html += '</div><div class="card"><div class="l" style="margin-bottom:8px">Canales</div>';
    d.channels.forEach((c) => {
      html += '<div style="display:flex;align-items:center;gap:8px;margin:4px 0;font-size:11px"><span style="width:120px;overflow:hidden;text-overflow:ellipsis">' +
        esc(c.name) + '</span><div class="bar" style="flex:1"><i style="width:' + Math.round((c.net / maxCh) * 100) +
        '%"></i></div><span style="width:72px;text-align:right">' + money(c.net) + '</span></div>';
    });
    html += '</div><div class="card"><div class="l" style="margin-bottom:8px">Verificaciones</div>';
    d.checks.forEach((c) => {
      html += '<div style="font-size:12px;margin:4px 0" class="' + (c.ok ? 'check-ok' : 'check-bad') + '">' +
        (c.ok ? 'OK' : 'Revisar') + ' · ' + esc(c.label) + (c.count ? ' (' + c.count + ')' : '') + '</div>';
    });
    html += '</div>';
    $('view-dashboard').innerHTML = html;
  }

  function signed(n) {
    const v = Number(n || 0);
    if (v < 0) return '<span class="neg">(' + money(Math.abs(v)) + ')</span>';
    return money(v);
  }

  function availableYears() {
    const years = new Set();
    const yNow = new Date().getFullYear();
    years.add(yNow); years.add(yNow - 1); years.add(yNow + 1);
    if (state.config && state.config.year) years.add(+state.config.year);
    (state.sales || []).forEach((s) => { const d = E.parseYMD(s.date); if (d) years.add(d.y); });
    (state.expenses || []).forEach((s) => { const d = E.parseYMD(s.date); if (d) years.add(d.y); });
    (state.directEntries || []).forEach((s) => { const d = E.parseYMD(s.date); if (d) years.add(d.y); });
    (state.assets || []).forEach((s) => { const d = E.parseYMD(s.date); if (d) years.add(d.y); });
    return [...years].filter(Boolean).sort((a, b) => b - a);
  }
  function setAnalysisYear(y) { state.config.year = +y; save(); refresh(); }
  window.setAnalysisYear = setAnalysisYear;
  function addAnalysisYear(delta) {
    state.config.year = +(state.config.year || new Date().getFullYear()) + (delta < 0 ? -1 : 1);
    save(); refresh();
  }
  window.addAnalysisYear = addAnalysisYear;
  function yearMenuHtml() {
    const cur = state.config.year || new Date().getFullYear();
    let h = '<div class="year-bar"><label class="lbl" style="margin:0">Año</label><select class="field" onchange="setAnalysisYear(this.value)">';
    availableYears().forEach((y) => { h += '<option value="' + y + '"' + (y === +cur ? ' selected' : '') + '>' + y + '</option>'; });
    h += '</select>';
    h += '<button type="button" class="btn btn-secondary" onclick="addAnalysisYear(-1)">Año -1</button>';
    h += '<button type="button" class="btn btn-secondary" onclick="addAnalysisYear(1)">Año +1</button>';
    h += '<button type="button" class="btn btn-primary" onclick="openPnLEntry(\'income\')">+ Ingreso</button>';
    h += '<button type="button" class="btn btn-secondary" onclick="openPnLEntry(\'expense\')">+ Gasto</button>';
    h += '</div>';
    return h;
  }
  function ymdForMonth(year, month) {
    const d = String(Math.min(28, new Date().getDate())).padStart(2, '0');
    return year + '-' + String(month).padStart(2, '0') + '-' + d;
  }
  function closePnLModal() {
    const el = $('pnl-modal');
    if (el) { el.classList.add('hidden'); el.innerHTML = ''; }
  }
  window.closePnLModal = closePnLModal;
  function openPnLEntry(kind, month, category, currentAmount) {
    const year = +(state.config.year || new Date().getFullYear());
    const m = month || (new Date().getMonth() + 1);
    const cats = state.config.expenseCategories || [];
    const isIncome = kind === 'income';
    const cur = Number(currentAmount);
    const prefill = Number.isFinite(cur) ? Math.abs(cur) : 0;
    let html = '<div class="modal" onclick="event.stopPropagation()">';
    html += '<h3>Editar monto · ' + E.MONTHS[m - 1] + ' ' + year + '</h3>';
    html += '<p class="sub">' + (isIncome ? 'Ventas brutas' : esc(category || 'Gasto')) + ' · escribe el monto (sin IVA). Se ajusta el P&L de ese mes.</p>';
    html += '<form class="form-grid" onsubmit="savePnLEntry(event)">';
    html += '<input type="hidden" id="pe-kind" value="' + esc(kind) + '"/>';
    html += '<input type="hidden" id="pe-month" value="' + m + '"/>';
    html += '<input type="hidden" id="pe-cat" value="' + esc(category || '') + '"/>';
    html += '<div class="span2"><label class="lbl">Monto del mes</label><input class="field" id="pe-amount" type="number" step="0.01" min="0" required value="' + prefill + '" autofocus/></div>';
    html += '<div class="span2"><label class="lbl">Nota (opcional)</label><input class="field" id="pe-concept" placeholder="Ajuste desde P&L" value="Ajuste P&L"/></div>';
    if (!isIncome && !category) {
      html += '<div class="span2"><label class="lbl">Categoría</label><select class="field" id="pe-cat-sel">' + opts(cats, cats[0]) + '</select></div>';
    }
    html += '<div class="span2 row-actions"><button class="btn btn-primary" type="submit">Guardar monto</button>';
    html += '<button class="btn btn-secondary" type="button" onclick="closePnLModal()">Cancelar</button>';
    html += '<button class="btn btn-danger" type="button" onclick="clearPnLLine(\'' + esc(kind) + '\',' + m + ',\'' + esc(category || '').replace(/'/g, '') + '\')">Quitar ajuste</button></div></form></div>';
    const box = $('pnl-modal');
    box.classList.remove('hidden');
    box.onclick = closePnLModal;
    box.innerHTML = html;
    setTimeout(() => { const inp = $('pe-amount'); if (inp) { inp.focus(); inp.select(); } }, 50);
  }
  window.openPnLEntry = openPnLEntry;

  function ledgerBaseForLine(kind, month, category) {
    const year = +(state.config.year || new Date().getFullYear());
    const ghost = {
      config: state.config,
      products: state.products || [],
      assets: state.assets || [],
      sales: state.sales || [],
      expenses: state.expenses || [],
      directEntries: [],
    };
    const p = E.buildPnL(ghost);
    const m = p.months[month - 1];
    if (!m) return 0;
    if (kind === 'income') return m.grossSales || 0;
    return (m.opexByCat && m.opexByCat[category]) || 0;
  }

  function stripDirectsForLine(kind, month, category) {
    const year = +(state.config.year || new Date().getFullYear());
    state.directEntries = (state.directEntries || []).filter((d) => {
      const dt = E.parseYMD(d.date);
      if (!dt || dt.y !== year || dt.m !== month) return true;
      if (kind === 'income') return d.kind !== 'income';
      return !(d.kind === 'expense' && (d.category || '') === (category || ''));
    });
  }

  function savePnLEntry(ev) {
    ev.preventDefault();
    const kind = $('pe-kind').value;
    const month = +$('pe-month').value;
    let category = ($('pe-cat') && $('pe-cat').value) || '';
    if (kind === 'expense' && !category && $('pe-cat-sel')) category = $('pe-cat-sel').value;
    const amount = +$('pe-amount').value;
    const concept = (($('pe-concept') && $('pe-concept').value.trim()) || 'Ajuste P&L');
    if (!Number.isFinite(amount) || amount < 0) { showToast('Monto inválido', true); return; }
    const year = +(state.config.year || new Date().getFullYear());
    stripDirectsForLine(kind, month, category);
    const base = ledgerBaseForLine(kind, month, category);
    const adjust = amount - base;
    if (Math.abs(adjust) >= 0.005) {
      const row = {
        id: uid('d'),
        kind,
        date: ymdForMonth(year, month),
        amount: adjust,
        concept,
      };
      if (kind === 'expense') row.category = category || 'Otros gastos';
      if (!Array.isArray(state.directEntries)) state.directEntries = [];
      state.directEntries.push(row);
    }
    save(); closePnLModal(); refresh();
    showToast('Monto actualizado');
  }
  window.savePnLEntry = savePnLEntry;

  function clearPnLLine(kind, month, category) {
    stripDirectsForLine(kind, month, category || '');
    save(); closePnLModal(); refresh();
    showToast('Ajuste quitado');
  }
  window.clearPnLLine = clearPnLLine;

  function deleteDirectEntry(id) {
    if (!confirm('Borrar esta captura directa?')) return;
    state.directEntries = (state.directEntries || []).filter((x) => x.id !== id);
    save(); refresh();
  }
  window.deleteDirectEntry = deleteDirectEntry;

  function renderPnL() {
    document.body.classList.add('tab-pnl');
    const p = E.buildPnL(state); const cols = p.months; const t = p.yearTotal;
    function cell(m, v, asCost, editKind, category) {
      const raw = Number(v) || 0;
      if (asCost) v = -Math.abs(raw);
      else v = raw;
      const empty = Math.abs(raw) < 1e-9;
      const txt = empty ? '-' : (asCost || v < 0 ? signed(v) : money(v));
      if (!editKind) return '<td class="num">' + txt + '</td>';
      const catArg = category ? ', \'' + String(category).replace(/'/g, '') + '\'' : ', \'\'';
      return '<td class="num pnl-edit" title="Toca para editar monto" onclick="openPnLEntry(\'' + editKind + '\', ' + m.month + catArg + ', ' + raw + ')">' + txt + '</td>';
    }
    function row(label, getter, strong, asCost, editKind, category) {
      let r = '<tr><td' + (strong ? ' style="font-weight:800"' : '') + '>' + esc(label) + '</td>';
      cols.forEach((m) => { r += cell(m, getter(m), asCost, editKind, category); });
      let tv = getter(t); if (asCost) tv = -Math.abs(tv || 0);
      r += '<td class="num" style="font-weight:700">' + (asCost || tv < 0 ? signed(tv) : money(tv)) + '</td></tr>';
      return r;
    }
    function pctRow(label, getter) {
      let r = '<tr><td class="muted">' + esc(label) + '</td>';
      cols.forEach((m) => { r += '<td class="num muted">' + pct(getter(m)) + '</td>'; });
      r += '<td class="num muted">' + pct(getter(t)) + '</td></tr>';
      return r;
    }
    let html = '<h2 class="title">Estado de Resultados</h2>';
    html += yearMenuHtml();
    html += '<p class="sub">Año ' + p.year + ' · toca una celda para cambiar el monto del mes</p>';
    html += '<div class="pnl-wrap"><table class="pnl data"><thead><tr><th>Concepto</th>';
    cols.forEach((m) => { html += '<th class="num">' + m.label + '</th>'; });
    html += '<th class="num">Total</th></tr></thead><tbody>';
    html += '<tr><td colspan="14" style="font-weight:800;color:var(--rx-accent)">INGRESOS</td></tr>';
    html += row('Ventas brutas', (m) => m.grossSales, false, false, 'income');
    html += row('(-) Descuentos', (m) => m.discounts, false, true);
    html += row('VENTAS NETAS', (m) => m.netSales, true);
    html += row('(-) Costo de ventas', (m) => m.cogs, false, true);
    html += row('UTILIDAD BRUTA', (m) => m.grossProfit, true);
    html += pctRow('Margen bruto %', (m) => m.grossMargin);
    html += '<tr><td colspan="14" style="font-weight:800;color:var(--rx-accent)">GASTOS DE VENTA</td></tr>';
    html += row('(-) Comisiones', (m) => m.commissions, false, true);
    html += row('(-) Envíos', (m) => m.shipping, false, true);
    html += row('Total gastos de venta', (m) => m.sellingExpenses, true, true);
    html += '<tr><td colspan="14" style="font-weight:800;color:var(--rx-accent)">GASTOS DE OPERACION</td></tr>';
    p.categories.forEach((cat) => { html += row(cat, (m) => m.opexByCat[cat] || 0, false, true, 'expense', cat); });
    html += row('Total operación', (m) => m.opexTotal, true, true);
    html += row('EBITDA', (m) => m.ebitda, true);
    html += row('(-) Depreciación', (m) => m.depreciation, false, true);
    html += row('UTILIDAD OPERATIVA', (m) => m.operatingProfit, true);
    html += row('(-) Impuestos', (m) => m.tax, false, true);
    html += row('UTILIDAD NETA', (m) => m.netProfit, true);
    html += pctRow('Margen neto %', (m) => m.netMargin);
    html += '<tr><td colspan="14" style="font-weight:800;color:var(--rx-accent)">INDICADORES</td></tr>';
    html += row('Unidades', (m) => m.units);
    html += row('Horas impresión', (m) => m.printHours);
    html += '</tbody></table></div>';
    const year = p.year;
    const directs = (state.directEntries || []).filter((d) => {
      const dt = E.parseYMD(d.date); return dt && dt.y === year;
    }).sort((a, b) => String(b.date).localeCompare(String(a.date)));
    html += '<div class="card" style="margin-top:12px"><div class="l" style="margin-bottom:8px">Ajustes del año ' + year + '</div>';
    if (!directs.length) html += '<p class="sub">Toca Ventas brutas o una categoría de gasto y cambia el monto.</p>';
    else {
      html += '<div class="table-wrap"><table class="data" style="min-width:480px"><thead><tr><th>Fecha</th><th>Tipo</th><th>Concepto</th><th class="num">Ajuste</th><th></th></tr></thead><tbody>';
      directs.forEach((d) => {
        html += '<tr><td>' + esc(d.date) + '</td><td>' + (d.kind === 'income' ? 'Ingreso' : esc(d.category || 'Gasto')) +
          '</td><td>' + esc(d.concept) + '</td><td class="num">' + money2(d.amount) +
          '</td><td><button class="btn btn-danger" type="button" onclick="deleteDirectEntry(\'' + esc(d.id) + '\')">Borrar</button></td></tr>';
      });
      html += '</tbody></table></div>';
    }
    html += '</div>';
    $('view-pnl').innerHTML = html;
  }

  function opts(list, val) {
    return (list || []).map((x) => {
      // Productos: value = SKU (nunca el nombre). Canales/materiales: value = name.
      const v = typeof x === 'string' ? x : (x.sku || x.name);
      const lab = typeof x === 'string' ? x : (x.sku && x.name ? x.sku + ' · ' + x.name : (x.name || x.sku));
      return '<option value="' + esc(v) + '"' + (String(v) === String(val || '') ? ' selected' : '') + '>' + esc(lab) + '</option>';
    }).join('');
  }

  /** Lista de ventas: solo nombre visible; value = sku interno. */
  function productOpts(val) {
    return (state.products || []).map((p) => {
      const lab = p.name || p.sku;
      return '<option value="' + esc(p.sku) + '"' + (String(p.sku) === String(val || '') ? ' selected' : '') + '>' + esc(lab) + '</option>';
    }).join('');
  }

  /** Corrige ventas que guardaron el nombre del producto en vez del SKU (bug del selector). */
  function repairSaleSkus() {
    let fixed = 0;
    (state.sales || []).forEach((s) => {
      if (!s || !s.sku) return;
      const bySku = (state.products || []).find((p) => p.sku === s.sku);
      if (bySku) return;
      const byName = (state.products || []).find((p) => p.name === s.sku);
      if (byName) {
        s.sku = byName.sku;
        fixed += 1;
      }
    });
    if (fixed) {
      save();
      showToast('Se corrigieron ' + fixed + ' venta(s): SKU enlazado al catálogo');
    }
    return fixed;
  }

  function renderSales() {
    const cfg = state.config; const e = edit.sales;
    let html = '<h2 class="title">Ventas</h2>' + workingPeriodMenuHtml('sales');
    html += '<p class="sub">Vista: ' + esc(viewPeriodLabel()) + ' · PDF de esta tabla · sin IVA</p><div class="card">';
    html += '<form class="form-grid" onsubmit="saveSale(event)">';
    html += '<input type="hidden" id="sale-id" value="' + esc((e && e.id) || '') + '"/>';
    html += '<div><label class="lbl">Fecha</label><input class="field" id="sale-date" type="date" required value="' + esc((e && e.date) || defaultWorkingDate()) + '"/></div>';
    html += '<div><label class="lbl">Canal</label><select class="field" id="sale-channel" required>' + opts(cfg.channels, e && e.channel) + '</select></div>';
    html += '<div><label class="lbl">Producto</label><select class="field" id="sale-sku" required>' + productOpts(e && e.sku) + '</select></div>';
    html += '<div><label class="lbl">Cantidad</label><input class="field" id="sale-qty" type="number" step="1" min="0" required value="' + esc((e && e.qty) || '') + '"/></div>';
    html += '<div><label class="lbl">Precio unit. sin IVA</label><input class="field" id="sale-price" type="number" step="0.01" required value="' + esc((e && e.unitPrice) || '') + '"/></div>';
    html += '<div><label class="lbl">Descuento</label><input class="field" id="sale-disc" type="number" step="0.01" value="' + esc((e && e.discount) || 0) + '"/></div>';
    html += '<div class="span2"><label class="lbl">Envío pagado por ti</label><input class="field" id="sale-ship" type="number" step="0.01" value="' + esc((e && e.shipping) || 0) + '"/></div>';
    html += '<div class="span2 row-actions"><button class="btn btn-primary" type="submit">' + (e ? 'Actualizar' : 'Agregar venta') + '</button>';
    if (e) html += '<button class="btn btn-secondary" type="button" onclick="cancelEdit(\'sales\')">Cancelar</button>';
    html += '</div></form></div>';
    const rows = state.sales.filter(inWorkingView).sort((a, b) => String(b.date).localeCompare(String(a.date)));
    html += '<div class="table-wrap"><table class="data"><thead><tr><th>Fecha</th><th>Canal</th><th>Producto</th><th class="num">Cant</th><th class="num">Netas</th><th class="num">COGS</th><th></th></tr></thead><tbody>';
    if (!rows.length) html += '<tr><td colspan="7" class="muted">Sin ventas en esta vista</td></tr>';
    rows.forEach((s) => {
      const x = E.enrichSale(cfg, state.products, s);
      html += '<tr><td>' + esc(s.date) + '</td><td>' + esc(s.channel) + '</td><td>' + esc(x.productName || s.sku) + (x.skuOk ? '' : ' <span class="neg">!</span>') +
        '</td><td class="num">' + x.qty + '</td><td class="num">' + money2(x.net) + '</td><td class="num">' + money2(x.cogs) +
        '</td><td><button class="btn btn-ghost" onclick="editSale(\'' + esc(s.id) + '\')">Editar</button> <button class="btn btn-danger" onclick="delSale(\'' + esc(s.id) + '\')">Borrar</button></td></tr>';
    });
    html += '</tbody></table></div>';
    $('view-sales').innerHTML = html;
  }
  function saveSale(ev) {
    ev.preventDefault();
    const id = $('sale-id').value || uid('v');
    const row = { id, date: $('sale-date').value, channel: $('sale-channel').value, sku: $('sale-sku').value, qty: +$('sale-qty').value, unitPrice: +$('sale-price').value, discount: +$('sale-disc').value || 0, shipping: +$('sale-ship').value || 0 };
    state.sales = state.sales.filter((x) => x.id !== id); state.sales.push(row); edit.sales = null; save(); refresh(); showToast('Venta guardada');
  }
  window.saveSale = saveSale;
  window.editSale = (id) => { edit.sales = state.sales.find((x) => x.id === id) || null; refresh(); };
  window.delSale = (id) => { if (!confirm('Borrar venta?')) return; state.sales = state.sales.filter((x) => x.id !== id); save(); refresh(); };

  function renderExpenses() {
    const cfg = state.config; const e = edit.expenses;
    let html = '<h2 class="title">Gastos de operación</h2>' + workingPeriodMenuHtml('expenses');
    html += '<p class="sub">Vista: ' + esc(viewPeriodLabel()) + ' · PDF de esta tabla · no capturar material/comisiones aquí</p><div class="card">';
    html += '<form class="form-grid" onsubmit="saveExpense(event)">';
    html += '<input type="hidden" id="exp-id" value="' + esc((e && e.id) || '') + '"/>';
    html += '<div><label class="lbl">Fecha</label><input class="field" id="exp-date" type="date" required value="' + esc((e && e.date) || defaultWorkingDate()) + '"/></div>';
    html += '<div><label class="lbl">Categoría</label><select class="field" id="exp-cat" required>' + opts(cfg.expenseCategories, e && e.category) + '</select></div>';
    html += '<div class="span2"><label class="lbl">Concepto</label><input class="field" id="exp-concept" required value="' + esc((e && e.concept) || '') + '"/></div>';
    html += '<div><label class="lbl">Monto sin IVA</label><input class="field" id="exp-amount" type="number" step="0.01" required value="' + esc((e && e.amount) || '') + '"/></div>';
    html += '<div><label class="lbl">Notas</label><input class="field" id="exp-notes" value="' + esc((e && e.notes) || '') + '"/></div>';
    html += '<div class="span2 row-actions"><button class="btn btn-primary" type="submit">' + (e ? 'Actualizar' : 'Agregar gasto') + '</button>';
    if (e) html += '<button class="btn btn-secondary" type="button" onclick="cancelEdit(\'expenses\')">Cancelar</button>';
    html += '</div></form></div>';
    const rows = state.expenses.filter(inWorkingView).sort((a, b) => String(b.date).localeCompare(String(a.date)));
    html += '<div class="table-wrap"><table class="data"><thead><tr><th>Fecha</th><th>Categoría</th><th>Concepto</th><th class="num">Monto</th><th></th></tr></thead><tbody>';
    if (!rows.length) html += '<tr><td colspan="5" class="muted">Sin gastos en esta vista</td></tr>';
    rows.forEach((x) => {
      html += '<tr><td>' + esc(x.date) + '</td><td>' + esc(x.category) + '</td><td>' + esc(x.concept) + '</td><td class="num">' + money2(x.amount) +
        '</td><td><button class="btn btn-ghost" onclick="editExpense(\'' + esc(x.id) + '\')">Editar</button> <button class="btn btn-danger" onclick="delExpense(\'' + esc(x.id) + '\')">Borrar</button></td></tr>';
    });
    html += '</tbody></table></div>';
    $('view-expenses').innerHTML = html;
  }
  function saveExpense(ev) {
    ev.preventDefault();
    const id = $('exp-id').value || uid('g');
    const row = { id, date: $('exp-date').value, category: $('exp-cat').value, concept: $('exp-concept').value.trim(), amount: +$('exp-amount').value, notes: $('exp-notes').value.trim() };
    state.expenses = state.expenses.filter((x) => x.id !== id); state.expenses.push(row); edit.expenses = null; save(); refresh(); showToast('Gasto guardado');
  }
  window.saveExpense = saveExpense;
  window.editExpense = (id) => { edit.expenses = state.expenses.find((x) => x.id === id) || null; refresh(); };
  window.delExpense = (id) => { if (!confirm('Borrar gasto?')) return; state.expenses = state.expenses.filter((x) => x.id !== id); save(); refresh(); };

  function normalizeExtra(ex) {
    if (!ex) return { name: '', listPrice: 0, materialCost: 0 };
    if (ex.sku) {
      const child = E.productBySku(state.products, ex.sku);
      if (child) {
        const x = E.productUnitCost(state.config, Object.assign({}, child, { extras: [] }), []);
        return { name: child.name || '', listPrice: +child.listPrice || 0, materialCost: x.material };
      }
    }
    return {
      name: ex.name || '',
      listPrice: +(ex.listPrice != null ? ex.listPrice : 0) || 0,
      materialCost: +(ex.materialCost != null ? ex.materialCost : ex.cost) || 0,
    };
  }
  function extrasRowsHtml(list) {
    const rows = (list && list.length) ? list.map(normalizeExtra) : [{ name: '', listPrice: 0, materialCost: 0 }];
    return rows.map((ex, i) => {
      return '<div class="form-grid extra-row" data-ex="' + i + '" style="margin-bottom:8px">' +
        '<div class="span2"><label class="lbl">Nombre del componente</label><input class="field ex-name" placeholder="ej. PCB / tarjeta" value="' + esc(ex.name || '') + '"/></div>' +
        '<div><label class="lbl">Precio lista sin IVA</label><input class="field ex-list" type="number" step="0.01" value="' + esc(ex.listPrice || 0) + '"/></div>' +
        '<div><label class="lbl">Precio material</label><input class="field ex-mat" type="number" step="0.01" value="' + esc(ex.materialCost || 0) + '"/></div>' +
        '<div class="span2 row-actions" style="margin-top:0"><button type="button" class="btn btn-danger" onclick="removeExtraRow(this)">Borrar componente</button></div>' +
        '</div>';
    }).join('');
  }
  function collectExtras() {
    return Array.from(document.querySelectorAll('#extras-box .extra-row')).map((row) => {
      const nameEl = row.querySelector('input.ex-name');
      const listEl = row.querySelector('input.ex-list');
      const matEl = row.querySelector('input.ex-mat');
      const name = nameEl ? String(nameEl.value || '').trim() : '';
      const listPrice = listEl ? (Number(listEl.value) || 0) : 0;
      const materialCost = matEl ? (Number(matEl.value) || 0) : 0;
      if (!name && !listPrice && !materialCost) return null;
      return { name: name || 'Componente', listPrice, materialCost };
    }).filter(Boolean);
  }
  function addExtraRow() {
    const box = $('extras-box');
    if (!box) return;
    const wrap = document.createElement('div');
    wrap.innerHTML = extrasRowsHtml([{ name: '', listPrice: 0, materialCost: 0 }]);
    box.insertBefore(wrap.firstChild, $('extras-add'));
  }
  window.addExtraRow = addExtraRow;
  function removeExtraRow(btn) {
    const row = btn && btn.closest ? btn.closest('.extra-row') : null;
    if (!row) return;
    const box = $('extras-box');
    row.remove();
    if (box && !box.querySelector('.extra-row')) {
      const wrap = document.createElement('div');
      wrap.innerHTML = extrasRowsHtml([{ name: '', listPrice: 0, materialCost: 0 }]);
      box.insertBefore(wrap.firstChild, $('extras-add'));
    }
  }
  window.removeExtraRow = removeExtraRow;
  function setProductKind(kind) {
    const k = kind === 'part' ? 'part' : 'print';
    const printBox = $('fields-print');
    const partBox = $('fields-part');
    const extrasBox = $('extras-box');
    if (printBox) printBox.classList.toggle('hidden', k !== 'print');
    if (partBox) partBox.classList.toggle('hidden', k !== 'part');
    if (extrasBox) extrasBox.classList.toggle('hidden', k !== 'print');
    document.querySelectorAll('input[name="p-kind"]').forEach((r) => { r.checked = r.value === k; });
  }
  window.setProductKind = setProductKind;
  function renderProducts() {
    const cfg = state.config; const e = edit.products;
    const kind = e && e.kind === 'part' ? 'part' : 'print';
    let html = '<h2 class="title">Productos</h2><p class="sub">Elige tipo: impresión 3D (calculadora) u otra cosa (PCB, tarjeta… solo lista vs material).</p><div class="card">';
    html += '<form class="form-grid" onsubmit="saveProduct(event)">';
    if (e) html += '<input type="hidden" id="p-sku" value="' + esc(e.sku) + '"/>';
    html += '<div class="span2"><label class="lbl">Tipo de producto</label><div class="row-actions" style="margin:0">';
    html += '<label class="btn btn-secondary" style="cursor:pointer"><input type="radio" name="p-kind" value="print"' + (kind === 'print' ? ' checked' : '') + ' onchange="setProductKind(\'print\')"/> Impresión 3D</label>';
    html += '<label class="btn btn-secondary" style="cursor:pointer"><input type="radio" name="p-kind" value="part"' + (kind === 'part' ? ' checked' : '') + ' onchange="setProductKind(\'part\')"/> Pieza / PCB</label>';
    html += '</div></div>';
    html += '<div class="span2"><label class="lbl">Nombre del producto</label><input class="field" id="p-name" value="' + esc((e && e.name) || '') + '" placeholder="Ej. PCB o Rookie Pop"/></div>';
    html += '<div id="fields-print" class="span2' + (kind === 'part' ? ' hidden' : '') + '"><div class="form-grid">';
    html += '<div><label class="lbl">Material</label><select class="field" id="p-mat">' + opts(cfg.materials, e && e.material) + '</select></div>';
    html += '<div><label class="lbl">Peso (g)</label><input class="field" id="p-w" type="number" step="0.1" value="' + esc((e && e.weightG) || 0) + '"/></div>';
    html += '<div><label class="lbl">Horas impresión</label><input class="field" id="p-h" type="number" step="0.1" value="' + esc((e && e.printHours) || 0) + '"/></div>';
    html += '<div><label class="lbl">Mano obra (min)</label><input class="field" id="p-lab" type="number" step="1" value="' + esc((e && e.laborMin) || 0) + '"/></div>';
    html += '<div><label class="lbl">Empaque</label><input class="field" id="p-pack" type="number" step="0.01" value="' + esc((e && e.packaging) || 0) + '"/></div>';
    html += '<div><label class="lbl">Precio lista sin IVA</label><input class="field" id="p-price" type="number" step="0.01" value="' + esc((e && e.listPrice) || 0) + '"/></div>';
    html += '</div></div>';
    html += '<div id="fields-part" class="span2' + (kind === 'print' ? ' hidden' : '') + '"><div class="form-grid">';
    html += '<div><label class="lbl">Precio lista sin IVA</label><input class="field" id="p-part-price" type="number" step="0.01" value="' + esc((e && e.listPrice) || 0) + '"/></div>';
    html += '<div><label class="lbl">Precio material</label><input class="field" id="p-part-mat" type="number" step="0.01" value="' + esc((e && (e.materialCost != null ? e.materialCost : 0)) || 0) + '"/></div>';
    html += '<div class="span2 muted" style="font-size:11px">Sin peso, horas ni PLA: utilidad = precio lista − precio material. Se ve sola en la tabla.</div>';
    html += '</div></div>';
    html += '<div class="span2' + (kind === 'part' ? ' hidden' : '') + '" id="extras-box"><div class="l" style="margin-bottom:6px">Ligar componentes (opcional)</div>';
    html += '<p class="sub">Solo si quieres sumar una PCB u otra pieza a esta impresión. Si solo quieres la PCB, crea un producto tipo «Pieza / PCB».</p>';
    html += extrasRowsHtml(e && e.extras);
    html += '<button type="button" class="btn btn-secondary" id="extras-add" onclick="addExtraRow()">Añadir componente</button></div>';
    html += '<div class="span2 row-actions"><button class="btn btn-primary" type="submit">' + (e ? 'Actualizar' : 'Agregar producto') + '</button>';
    if (e) html += '<button class="btn btn-secondary" type="button" onclick="cancelEdit(\'products\')">Cancelar</button>';
    html += '</div></form></div>';
    html += '<div class="table-wrap"><table class="data products-table"><thead><tr><th>Producto</th><th>Tipo</th><th class="num">Mat. $</th><th class="num">Empaque</th><th class="num">Extras</th><th class="num">Costo</th><th class="num">Precio</th><th class="num">Utilidad</th><th class="num">Margen</th><th></th></tr></thead><tbody>';
    state.products.forEach((p) => {
      const x = E.enrichProduct(cfg, p, state.products);
      const isPart = E.productKind(p) === 'part';
      html += '<tr><td>' + esc(p.name || p.sku) + '</td><td>' + (isPart ? 'Pieza/PCB' : esc(p.material || 'impresión')) +
        '</td><td class="num">' + money2(x.material) +
        '</td><td class="num">' + (isPart ? '—' : money2(x.packaging)) +
        '</td><td class="num">' + (isPart ? '—' : money2(x.extras)) +
        '</td><td class="num">' + money2(x.unitCost) +
        '</td><td class="num">' + money2(p.listPrice) +
        '</td><td class="num">' + money2(x.profit) +
        '</td><td class="num">' + pct(x.margin) +
        '</td><td><button class="btn btn-ghost" onclick="editProduct(\'' + esc(p.sku) + '\')">Editar</button> <button class="btn btn-danger" onclick="delProduct(\'' + esc(p.sku) + '\')">Borrar</button></td></tr>';
      if (!isPart) {
        (p.extras || []).map(normalizeExtra).forEach((ex) => {
          if (!ex.name && !ex.listPrice && !ex.materialCost) return;
          const cProfit = (+ex.listPrice || 0) - (+ex.materialCost || 0);
          const cMargin = ex.listPrice ? cProfit / ex.listPrice : 0;
          html += '<tr class="extra-line"><td class="muted">↳ ligado: ' + esc(ex.name || 'Componente') + '</td><td class="muted">comp.</td>' +
            '<td class="num">' + money2(ex.materialCost) +
            '</td><td class="num muted">—</td><td class="num muted">—</td><td class="num">' + money2(ex.materialCost) +
            '</td><td class="num">' + money2(ex.listPrice) +
            '</td><td class="num">' + money2(cProfit) +
            '</td><td class="num">' + pct(cMargin) +
            '</td><td></td></tr>';
        });
      }
    });
    if (!state.products.length) html += '<tr><td colspan="10" class="muted">Sin productos</td></tr>';
    html += '</tbody></table></div>';
    $('view-products').innerHTML = html;
  }
  function saveProduct(ev) {
    ev.preventDefault();
    const name = $('p-name').value.trim();
    if (!name) {
      showToast('Escribe el nombre del producto', true);
      const el = $('p-name');
      if (el) { el.focus(); el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
      return;
    }
    const kindEl = document.querySelector('input[name="p-kind"]:checked');
    const kind = kindEl && kindEl.value === 'part' ? 'part' : 'print';
    const skuEl = $('p-sku');
    let sku = skuEl ? skuEl.value.trim() : '';
    const editing = !!sku;
    if (!editing) sku = uid('p');
    const dup = (state.products || []).find((x) => x.name === name && x.sku !== sku);
    if (dup) { showToast('Ya existe un producto con ese nombre', true); return; }
    const prev = (state.products || []).find((x) => x.sku === sku);
    let row;
    if (kind === 'part') {
      row = {
        sku, name, kind: 'part', category: (prev && prev.category) || '',
        material: '', weightG: 0, printHours: 0, laborMin: 0, packaging: 0,
        listPrice: +(($('p-part-price') && $('p-part-price').value) || 0),
        materialCost: +(($('p-part-mat') && $('p-part-mat').value) || 0),
        extras: [],
      };
    } else {
      row = {
        sku, name, kind: 'print', category: (prev && prev.category) || '',
        material: $('p-mat') ? $('p-mat').value : '',
        weightG: $('p-w') ? +$('p-w').value || 0 : 0,
        printHours: $('p-h') ? +$('p-h').value || 0 : 0,
        laborMin: $('p-lab') ? +$('p-lab').value || 0 : 0,
        packaging: $('p-pack') ? +$('p-pack').value || 0 : 0,
        listPrice: $('p-price') ? +$('p-price').value || 0 : 0,
        materialCost: 0,
        extras: collectExtras(),
      };
    }
    state.products = state.products.filter((x) => x.sku !== sku); state.products.push(row);
    edit.products = null; save(); refresh();
    showToast(kind === 'part' ? 'Pieza/PCB guardada' : (row.extras.length ? ('Impresión guardada · ' + row.extras.length + ' ligado(s)') : 'Impresión guardada'));
  }
  window.saveProduct = saveProduct;
  window.editProduct = (sku) => { edit.products = state.products.find((x) => x.sku === sku) || null; refresh(); };
  window.delProduct = (sku) => { if (!confirm('Borrar producto?')) return; state.products = state.products.filter((x) => x.sku !== sku); save(); refresh(); };

  function renderAssets() {
    const e = edit.assets;
    let html = '<h2 class="title">Activos</h2><p class="sub">Depreciación lineal mes a mes</p><div class="card">';
    html += '<form class="form-grid" onsubmit="saveAsset(event)">';
    html += '<input type="hidden" id="a-id" value="' + esc((e && e.id) || '') + '"/>';
    html += '<div><label class="lbl">Fecha compra</label><input class="field" id="a-date" type="date" required value="' + esc((e && e.date) || '') + '"/></div>';
    html += '<div><label class="lbl">Vida útil (meses)</label><input class="field" id="a-life" type="number" min="1" value="' + esc((e && e.lifeMonths) || 36) + '"/></div>';
    html += '<div class="span2"><label class="lbl">Concepto</label><input class="field" id="a-concept" required value="' + esc((e && e.concept) || '') + '"/></div>';
    html += '<div class="span2"><label class="lbl">Costo sin IVA</label><input class="field" id="a-cost" type="number" step="0.01" required value="' + esc((e && e.cost) || '') + '"/></div>';
    html += '<div class="span2 row-actions"><button class="btn btn-primary" type="submit">' + (e ? 'Actualizar' : 'Agregar activo') + '</button>';
    if (e) html += '<button class="btn btn-secondary" type="button" onclick="cancelEdit(\'assets\')">Cancelar</button>';
    html += '</div></form></div>';
    html += '<div class="table-wrap"><table class="data"><thead><tr><th>Fecha</th><th>Concepto</th><th class="num">Costo</th><th class="num">por mes</th><th></th></tr></thead><tbody>';
    state.assets.forEach((a) => {
      html += '<tr><td>' + esc(a.date) + '</td><td>' + esc(a.concept) + '</td><td class="num">' + money2(a.cost) + '</td><td class="num">' + money2(E.monthlyDepreciation(a)) +
        '</td><td><button class="btn btn-ghost" onclick="editAsset(\'' + esc(a.id) + '\')">Editar</button> <button class="btn btn-danger" onclick="delAsset(\'' + esc(a.id) + '\')">Borrar</button></td></tr>';
    });
    if (!state.assets.length) html += '<tr><td colspan="5" class="muted">Sin activos</td></tr>';
    html += '</tbody></table></div>';
    $('view-assets').innerHTML = html;
  }
  function saveAsset(ev) {
    ev.preventDefault();
    const id = $('a-id').value || uid('as');
    const row = { id, date: $('a-date').value, concept: $('a-concept').value.trim(), cost: +$('a-cost').value, lifeMonths: +$('a-life').value || 36 };
    state.assets = state.assets.filter((x) => x.id !== id); state.assets.push(row); edit.assets = null; save(); refresh(); showToast('Activo guardado');
  }
  window.saveAsset = saveAsset;
  window.editAsset = (id) => { edit.assets = state.assets.find((x) => x.id === id) || null; refresh(); };
  window.delAsset = (id) => { if (!confirm('Borrar activo?')) return; state.assets = state.assets.filter((x) => x.id !== id); save(); refresh(); };
  function cancelEdit(kind) { edit[kind] = null; refresh(); }
  window.cancelEdit = cancelEdit;

  function renderConfig() {
    const c = state.config;
    let html = '<h2 class="title">Configuración</h2><p class="sub">Supuestos del negocio (hoja Config del Excel)</p><div class="card">';
    html += '<form class="form-grid" onsubmit="saveConfig(event)">';
    html += '<div class="span2"><label class="lbl">Nombre del negocio</label><input class="field" id="c-name" value="' + esc(c.businessName || '') + '"/></div>';
    html += '<div><label class="lbl">Año de análisis</label><input class="field" id="c-year" type="number" value="' + esc(c.year || 2026) + '"/></div>';
    html += '<div><label class="lbl">Costo luz por kWh</label><input class="field" id="c-kwh" type="number" step="0.01" value="' + esc(c.electricityCostPerKwh || 0) + '"/></div>';
    html += '<div><label class="lbl">Watts impresora</label><input class="field" id="c-w" type="number" value="' + esc(c.printerWatts || 0) + '"/></div>';
    html += '<div><label class="lbl">Mano obra por hora</label><input class="field" id="c-lab" type="number" step="0.01" value="' + esc(c.laborCostPerHour || 0) + '"/></div>';
    html += '<div><label class="lbl">Merma (0-1)</label><input class="field" id="c-scrap" type="number" step="0.01" value="' + esc(c.scrapRate || 0) + '"/></div>';
    html += '<div><label class="lbl">Impresoras activas</label><input class="field" id="c-pr" type="number" value="' + esc(c.activePrinters || 0) + '"/></div>';
    html += '<div><label class="lbl">Horas por impresora al mes</label><input class="field" id="c-hpm" type="number" value="' + esc(c.hoursPerPrinterMonth || 0) + '"/></div>';
    html += '<div><label class="lbl">Tasa impuestos (0-1)</label><input class="field" id="c-tax" type="number" step="0.01" value="' + esc(c.taxRate || 0) + '"/></div>';
    html += '<div><label class="lbl">Base impuesto</label><select class="field" id="c-base"><option' + (c.taxBase === 'Utilidad antes de impuestos' ? ' selected' : '') + '>Utilidad antes de impuestos</option><option' + (c.taxBase === 'Ventas netas' ? ' selected' : '') + '>Ventas netas</option></select></div>';
    html += '<div class="span2 row-actions"><button class="btn btn-primary" type="submit">Guardar config</button></div></form></div>';
    html += '<div class="card"><div class="l" style="margin-bottom:8px">Canales (comisión %, cargo fijo)</div>';
    (c.channels || []).forEach((ch, i) => {
      html += '<div class="form-grid" style="margin-bottom:6px"><input class="field" value="' + esc(ch.name) + '" onchange="updChannel(' + i + ',\'name\',this.value)"/>' +
        '<input class="field" type="number" step="0.01" value="' + esc(ch.commissionPct) + '" onchange="updChannel(' + i + ',\'commissionPct\',this.value)"/>' +
        '<input class="field span2" type="number" step="0.01" value="' + esc(ch.fixedFee) + '" onchange="updChannel(' + i + ',\'fixedFee\',this.value)"/></div>';
    });
    html += '</div><div class="card"><div class="l" style="margin-bottom:8px">Materiales (por kg)</div>';
    (c.materials || []).forEach((m, i) => {
      html += '<div class="form-grid" style="margin-bottom:6px"><input class="field" value="' + esc(m.name) + '" onchange="updMaterial(' + i + ',\'name\',this.value)"/>' +
        '<input class="field" type="number" step="0.01" value="' + esc(m.costPerKg) + '" onchange="updMaterial(' + i + ',\'costPerKg\',this.value)"/></div>';
    });
    html += '</div><div class="card"><div class="l" style="margin-bottom:8px">Datos</div>';
    html += '<p class="sub">El PDF de ventas/gastos se descarga en cada módulo según el mes/día elegido. Aquí solo respaldo técnico JSON.</p><div class="row-actions">';
    html += '<button class="btn btn-secondary" type="button" onclick="exportBackup()">Respaldo JSON</button>';
    html += '<button class="btn btn-secondary" type="button" onclick="document.getElementById(\'import-file\').click()">Importar JSON</button>';
    html += '<button class="btn btn-secondary" type="button" onclick="reloadSeed()">Recargar seed Excel</button>';
    html += '<button class="btn btn-danger" type="button" onclick="resetAll()">Borrar todo</button>';
    html += '</div><p class="sub" style="margin-top:8px">Excel: Estado_de_Resultados_RookieMakers3D.xlsx · Carpeta aparte de Rookysis</p></div>';
    $('view-config').innerHTML = html;
  }
  function saveConfig(ev) {
    ev.preventDefault();
    const c = state.config;
    c.businessName = $('c-name').value.trim(); c.year = +$('c-year').value;
    c.electricityCostPerKwh = +$('c-kwh').value; c.printerWatts = +$('c-w').value;
    c.laborCostPerHour = +$('c-lab').value; c.scrapRate = +$('c-scrap').value;
    c.activePrinters = +$('c-pr').value; c.hoursPerPrinterMonth = +$('c-hpm').value;
    c.taxRate = +$('c-tax').value; c.taxBase = $('c-base').value;
    save(); refresh(); showToast('Config guardada');
  }
  window.saveConfig = saveConfig;
  window.updChannel = (i, k, v) => { state.config.channels[i][k] = k === 'name' ? v : +v; save(); };
  window.updMaterial = (i, k, v) => { state.config.materials[i][k] = k === 'name' ? v : +v; save(); };
  function exportBackup() {
    downloadJson(state, 'rookbooks-activo-' + (state.config.year || '') + '.json');
    showToast('Datos activos descargados');
  }
  window.exportBackup = exportBackup;
  async function exportFullHistory() {
    const Arch = window.RookBooksArchives;
    let archives = [];
    try { if (Arch) archives = await Arch.listMonths(); } catch (_) {}
    const payload = {
      app: 'RookBooks',
      exportedAt: new Date().toISOString(),
      note: 'Historial completo de uso (activo + archivos). No borra nada en la app.',
      active: state,
      archives,
      counts: {
        sales: (state.sales || []).length,
        expenses: (state.expenses || []).length,
        products: (state.products || []).length,
        assets: (state.assets || []).length,
        archives: archives.length,
      },
    };
    const stamp = new Date().toISOString().slice(0, 10);
    downloadJson(payload, 'rookbooks-historial-completo-' + stamp + '.json');
    showToast('Historial completo descargado');
  }
  window.exportFullHistory = exportFullHistory;
  async function importBackup(ev) {
    const f = ev.target.files && ev.target.files[0]; if (!f) return;
    try {
      let data = JSON.parse(await f.text());
      if (data && data.active && data.active.config) data = data.active;
      if (!data.config) throw new Error('JSON inválido');
      state = data;
      ensureWorkingPeriod();
      ['products','assets','expenses','sales','directEntries'].forEach((k) => { if (!Array.isArray(state[k])) state[k] = []; });
      (state.products || []).forEach((p) => { if (!Array.isArray(p.extras)) p.extras = []; });
      repairSaleSkus();
      save(); refresh(); showToast('Importado');
    } catch (e) { showToast(e.message, true); }
    ev.target.value = '';
  }
  window.importBackup = importBackup;
  async function reloadSeed() {
    if (!confirm('Reemplazar datos actuales con el seed del Excel?')) return;
    state = await (await fetch('seed-data.json?v=1')).json(); save(); refresh(); showToast('Seed recargado');
  }
  window.reloadSeed = reloadSeed;
  function resetAll() {
    if (!confirm('Esto borra TODO. Escribe BORRAR en el siguiente prompt.')) return;
    if (prompt('Escribe BORRAR para confirmar') !== 'BORRAR') return;
    localStorage.removeItem(STORE); state = defaultState(); save(); refresh(); showToast('Reiniciado');
  }

  function rowsForPeriod(year, month) {
    const match = (row) => {
      const d = E.parseYMD(row && row.date);
      return !!(d && d.y === year && d.m === month);
    };
    return {
      sales: (state.sales || []).filter(match),
      expenses: (state.expenses || []).filter(match),
      directEntries: (state.directEntries || []).filter(match),
    };
  }
  function buildMonthSummary(year, month, slice) {
    const cfg = state.config || {};
    const sales = (slice.sales || []).map((s) => E.enrichSale(cfg, state.products, s));
    const expenses = (slice.expenses || []).map((x) => E.enrichExpense(x));
    const netSales = sales.reduce((a, s) => a + s.net, 0);
    const cogs = sales.reduce((a, s) => a + s.cogs, 0);
    const opex = expenses.reduce((a, x) => a + E.num(x.amount), 0);
    const grossProfit = netSales - cogs;
    return {
      netSales, cogs, grossProfit, opex,
      saleCount: sales.length, expenseCount: expenses.length,
      units: sales.reduce((a, s) => a + s.qty, 0),
      label: E.MONTHS[month - 1] + ' ' + year,
    };
  }
  function downloadJson(obj, filename) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  function monthReportHtml(snapshot) {
    const p = snapshot.period;
    const s = snapshot.summary || {};
    const cfg = state.config || {};
    let html = '<div class="print-report"><h2>RookBooks · Cierre ' + esc(E.MONTHS[p.month - 1] + ' ' + p.year) + '</h2>';
    html += '<p class="sub">' + esc(cfg.businessName || '') + ' · cerrado ' + esc((snapshot.closedAt || '').slice(0, 19)) + ' · cifras sin IVA</p>';
    html += '<div class="grid-kpi">';
    html += kpiCard('Ventas netas', money(s.netSales), '');
    html += kpiCard('COGS', money(s.cogs), '');
    html += kpiCard('Utilidad bruta', money(s.grossProfit), '');
    html += kpiCard('Gastos op.', money(s.opex), '');
    html += '</div>';
    html += '<h3 style="margin:12px 0 6px;font-size:13px">Ventas (' + (snapshot.sales || []).length + ')</h3>';
    html += '<div class="table-wrap"><table class="data"><thead><tr><th>Fecha</th><th>Canal</th><th>Producto</th><th class="num">Cant</th><th class="num">Netas</th><th class="num">COGS</th></tr></thead><tbody>';
    (snapshot.sales || []).forEach((row) => {
      const x = E.enrichSale(cfg, state.products, row);
      html += '<tr><td>' + esc(row.date) + '</td><td>' + esc(row.channel) + '</td><td>' + esc(x.productName || row.sku) +
        '</td><td class="num">' + x.qty + '</td><td class="num">' + money2(x.net) + '</td><td class="num">' + money2(x.cogs) + '</td></tr>';
    });
    if (!(snapshot.sales || []).length) html += '<tr><td colspan="6" class="muted">Sin ventas</td></tr>';
    html += '</tbody></table></div>';
    html += '<h3 style="margin:12px 0 6px;font-size:13px">Gastos (' + (snapshot.expenses || []).length + ')</h3>';
    html += '<div class="table-wrap"><table class="data"><thead><tr><th>Fecha</th><th>Categoría</th><th>Concepto</th><th class="num">Monto</th></tr></thead><tbody>';
    (snapshot.expenses || []).forEach((row) => {
      html += '<tr><td>' + esc(row.date) + '</td><td>' + esc(row.category) + '</td><td>' + esc(row.concept) +
        '</td><td class="num">' + money2(row.amount) + '</td></tr>';
    });
    if (!(snapshot.expenses || []).length) html += '<tr><td colspan="4" class="muted">Sin gastos</td></tr>';
    html += '</tbody></table></div></div>';
    return html;
  }
  function printMonthSnapshot(snapshot) {
    const host = $('print-root');
    if (!host) return;
    host.innerHTML = monthReportHtml(snapshot);
    host.classList.remove('hidden');
    document.body.classList.add('printing');
    setTimeout(() => {
      window.print();
      setTimeout(() => {
        document.body.classList.remove('printing');
        host.classList.add('hidden');
        host.innerHTML = '';
      }, 300);
    }, 50);
  }
  async function closeWorkingMonth(kind) {
    const Arch = window.RookBooksArchives;
    if (!Arch) { showToast('Archivo no disponible', true); return; }
    const k = kind === 'expenses' ? 'expenses' : 'sales';
    const apartado = k === 'expenses' ? 'Gastos' : 'Ventas';
    const wp = workingPeriod();
    const label = workingMonthLabel();
    const slice = rowsForPeriod(wp.y, wp.m);
    const rows = k === 'expenses' ? slice.expenses : slice.sales;
    if (!rows.length) {
      showToast('No hay ' + apartado.toLowerCase() + ' en ' + label + ' para archivar', true);
      return;
    }
    const existing = await Arch.getSection(wp.y, wp.m, k);
    if (existing) {
      showToast(apartado + ' de ' + label + ' ya está en Archivo (no se duplica)', true);
      return;
    }
    if (!confirm('Cerrar ' + apartado + ' · ' + label + '?\n\nSe guarda solo este apartado, se descarga JSON y se abre PDF.\nLas filas salen de la tabla activa; no se borran del histórico.')) return;
    try {
      const summary = buildMonthSummary(wp.y, wp.m, {
        sales: k === 'sales' ? rows : [],
        expenses: k === 'expenses' ? rows : [],
        directEntries: [],
      });
      const snapshot = {
        kind: k,
        period: { year: wp.y, month: wp.m },
        closedAt: new Date().toISOString(),
        businessName: (state.config && state.config.businessName) || '',
        sales: k === 'sales' ? rows : [],
        expenses: k === 'expenses' ? rows : [],
        directEntries: [],
        summary,
      };
      await Arch.putMonth(snapshot);
      downloadJson(snapshot, 'rookbooks-' + Arch.sectionKey(wp.y, wp.m, k) + '.json');
      printMonthSnapshot(snapshot);
      const drop = (row) => {
        const d = E.parseYMD(row && row.date);
        return !(d && d.y === wp.y && d.m === wp.m);
      };
      if (k === 'sales') state.sales = (state.sales || []).filter(drop);
      else state.expenses = (state.expenses || []).filter(drop);
      save();
      refresh();
      showToast(apartado + ' · ' + label + ' archivado');
    } catch (err) {
      showToast((err && err.message) || 'Error al cerrar mes', true);
    }
  }
  window.closeWorkingMonth = closeWorkingMonth;

  let archiveViewKey = null;
  function kindLabel(kind) {
    if (kind === 'expenses') return 'Gastos';
    if (kind === 'sales') return 'Ventas';
    return kind || '—';
  }
  async function renderArchive() {
    const Arch = window.RookBooksArchives;
    let html = '<h2 class="title">Archivo</h2><p class="sub">Consultas antiguas · la descarga de todo el tiempo está en Config</p>';
    if (!Arch) {
      html += '<div class="card muted">IndexedDB no disponible en este navegador.</div>';
      $('view-archive').innerHTML = html;
      return;
    }
    let rows = [];
    try { rows = await Arch.listMonths(); } catch (e) {
      html += '<div class="card muted">No se pudo leer el archivo.</div>';
      $('view-archive').innerHTML = html;
      return;
    }
    html += '<div class="card"><div class="l" style="margin-bottom:8px">Cierres guardados</div>';
    if (!rows.length) html += '<p class="muted">Sin archivos aparte. Las ventas/gastos vivos se filtran por mes y día; descarga total en Config.</p>';
    else {
      html += '<div class="table-wrap"><table class="data"><thead><tr><th>Mes</th><th>Apartado</th><th>Cerrado</th><th class="num">Filas</th><th class="num">Netas / Monto</th><th></th></tr></thead><tbody>';
      rows.forEach((r) => {
        const s = r.summary || {};
        const lab = E.MONTHS[(r.period.month) - 1] + ' ' + r.period.year;
        const n = r.kind === 'expenses' ? (r.expenses || []).length : (r.sales || []).length;
        const amt = r.kind === 'expenses' ? money(s.opex) : money(s.netSales);
        html += '<tr><td>' + esc(lab) + '</td><td>' + esc(kindLabel(r.kind)) + '</td><td>' + esc((r.closedAt || '').slice(0, 10)) +
          '</td><td class="num">' + n +
          '</td><td class="num">' + amt +
          '</td><td><button class="btn btn-ghost" onclick="openArchiveMonth(\'' + esc(r.key) + '\')">Ver</button></td></tr>';
      });
      html += '</tbody></table></div>';
    }
    html += '</div>';
    if (archiveViewKey) {
      const snap = rows.find((r) => r.key === archiveViewKey);
      if (snap) {
        html += '<div class="card row-actions" style="margin-bottom:10px">';
        html += '<button class="btn btn-ghost" type="button" onclick="closeArchiveView()">Cerrar vista</button>';
        html += '</div>';
        html += monthReportHtml(snap);
      }
    }
    $('view-archive').innerHTML = html;
  }
  window.renderArchive = renderArchive;
  window.openArchiveMonth = (key) => { archiveViewKey = key; renderArchive(); };
  window.closeArchiveView = () => { archiveViewKey = null; renderArchive(); };
  window.printArchiveMonth = async (key) => {
    const Arch = window.RookBooksArchives;
    const rows = await Arch.listMonths();
    const snap = rows.find((r) => r.key === key);
    if (snap) printMonthSnapshot(snap);
  };
  window.downloadArchiveMonth = async (key) => {
    const Arch = window.RookBooksArchives;
    const rows = await Arch.listMonths();
    const snap = rows.find((r) => r.key === key);
    if (snap) downloadJson(snap, 'rookbooks-' + key + '.json');
  };

  window.resetAll = resetAll;
  if ('serviceWorker' in navigator && !window.RookBooksErp) { navigator.serviceWorker.register('sw.js').catch(() => {}); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

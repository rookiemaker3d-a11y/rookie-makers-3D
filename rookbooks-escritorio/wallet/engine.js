/**
 * RookBooks — motor de cálculo (espejo del Excel Estado de Resultados).
 * Todas las cifras son SIN IVA.
 */
(function (global) {
  const MONTHS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

  function num(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }

  function parseYMD(s) {
    if (!s) return null;
    const m = String(s).slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return null;
    return { y: +m[1], m: +m[2], d: +m[3], iso: m[0] };
  }

  function materialCost(cfg, materialName) {
    const row = (cfg.materials || []).find((x) => x.name === materialName);
    return row ? num(row.costPerKg) : 0;
  }

  function channelFees(cfg, channelName) {
    const row = (cfg.channels || []).find((x) => x.name === channelName);
    return row
      ? { commissionPct: num(row.commissionPct), fixedFee: num(row.fixedFee) }
      : { commissionPct: 0, fixedFee: 0 };
  }

  /**
   * Extras / componentes (PCB, etc.): formato distinto al catálogo de impresión.
   * Shape: { name, listPrice, materialCost } → al padre solo suma materialCost.
   * Legado: { sku } (producto catálogo) | { name, cost }.
   */
  function extrasLinkedCost(cfg, p, products) {
    let total = 0;
    const list = products || [];
    (p.extras || []).forEach((ex) => {
      if (!ex) return;
      if (ex.materialCost != null || (ex.name && ex.listPrice != null && !ex.sku)) {
        total += num(ex.materialCost != null ? ex.materialCost : ex.cost);
        return;
      }
      if (ex.sku) {
        if (ex.sku === p.sku) return;
        const child = productBySku(list, ex.sku);
        if (!child) return;
        const base = Object.assign({}, child, { extras: [] });
        total += productUnitCost(cfg, base, []).material;
        return;
      }
      total += num(ex.cost);
    });
    return total;
  }

  function productKind(p) {
    return (p && p.kind === 'part') ? 'part' : 'print';
  }

  function productUnitCost(cfg, p, products) {
    // Pieza / PCB: solo precio material vs precio lista (sin calculadora de impresora).
    if (productKind(p) === 'part') {
      const material = num(p.materialCost != null ? p.materialCost : p.cost);
      const energy = 0, labor = 0, packaging = 0, extras = 0;
      const unitCost = material;
      const list = num(p.listPrice);
      const profit = list - unitCost;
      const margin = list ? profit / list : 0;
      return { material, energy, labor, packaging, extras, unitCost, profit, margin, profitPerHour: 0, kind: 'part' };
    }
    const kgCost = materialCost(cfg, p.material);
    const material = (num(p.weightG) / 1000) * kgCost * (1 + num(cfg.scrapRate));
    const energy = (num(cfg.printerWatts) / 1000) * num(p.printHours) * num(cfg.electricityCostPerKwh);
    const labor = (num(p.laborMin) / 60) * num(cfg.laborCostPerHour);
    const packaging = num(p.packaging);
    const extras = extrasLinkedCost(cfg, p, products);
    const unitCost = material + energy + labor + packaging + extras;
    const list = num(p.listPrice);
    const profit = list - unitCost;
    const margin = list ? profit / list : 0;
    const profitPerHour = num(p.printHours) ? profit / num(p.printHours) : 0;
    return { material, energy, labor, packaging, extras, unitCost, profit, margin, profitPerHour, kind: 'print' };
  }

  function enrichProduct(cfg, p, products) {
    const catalog = products || [];
    return Object.assign({}, p, productUnitCost(cfg, p, catalog));
  }

  function productBySku(products, sku) {
    if (!sku) return null;
    const list = products || [];
    const bySku = list.find((p) => p.sku === sku);
    if (bySku) return bySku;
    // compat: ventas viejas con nombre en el campo sku
    return list.find((p) => p.name === sku) || null;
  }

  function enrichSale(cfg, products, sale) {
    const p = productBySku(products, sale.sku);
    const cost = p ? productUnitCost(cfg, p, products) : null;
    const qty = num(sale.qty);
    const unitPrice = num(sale.unitPrice);
    const discount = num(sale.discount);
    const shipping = num(sale.shipping);
    const gross = qty * unitPrice;
    const net = gross - discount;
    const cogs = qty * (cost ? cost.unitCost : 0);
    const fees = channelFees(cfg, sale.channel);
    const commission = net * fees.commissionPct + fees.fixedFee;
    const printHours = qty * (p ? num(p.printHours) : 0);
    const profit = net - cogs - commission - shipping;
    const dt = parseYMD(sale.date);
    return Object.assign({}, sale, {
      productName: p ? p.name : 'SKU no encontrado',
      skuOk: !!p,
      gross, net, cogs, commission, shipping, printHours, profit,
      year: dt ? dt.y : null,
      month: dt ? dt.m : null,
    });
  }

  function enrichExpense(exp) {
    const dt = parseYMD(exp.date);
    return Object.assign({}, exp, {
      amount: num(exp.amount),
      year: dt ? dt.y : null,
      month: dt ? dt.m : null,
    });
  }

  function absMonth(y, m) { return y * 12 + m; }

  function assetStartAbs(asset) {
    const dt = parseYMD(asset.date);
    if (!dt) return 0;
    return absMonth(dt.y, dt.m);
  }

  function monthlyDepreciation(asset) {
    const life = Math.max(1, num(asset.lifeMonths) || 36);
    return num(asset.cost) / life;
  }

  function depreciationForMonth(assets, year, month) {
    const target = absMonth(year, month);
    let total = 0;
    (assets || []).forEach((a) => {
      const start = assetStartAbs(a);
      if (!start) return;
      const life = Math.max(1, num(a.lifeMonths) || 36);
      if (start <= target && target < start + life) total += monthlyDepreciation(a);
    });
    return total;
  }

  function emptyMonth(cats) {
    const m = {
      grossSales: 0, discounts: 0, netSales: 0, cogs: 0, grossProfit: 0, grossMargin: 0,
      commissions: 0, shipping: 0, sellingExpenses: 0, opexByCat: {}, opexTotal: 0,
      ebitda: 0, depreciation: 0, operatingProfit: 0, tax: 0, netProfit: 0, netMargin: 0,
      units: 0, saleCount: 0, avgPrice: 0, printHours: 0, netProfitYtd: 0,
    };
    (cats || []).forEach((c) => { m.opexByCat[c] = 0; });
    return m;
  }

  function buildPnL(state) {
    const cfg = state.config || {};
    const year = num(cfg.year) || new Date().getFullYear();
    const products = state.products || [];
    const sales = (state.sales || []).map((s) => enrichSale(cfg, products, s));
    const expenses = (state.expenses || []).map(enrichExpense);
    const assets = state.assets || [];
    const cats = cfg.expenseCategories || [];

    const months = Array.from({ length: 12 }, (_, i) => {
      const m = emptyMonth(cats);
      m.month = i + 1;
      m.label = MONTHS[i];
      return m;
    });

    sales.forEach((s) => {
      if (s.year !== year || !s.month) return;
      const m = months[s.month - 1];
      m.grossSales += s.gross;
      m.discounts += s.discount;
      m.netSales += s.net;
      m.cogs += s.cogs;
      m.commissions += s.commission;
      m.shipping += s.shipping;
      m.units += s.qty;
      m.saleCount += 1;
      m.printHours += s.printHours;
    });

    expenses.forEach((e) => {
      if (e.year !== year || !e.month) return;
      const m = months[e.month - 1];
      const cat = e.category || 'Otros gastos';
      if (!(cat in m.opexByCat)) m.opexByCat[cat] = 0;
      m.opexByCat[cat] += e.amount;
    });

    // Capturas directas desde el P&L (sin pasar por Ventas/Gastos detallados)
    (state.directEntries || []).forEach((d) => {
      const dt = parseYMD(d.date);
      if (!dt || dt.y !== year) return;
      const m = months[dt.m - 1];
      const amt = num(d.amount);
      if (!Number.isFinite(amt) || amt === 0) return;
      if (d.kind === 'income') {
        m.grossSales += amt;
        m.netSales += amt;
        m.units += num(d.qty) || 0;
        m.saleCount += 1;
      } else if (d.kind === 'expense') {
        const cat = d.category || 'Otros gastos';
        if (!(cat in m.opexByCat)) m.opexByCat[cat] = 0;
        m.opexByCat[cat] += amt;
      }
    });

    let ytd = 0;
    months.forEach((m) => {
      m.grossProfit = m.netSales - m.cogs;
      m.grossMargin = m.netSales ? m.grossProfit / m.netSales : 0;
      m.sellingExpenses = m.commissions + m.shipping;
      m.opexTotal = Object.values(m.opexByCat).reduce((a, b) => a + b, 0);
      m.ebitda = m.grossProfit - m.sellingExpenses - m.opexTotal;
      m.depreciation = depreciationForMonth(assets, year, m.month);
      m.operatingProfit = m.ebitda - m.depreciation;
      const taxBase = cfg.taxBase === 'Ventas netas' ? Math.max(0, m.netSales) : Math.max(0, m.operatingProfit);
      m.tax = taxBase * num(cfg.taxRate);
      m.netProfit = m.operatingProfit - m.tax;
      m.netMargin = m.netSales ? m.netProfit / m.netSales : 0;
      m.avgPrice = m.units ? m.netSales / m.units : 0;
      ytd += m.netProfit;
      m.netProfitYtd = ytd;
    });

    const yearTotal = emptyMonth(cats);
    yearTotal.label = 'Total año';
    months.forEach((m) => {
      yearTotal.grossSales += m.grossSales;
      yearTotal.discounts += m.discounts;
      yearTotal.netSales += m.netSales;
      yearTotal.cogs += m.cogs;
      yearTotal.grossProfit += m.grossProfit;
      yearTotal.commissions += m.commissions;
      yearTotal.shipping += m.shipping;
      yearTotal.sellingExpenses += m.sellingExpenses;
      yearTotal.opexTotal += m.opexTotal;
      yearTotal.ebitda += m.ebitda;
      yearTotal.depreciation += m.depreciation;
      yearTotal.operatingProfit += m.operatingProfit;
      yearTotal.tax += m.tax;
      yearTotal.netProfit += m.netProfit;
      yearTotal.units += m.units;
      yearTotal.saleCount += m.saleCount;
      yearTotal.printHours += m.printHours;
      Object.keys(m.opexByCat).forEach((c) => {
        yearTotal.opexByCat[c] = (yearTotal.opexByCat[c] || 0) + m.opexByCat[c];
      });
    });
    yearTotal.grossMargin = yearTotal.netSales ? yearTotal.grossProfit / yearTotal.netSales : 0;
    yearTotal.netMargin = yearTotal.netSales ? yearTotal.netProfit / yearTotal.netSales : 0;
    yearTotal.avgPrice = yearTotal.units ? yearTotal.netSales / yearTotal.units : 0;
    yearTotal.netProfitYtd = yearTotal.netProfit;

    return { year, months, yearTotal, categories: cats };
  }

  function buildDashboard(state) {
    const cfg = state.config || {};
    const year = num(cfg.year) || new Date().getFullYear();
    const pnl = buildPnL(state);
    const t = pnl.yearTotal;
    const products = (state.products || []).map((p) => enrichProduct(cfg, p, state.products));
    const sales = (state.sales || []).map((s) => enrichSale(cfg, state.products, s)).filter((s) => s.year === year);

    const byChannel = {};
    (cfg.channels || []).forEach((c) => { byChannel[c.name] = { name: c.name, net: 0, units: 0, profit: 0 }; });
    sales.forEach((s) => {
      if (!byChannel[s.channel]) byChannel[s.channel] = { name: s.channel, net: 0, units: 0, profit: 0 };
      byChannel[s.channel].net += s.net;
      byChannel[s.channel].units += s.qty;
      byChannel[s.channel].profit += s.profit;
    });
    const channels = Object.values(byChannel).sort((a, b) => b.net - a.net);
    const topChannel = channels[0] && channels[0].net > 0 ? channels[0].name : '—';

    const bySku = {};
    sales.forEach((s) => {
      if (!bySku[s.sku]) bySku[s.sku] = { sku: s.sku, name: s.productName, net: 0, units: 0, profit: 0, hours: 0 };
      bySku[s.sku].net += s.net;
      bySku[s.sku].units += s.qty;
      bySku[s.sku].profit += s.profit;
      bySku[s.sku].hours += s.printHours;
    });
    const byProduct = Object.values(bySku).sort((a, b) => b.profit - a.profit);
    const star = byProduct[0] && byProduct[0].profit > 0 ? byProduct[0].name : '—';

    const opexByCat = Object.entries(t.opexByCat || {})
      .map(([name, amount]) => ({ name, amount }))
      .sort((a, b) => b.amount - a.amount);

    const availableHours = num(cfg.activePrinters) * num(cfg.hoursPerPrinterMonth) * 12;
    const utilization = availableHours ? t.printHours / availableHours : 0;
    const variable = t.cogs + t.sellingExpenses;
    const contribution = t.netSales - variable;
    const contribMargin = t.netSales ? contribution / t.netSales : 0;
    const fixedAnnual = t.opexTotal + t.depreciation;
    const breakEvenMonth = contribMargin > 0 ? fixedAnnual / 12 / contribMargin : 0;
    const profitPerPrintHour = t.printHours ? (t.netSales - t.cogs - t.sellingExpenses) / t.printHours : 0;

    const checks = [];
    const missingSku = sales.filter((s) => !s.skuOk).length;
    checks.push({ label: 'Ventas con SKU que no existe', count: missingSku, ok: missingSku === 0 });
    const badChannel = sales.filter((s) => !(cfg.channels || []).some((c) => c.name === s.channel)).length;
    checks.push({ label: 'Ventas con canal que no existe', count: badChannel, ok: badChannel === 0 });
    const exps = (state.expenses || []).map(enrichExpense).filter((e) => e.year === year);
    const badCat = exps.filter((e) => !(cfg.expenseCategories || []).includes(e.category)).length;
    checks.push({ label: 'Gastos con categoría que no existe', count: badCat, ok: badCat === 0 });
    const otherYear = (state.sales || []).filter((s) => {
      const d = parseYMD(s.date);
      return d && d.y !== year;
    }).length;
    checks.push({ label: 'Ventas de otro año (fuera del reporte)', count: otherYear, ok: otherYear === 0 });
    const badMat = products.filter((p) => p.sku && !(cfg.materials || []).some((m) => m.name === p.material)).length;
    checks.push({ label: 'Productos con material sin costo', count: badMat, ok: badMat === 0 });

    return {
      year,
      businessName: cfg.businessName || 'Negocio',
      kpi: {
        netSales: t.netSales, grossProfit: t.grossProfit, netProfit: t.netProfit, netMargin: t.netMargin,
        units: t.units, profitPerPrintHour, grossMargin: t.grossMargin, opex: t.opexTotal,
        breakEvenMonth, utilization, starProduct: star, topChannel,
      },
      months: pnl.months, channels, byProduct: byProduct.slice(0, 5), opexByCat, checks, products,
    };
  }

  global.RookBooksEngine = {
    MONTHS, num, parseYMD, productUnitCost, enrichProduct, enrichSale, enrichExpense,
    productBySku, productKind, extrasLinkedCost, depreciationForMonth, monthlyDepreciation, buildPnL, buildDashboard,
  };
})(typeof window !== 'undefined' ? window : globalThis);

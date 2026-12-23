(function () {
  const STORE = 'rookbooks_v1';
  const token = localStorage.getItem('token');
  let user = null;
  try { user = JSON.parse(localStorage.getItem('user') || 'null'); } catch (_) { user = null; }
  const role = (user && user.role) || '';
  let tabs = ['dashboard', 'pnl', 'sales', 'expenses', 'products', 'assets', 'archive', 'config'];
  let writable = [];
  let timer = null;
  let archives = [];

  function api(path, options) {
    return fetch('/api' + path, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token,
        ...((options && options.headers) || {}),
      },
    });
  }

  function applyProfile() {
    document.querySelectorAll('.nav-btn').forEach((btn) => {
      const ok = tabs.includes(btn.dataset.tab);
      btn.style.display = ok ? '' : 'none';
    });
    const active = document.querySelector('.nav-btn.active');
    if (active && active.style.display === 'none' && typeof window.switchTab === 'function') {
      window.switchTab(tabs[0] || 'dashboard');
    }
    const canConfig = writable.includes('config');
    document.querySelectorAll('#view-config button, #view-config input, #view-config select').forEach((el) => {
      if (!canConfig) el.disabled = true;
    });
  }

  const rawSet = localStorage.setItem.bind(localStorage);
  const rawGet = localStorage.getItem.bind(localStorage);
  localStorage.setItem = function (key, value) {
    rawSet(key, value);
    if (key !== STORE || !token) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      let state = null;
      try { state = JSON.parse(value); } catch (_) { return; }
      api('/rookbooks', { method: 'PUT', body: JSON.stringify({ state }) }).catch(() => {});
    }, 400);
  };
  localStorage.getItem = function (key) {
    return rawGet(key);
  };

  function wrapArchives() {
    const Arch = window.RookBooksArchives;
    if (!Arch || Arch._erp) return;
    const put = Arch.putMonth.bind(Arch);
    const list = Arch.listMonths.bind(Arch);
    Arch.putMonth = async function (snapshot) {
      const row = await put(snapshot);
      if (token) {
        await api('/rookbooks/archivos', { method: 'PUT', body: JSON.stringify({ archive: row }) });
      }
      return row;
    };
    Arch.listMonths = async function () {
      const local = await list();
      const map = {};
      archives.concat(local).forEach((row) => { if (row && row.key) map[row.key] = row; });
      return Object.values(map).sort((a, b) => String(b.key).localeCompare(String(a.key)));
    };
    Arch._erp = true;
  }

  window.RookBooksErp = {
    start: async function () {
      if (!token) {
        document.body.innerHTML = '<p style="padding:24px;font-family:sans-serif">Entra al ERP para abrir RookBooks.</p>';
        return;
      }
      const res = await api('/rookbooks');
      if (!res.ok) {
        document.body.innerHTML = '<p style="padding:24px;font-family:sans-serif">No se pudo leer RookBooks del ERP.</p>';
        return;
      }
      const data = await res.json();
      tabs = data.tabs || tabs;
      writable = data.puede_escribir || [];
      archives = Array.isArray(data.archives) ? data.archives : [];
      if (data.state) rawSet(STORE, JSON.stringify(data.state));
      const load = (src) => new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = src;
        s.onload = resolve;
        s.onerror = reject;
        document.body.appendChild(s);
      });
      await load('engine.js?v=8');
      await load('archives.js?v=2');
      wrapArchives();
      await load('app.js?v=15');
      setTimeout(applyProfile, 300);
      setInterval(applyProfile, 1500);
      const note = document.createElement('div');
      note.textContent = role === 'administrador' ? 'Administrador' : role === 'vendedor_ventas' ? 'Vendedor de ventas' : 'Diseñador';
      note.style.cssText = 'position:fixed;top:8px;right:72px;font:12px sans-serif;opacity:.7;z-index:20';
      document.body.appendChild(note);
    },
  };
})();

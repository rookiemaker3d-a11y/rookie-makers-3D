/**
 * RookBooks — archivo mensual por apartado (IndexedDB).
 * Clave: YYYY-MM-sales | YYYY-MM-expenses | YYYY-MM-directs
 * Evita dos cierres del mismo apartado/mes.
 */
(function (global) {
  const DB_NAME = 'rookbooks_archives';
  const STORE = 'months';
  const DB_VER = 2;

  function openDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (db.objectStoreNames.contains(STORE)) db.deleteObjectStore(STORE);
        const os = db.createObjectStore(STORE, { keyPath: 'key' });
        os.createIndex('periodKind', 'periodKind', { unique: true });
        os.createIndex('kind', 'kind', { unique: false });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('IndexedDB'));
    });
  }

  function periodKey(year, month) {
    return String(year) + '-' + String(month).padStart(2, '0');
  }

  function sectionKey(year, month, kind) {
    return periodKey(year, month) + '-' + String(kind || 'sales');
  }

  async function putMonth(snapshot) {
    const y = snapshot.period.year;
    const m = snapshot.period.month;
    const kind = snapshot.kind || 'sales';
    const key = sectionKey(y, m, kind);
    const row = Object.assign({}, snapshot, {
      key,
      kind,
      periodKey: periodKey(y, m),
      periodKind: key,
      period: { year: y, month: m },
      closedAt: snapshot.closedAt || new Date().toISOString(),
    });
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(row);
      tx.oncomplete = () => { db.close(); resolve(row); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    });
  }

  async function getSection(year, month, kind) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(sectionKey(year, month, kind));
      req.onsuccess = () => { db.close(); resolve(req.result || null); };
      req.onerror = () => { db.close(); reject(req.error); };
    });
  }

  async function listMonths() {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).getAll();
      req.onsuccess = () => {
        db.close();
        const rows = (req.result || []).slice().sort((a, b) => String(b.key).localeCompare(String(a.key)));
        resolve(rows);
      };
      req.onerror = () => { db.close(); reject(req.error); };
    });
  }

  global.RookBooksArchives = { putMonth, getSection, listMonths, periodKey, sectionKey };
})(typeof window !== 'undefined' ? window : globalThis);

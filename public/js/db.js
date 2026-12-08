(function (global) {
  const DB_NAME = 'CobraControlDB';
  const DB_VERSION = 1;
  const STORES = [
    'facturas',
    'cargas',
    'pagos',
    'envios',
    'auditoria',
    'configuracion',
    'clientes_ruc'
  ];

  const DEFAULT_CONFIG = {
    nombre: 'DISTRIBUIDORA COMERCIAL PERU S.A.C.',
    ruc: '20601234561',
    codigoEntidad: '002396',
    direccion: 'Av. Argentina 1250, Cercado de Lima',
    telefono: '(01) 456-7890',
    correo: 'cobranzas@distribuidora.pe',
    plazoHoras: 72,
    logoDataUrl: '',
    cuentasBancarias:
      'BCP Soles: 191-1234567-0-89 | CCI: 00219100123456708951\nBBVA Soles: 0011-0123-0100045678 | CCI: 01112300010004567812',
    notaLegal:
      'De no regularizar su deuda dentro del plazo establecido, nos veremos obligados a reportar el incumplimiento ante las Centrales de Riesgo (Infocorp / Equifax / Sentinel) conforme a la Ley N° 27489 y normas vigentes.',
    plantillaCarta:
      'Por medio de la presente le comunicamos que, a la fecha, mantiene comprobantes de pago vencidos pendientes de cancelación con nuestra representada. Le otorgamos un plazo perentorio hasta el {{FECHA_LIMITE}} para regularizar el saldo total ascendente a {{MONTO_TOTAL}}.',
    plantillaWhatsapp:
      'Estimado(a) {{CLIENTE}}, le saludamos de {{EMPRESA}}. Le recordamos que mantiene una deuda vencida de {{MONTO_TOTAL}} por el/los comprobante(s) {{COMPROBANTES}}. Por favor regularizar hasta el {{FECHA_LIMITE}} para evitar el reporte a Central de Riesgo.',
    plantillaCorreoAsunto: 'AVISO PREVIO DE COBRANZA - {{CLIENTE}} ({{RUC}})',
    plantillaCorreoCuerpo:
      'Estimado(a) {{CLIENTE}},\n\nLe informamos que registra comprobantes vencidos por un saldo total de {{MONTO_TOTAL}}.\nFecha límite de pago: {{FECHA_LIMITE}}.\n\nCuentas para depósito:\n{{CUENTAS}}\n\nAtentamente,\nÁrea de Cobranzas - {{EMPRESA}}'
  };

  let dbInstance = null;

  function openDb() {
    if (dbInstance) return Promise.resolve(dbInstance);
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;

        if (!db.objectStoreNames.contains('facturas')) {
          const store = db.createObjectStore('facturas', { keyPath: 'id' });
          store.createIndex('ruc', 'ruc', { unique: false });
          store.createIndex('comprobante', 'comprobante', { unique: true });
          store.createIndex('estado', 'estado', { unique: false });
          store.createIndex('cargaId', 'cargaId', { unique: false });
          store.createIndex('vendedor', 'vendedor', { unique: false });
        }

        if (!db.objectStoreNames.contains('cargas')) {
          const store = db.createObjectStore('cargas', { keyPath: 'id' });
          store.createIndex('fecha', 'fecha', { unique: false });
        }

        if (!db.objectStoreNames.contains('pagos')) {
          const store = db.createObjectStore('pagos', { keyPath: 'id' });
          store.createIndex('facturaId', 'facturaId', { unique: false });
          store.createIndex('fecha', 'fecha', { unique: false });
        }

        if (!db.objectStoreNames.contains('envios')) {
          const store = db.createObjectStore('envios', { keyPath: 'id' });
          store.createIndex('facturaId', 'facturaId', { unique: false });
          store.createIndex('ruc', 'ruc', { unique: false });
          store.createIndex('fecha', 'fecha', { unique: false });
        }

        if (!db.objectStoreNames.contains('auditoria')) {
          const store = db.createObjectStore('auditoria', { keyPath: 'id' });
          store.createIndex('fecha', 'fecha', { unique: false });
          store.createIndex('modulo', 'modulo', { unique: false });
        }

        if (!db.objectStoreNames.contains('configuracion')) {
          db.createObjectStore('configuracion', { keyPath: 'key' });
        }

        if (!db.objectStoreNames.contains('clientes_ruc')) {
          db.createObjectStore('clientes_ruc', { keyPath: 'ruc' });
        }
      };

      request.onsuccess = () => {
        dbInstance = request.result;
        resolve(dbInstance);
      };
      request.onerror = () => reject(request.error);
    });
  }

  function withStore(storeName, mode, operation) {
    return openDb().then(
      (db) =>
        new Promise((resolve, reject) => {
          const tx = db.transaction(storeName, mode);
          const store = tx.objectStore(storeName);
          const req = operation(store, tx);
          let result;

          if (req) {
            req.onsuccess = () => {
              result = req.result;
            };
            req.onerror = () => reject(req.error);
          }

          tx.oncomplete = () => resolve(result);
          tx.onerror = () => reject(tx.error);
        })
    );
  }

  function getAll(storeName) {
    return withStore(storeName, 'readonly', (store) => store.getAll()).then((res) => res || []);
  }

  function getByKey(storeName, key) {
    return withStore(storeName, 'readonly', (store) => store.get(key));
  }

  function put(storeName, item) {
    return withStore(storeName, 'readwrite', (store) => store.put(item));
  }

  function putMany(storeName, items) {
    if (!items || !items.length) return Promise.resolve();
    return openDb().then(
      (db) =>
        new Promise((resolve, reject) => {
          const tx = db.transaction(storeName, 'readwrite');
          const store = tx.objectStore(storeName);
          items.forEach((item) => store.put(item));
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        })
    );
  }

  function remove(storeName, key) {
    return withStore(storeName, 'readwrite', (store) => store.delete(key));
  }

  function clearStore(storeName) {
    return withStore(storeName, 'readwrite', (store) => store.clear());
  }

  function newId(prefix) {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      return `${prefix}_${global.crypto.randomUUID()}`;
    }
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  }

  async function init() {
    await openDb();
    const existing = await getByKey('configuracion', 'empresa');
    if (!existing) {
      await put('configuracion', { key: 'empresa', value: { ...DEFAULT_CONFIG } });
    }
  }

  async function getConfig() {
    const row = await getByKey('configuracion', 'empresa');
    return { ...DEFAULT_CONFIG, ...(row ? row.value : {}) };
  }

  async function saveConfig(partial) {
    const current = await getConfig();
    const merged = { ...current, ...partial };
    await put('configuracion', { key: 'empresa', value: merged });
    return merged;
  }

  async function logAudit({ usuario, rol, modulo, accion, detalle }) {
    const entry = {
      id: newId('aud'),
      fecha: new Date().toISOString(),
      usuario: usuario || 'sistema',
      rol: rol || '-',
      modulo: modulo || 'general',
      accion: accion || '',
      detalle: detalle || ''
    };
    await put('auditoria', entry);
    return entry;
  }

  async function getBackupReminder() {
    const meta = await getByKey('configuracion', 'lastBackupAt');
    const lastBackupAt = meta ? meta.value : null;
    if (!lastBackupAt) {
      const facturas = await getAll('facturas');
      if (facturas.length === 0) {
        return { needsBackup: false, daysSince: null, lastBackupAt: null };
      }
      return { needsBackup: true, daysSince: null, lastBackupAt: null };
    }
    const diffMs = Date.now() - new Date(lastBackupAt).getTime();
    const daysSince = Math.floor(diffMs / (1000 * 60 * 60 * 24));
    return {
      needsBackup: daysSince >= 7,
      daysSince,
      lastBackupAt
    };
  }

  async function markBackupCompleted() {
    const now = new Date().toISOString();
    await put('configuracion', { key: 'lastBackupAt', value: now });
    return now;
  }

  async function getPadronMeta() {
    const row = await getByKey('configuracion', 'padronSunatMeta');
    return row ? row.value : null;
  }

  async function savePadronMeta(meta) {
    await put('configuracion', { key: 'padronSunatMeta', value: meta });
    return meta;
  }

  async function getPadronStatus() {
    const meta = await getPadronMeta();
    if (!meta || !meta.fechaCarga) {
      return { loaded: false, isStale: false, daysSince: null, meta: null };
    }
    const diffMs = Date.now() - new Date(meta.fechaCarga).getTime();
    const daysSince = Math.floor(diffMs / (1000 * 60 * 60 * 24));
    return {
      loaded: true,
      isStale: daysSince > 7,
      daysSince,
      meta
    };
  }

  async function getColumnMappingPrefs() {
    const row = await getByKey('configuracion', 'columnMappingPrefs');
    return (row && row.value) || {};
  }

  async function saveColumnMappingPrefs(prefs) {
    const current = await getColumnMappingPrefs();
    const merged = { ...current, ...prefs };
    await put('configuracion', { key: 'columnMappingPrefs', value: merged });
    return merged;
  }

  async function exportBackupJson(user) {
    const data = {};
    for (const name of STORES) {
      data[name] = await getAll(name);
    }
    await markBackupCompleted();
    if (user) {
      await logAudit({
        usuario: user.username,
        rol: user.role,
        modulo: 'Respaldo',
        accion: 'Exportar respaldo JSON',
        detalle: `Facturas: ${data.facturas.length}, Pagos: ${data.pagos.length}`
      });
    }
    return {
      app: 'CobraControl',
      version: 1,
      exportedAt: new Date().toISOString(),
      stores: data
    };
  }

  async function importBackupJson(payload, user) {
    if (!payload || payload.app !== 'CobraControl' || !payload.stores) {
      throw new Error('El archivo no corresponde a un respaldo válido de CobraControl.');
    }
    for (const name of STORES) {
      const rows = Array.isArray(payload.stores[name]) ? payload.stores[name] : [];
      await clearStore(name);
      if (rows.length > 0) {
        await putMany(name, rows);
      }
    }
    await markBackupCompleted();
    if (user) {
      await logAudit({
        usuario: user.username,
        rol: user.role,
        modulo: 'Respaldo',
        accion: 'Restaurar respaldo JSON',
        detalle: `Respaldo del ${payload.exportedAt || 'desconocido'}`
      });
    }
  }

  global.CobraDB = {
    DEFAULT_CONFIG,
    init,
    newId,
    getAll,
    getByKey,
    put,
    putMany,
    remove,
    clearStore,
    getConfig,
    saveConfig,
    logAudit,
    getBackupReminder,
    markBackupCompleted,
    getPadronMeta,
    savePadronMeta,
    getPadronStatus,
    getColumnMappingPrefs,
    saveColumnMappingPrefs,
    exportBackupJson,
    importBackupJson
  };
})(window);

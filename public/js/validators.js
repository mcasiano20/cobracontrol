(function (global) {
  const RUC_WEIGHTS = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const VALID_RUC_PREFIXES = new Set(['10', '15', '17', '20']);

  function validarRuc(raw) {
    const ruc = String(raw || '').trim();
    if (!ruc) {
      return { valid: false, value: '', error: 'Sin RUC' };
    }
    if (!/^\d{11}$/.test(ruc)) {
      return { valid: false, value: ruc, error: 'El RUC no tiene 11 dígitos numéricos' };
    }
    if (!VALID_RUC_PREFIXES.has(ruc.slice(0, 2))) {
      return { valid: false, value: ruc, error: 'Prefijo de RUC inválido (debe iniciar con 10, 15, 17 o 20)' };
    }
    let sum = 0;
    for (let i = 0; i < 10; i += 1) {
      sum += Number(ruc[i]) * RUC_WEIGHTS[i];
    }
    const expected = (11 - (sum % 11)) % 10;
    if (Number(ruc[10]) !== expected) {
      return { valid: false, value: ruc, error: 'Dígito verificador de RUC inválido' };
    }
    return { valid: true, value: ruc, error: null };
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function isValidYmd(y, m, d) {
    if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
    const dt = new Date(Date.UTC(y, m - 1, d));
    return (
      dt.getUTCFullYear() === y &&
      dt.getUTCMonth() === m - 1 &&
      dt.getUTCDate() === d
    );
  }

  function parseFechaFlexible(raw) {
    if (raw === null || raw === undefined || raw === '') {
      return { valid: false, iso: '', error: 'Fecha vacía' };
    }

    // Número serial de Excel (días desde 1899-12-30)
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000 && raw < 80000) {
      const utcMs = Math.round((raw - 25569) * 86400 * 1000);
      const dt = new Date(utcMs);
      const y = dt.getUTCFullYear();
      const m = dt.getUTCMonth() + 1;
      const d = dt.getUTCDate();
      if (isValidYmd(y, m, d)) {
        return { valid: true, iso: `${y}-${pad2(m)}-${pad2(d)}`, error: null };
      }
    }

    if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
      const y = raw.getFullYear();
      const m = raw.getMonth() + 1;
      const d = raw.getDate();
      if (isValidYmd(y, m, d)) {
        return { valid: true, iso: `${y}-${pad2(m)}-${pad2(d)}`, error: null };
      }
    }

    const str = String(raw).trim();
    // Formato YYYY-MM-DD o YYYY/MM/DD
    let match = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:\s.*|T.*)?$/);
    if (match) {
      const y = Number(match[1]);
      const m = Number(match[2]);
      const d = Number(match[3]);
      if (isValidYmd(y, m, d)) {
        return { valid: true, iso: `${y}-${pad2(m)}-${pad2(d)}`, error: null };
      }
      return { valid: false, iso: '', error: 'Fecha inválida' };
    }

    // Formato DD/MM/YYYY o DD-MM-YYYY
    match = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
    if (match) {
      const d = Number(match[1]);
      const m = Number(match[2]);
      const y = Number(match[3]);
      if (isValidYmd(y, m, d)) {
        return { valid: true, iso: `${y}-${pad2(m)}-${pad2(d)}`, error: null };
      }
      return { valid: false, iso: '', error: 'Fecha inválida' };
    }

    return { valid: false, iso: '', error: 'Formato de fecha inválido' };
  }

  function parseMonto(raw) {
    if (raw === null || raw === undefined || raw === '') {
      return { valid: false, value: 0, error: 'Saldo vacío' };
    }
    if (typeof raw === 'number') {
      if (!Number.isFinite(raw) || raw <= 0) {
        return { valid: false, value: 0, error: 'Saldo debe ser mayor a cero' };
      }
      return { valid: true, value: Math.round(raw * 100) / 100, error: null };
    }
    const cleaned = String(raw)
      .replace(/S\/\.?/gi, '')
      .replace(/\s+/g, '')
      .replace(/,/g, '');
    const num = Number(cleaned);
    if (!Number.isFinite(num) || num <= 0) {
      return { valid: false, value: 0, error: 'Saldo inválido o negativo' };
    }
    return { valid: true, value: Math.round(num * 100) / 100, error: null };
  }

  function normalizarEncabezado(text) {
    return String(text || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
  }

  function separarNombreRuc10(nombreCompleto) {
    const clean = String(nombreCompleto || '')
      .trim()
      .replace(/\s+/g, ' ');
    if (!clean) {
      return { apellidoPaterno: '', apellidoMaterno: '', nombres: '', nombreCompleto: '' };
    }
    const parts = clean.split(' ');
    if (parts.length === 1) {
      return { apellidoPaterno: parts[0], apellidoMaterno: '', nombres: '', nombreCompleto: clean };
    }
    if (parts.length === 2) {
      return { apellidoPaterno: parts[0], apellidoMaterno: '', nombres: parts[1], nombreCompleto: clean };
    }
    return {
      apellidoPaterno: parts[0],
      apellidoMaterno: parts[1],
      nombres: parts.slice(2).join(' '),
      nombreCompleto: clean
    };
  }

  function formatearMoneda(monto) {
    const val = Number(monto) || 0;
    return `S/ ${val.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  function formatearFechaLatam(isoOrDate) {
    if (!isoOrDate) return '-';
    if (typeof isoOrDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(isoOrDate)) {
      const [y, m, d] = isoOrDate.split('-');
      return `${d}/${m}/${y}`;
    }
    const dt = new Date(isoOrDate);
    if (Number.isNaN(dt.getTime())) return '-';
    return `${pad2(dt.getDate())}/${pad2(dt.getMonth() + 1)}/${dt.getFullYear()}`;
  }

  function formatearFechaHora(isoOrDate) {
    if (!isoOrDate) return '-';
    const dt = new Date(isoOrDate);
    if (Number.isNaN(dt.getTime())) return '-';
    return `${pad2(dt.getDate())}/${pad2(dt.getMonth() + 1)}/${dt.getFullYear()} ${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`;
  }

  function formatearFechaAAAAMMDD(iso) {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
    return iso.replace(/-/g, '');
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  global.CobraValidators = {
    validarRuc,
    parseFechaFlexible,
    parseMonto,
    normalizarEncabezado,
    separarNombreRuc10,
    formatearMoneda,
    formatearFechaLatam,
    formatearFechaHora,
    formatearFechaAAAAMMDD,
    escapeHtml
  };
})(window);

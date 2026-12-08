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

  const MONTH_MAP = {
    ene: 1, enero: 1, jan: 1, january: 1,
    feb: 2, febrero: 2, february: 2,
    mar: 3, marzo: 3, march: 3,
    abr: 4, abril: 4, apr: 4, april: 4,
    may: 5, mayo: 5,
    jun: 6, junio: 6, june: 6,
    jul: 7, julio: 7, july: 7,
    ago: 8, agosto: 8, aug: 8, august: 8,
    set: 9, sep: 9, sept: 9, septiembre: 9, setiembre: 9, september: 9,
    oct: 10, octubre: 10, october: 10,
    nov: 11, noviembre: 11, november: 11,
    dic: 12, diciembre: 12, dec: 12, december: 12
  };

  function parseFechaFlexible(raw) {
    if (raw === null || raw === undefined || String(raw).trim() === '') {
      return { valid: false, iso: '', error: 'Fecha vacía' };
    }

    // Número serial de Excel (rango razonable de días desde 1899-12-30: años ~1954-2119)
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      if (raw >= 20000 && raw <= 80000) {
        const wholeDays = Math.floor(raw);
        const utcMs = Math.round((wholeDays - 25569) * 86400 * 1000);
        const dt = new Date(utcMs);
        const y = dt.getUTCFullYear();
        const m = dt.getUTCMonth() + 1;
        const d = dt.getUTCDate();
        if (isValidYmd(y, m, d)) {
          return { valid: true, iso: `${y}-${pad2(m)}-${pad2(d)}`, error: null };
        }
      }
      // Número entero que no es serial Excel: tratar como string numérico (ej. 20261115 o 2026110)
      raw = String(Math.trunc(raw));
    }

    if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
      const y = raw.getFullYear();
      const m = raw.getMonth() + 1;
      const d = raw.getDate();
      if (isValidYmd(y, m, d)) {
        return { valid: true, iso: `${y}-${pad2(m)}-${pad2(d)}`, error: null };
      }
    }

    const originalStr = String(raw).trim();
    // Ignorar hora si viene acompañada de fecha (ej. "15/11/2026 10:30:00" o "2026-11-15T10:30:00")
    const str = originalStr
      .replace(/T\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?$/i, '')
      .replace(/\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:a\.?\s*m\.?|p\.?\s*m\.?))?$/i, '')
      .trim();

    // Solo dígitos: únicamente 8 dígitos = AAAAMMDD; cualquier otra longitud es ambigua/incompleta
    if (/^\d+$/.test(str)) {
      if (str.length === 8) {
        const y = Number(str.slice(0, 4));
        const m = Number(str.slice(4, 6));
        const d = Number(str.slice(6, 8));
        if (isValidYmd(y, m, d)) {
          return { valid: true, iso: `${y}-${pad2(m)}-${pad2(d)}`, error: null };
        }
        return { valid: false, iso: '', error: `Fecha inválida: ${originalStr}` };
      }
      return { valid: false, iso: '', error: `Fecha ambigua o incompleta: ${originalStr}` };
    }

    // Formato YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD
    let match = str.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    if (match) {
      const y = Number(match[1]);
      const m = Number(match[2]);
      const d = Number(match[3]);
      if (isValidYmd(y, m, d)) {
        return { valid: true, iso: `${y}-${pad2(m)}-${pad2(d)}`, error: null };
      }
      return { valid: false, iso: '', error: `Fecha inválida: ${originalStr}` };
    }

    // Formato peruano DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY
    match = str.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
    if (match) {
      const d = Number(match[1]);
      const m = Number(match[2]);
      const y = Number(match[3]);
      if (isValidYmd(y, m, d)) {
        return { valid: true, iso: `${y}-${pad2(m)}-${pad2(d)}`, error: null };
      }
      return { valid: false, iso: '', error: `Fecha inválida: ${originalStr}` };
    }

    // Formato DD/MM/YY, DD-MM-YY, DD.MM.YY (año de 2 dígitos = 20xx)
    match = str.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2})$/);
    if (match) {
      const d = Number(match[1]);
      const m = Number(match[2]);
      const y = 2000 + Number(match[3]);
      if (isValidYmd(y, m, d)) {
        return { valid: true, iso: `${y}-${pad2(m)}-${pad2(d)}`, error: null };
      }
      return { valid: false, iso: '', error: `Fecha inválida: ${originalStr}` };
    }

    // Meses en texto español o inglés: 15-nov-2026, 15 nov 2026, 15/Nov/2026, 15-ene-26
    match = str.match(/^(\d{1,2})[-\s/.]+([a-zA-ZñÑáéíóúÁÉÍÓÚ]+)[-\s/.]+(\d{2,4})$/);
    if (match) {
      const d = Number(match[1]);
      const mesTxt = match[2]
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
      const m = MONTH_MAP[mesTxt];
      const yRaw = Number(match[3]);
      const y = match[3].length === 2 ? 2000 + yRaw : yRaw;
      if (m && isValidYmd(y, m, d)) {
        return { valid: true, iso: `${y}-${pad2(m)}-${pad2(d)}`, error: null };
      }
      return { valid: false, iso: '', error: `Fecha inválida: ${originalStr}` };
    }

    return { valid: false, iso: '', error: `Fecha ambigua o incompleta: ${originalStr}` };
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

  const SURNAME_PARTICLES = new Set(['DE', 'LA', 'DEL', 'LOS', 'LAS', 'Y']);

  function consumirApellido(tokens, startIndex) {
    const chunk = [];
    let i = startIndex;
    while (i < tokens.length && SURNAME_PARTICLES.has(tokens[i].toUpperCase())) {
      chunk.push(tokens[i]);
      i += 1;
    }
    if (i < tokens.length) {
      chunk.push(tokens[i]);
      i += 1;
    }
    return { text: chunk.join(' '), nextIndex: i };
  }

  function separarNombreRuc10(nombreCompleto) {
    const clean = String(nombreCompleto || '')
      .trim()
      .replace(/\s+/g, ' ');
    if (!clean) {
      return { apellidoPaterno: '', apellidoMaterno: '', nombres: '', nombreCompleto: '' };
    }
    const tokens = clean.split(' ');
    const first = consumirApellido(tokens, 0);
    if (first.nextIndex >= tokens.length) {
      return {
        apellidoPaterno: first.text,
        apellidoMaterno: '',
        nombres: '',
        nombreCompleto: clean
      };
    }

    const second = consumirApellido(tokens, first.nextIndex);
    if (second.nextIndex >= tokens.length) {
      return {
        apellidoPaterno: first.text,
        apellidoMaterno: '',
        nombres: second.text,
        nombreCompleto: clean
      };
    }

    return {
      apellidoPaterno: first.text,
      apellidoMaterno: second.text,
      nombres: tokens.slice(second.nextIndex).join(' '),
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

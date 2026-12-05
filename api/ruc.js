const { sendJson, getSessionFromRequest } = require('./_lib/auth');

const RUC_WEIGHTS = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
const VALID_PREFIXES = new Set(['10', '15', '17', '20']);

function isValidRuc(ruc) {
  if (!/^\d{11}$/.test(ruc)) {
    return { valid: false, reason: 'El RUC debe tener exactamente 11 dígitos numéricos.' };
  }
  if (!VALID_PREFIXES.has(ruc.slice(0, 2))) {
    return { valid: false, reason: 'El RUC debe iniciar con 10, 15, 17 o 20.' };
  }
  let sum = 0;
  for (let i = 0; i < 10; i += 1) {
    sum += Number(ruc[i]) * RUC_WEIGHTS[i];
  }
  const expected = (11 - (sum % 11)) % 10;
  if (Number(ruc[10]) !== expected) {
    return { valid: false, reason: 'El dígito verificador del RUC no es válido.' };
  }
  return { valid: true };
}

function buildDemoRucData(ruc) {
  const isPersonaNatural = ruc.startsWith('10');
  const lastDigit = Number(ruc[10]);

  // Casos determinísticos para probar alertas de BAJA o NO HABIDO en modo demo
  let estado = 'ACTIVO';
  let condicion = 'HABIDO';

  if (ruc.endsWith('999') || lastDigit === 9) {
    estado = 'BAJA DEFINITIVA';
    condicion = 'NO HABIDO';
  } else if (ruc.endsWith('888') || lastDigit === 8) {
    estado = 'BAJA DE OFICIO';
    condicion = 'HABIDO';
  } else if (ruc.endsWith('777') || lastDigit === 7) {
    estado = 'ACTIVO';
    condicion = 'NO HABIDO';
  }

  const demoNamesNatural = [
    'QUISPE MAMANI CARLOS ALBERTO',
    'RODRIGUEZ VARGAS MARIA ELENA',
    'TORRES MENDOZA LUIS FERNANDO',
    'CHAVEZ SALAZAR ROSA ANGELICA'
  ];
  const demoNamesJuridica = [
    'DISTRIBUIDORA COMERCIAL ANDINA S.A.C.',
    'INVERSIONES DEL PACIFICO SUR E.I.R.L.',
    'ABASTECEDORA MAYORISTA LIMA NORTE S.R.L.',
    'NEGOCIOS LOGISTICOS PERUANOS S.A.'
  ];
  const ubigeos = [
    { departamento: 'LIMA', provincia: 'LIMA', distrito: 'ATE', direccion: 'AV. NICOLAS AYLLON NRO. 2450' },
    { departamento: 'LIMA', provincia: 'LIMA', distrito: 'SAN JUAN DE LURIGANCHO', direccion: 'AV. PROCERES DE LA INDEPENDENCIA 1820' },
    { departamento: 'AREQUIPA', provincia: 'AREQUIPA', distrito: 'YANAHUARA', direccion: 'CALLE EJERCITO NRO. 714' },
    { departamento: 'LA LIBERTAD', provincia: 'TRUJILLO', distrito: 'TRUJILLO', direccion: 'JR. PIZARRO NRO. 532' }
  ];

  const idx = Number(ruc.slice(-2)) % 4;
  const loc = ubigeos[idx];

  return {
    ok: true,
    demo: true,
    ruc,
    razonSocial: isPersonaNatural ? demoNamesNatural[idx] : demoNamesJuridica[idx],
    estado,
    condicion,
    direccion: loc.direccion,
    departamento: loc.departamento,
    provincia: loc.provincia,
    distrito: loc.distrito,
    mensaje: 'Datos simulados (modo demo: no se configuró RUC_API_TOKEN).'
  };
}

function buildProviderUrl(baseUrl, ruc) {
  const trimmed = (baseUrl || 'https://api.apis.net.pe/v2/sunat/ruc').trim();
  if (trimmed.includes('{ruc}')) {
    return trimmed.replace('{ruc}', encodeURIComponent(ruc));
  }
  const separator = trimmed.includes('?') ? '&' : '?';
  return `${trimmed}${separator}numero=${encodeURIComponent(ruc)}`;
}

function extractQueryRuc(req) {
  if (req.query && typeof req.query.ruc === 'string') {
    return req.query.ruc.trim();
  }
  try {
    const parsed = new URL(req.url, 'http://localhost');
    return (parsed.searchParams.get('ruc') || '').trim();
  } catch {
    return '';
  }
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return sendJson(res, 405, { ok: false, error: 'Método no permitido.' });
  }

  const session = getSessionFromRequest(req);
  if (!session) {
    return sendJson(res, 401, {
      ok: false,
      error: 'Debes iniciar sesión para consultar RUC.'
    });
  }

  const ruc = extractQueryRuc(req);
  const validation = isValidRuc(ruc);
  if (!validation.valid) {
    return sendJson(res, 400, { ok: false, error: validation.reason });
  }

  const token = (process.env.RUC_API_TOKEN || '').trim();
  const apiUrl = (process.env.RUC_API_URL || '').trim();

  if (!token) {
    return sendJson(res, 200, buildDemoRucData(ruc));
  }

  const targetUrl = buildProviderUrl(apiUrl, ruc);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    const response = await fetch(targetUrl, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json'
      },
      signal: controller.signal
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return sendJson(res, response.status >= 400 && response.status < 500 ? response.status : 502, {
        ok: false,
        error: data.message || data.error || `Error del servicio RUC (HTTP ${response.status}).`
      });
    }

    const razonSocial =
      data.razonSocial ||
      data.nombre ||
      data.nombre_o_razon_social ||
      data.razon_social ||
      '';
    const estado = data.estado || data.estado_del_contribuyente || 'DESCONOCIDO';
    const condicion = data.condicion || data.condicion_de_domicilio || 'DESCONOCIDO';
    const direccion = data.direccion || data.direccion_completa || '';

    return sendJson(res, 200, {
      ok: true,
      demo: false,
      ruc,
      razonSocial,
      estado,
      condicion,
      direccion,
      departamento: data.departamento || '',
      provincia: data.provincia || '',
      distrito: data.distrito || ''
    });
  } catch (err) {
    const isTimeout = err && err.name === 'AbortError';
    return sendJson(res, 502, {
      ok: false,
      error: isTimeout
        ? 'Tiempo de espera agotado al consultar el proveedor RUC.'
        : 'No se pudo conectar con el proveedor de consulta RUC.'
    });
  } finally {
    clearTimeout(timeout);
  }
};

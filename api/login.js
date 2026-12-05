const {
  SESSION_DURATION_MS,
  sendJson,
  readJsonBody,
  parseUsers,
  safeCompareStrings,
  signSession,
  buildSessionCookie,
  getRateLimitKey,
  checkLockout,
  registerFailedAttempt,
  clearFailedAttempts
} = require('./_lib/auth');

function formatRemainingTime(ms) {
  const totalSeconds = Math.max(1, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes > 0 && seconds > 0) {
    return `${minutes} min ${seconds} s`;
  }
  if (minutes > 0) {
    return `${minutes} min`;
  }
  return `${seconds} s`;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { ok: false, error: 'Método no permitido.' });
  }

  const secret = process.env.SESSION_SECRET;
  const users = parseUsers(process.env.USERS);

  if (!secret || users.length === 0) {
    return sendJson(res, 500, {
      ok: false,
      error: 'Configuración de autenticación incompleta en el servidor (USERS / SESSION_SECRET).'
    });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, 400, { ok: false, error: err.message || 'Solicitud inválida.' });
  }

  const username = String(body.username || '').trim();
  const password = String(body.password || '');

  if (!username || !password) {
    return sendJson(res, 400, {
      ok: false,
      error: 'Ingresa usuario y contraseña.'
    });
  }

  const limitKey = getRateLimitKey(username, req);
  const lockStatus = checkLockout(limitKey);
  if (lockStatus.locked) {
    return sendJson(res, 429, {
      ok: false,
      locked: true,
      retryAfterSeconds: Math.ceil(lockStatus.remainingMs / 1000),
      error: `Cuenta bloqueada temporalmente por intentos fallidos. Intenta nuevamente en ${formatRemainingTime(lockStatus.remainingMs)}.`
    });
  }

  const matchedUser = users.find(
    (u) => u.username.toLowerCase() === username.toLowerCase()
  );

  const isPasswordValid =
    matchedUser && safeCompareStrings(password, matchedUser.password);

  if (!isPasswordValid) {
    const attempt = registerFailedAttempt(limitKey);
    if (attempt.locked) {
      return sendJson(res, 429, {
        ok: false,
        locked: true,
        retryAfterSeconds: Math.ceil(attempt.remainingMs / 1000),
        error: 'Demasiados intentos fallidos (5). Acceso bloqueado durante 5 minutos.'
      });
    }
    return sendJson(res, 401, {
      ok: false,
      attemptsLeft: attempt.attemptsLeft,
      error: `Usuario o contraseña incorrectos. Te quedan ${attempt.attemptsLeft} intento(s) antes del bloqueo.`
    });
  }

  clearFailedAttempts(limitKey);

  const now = Date.now();
  const expiresAt = now + SESSION_DURATION_MS;
  const token = signSession(
    {
      username: matchedUser.username,
      role: matchedUser.role,
      iat: now,
      exp: expiresAt
    },
    secret
  );

  res.setHeader('Set-Cookie', buildSessionCookie(token, req));
  return sendJson(res, 200, {
    ok: true,
    user: {
      username: matchedUser.username,
      role: matchedUser.role
    },
    expiresAt
  });
};

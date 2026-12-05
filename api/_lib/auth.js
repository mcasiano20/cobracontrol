const crypto = require('crypto');

const COOKIE_NAME = 'cc_session';
const SESSION_DURATION_MS = 8 * 60 * 60 * 1000; // 8 horas
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 5 * 60 * 1000; // 5 minutos
const VALID_ROLES = new Set(['admin', 'analista', 'consulta']);

// Almacén en memoria para bloqueo por intentos fallidos (por instancia serverless)
const failedAttempts = new Map();

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') {
    return req.body;
  }
  if (typeof req.body === 'string') {
    return req.body.trim() ? JSON.parse(req.body) : {};
  }

  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 64) {
        reject(new Error('Cuerpo de petición demasiado grande.'));
      }
    });
    req.on('end', () => {
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Formato JSON inválido.'));
      }
    });
    req.on('error', reject);
  });
}

function parseUsers(rawUsers) {
  if (!rawUsers || typeof rawUsers !== 'string') {
    return [];
  }

  return rawUsers
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const firstColon = entry.indexOf(':');
      const lastColon = entry.lastIndexOf(':');
      if (firstColon <= 0 || lastColon <= firstColon) {
        return null;
      }
      const username = entry.slice(0, firstColon).trim();
      const password = entry.slice(firstColon + 1, lastColon);
      const role = entry.slice(lastColon + 1).trim().toLowerCase();
      if (!username || !password || !VALID_ROLES.has(role)) {
        return null;
      }
      return { username, password, role };
    })
    .filter(Boolean);
}

function safeCompareStrings(a, b) {
  const hashA = crypto.createHash('sha256').update(String(a)).digest();
  const hashB = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function base64UrlEncode(input) {
  return Buffer.from(input, 'utf8')
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input) {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4;
  const padded = pad ? normalized + '='.repeat(4 - pad) : normalized;
  return Buffer.from(padded, 'base64').toString('utf8');
}

function signSession(payload, secret) {
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const signature = crypto
    .createHmac('sha256', secret)
    .update(encodedPayload)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  return `${encodedPayload}.${signature}`;
}

function verifySessionToken(token, secret) {
  if (!token || !secret || typeof token !== 'string') {
    return null;
  }
  const dotIndex = token.indexOf('.');
  if (dotIndex <= 0) {
    return null;
  }
  const encodedPayload = token.slice(0, dotIndex);
  const providedSig = token.slice(dotIndex + 1);
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(encodedPayload)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

  if (!safeCompareStrings(providedSig, expectedSig)) {
    return null;
  }

  try {
    const payload = JSON.parse(base64UrlDecode(encodedPayload));
    if (!payload || !payload.username || !VALID_ROLES.has(payload.role)) {
      return null;
    }
    if (typeof payload.exp !== 'number' || payload.exp <= Date.now()) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') {
    return cookies;
  }
  cookieHeader.split(';').forEach((pair) => {
    const idx = pair.indexOf('=');
    if (idx <= 0) return;
    const key = pair.slice(0, idx).trim();
    const value = pair.slice(idx + 1).trim();
    cookies[key] = decodeURIComponent(value);
  });
  return cookies;
}

function getSessionFromRequest(req) {
  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    return null;
  }
  const cookies = parseCookies(req.headers && req.headers.cookie);
  const token = cookies[COOKIE_NAME];
  return verifySessionToken(token, secret);
}

function isSecureRequest(req) {
  const proto = req.headers && req.headers['x-forwarded-proto'];
  return proto === 'https' || process.env.VERCEL_ENV === 'production';
}

function buildSessionCookie(token, req, maxAgeSeconds = SESSION_DURATION_MS / 1000) {
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`
  ];
  if (maxAgeSeconds <= 0) {
    parts.push('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  }
  if (isSecureRequest(req)) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

function getRateLimitKey(username, req) {
  const cleanUser = String(username || '').trim().toLowerCase();
  if (cleanUser) {
    return `user:${cleanUser}`;
  }
  const forwarded = req.headers && req.headers['x-forwarded-for'];
  const ip = typeof forwarded === 'string'
    ? forwarded.split(',')[0].trim()
    : (req.socket && req.socket.remoteAddress) || 'unknown';
  return `ip:${ip}`;
}

function checkLockout(key) {
  const record = failedAttempts.get(key);
  if (!record) {
    return { locked: false, remainingMs: 0, count: 0 };
  }
  const now = Date.now();
  if (record.lockedUntil && record.lockedUntil > now) {
    return {
      locked: true,
      remainingMs: record.lockedUntil - now,
      count: record.count
    };
  }
  if (record.lockedUntil && record.lockedUntil <= now) {
    failedAttempts.delete(key);
    return { locked: false, remainingMs: 0, count: 0 };
  }
  return { locked: false, remainingMs: 0, count: record.count };
}

function registerFailedAttempt(key) {
  const now = Date.now();
  const current = failedAttempts.get(key) || { count: 0, lockedUntil: 0, updatedAt: now };
  if (current.lockedUntil && current.lockedUntil <= now) {
    current.count = 0;
    current.lockedUntil = 0;
  }
  current.count += 1;
  current.updatedAt = now;
  if (current.count >= MAX_FAILED_ATTEMPTS) {
    current.lockedUntil = now + LOCKOUT_MS;
  }
  failedAttempts.set(key, current);
  return {
    count: current.count,
    locked: current.lockedUntil > now,
    remainingMs: Math.max(0, current.lockedUntil - now),
    attemptsLeft: Math.max(0, MAX_FAILED_ATTEMPTS - current.count)
  };
}

function clearFailedAttempts(key) {
  failedAttempts.delete(key);
}

function _resetRateLimiterForTests() {
  failedAttempts.clear();
}

module.exports = {
  COOKIE_NAME,
  SESSION_DURATION_MS,
  MAX_FAILED_ATTEMPTS,
  LOCKOUT_MS,
  VALID_ROLES,
  sendJson,
  readJsonBody,
  parseUsers,
  safeCompareStrings,
  signSession,
  verifySessionToken,
  getSessionFromRequest,
  buildSessionCookie,
  getRateLimitKey,
  checkLockout,
  registerFailedAttempt,
  clearFailedAttempts,
  _resetRateLimiterForTests
};

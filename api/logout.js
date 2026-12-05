const { sendJson, buildSessionCookie } = require('./_lib/auth');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { ok: false, error: 'Método no permitido.' });
  }

  res.setHeader('Set-Cookie', buildSessionCookie('', req, 0));
  return sendJson(res, 200, { ok: true, message: 'Sesión cerrada correctamente.' });
};

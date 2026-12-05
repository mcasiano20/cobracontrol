const { sendJson, getSessionFromRequest } = require('./_lib/auth');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return sendJson(res, 405, { ok: false, error: 'Método no permitido.' });
  }

  const session = getSessionFromRequest(req);
  if (!session) {
    return sendJson(res, 401, {
      ok: false,
      error: 'No hay una sesión activa o la sesión expiró.'
    });
  }

  return sendJson(res, 200, {
    ok: true,
    user: {
      username: session.username,
      role: session.role
    },
    expiresAt: session.exp
  });
};

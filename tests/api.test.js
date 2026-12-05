const assert = require('assert');
const auth = require('../api/_lib/auth');
const loginHandler = require('../api/login');
const logoutHandler = require('../api/logout');
const meHandler = require('../api/me');
const rucHandler = require('../api/ruc');

function createMockRes() {
  const headers = {};
  let body = '';
  return {
    statusCode: 200,
    setHeader(name, value) {
      headers[name.toLowerCase()] = value;
    },
    getHeader(name) {
      return headers[name.toLowerCase()];
    },
    end(chunk) {
      if (chunk) body += chunk;
    },
    json() {
      return JSON.parse(body || '{}');
    }
  };
}

async function runTests() {
  process.env.USERS = 'jefa:claveAdminTest:admin,ana:claveAnaTest:analista,ger:claveGerTest:consulta';
  process.env.SESSION_SECRET = 'test_secret_super_seguro_de_32_caracteres_123';
  delete process.env.RUC_API_TOKEN;
  delete process.env.RUC_API_URL;
  auth._resetRateLimiterForTests();

  // 1. Login exitoso
  let res = createMockRes();
  await loginHandler(
    { method: 'POST', headers: {}, body: { username: 'jefa', password: 'claveAdminTest' } },
    res
  );
  assert.strictEqual(res.statusCode, 200);
  const loginData = res.json();
  assert.strictEqual(loginData.ok, true);
  assert.strictEqual(loginData.user.role, 'admin');
  const setCookie = res.getHeader('set-cookie');
  assert.ok(setCookie && setCookie.includes('HttpOnly'), 'Debe emitir cookie HttpOnly');
  const cookiePair = setCookie.split(';')[0];

  // 2. /api/me con cookie válida y sin cookie
  res = createMockRes();
  await meHandler({ method: 'GET', headers: { cookie: cookiePair } }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.json().user.username, 'jefa');

  res = createMockRes();
  await meHandler({ method: 'GET', headers: {} }, res);
  assert.strictEqual(res.statusCode, 401);

  // 3. /api/me con cookie manipulada
  res = createMockRes();
  await meHandler({ method: 'GET', headers: { cookie: `${cookiePair}tampered` } }, res);
  assert.strictEqual(res.statusCode, 401);

  // 4. Bloqueo tras 5 intentos fallidos
  for (let i = 1; i <= 4; i += 1) {
    res = createMockRes();
    await loginHandler(
      { method: 'POST', headers: {}, body: { username: 'ana', password: 'mal' } },
      res
    );
    assert.strictEqual(res.statusCode, 401, `Intento ${i} debe ser 401`);
    assert.strictEqual(res.json().attemptsLeft, 5 - i);
  }
  res = createMockRes();
  await loginHandler(
    { method: 'POST', headers: {}, body: { username: 'ana', password: 'mal' } },
    res
  );
  assert.strictEqual(res.statusCode, 429, '5to intento fallido debe bloquear (429)');
  assert.strictEqual(res.json().locked, true);

  // Incluso con clave correcta, sigue bloqueado hasta cumplir 5 min
  res = createMockRes();
  await loginHandler(
    { method: 'POST', headers: {}, body: { username: 'ana', password: 'claveAnaTest' } },
    res
  );
  assert.strictEqual(res.statusCode, 429);

  // 5. /api/ruc sin sesión -> 401
  res = createMockRes();
  await rucHandler({ method: 'GET', headers: {}, url: '/api/ruc?ruc=20100070970' }, res);
  assert.strictEqual(res.statusCode, 401);

  // 6. /api/ruc con RUC inválido -> 400
  res = createMockRes();
  await rucHandler(
    { method: 'GET', headers: { cookie: cookiePair }, url: '/api/ruc?ruc=20100070971' },
    res
  );
  assert.strictEqual(res.statusCode, 400);

  // 7. /api/ruc en modo demo con RUC válido -> 200
  res = createMockRes();
  await rucHandler(
    { method: 'GET', headers: { cookie: cookiePair }, url: '/api/ruc?ruc=20100070970' },
    res
  );
  assert.strictEqual(res.statusCode, 200);
  const rucData = res.json();
  assert.strictEqual(rucData.demo, true);
  assert.strictEqual(rucData.ruc, '20100070970');
  assert.ok(rucData.razonSocial);

  // 8. /api/logout limpia la cookie
  res = createMockRes();
  await logoutHandler({ method: 'POST', headers: {} }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.ok(res.getHeader('set-cookie').includes('Max-Age=0'));

  console.log('Todas las pruebas de /api pasaron correctamente.');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});

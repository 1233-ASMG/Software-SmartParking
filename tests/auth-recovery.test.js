/**
 * Pruebas de auth: código de recuperación del administrador (reemplaza RESTABLECER_ADMIN.txt)
 * y PBKDF2 con 600 000 iteraciones (los hashes viejos se actualizan al entrar).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const crypto = require('node:crypto');

// db.js usa app.getPath('userData') de Electron: en las pruebas apunta a una carpeta temporal.
const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-auth-'));
const resolverOriginal = Module._resolveFilename;
Module._resolveFilename = function (pedido, ...resto) {
  if (pedido === 'electron') return 'electron-falso';
  return resolverOriginal.call(this, pedido, ...resto);
};
require.cache['electron-falso'] = { id: 'electron-falso', filename: 'electron-falso', loaded: true, exports: { app: { getPath: () => datos } } };

const db = require('../src/services/db');
const auth = require('../src/services/auth');

test.before(async () => {
  await db.init();
});

test('Primer admin: devuelve un código de recuperación de un solo uso', async () => {
  const r = await auth.createFirstAdmin('dueno@parqueadero.co', 'ClaveSegura123');
  assert.equal(r.ok, true, r.message);
  assert.match(r.recoveryCode, /^[2-9A-HJKMNP-Z]{4}(-[2-9A-HJKMNP-Z]{4}){3}$/);
  assert.equal(auth.hasRecoveryCode(), true);
  // Solo se guarda el hash.
  const guardado = db.get("SELECT value FROM meta WHERE key='admin_recovery_hash'").value;
  assert.ok(!guardado.includes(r.recoveryCode.replace(/-/g, '')));

  assert.equal(auth.resetFirstAdminPassword('').ok, false);
  assert.equal(auth.resetFirstAdminPassword('AAAA-BBBB-CCCC-DDDD').ok, false);

  // Se acepta en minúscula y sin guiones.
  const ok = auth.resetFirstAdminPassword(r.recoveryCode.toLowerCase().replace(/-/g, ' '));
  assert.equal(ok.ok, true, ok.message);
  assert.equal(ok.email, 'dueno@parqueadero.co');
  assert.equal((await auth.login('dueno@parqueadero.co', ok.tempPassword)).ok, true);

  // Ya se usó: no sirve otra vez.
  assert.equal(auth.resetFirstAdminPassword(r.recoveryCode).ok, false);
  assert.equal(auth.hasRecoveryCode(), false);
});

test('Generar código nuevo: solo ADMIN', async () => {
  const noAdmin = auth.generateRecoveryCode('nadie@parqueadero.co');
  assert.equal(noAdmin.ok, false);
  const r = auth.generateRecoveryCode('dueno@parqueadero.co');
  assert.equal(r.ok, true);
  assert.equal(auth.hasRecoveryCode(), true);
});

test('Ya no existe el atajo del archivo RESTABLECER_ADMIN.txt', () => {
  fs.writeFileSync(path.join(datos, 'RESTABLECER_ADMIN.txt'), '');
  assert.equal(auth.resetFirstAdminPassword(undefined).ok, false);
});

test('PBKDF2: hash nuevo con 600 000 iteraciones; el viejo (120 000) entra y se actualiza', async () => {
  const salt = crypto.randomBytes(16).toString('hex');
  assert.match(auth.hashPassword('x', salt), /^pbkdf2\$sha256\$600000\$/);

  const viejo = `pbkdf2$sha256$120000$${crypto.pbkdf2Sync('ClaveVieja123', salt, 120000, 32, 'sha256').toString('hex')}`;
  db.run('UPDATE users SET password_hash=?, salt=? WHERE email=?', [viejo, salt, 'dueno@parqueadero.co']);
  assert.equal((await auth.login('dueno@parqueadero.co', 'ClaveIncorrecta')).ok, false);
  assert.equal((await auth.login('dueno@parqueadero.co', 'ClaveVieja123')).ok, true);
  const actual = db.get('SELECT password_hash FROM users WHERE email=?', ['dueno@parqueadero.co']).password_hash;
  assert.match(actual, /^pbkdf2\$sha256\$600000\$/);
  assert.equal((await auth.login('dueno@parqueadero.co', 'ClaveVieja123')).ok, true);
});

test('Hash corrupto o con iteraciones absurdas no se acepta', () => {
  assert.equal(auth.verifyPassword('x', 'sal', 'basura'), false);
  assert.equal(auth.verifyPassword('x', 'sal', 'pbkdf2$sha256$1$abc'), false);
});

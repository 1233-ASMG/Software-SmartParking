const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const jwt = require('jsonwebtoken');
const license = require('../src/services/license');
const MSG = require('../src/services/messages');

function parRsa() {
  return crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
}

function pemPublica(par) {
  return par.publicKey.export({ type: 'spki', format: 'pem' }).toString();
}

function firmar(par, claims = {}, opciones = {}) {
  return jwt.sign(
    { sid: license.SOFTWARE_ID, major_max: license.APP_MAJOR, type: 'perpetual', ...claims },
    par.privateKey,
    { algorithm: 'RS256', issuer: 'mrsmartservice', ...opciones },
  );
}

test('la lista por defecto conserva la pública actual e ignora el placeholder', () => {
  assert.match(license.LICENSE_PUBLIC_KEY_NUEVA, /PEGAR_AQUI_LA_NUEVA_LLAVE_PUBLICA/);
  assert.equal(license.LICENSE_PUBLIC_KEY_NUEVA.includes('BEGIN PUBLIC KEY'), false);
  const lista = license.llavesPublicasConfiables();
  assert.deepEqual(lista, [license.LICENSE_PUBLIC_KEY]);
});

test('una licencia firmada con la vieja sigue valiendo, con la nueva vale y con otra llave falla', () => {
  const vieja = parRsa();
  const nueva = parRsa();
  const otra = parRsa();
  const lista = [pemPublica(vieja), pemPublica(nueva)];

  const deLaVieja = license.verificarTokenConLlaves(firmar(vieja), lista);
  const deLaNueva = license.verificarTokenConLlaves(firmar(nueva), lista);
  assert.equal(deLaVieja.sid, license.SOFTWARE_ID);
  assert.equal(deLaNueva.sid, license.SOFTWARE_ID);
  assert.throws(
    () => license.verificarTokenConLlaves(firmar(otra), lista),
    /invalid signature/,
  );
});

test('el placeholder no tapa una firma válida ni hace pasar una llave ajena', () => {
  const vieja = parRsa();
  const nueva = parRsa();
  const lista = [pemPublica(vieja), 'PEGAR_AQUI_LA_NUEVA_LLAVE_PUBLICA', pemPublica(nueva)];
  assert.equal(license.verificarTokenConLlaves(firmar(vieja), lista).sid, license.SOFTWARE_ID);
  assert.equal(license.verificarTokenConLlaves(firmar(nueva), lista).sid, license.SOFTWARE_ID);
  assert.deepEqual(
    license.llavesPublicasConfiables(lista).length,
    2,
  );
});

test('si la firma coincide y el token está vencido, no se disfraza de firma inválida', () => {
  const vieja = parRsa();
  const nueva = parRsa();
  const lista = [pemPublica(vieja), pemPublica(nueva)];
  const vencido = firmar(vieja, { exp: Math.floor(Date.now() / 1000) - 10 });
  assert.throws(
    () => license.verificarTokenConLlaves(vencido, lista),
    (err) => err && err.name === 'TokenExpiredError',
  );
});

test('activar con una llave que no está en el programa se rechaza', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-lic-'));
  try {
    const r = license.activate(dir, firmar(parRsa()));
    assert.equal(r.ok, false);
    assert.equal(r.message, MSG.LICENSE_INVALID);
    assert.equal(license.getStatus(dir).active, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('el script guarda la privada solo en disco y muestra la pública pareja', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-par-'));
  const destino = path.join(dir, 'privada.pem');
  const script = path.join(__dirname, '..', 'tools', 'generar-llaves-licencia.mjs');
  try {
    const primera = spawnSync(process.execPath, [script], {
      env: { ...process.env, LICENCIA_PRIVADA_SALIDA: destino },
      encoding: 'utf8',
    });
    assert.equal(primera.status, 0, primera.stderr);
    assert.equal(/PRIVATE KEY/.test(primera.stdout), false);
    assert.equal(primera.stdout.includes('BEGIN PUBLIC KEY'), true);
    assert.equal(fs.existsSync(destino), true);
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(destino).mode & 0o777, 0o600);
    }

    const publica = primera.stdout.slice(primera.stdout.indexOf('-----BEGIN PUBLIC KEY-----')).trim();
    const derivada = crypto.createPublicKey(crypto.createPrivateKey(fs.readFileSync(destino)))
      .export({ type: 'spki', format: 'pem' })
      .toString()
      .trim();
    assert.equal(derivada, publica);

    const segunda = spawnSync(process.execPath, [script], {
      env: { ...process.env, LICENCIA_PRIVADA_SALIDA: destino },
      encoding: 'utf8',
    });
    assert.equal(segunda.status, 1);
    assert.equal(/PRIVATE KEY/.test(segunda.stdout + segunda.stderr), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('la ruta por defecto de la privada está ignorada por git', () => {
  const r = spawnSync('git', ['check-ignore', '-q', 'tools/llaves-licencia/privada.pem'], {
    cwd: path.join(__dirname, '..'),
  });
  assert.equal(r.status, 0);
});

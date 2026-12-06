/**
 * Pruebas de la licencia 0.6 (plan B): ID v2, license.json firmado, activación en línea,
 * liberar y verificación mensual. Usa un portal falso y una llave de prueba generada aquí.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');

process.env.SMARTPARKING_HW_PRUEBA = 'equipo-de-prueba-1';
const license = require('../src/services/license');
const MSG = require('../src/services/messages');

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
license.useTestPublicKey(publicKey.export({ type: 'spki', format: 'pem' }));

function firmar(machineId, extra = {}) {
  return jwt.sign({ sid: 3, major_max: 1, machine_id: machineId, ...extra }, privateKey, {
    algorithm: 'RS256',
    issuer: 'mrsmartservice',
  });
}

function carpeta() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sp-lic-'));
}

/** Portal falso: responde según `respuestas[accion]` y guarda lo que recibe. */
function portalFalso(respuestas) {
  const recibido = [];
  const server = http.createServer((req, res) => {
    let cuerpo = '';
    req.on('data', (c) => { cuerpo += c; });
    req.on('end', () => {
      const accion = req.url.split('/').pop();
      const datos = JSON.parse(cuerpo || '{}');
      recibido.push({ accion, datos });
      const [status, json] = respuestas[accion](datos);
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(json));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      process.env.URVICOD_PORTAL_URL = `http://127.0.0.1:${server.address().port}`;
      resolve({ recibido, cerrar: () => new Promise((r) => server.close(r)) });
    });
  });
}

test('ID v2: sale del identificador del sistema y no del hostname ni la red', () => {
  const id = license.getMachineId();
  assert.match(id, /^[0-9A-F]{16}$/);
  const esperado = crypto.createHash('sha256').update('smartparking-equipo-v2|equipo-de-prueba-1').digest('hex').slice(0, 16).toUpperCase();
  assert.equal(id, esperado);
});

test('Licencia sin machine_id se rechaza (serviría en cualquier PC)', () => {
  const dir = carpeta();
  const token = jwt.sign({ sid: 3, major_max: 1 }, privateKey, { algorithm: 'RS256', issuer: 'mrsmartservice' });
  assert.equal(license.activate(dir, token).ok, false);
});

test('Licencia de otro equipo se rechaza; la de este y la del ID v1 se aceptan', () => {
  const dir = carpeta();
  assert.equal(license.activate(dir, firmar('0123456789ABCDEF')).message, MSG.LICENSE_WRONG_MACHINE);
  assert.equal(license.activate(dir, firmar(license.getMachineId())).ok, true);
  assert.equal(license.activate(dir, firmar(license.getLegacyMachineId())).ok, true);
  assert.equal(license.getStatus(dir).active, true);
});

test('Licencia firmada con otra llave se rechaza', () => {
  const dir = carpeta();
  const otra = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  const token = jwt.sign({ sid: 3, major_max: 1, machine_id: license.getMachineId() }, otra, { algorithm: 'RS256', issuer: 'mrsmartservice' });
  assert.equal(license.activate(dir, token).ok, false);
});

test('license.json editado a mano o copiado a otro PC queda inválido', () => {
  const dir = carpeta();
  license.activate(dir, firmar(license.getMachineId()));
  const fp = path.join(dir, 'license.json');
  const obj = JSON.parse(fs.readFileSync(fp, 'utf8'));
  fs.writeFileSync(fp, JSON.stringify({ ...obj, estado: 'liberada' }));
  assert.equal(license.getStatus(dir).reason, MSG.LICENSE_TAMPERED);

  // Quitar la firma de un archivo 0.6 no sirve para "reiniciarlo".
  fs.writeFileSync(fp, JSON.stringify({ ...obj, estado: 'liberada', firma: undefined }));
  assert.equal(license.getStatus(dir).reason, MSG.LICENSE_TAMPERED);

  // Copiado a otro PC: la firma depende del equipo.
  fs.writeFileSync(fp, JSON.stringify(obj));
  assert.equal(license.getStatus(dir).active, true);
  process.env.SMARTPARKING_HW_PRUEBA = 'otro-equipo';
  try {
    assert.equal(license.getStatus(dir).active, false);
  } finally {
    process.env.SMARTPARKING_HW_PRUEBA = 'equipo-de-prueba-1';
  }
});

test('license.json de 0.5.x (sin firma) se firma y queda pendiente de verificar', () => {
  const dir = carpeta();
  const fp = path.join(dir, 'license.json');
  fs.writeFileSync(fp, JSON.stringify({ token: firmar(license.getLegacyMachineId()), machine_id: license.getLegacyMachineId(), activated_at: '2026-01-01T00:00:00.000Z' }));
  assert.equal(license.getStatus(dir).active, true);
  const obj = JSON.parse(fs.readFileSync(fp, 'utf8'));
  assert.ok(obj.firma);
  assert.equal(obj.ultima_verificacion, null);
});

test('Activación en línea: formato de clave, éxito y error del portal', async () => {
  const dir = carpeta();
  assert.equal((await license.activateOnline(dir, 'DALM-AAAA-BBBB-CCCC', '0.6.0')).message, MSG.LICENSE_KEY_FORMAT);
  const portal = await portalFalso({
    activar: (d) => (d.clave === 'SMPK-2345-6789-ABCD'
      ? [200, { ok: true, licencia: firmar(d.equipo) }]
      : [409, { ok: false, error: 'Esa clave ya está activada en otro computador.' }]),
  });
  try {
    const malo = await license.activateOnline(dir, 'smpk 2345 6789 abce', '0.6.0');
    assert.equal(malo.ok, false);
    assert.match(malo.message, /otro computador/);
    const bien = await license.activateOnline(dir, 'smpk-2345-6789-abcd', '0.6.0');
    assert.equal(bien.ok, true);
    assert.deepEqual(portal.recibido.at(-1).datos, { producto: 'smartparking', version: '0.6.0', clave: 'SMPK-2345-6789-ABCD', equipo: license.getMachineId() });
    const st = license.getStatus(dir);
    assert.equal(st.active, true);
    assert.equal(st.clave, 'SMPK-••••-••••-ABCD');
  } finally {
    await portal.cerrar();
  }
});

test('Portal que devuelve una licencia para otro equipo no activa nada', async () => {
  const dir = carpeta();
  const portal = await portalFalso({ activar: () => [200, { ok: true, licencia: firmar('0123456789ABCDEF') }] });
  try {
    const r = await license.activateOnline(dir, 'SMPK-2345-6789-ABCD', '0.6.0');
    assert.equal(r.ok, false);
    assert.equal(license.getStatus(dir).active, false);
  } finally {
    await portal.cerrar();
  }
});

test('Liberar: deja este PC sin licencia; sin clave pide traslado manual', async () => {
  const manual = carpeta();
  license.activate(manual, firmar(license.getMachineId()));
  assert.equal((await license.releaseOnline(manual, '0.6.0')).message, MSG.LICENSE_RELEASE_MANUAL);

  const dir = carpeta();
  const portal = await portalFalso({
    activar: (d) => [200, { ok: true, licencia: firmar(d.equipo) }],
    liberar: () => [200, { ok: true }],
  });
  try {
    await license.activateOnline(dir, 'SMPK-2345-6789-ABCD', '0.6.0');
    assert.equal((await license.releaseOnline(dir, '0.6.0')).ok, true);
    const st = license.getStatus(dir);
    assert.equal(st.active, false);
    assert.equal(st.reason, MSG.LICENSE_RELEASED);
    // Volver a activar con la misma clave la deja vigente otra vez.
    assert.equal((await license.activateOnline(dir, 'SMPK-2345-6789-ABCD', '0.6.0')).ok, true);
    assert.equal(license.getStatus(dir).active, true);
  } finally {
    await portal.cerrar();
  }
});

test('Verificación mensual: solo cada 30 días, bloquea por fraude, avisa por devolución, sin internet no cambia', async () => {
  const dir = carpeta();
  let respuesta = { ok: true, estado: 'vigente' };
  const portal = await portalFalso({
    activar: (d) => [200, { ok: true, licencia: firmar(d.equipo) }],
    verificar: () => [200, respuesta],
  });
  try {
    await license.activateOnline(dir, 'SMPK-2345-6789-ABCD', '0.6.0');
    const n = portal.recibido.length;
    await license.verifyIfDue(dir, '0.6.0');
    assert.equal(portal.recibido.length, n, 'recién activada no consulta');

    const en31 = Date.now() + 31 * 24 * 3600 * 1000;
    respuesta = { ok: true, estado: 'anulada', motivo: 'devolucion' };
    await license.verifyIfDue(dir, '0.6.0', en31);
    let st = license.getStatus(dir);
    assert.equal(st.active, true);
    assert.equal(st.aviso, MSG.LICENSE_REVOKED_NOTICE);

    respuesta = { ok: true, estado: 'anulada', motivo: 'fraude' };
    await license.verifyIfDue(dir, '0.6.0', en31 + 31 * 24 * 3600 * 1000);
    st = license.getStatus(dir);
    assert.equal(st.active, false);
    assert.equal(st.reason, MSG.LICENSE_REVOKED);
  } finally {
    await portal.cerrar();
  }

  // Sin internet: la licencia sigue como estaba.
  const otra = carpeta();
  license.activate(otra, firmar(license.getMachineId()));
  process.env.URVICOD_PORTAL_URL = 'http://127.0.0.1:9';
  await license.verifyIfDue(otra, '0.6.0');
  assert.equal(license.getStatus(otra).active, true);
});

test('Fecha de verificación en el futuro (reloj manipulado) obliga a consultar', async () => {
  const dir = carpeta();
  const portal = await portalFalso({
    activar: (d) => [200, { ok: true, licencia: firmar(d.equipo) }],
    verificar: () => [200, { ok: true, estado: 'liberada' }],
  });
  try {
    await license.activateOnline(dir, 'SMPK-2345-6789-ABCD', '0.6.0');
    await license.verifyIfDue(dir, '0.6.0', Date.now() - 24 * 3600 * 1000);
    assert.equal(license.getStatus(dir).active, false);
  } finally {
    await portal.cerrar();
  }
});

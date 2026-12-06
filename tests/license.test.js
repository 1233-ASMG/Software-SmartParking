const test = require('node:test');
const assert = require('node:assert/strict');
const license = require('../src/services/license');

test('Machine ID: 16 caracteres hex en mayúscula', () => {
  assert.match(license.getMachineId(), /^[0-9A-F]{16}$/);
});

test('Machine ID: estable en el tiempo (no depende del uso del CPU)', async () => {
  const antes = license.getMachineId();
  // Carga el CPU un momento para que cambien los contadores de os.cpus().
  const fin = Date.now() + 200;
  while (Date.now() < fin) Math.sqrt(Math.random());
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(license.getMachineId(), antes);
});

test('Licencia vacía o inválida se rechaza', () => {
  const dir = require('node:os').tmpdir();
  assert.equal(license.activate(dir, '').ok, false);
  assert.equal(license.activate(dir, 'a.b.c').ok, false);
});

test('Licencia solo con espacios o saltos de línea cuenta como vacía', () => {
  const dir = require('node:os').tmpdir();
  const r = license.activate(dir, '  \r\n\t ');
  assert.equal(r.ok, false);
  assert.equal(r.message, require('../src/services/messages').LICENSE_EMPTY);
});

// --- Licencias firmadas con una llave de prueba ---
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const MSG = require('../src/services/messages');

const PC_A = '3f2504e0-4f89-11d3-9a0c-0305e82c3301';
const PC_B = '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d';
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
license._setForTests({ publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString() });

function firmar(extra = {}, opciones = {}) {
  return jwt.sign({ sid: 3, major_max: 1, max_devices: 1, ...extra }, privateKey, {
    algorithm: 'RS256', issuer: 'mrsmartservice', ...opciones,
  });
}

function carpeta() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sp-lic-'));
}

function en(pc, fn) {
  license._setForTests({ source: pc });
  try {
    return fn();
  } finally {
    license._setForTests({ source: PC_A });
  }
}

test('lee MachineGuid y IOPlatformUUID', () => {
  assert.equal(license.parseRegMachineGuid('    MachineGuid    REG_SZ    3F2504E0-4F89-11D3-9A0C-0305E82C3301'), PC_A);
  assert.equal(license.parseIoregUuid('"IOPlatformUUID" = "9B1DEB4D-3B7D-4BAD-9BDD-2B0D7B3DCB6D"'), PC_B);
  assert.equal(license.parseRegMachineGuid('ERROR'), '');
});

test('el ID sale del sistema: cambiar hostname o MAC no lo cambia; otro PC sí', () => {
  const a = en(PC_A, () => license.getMachineId());
  assert.match(a, /^[0-9A-F]{16}$/);
  assert.equal(en(PC_A, () => license.getMachineId()), a);
  assert.notEqual(en(PC_B, () => license.getMachineId()), a);
  // Sin fuente del sistema, la fórmula anterior.
  assert.equal(en('', () => license.getMachineId()), license.getLegacyMachineId());
});

test('licencia atada a otro PC se rechaza (anti-copia de userData)', () => {
  const dir = carpeta();
  const midA = en(PC_A, () => license.getMachineId());
  assert.equal(en(PC_A, () => license.activate(dir, firmar({ machine_id: midA }))).ok, true);
  // Copiar license.json a otro PC no sirve.
  const otro = carpeta();
  fs.copyFileSync(path.join(dir, 'license.json'), path.join(otro, 'license.json'));
  const st = en(PC_B, () => license.getStatus(otro));
  assert.equal(st.active, false);
  // Desde 0.6 license.json va firmado con el equipo: en otro PC se detecta como copiado.
  assert.equal(st.reason, MSG.LICENSE_TAMPERED);
});

test('licencia emitida con el ID anterior sigue valiendo en su PC', () => {
  const dir = carpeta();
  const r = license.activate(dir, firmar({ machine_id: license.getLegacyMachineId() }));
  assert.equal(r.ok, true);
  assert.equal(license.getStatus(dir).active, true);
});

test('licencia nueva sin machine_id no se activa', () => {
  const r = license.activate(carpeta(), firmar());
  assert.equal(r.ok, false);
  assert.equal(r.message, MSG.LICENSE_NO_MACHINE);
});

test('licencia sin machine_id ya activada antes solo sigue en ese PC', () => {
  const dir = carpeta();
  const midA = en(PC_A, () => license.getMachineId());
  fs.writeFileSync(path.join(dir, 'license.json'), JSON.stringify({ token: firmar(), machine_id: midA, activated_at: '2026-01-01T00:00:00Z' }));
  assert.equal(en(PC_A, () => license.getStatus(dir)).active, true);
  assert.equal(en(PC_B, () => license.getStatus(dir)).active, false);
});

test('atrasar el reloj no revive una licencia vencida', () => {
  const dir = carpeta();
  const mid = license.getMachineId();
  const exp = Math.floor(Date.now() / 1000) + 3600;
  assert.equal(license.activate(dir, firmar({ machine_id: mid, exp })).ok, true);
  // El PC ya vio una fecha posterior al vencimiento y luego el reloj volvió atrás.
  const fp = path.join(dir, 'license.json');
  const local = JSON.parse(fs.readFileSync(fp, 'utf8'));
  // (license.json va firmado: se escribe con la función del programa, no a mano.)
  license.writeLocalLicense(dir, { ...local, last_seen: Date.now() + 2 * 3600 * 1000 });
  assert.equal(license.getStatus(dir).active, false);
  // Más de un día atrás: aviso de reloj.
  license.writeLocalLicense(dir, { ...local, last_seen: Date.now() + 3 * 24 * 3600 * 1000 });
  assert.equal(license.getStatus(dir).reason, MSG.LICENSE_CLOCK_BACK);
});

test('clockWentBack tolera un día', () => {
  const ahora = Date.parse('2026-12-05T12:00:00Z');
  assert.equal(license.clockWentBack(0, ahora), false);
  assert.equal(license.clockWentBack(ahora + 3600 * 1000, ahora), false);
  assert.equal(license.clockWentBack(ahora + 2 * 24 * 3600 * 1000, ahora), true);
});

test('acepta licencias de la llave original y de la nueva, y rechaza una ajena', () => {
  const vieja = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const nueva = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const ajena = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pub = (k) => k.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  license._setForTests({ publicKey: [pub(vieja), pub(nueva)] });
  try {
    const mid = license.getMachineId();
    const firmarCon = (k) => jwt.sign({ sid: 3, major_max: 1, machine_id: mid }, k.privateKey, { algorithm: 'RS256', issuer: 'mrsmartservice' });
    assert.equal(license.activate(carpeta(), firmarCon(vieja)).ok, true);
    assert.equal(license.activate(carpeta(), firmarCon(nueva)).ok, true);
    assert.equal(license.activate(carpeta(), firmarCon(ajena)).ok, false);
  } finally {
    license._setForTests({ publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString() });
  }
});

test('la llave nueva embebida es la de Vercel (f1fbf730facd7e35)', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/services/license.js'), 'utf8');
  const pems = [...src.matchAll(/-----BEGIN PUBLIC KEY-----[\s\S]*?-----END PUBLIC KEY-----/g)]
    .map((m) => m[0].replace(/\\n/g, '\n'));
  const huellas = pems.map((p) => crypto.createHash('sha256')
    .update(crypto.createPublicKey(p).export({ type: 'spki', format: 'der' })).digest('hex').slice(0, 16));
  assert.deepEqual(huellas, ['e5f1fb4f1329f202', 'f1fbf730facd7e35']);
});

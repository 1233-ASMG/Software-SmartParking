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

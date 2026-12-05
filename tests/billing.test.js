const test = require('node:test');
const assert = require('node:assert/strict');
const { billedMinutes, amountCents, bracketPrice } = require('../src/services/billing');

const H = 100 * 100; // $100 en centavos
const plana = (porHora, cap = null) => ({
  rules: { mode: 'HOURLY', windows: [{ from: '00:00', to: '23:59', rate_cents_per_hour: porHora }] },
  daily_cap_cents: cap,
});
const dia = new Date(2026, 11, 5, 8, 0).toISOString(); // 5 dic 2026 08:00 hora local

test('gracia: salir dentro de la gracia es gratis, en cualquier modo', () => {
  for (const modo of ['MINUTE', 'HOUR_UP', 'FRAC_15', 'FRAC_30']) {
    assert.equal(billedMinutes(10, { graceMinutes: 15, billingMode: modo, minBillMinutes: 60 }), 0, modo);
    assert.equal(billedMinutes(15, { graceMinutes: 15, billingMode: modo }), 0, modo);
  }
  assert.equal(amountCents(plana(30 * H), { entryIso: dia, billedMinutes: 0 }), 0);
});

test('redondeos y mínimo', () => {
  assert.equal(billedMinutes(61, { billingMode: 'MINUTE' }), 61);
  assert.equal(billedMinutes(61, { billingMode: 'FRAC_15' }), 75);
  assert.equal(billedMinutes(61, { billingMode: 'FRAC_30' }), 90);
  assert.equal(billedMinutes(61, { billingMode: 'HOUR_UP' }), 120);
  assert.equal(billedMinutes(5, { billingMode: 'MINUTE', minBillMinutes: 15 }), 15);
  assert.equal(billedMinutes(20, { graceMinutes: 15, billingMode: 'MINUTE' }), 5);
  assert.equal(billedMinutes(-3), 0);
  assert.equal(billedMinutes('abc'), 0);
});

test('por minuto: 61 min a $3.000/h = $3.050', () => {
  assert.equal(amountCents(plana(30 * H), { entryIso: dia, billedMinutes: 61 }), 3050 * 100);
});

test('tope diario se aplica a cada bloque de 24 h', () => {
  const p = plana(30 * H, 200 * H);
  assert.equal(amountCents(p, { entryIso: dia, billedMinutes: 72 * 60 }), 3 * 200 * H);
  // 25 h: 1 día con tope + 1 hora
  assert.equal(amountCents(p, { entryIso: dia, billedMinutes: 25 * 60 }), 200 * H + 30 * H);
  // menos de un día por debajo del tope no se toca
  assert.equal(amountCents(p, { entryIso: dia, billedMinutes: 120 }), 60 * H);
});

test('franjas día/noche se prorratean, incluso cruzando medianoche', () => {
  const p = { rules: { mode: 'HOURLY', windows: [
    { from: '06:00', to: '17:59', rate_cents_per_hour: 30 * H },
    { from: '18:00', to: '05:59', rate_cents_per_hour: 10 * H },
  ] } };
  // 08:00 → 19:00: 10 h de día + 1 h de noche
  assert.equal(amountCents(p, { entryIso: dia, billedMinutes: 11 * 60 }), 310 * H);
  // 22:00 → 07:00: 8 h de noche + 1 h de día
  const noche = new Date(2026, 11, 5, 22, 0).toISOString();
  assert.equal(amountCents(p, { entryIso: noche, billedMinutes: 9 * 60 }), 110 * H);
});

test('festivo usa la franja FESTIVO solo ese día', () => {
  const p = { rules: { mode: 'HOURLY', windows: [
    { from: '00:00', to: '23:59', rate_cents_per_hour: 30 * H },
    { from: '00:00', to: '23:59', rate_cents_per_hour: 50 * H, type: 'FESTIVO' },
  ] } };
  // Entra 23:00 del festivo 8 dic, sale 01:00 del 9: 1 h festiva + 1 h normal
  const e = new Date(2026, 11, 8, 23, 0).toISOString();
  assert.equal(amountCents(p, { entryIso: e, billedMinutes: 120, festiveCsv: '2026-12-08' }), 80 * H);
});

test('rangos: nunca queda gratis al pasar el último rango', () => {
  const br = [{ min: 0, max: 60, price_cents: 30 * H }, { min: 61, max: 180, price_cents: 60 * H }];
  assert.equal(bracketPrice(45, br), 30 * H);
  assert.equal(bracketPrice(120, br), 60 * H);
  assert.equal(bracketPrice(300, br), 60 * H + 60 * H); // 180 (ciclo) + 120
  assert.equal(bracketPrice(360, br), 120 * H);
  const p = { rules: { mode: 'BRACKETS', brackets: br } };
  assert.ok(amountCents(p, { entryIso: dia, billedMinutes: 300 }) > 0);
  // con tope diario
  const pc = { ...p, daily_cap_cents: 150 * H };
  assert.equal(amountCents(pc, { entryIso: dia, billedMinutes: 48 * 60 }), 300 * H);
});

test('entradas raras no rompen el cálculo', () => {
  assert.equal(amountCents(null, { entryIso: dia, billedMinutes: 60 }), 0);
  assert.equal(amountCents({ rules: { mode: 'HOURLY', windows: [] } }, { entryIso: dia, billedMinutes: 60 }), 0);
  assert.equal(amountCents(plana(30 * H), { entryIso: 'fecha-mala', billedMinutes: 60 }), 30 * H);
  assert.equal(amountCents({ rules: { mode: 'BRACKETS', brackets: [] }, daily_cap_cents: 0 }, { entryIso: dia, billedMinutes: 60 }), 0);
});

/**
 * Cálculo de cobro (funciones puras, sin base de datos).
 *
 * Reglas:
 * - Dentro de los minutos de gracia la salida es gratis.
 * - Modo MINUTE (por defecto): se cobra cada minuto, sin permanencia mínima
 *   (exigencia del cobro por minuto en Bogotá y otras ciudades).
 * - Tarifa por horario: cada minuto se cobra con la tarifa de la franja en la
 *   que cae (día, noche, festivo); las franjas pueden cruzar la medianoche.
 * - Tope diario: se aplica a cada bloque de 24 horas desde la entrada.
 * - Tarifa por rangos: si la estadía supera el último rango, se repiten los
 *   rangos por ciclos (nunca queda gratis).
 */

const MINUTOS_DIA = 24 * 60;

/** Minutos a cobrar según gracia, modo de redondeo y mínimo configurado. */
function billedMinutes(realMinutes, { graceMinutes = 0, billingMode = 'MINUTE', minBillMinutes = 0 } = {}) {
  const real = Math.max(0, Math.ceil(Number(realMinutes) || 0));
  const grace = Math.max(0, Math.floor(Number(graceMinutes) || 0));
  if (real <= grace) return 0; // salida gratis dentro de la gracia
  const m = real - grace;
  let billed;
  switch (String(billingMode || 'MINUTE').toUpperCase()) {
    case 'HOUR_UP': billed = Math.ceil(m / 60) * 60; break;
    case 'FRAC_15': billed = Math.ceil(m / 15) * 15; break;
    case 'FRAC_30': billed = Math.ceil(m / 30) * 30; break;
    default: billed = m; // MINUTE
  }
  const min = Math.max(0, Math.floor(Number(minBillMinutes) || 0));
  return Math.max(billed, min);
}

function toMinuteOfDay(t) {
  const [h, m] = String(t || '00:00').split(':').map((n) => parseInt(n, 10));
  return ((Number(h) || 0) * 60 + (Number(m) || 0)) % MINUTOS_DIA;
}

/** ¿El minuto del día cae en la franja? `to` es inclusivo; admite franjas que cruzan medianoche. */
function inWindow(minuteOfDay, w) {
  const from = toMinuteOfDay(w.from);
  const to = toMinuteOfDay(w.to);
  return from <= to ? minuteOfDay >= from && minuteOfDay <= to : minuteOfDay >= from || minuteOfDay <= to;
}

function localDateKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function festiveSet(csv) {
  return new Set(String(csv || '').split(',').map((s) => s.trim()).filter(Boolean));
}

/** Tarifa por hora (centavos) para un instante dado. */
function rateAt(date, windows, festivos) {
  if (!windows.length) return 0;
  if (festivos.has(localDateKey(date))) {
    const f = windows.find((w) => String(w.type || '').toUpperCase() === 'FESTIVO' && Number(w.rate_cents_per_hour) > 0);
    if (f) return Number(f.rate_cents_per_hour);
  }
  const mod = date.getHours() * 60 + date.getMinutes();
  const normales = windows.filter((w) => String(w.type || '').toUpperCase() !== 'FESTIVO');
  const w = normales.find((x) => inWindow(mod, x)) || normales[0] || windows[0];
  return Number(w.rate_cents_per_hour || 0);
}

/** Precio por rangos para `mins` minutos, repitiendo los rangos si se supera el último. */
function bracketPrice(mins, brackets) {
  const lista = brackets
    .map((b) => ({ min: Number(b.min || 0), max: Number(b.max || 0), price: Number(b.price_cents || 0) }))
    .filter((b) => b.max > 0)
    .sort((a, b) => a.max - b.max);
  if (!lista.length || mins <= 0) return 0;
  const ciclo = lista[lista.length - 1].max;
  const precioCiclo = lista[lista.length - 1].price;
  const ciclos = Math.floor(mins / ciclo);
  const resto = mins - ciclos * ciclo;
  let total = ciclos * precioCiclo;
  if (resto > 0) {
    const b = lista.find((x) => resto >= x.min && resto <= x.max) || lista.find((x) => resto <= x.max);
    total += b ? b.price : precioCiclo;
  }
  return total;
}

/**
 * Monto en centavos.
 * @param {{rules?: object, daily_cap_cents?: number|null}} profile
 * @param {{entryIso: string, billedMinutes: number, festiveCsv?: string}} opts
 */
function amountCents(profile, { entryIso, billedMinutes: minutos, festiveCsv = '' }) {
  if (!profile) return 0;
  const mins = Math.max(0, Math.floor(Number(minutos) || 0));
  if (mins === 0) return 0;
  const rules = profile.rules || {};
  const cap = Number(profile.daily_cap_cents) > 0 ? Number(profile.daily_cap_cents) : null;
  const mode = String(rules.mode || 'HOURLY').toUpperCase();

  // Se reparte la estadía en bloques de 24 h desde la entrada; el tope aplica a cada bloque.
  const bloques = [];
  for (let inicio = 0; inicio < mins; inicio += MINUTOS_DIA) bloques.push([inicio, Math.min(mins, inicio + MINUTOS_DIA)]);

  if (mode === 'BRACKETS' && Array.isArray(rules.brackets) && rules.brackets.length) {
    if (!cap) return bracketPrice(mins, rules.brackets);
    return bloques.reduce((acc, [a, b]) => acc + Math.min(cap, bracketPrice(b - a, rules.brackets)), 0);
  }

  const windows = Array.isArray(rules.windows) ? rules.windows : [];
  const festivos = festiveSet(festiveCsv);
  const entrada = new Date(entryIso).getTime();
  const base = Number.isFinite(entrada) ? entrada : Date.now();
  let total = 0;
  for (const [a, b] of bloques) {
    let milesimas = 0; // centavos * 60 para no redondear minuto a minuto
    for (let i = a; i < b; i += 1) milesimas += rateAt(new Date(base + i * 60000), windows, festivos);
    const bloque = Math.ceil(milesimas / 60);
    total += cap ? Math.min(cap, bloque) : bloque;
  }
  return total;
}

module.exports = { billedMinutes, amountCents, bracketPrice, inWindow, rateAt };

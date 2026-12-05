
const db = require('./db');
const auth = require('./auth');
const { DEFAULT_SITE_ID } = require('./constants');

const DEFAULTS = {
  currency: 'COP',
  tariff_car_cents_per_hour: '800000',   // $8.000 / hora
  tariff_moto_cents_per_hour: '400000',  // $4.000 / hora
  // Por minuto y sin mínimo: donde rige el cobro por minuto no se puede exigir permanencia mínima.
  billing_mode: 'MINUTE',                // MINUTE | HOUR_UP | FRAC_15 | FRAC_30
  min_bill_minutes: '0',                 // 0|15|30|60
  ticket_header: 'MR SMARTPARKING',
  ticket_footer: 'Gracias por su visita',
  ticket_company_name: '',
  ticket_nit: '',
  ticket_logo: '',
  // Impresión
  print_mode: 'WINDOWS',                 // WINDOWS | ESCPOS
  paper_width: '80',                     // 58 | 80
  windows_printer: '',                   // deviceName (Windows)
  escpos_conn: 'NETWORK',                // NETWORK | USB (USB usa Windows en la mayoría de casos)
  escpos_ip: '192.168.1.100',
  escpos_port: '9100',
  // Multi-sede
  current_site_id: DEFAULT_SITE_ID,

  // Festivos (CSV YYYY-MM-DD)
  festive_dates: '',

  // Activa tablas de perfiles de tarifa
  use_tariff_profiles: '1',

  next_ticket_no: '1',

  // Minutos de cortesía antes de cobrar (0 = sin cortesía)
  minutes_grace: '0',
};

/**
 * Rellena la tabla settings con valores por defecto si faltan claves.
 * @returns {Promise<void>}
 */
async function ensureDefaults() {
  for (const [k,v] of Object.entries(DEFAULTS)) {
    const row = db.get('SELECT key FROM settings WHERE key=?', [k]);
    if (!row) db.run('INSERT INTO settings(key,value) VALUES(?,?)', [k, v]);
  }
}

/**
 * Obtiene todas las configuraciones (clave-valor) fusionadas con DEFAULTS.
 * @returns {Promise<object>} Objeto con todas las claves de configuración
 */
async function getSettings() {
  const rows = db.all('SELECT key, value FROM settings');
  const s = {};
  for (const r of rows) s[r.key] = r.value;
  // Merge defaults in case new keys were added later
  return { ...DEFAULTS, ...s };
}

/**
 * Obtiene el ID de la sede actual (evita repetir current_site_id || 'site-1').
 * @returns {Promise<string>}
 */
async function getCurrentSiteId() {
  const s = await getSettings();
  return s.current_site_id || DEFAULT_SITE_ID;
}

/**
 * Guarda configuraciones (solo ADMIN). Solo se actualizan claves permitidas en DEFAULTS.
 * @param {string} actorEmail - Email del administrador
 * @param {object} payload - Objeto clave-valor (currency, tariff_*, ticket_*, etc.)
 * @returns {Promise<{ ok: boolean, message?: string }>}
 */
async function saveSettings(actorEmail, payload) {
  const perm = auth.requireAdmin(actorEmail);
  if (!perm.ok) return perm;

  const allowed = new Set(Object.keys(DEFAULTS));
  for (const [k,v] of Object.entries(payload || {})) {
    if (!allowed.has(k)) continue;
    db.run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', [k, String(v)]);
  }
  return { ok:true };
}

module.exports = { ensureDefaults, getSettings, saveSettings, getCurrentSiteId };

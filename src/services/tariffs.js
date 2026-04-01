const { v4: uuidv4 } = require('uuid');
const db = require('./db');
const { nowIso } = require('./utils');

// rules_json structure:
// { windows: [{from:"06:00",to:"18:00", rate_cents_per_hour:800000, type:"DAY"}, ...],
//   brackets: [{min:0,max:30, price_cents:200000}, ...],
//   mode: "HOURLY"|"BRACKETS" }

function normalizeRules(rules) {
  let r = rules;
  if (typeof r === 'string') {
    try { r = JSON.parse(r); } catch { r = {}; }
  }
  if (!r || typeof r !== 'object') r = {};

  const mode = String(r.mode || 'HOURLY').toUpperCase();
  const rounding_minutes = Number(r.rounding_minutes || r.roundingMinutes || 60);

  const windows = Array.isArray(r.windows) ? r.windows : [];
  const normWindows = windows.map(w => {
    const from = w.from || w.start || '00:00';
    const to = w.to || w.end || '23:59';
    const rate = (w.rate_cents_per_hour != null) ? w.rate_cents_per_hour : (w.rate_per_hour_cents != null ? w.rate_per_hour_cents : 0);
    return {
      name: w.name || 'Horario',
      type: String(w.type || 'NORMAL').toUpperCase(),
      from,
      to,
      rate_cents_per_hour: Number(rate || 0)
    };
  });

  const brackets = Array.isArray(r.brackets) ? r.brackets : [];
  const normBrackets = brackets.map(b => {
    const min = (b.min != null) ? b.min : (b.from != null ? b.from : 0);
    const max = (b.max != null) ? b.max : (b.to != null ? b.to : 0);
    const price = (b.price_cents != null) ? b.price_cents : (b.amount_cents != null ? b.amount_cents : 0);
    return { min: Number(min||0), max: Number(max||0), price_cents: Number(price||0) };
  });

  return { mode, rounding_minutes, windows: normWindows, brackets: normBrackets };
}

function list(siteId, vehicleType) {
  const rows = db.all(
    `SELECT id, name, vehicle_type, rules_json, daily_cap_cents, is_active, created_at
     FROM tariff_profiles WHERE site_id=? AND vehicle_type=? ORDER BY created_at DESC`,
    [siteId, vehicleType]
  );
  return { ok:true, rows };
}

function create(siteId, payload) {
  const id = uuidv4();
  const now = nowIso();
  const vehicleType = String(payload?.vehicle_type || payload?.vehicleType || 'CARRO').toUpperCase();
  const name = String(payload?.name || 'Nuevo perfil').trim() || 'Nuevo perfil';
  const rules = normalizeRules(payload?.rules || payload?.rules_json || payload?.rulesJson || {
    mode: 'HOURLY',
    windows: [{ from:'00:00', to:'23:59', rate_cents_per_hour: 800000, type:'NORMAL' }],
    brackets: []
  });
  const rulesJson = JSON.stringify(rules);
  const cap = payload?.daily_cap_cents != null && payload?.daily_cap_cents !== '' ? Number(payload.daily_cap_cents) : null;
  const active = payload?.is_active ? 1 : 0;
  if (active) {
    db.run('UPDATE tariff_profiles SET is_active=0 WHERE site_id=? AND vehicle_type=?', [siteId, vehicleType]);
  }
  db.run(
    `INSERT INTO tariff_profiles(id, site_id, name, vehicle_type, rules_json, daily_cap_cents, is_active, created_at)
     VALUES(?,?,?,?,?,?,?,?)`,
    [id, siteId, name, vehicleType, rulesJson, cap, active, now]
  );
  return { ok:true, id };
}

function update(siteId, id, payload) {
  const row = db.get('SELECT id, vehicle_type FROM tariff_profiles WHERE id=? AND site_id=?', [id, siteId]);
  if (!row) return { ok:false, message:'Perfil no encontrado' };
  const vehicleType = String(payload?.vehicle_type || payload?.vehicleType || row.vehicle_type).toUpperCase();
  const name = String(payload?.name || 'Perfil').trim() || 'Perfil';
  const rules = payload?.rules || payload?.rules_json || payload?.rulesJson;
  const rulesJson = rules == null ? null : JSON.stringify(normalizeRules(rules));
  const cap = payload?.daily_cap_cents != null && payload?.daily_cap_cents !== '' ? Number(payload.daily_cap_cents) : null;
  const active = payload?.is_active ? 1 : 0;
  if (active) {
    db.run('UPDATE tariff_profiles SET is_active=0 WHERE site_id=? AND vehicle_type=?', [siteId, vehicleType]);
  }
  const current = db.get('SELECT rules_json FROM tariff_profiles WHERE id=?', [id]);
  db.run(
    'UPDATE tariff_profiles SET name=?, vehicle_type=?, rules_json=?, daily_cap_cents=?, is_active=? WHERE id=? AND site_id=?',
    [name, vehicleType, rulesJson ?? current?.rules_json ?? '{}', cap, active, id, siteId]
  );
  return { ok:true };
}

function setActive(siteId, id) {
  const row = db.get('SELECT id, vehicle_type FROM tariff_profiles WHERE id=? AND site_id=?', [id, siteId]);
  if (!row) return { ok:false, message:'Perfil no encontrado' };
  db.run('UPDATE tariff_profiles SET is_active=0 WHERE site_id=? AND vehicle_type=?', [siteId, row.vehicle_type]);
  db.run('UPDATE tariff_profiles SET is_active=1 WHERE id=? AND site_id=?', [id, siteId]);
  return { ok:true };
}

function getActiveProfile(siteId, vehicleType) {
  const row = db.get(
    `SELECT id, name, vehicle_type, rules_json, daily_cap_cents
     FROM tariff_profiles WHERE site_id=? AND vehicle_type=? AND is_active=1
     ORDER BY created_at DESC LIMIT 1`,
    [siteId, vehicleType]
  );
  if (!row) return null;
  try { row.rules = normalizeRules(JSON.parse(row.rules_json || '{}')); } catch { row.rules = normalizeRules({}); }
  return row;
}

function createDefaultIfNone(siteId) {
  for (const vt of ['CARRO','MOTO']) {
    const has = db.get('SELECT id FROM tariff_profiles WHERE site_id=? AND vehicle_type=? LIMIT 1', [siteId, vt]);
    if (has) continue;
    const perHour = vt === 'MOTO' ? 400000 : 800000;
    const rules = {
      mode: 'HOURLY',
      windows: [
        { from: '00:00', to: '23:59', rate_cents_per_hour: perHour, type: 'NORMAL' }
      ],
      brackets: []
    };
    db.run(
      `INSERT INTO tariff_profiles(id, site_id, name, vehicle_type, rules_json, daily_cap_cents, is_active, created_at)
       VALUES(?,?,?,?,?,?,?,?)`,
      [uuidv4(), siteId, 'Tarifa estándar', vt, JSON.stringify(rules), null, 1, nowIso()]
    );
  }
}

// Helpers for calc
function parseTimeToMinutes(t){
  const [h,m] = String(t||'00:00').split(':').map(n=>parseInt(n,10));
  return (Number(h)||0)*60 + (Number(m)||0);
}

function isFestive(dateIso, festiveCsv) {
  if (!festiveCsv) return false;
  const d = new Date(dateIso);
  const y = d.getFullYear();
  const m = String(d.getMonth()+1).padStart(2,'0');
  const day = String(d.getDate()).padStart(2,'0');
  const key = `${y}-${m}-${day}`;
  const set = new Set(String(festiveCsv).split(',').map(s=>s.trim()).filter(Boolean));
  return set.has(key);
}

function pickRate(profile, exitIso, festive) {
  const rules = profile?.rules || {};
  const windows = Array.isArray(rules.windows) ? rules.windows : [];
  if (windows.length === 0) return null;
  const d = new Date(exitIso);
  const mins = d.getHours()*60 + d.getMinutes();
  // prefer festive window if exists
  if (festive) {
    const w = windows.find(w=>String(w.type||'').toUpperCase()==='FESTIVO');
    if (w && w.rate_cents_per_hour) return Number(w.rate_cents_per_hour);
  }
  for (const w of windows) {
    const from = parseTimeToMinutes(w.from);
    const to = parseTimeToMinutes(w.to);
    if (from <= mins && mins <= to) {
      return Number(w.rate_cents_per_hour||0);
    }
  }
  return Number(windows[0].rate_cents_per_hour||0);
}

function calcAmountCents({ vehicleType, billedMinutes, exitIso, festiveDatesCsv }) {
  const profile = getActiveProfile('site-1', vehicleType); // will be overridden by caller typically
  return { ok:false, message:'Use calcForSite' };
}

function calcForSite(siteId, vehicleType, billedMinutes, exitIso, festiveDatesCsv) {
  const profile = getActiveProfile(siteId, vehicleType);
  if (!profile) return { amount_cents: 0, profile: null };
  const rules = profile.rules || {};
  const mode = String(rules.mode||'HOURLY').toUpperCase();
  let amount = 0;

  if (mode === 'BRACKETS' && Array.isArray(rules.brackets) && rules.brackets.length) {
    const mins = Math.max(0, Number(billedMinutes||0));
    const b = rules.brackets.find(b => mins >= Number(b.min||0) && mins <= Number(b.max||0));
    amount = b ? Number(b.price_cents||0) : 0;
  } else {
    const festive = isFestive(exitIso, festiveDatesCsv);
    const perHour = pickRate(profile, exitIso, festive) || 0;
    amount = Math.max(0, Math.ceil((Number(billedMinutes||0) * perHour) / 60));
  }

  // daily cap
  const cap = profile.daily_cap_cents ? Number(profile.daily_cap_cents) : null;
  if (cap && amount > cap) amount = cap;

  return { amount_cents: amount, profile };
}

module.exports = { list, create, update, setActive, getActiveProfile, createDefaultIfNone, calcForSite, isFestive };

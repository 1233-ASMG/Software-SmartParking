const { v4: uuidv4 } = require('uuid');
const db = require('./db');
const { nowIso, normalizePlate } = require('./utils');

function getActiveSubscriberByPlate(siteId, plate) {
  const p = normalizePlate(plate);
  const row = db.get(
    `SELECT s.id, s.name, s.valid_until, s.special_rate_cents_per_hour, s.is_active
     FROM subscriber_plates sp
     JOIN subscribers s ON s.id = sp.subscriber_id
     WHERE sp.plate=? AND s.site_id=? AND s.is_active=1
     ORDER BY s.valid_until DESC LIMIT 1`,
    [p, siteId]
  );
  if (!row) return null;
  const until = new Date(row.valid_until).getTime();
  if (Number.isNaN(until) || until < Date.now()) return null;
  return row;
}

function list(siteId) {
  // Incluye placas (principal + adicionales)
  const rows = db.all(
    `SELECT
        s.id, s.name, s.doc, s.phone, s.email,
        s.valid_from, s.valid_until,
        s.special_rate_cents_per_hour, s.is_active, s.created_at,
        (SELECT plate FROM subscriber_plates WHERE subscriber_id=s.id ORDER BY created_at ASC LIMIT 1) AS plate,
        COALESCE(GROUP_CONCAT(sp.plate, ','), '') AS plates_csv
     FROM subscribers s
     LEFT JOIN subscriber_plates sp ON sp.subscriber_id = s.id
     WHERE s.site_id=?
     GROUP BY s.id
     ORDER BY s.created_at DESC`,
    [siteId]
  );
  return { ok: true, rows };
}

function create(siteId, payload) {
  const id = uuidv4();
  const now = nowIso();
  db.run(
    `INSERT INTO subscribers(id, site_id, name, doc, phone, email, plan_type, valid_from, valid_until, special_rate_cents_per_hour, is_active, created_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      id, siteId,
      String(payload?.name||'').trim() || 'Cliente',
      payload?.doc||null,
      payload?.phone||null,
      payload?.email||null,
      'MONTHLY',
      payload?.valid_from||now,
      payload?.valid_until||now,
      payload?.special_rate_cents_per_hour ? Number(payload.special_rate_cents_per_hour) : null,
      1,
      now
    ]
  );

  const plates = (payload?.plates||[]).map(normalizePlate).filter(Boolean);
  for (const plate of plates) {
    db.run('INSERT INTO subscriber_plates(id, subscriber_id, plate, created_at) VALUES(?,?,?,?)', [uuidv4(), id, plate, now]);
  }

  return { ok: true, id };
}

function update(siteId, id, payload) {
  const sub = db.get('SELECT id FROM subscribers WHERE id=? AND site_id=?', [id, siteId]);
  if (!sub) return { ok: false, message: 'Abonado no encontrado' };
  db.run(
    `UPDATE subscribers SET name=?, doc=?, phone=?, email=?, valid_from=?, valid_until=?, special_rate_cents_per_hour=?, is_active=? WHERE id=?`,
    [
      String(payload?.name||'').trim() || 'Cliente',
      payload?.doc||null,
      payload?.phone||null,
      payload?.email||null,
      payload?.valid_from||nowIso(),
      payload?.valid_until||nowIso(),
      payload?.special_rate_cents_per_hour ? Number(payload.special_rate_cents_per_hour) : null,
      payload?.is_active ? 1 : 0,
      id
    ]
  );
  // Plates: reemplazo simple
  try { db.run('DELETE FROM subscriber_plates WHERE subscriber_id=?', [id]); } catch {}
  const plates = (payload?.plates||[]).map(normalizePlate).filter(Boolean);
  for (const plate of plates) {
    db.run('INSERT INTO subscriber_plates(id, subscriber_id, plate, created_at) VALUES(?,?,?,?)', [uuidv4(), id, plate, nowIso()]);
  }
  return { ok: true };
}

function remove(siteId, id){
  const sub = db.get('SELECT id FROM subscribers WHERE id=? AND site_id=?', [id, siteId]);
  if (!sub) return { ok:false, message:'Abonado no encontrado' };
  try { db.run('DELETE FROM subscriber_plates WHERE subscriber_id=?', [id]); } catch {}
  try { db.run('DELETE FROM subscribers WHERE id=?', [id]); } catch (e) {
    return { ok: false, message: String(e && e.message ? e.message : e) };
  }
  return { ok: true };
}

module.exports = { getActiveSubscriberByPlate, list, create, update, remove };

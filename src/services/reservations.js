const { v4: uuidv4 } = require('uuid');
const db = require('./db');
const settingsSvc = require('./settings');
const { nowIso } = require('./utils');
const { normalizePlate } = require('./utils');
const { RESERVATION_STATUS, VEHICLE_TYPE } = require('./constants');

/**
 * Listar reservas de una sede (pendientes por defecto).
 */
async function list(actorEmail, { siteId, status = RESERVATION_STATUS.PENDING, limit = 50 } = {}) {
  const sid = siteId || await settingsSvc.getCurrentSiteId();
  const rows = db.all(
    `SELECT id, plate, vehicle_type, start_time, end_time, status, notes, created_at
     FROM reservations
     WHERE site_id=? AND status=?
     ORDER BY start_time ASC
     LIMIT ?`,
    [sid, status, Math.max(1, Math.min(200, Number(limit) || 50))]
  );
  return { ok: true, rows };
}

/**
 * Crear reserva (opcional).
 */
async function create(actorEmail, payload) {
  const siteId = await settingsSvc.getCurrentSiteId();
  const id = uuidv4();
  const now = nowIso();
  const plate = normalizePlate(payload?.plate || '');
  if (!plate) return { ok: false, message: 'Ingresa la placa del vehículo' };
  const vehicle_type = String(payload?.vehicle_type || VEHICLE_TYPE.CARRO).toUpperCase();
  if (![VEHICLE_TYPE.CARRO, VEHICLE_TYPE.MOTO].includes(vehicle_type)) return { ok: false, message: 'Tipo de vehículo no válido (CARRO o MOTO)' };
  const start_time = payload?.start_time || now;
  const end_time = payload?.end_time || now;
  const startMs = new Date(start_time).getTime();
  const endMs = new Date(end_time).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return { ok: false, message: 'Fechas de inicio y fin no válidas' };
  if (endMs <= startMs) return { ok: false, message: 'La fecha y hora de fin debe ser posterior a la de inicio' };

  db.run(
    `INSERT INTO reservations(id, site_id, plate, vehicle_type, start_time, end_time, status, notes, created_at)
     VALUES(?,?,?,?,?,?,?,?,?)`,
    [id, siteId, plate, vehicle_type, start_time, end_time, RESERVATION_STATUS.PENDING, (payload?.notes || '').trim() || null, now]
  );
  return { ok: true, id };
}

/**
 * Cancelar reserva.
 */
async function cancel(actorEmail, id) {
  const siteId = await settingsSvc.getCurrentSiteId();
  const row = db.get('SELECT id FROM reservations WHERE id=? AND site_id=? AND status=?', [id, siteId, RESERVATION_STATUS.PENDING]);
  if (!row) return { ok: false, message: 'Reserva no encontrada o ya fue usada/cancelada' };
  db.run('UPDATE reservations SET status=? WHERE id=?', [RESERVATION_STATUS.CANCELLED, id]);
  return { ok: true };
}

/**
 * Marcar reserva como usada (al registrar entrada con esa placa, opcional).
 */
function markUsed(siteId, plate) {
  const p = normalizePlate(plate);
  db.run(
    `UPDATE reservations SET status=? WHERE site_id=? AND plate=? AND status=?`,
    [RESERVATION_STATUS.USED, siteId, p, RESERVATION_STATUS.PENDING]
  );
}

/**
 * Obtener reserva pendiente por placa (para aviso en Entrada).
 */
async function getPendingByPlate(actorEmail, plate) {
  const siteId = await settingsSvc.getCurrentSiteId();
  const p = normalizePlate(plate || '');
  if (!p) return { ok: true, reservation: null };
  const row = db.get(
    `SELECT id, plate, vehicle_type, start_time, end_time, status, notes, created_at
     FROM reservations
     WHERE site_id=? AND plate=? AND status=? LIMIT 1`,
    [siteId, p, RESERVATION_STATUS.PENDING]
  );
  return { ok: true, reservation: row || null };
}

module.exports = { list, create, cancel, markUsed, getPendingByPlate };

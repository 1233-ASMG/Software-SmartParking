const { v4: uuidv4 } = require('uuid');
const db = require('./db');
const auth = require('./auth');
const settingsSvc = require('./settings');
const subscribersSvc = require('./subscribers');
const tariffsSvc = require('./tariffs');
const reservationsSvc = require('./reservations');
const { nowIso, normalizePlate } = require('./utils');
const { ROLES, VEHICLE_STATUS, VEHICLE_TYPE, SHIFT_STATUS, TX_STATUS } = require('./constants');
const MSG = require('./messages');

function minutesBetween(startIso, endIso){
  const a = new Date(startIso).getTime();
  const b = new Date(endIso).getTime();
  return Math.max(0, Math.ceil((b-a)/60000));
}

function calcBilledMinutes(realMinutes, billingMode, minBillMinutes){
  const m = Math.max(0, Number(realMinutes||0));
  const minM = Math.max(0, Number(minBillMinutes||0));

  let billed = m;

  if (billingMode === 'HOUR_UP') {
    billed = Math.max(60, Math.ceil(m/60)*60);
  } else if (billingMode === 'FRAC_15') {
    billed = Math.ceil(m/15)*15;
  } else if (billingMode === 'FRAC_30') {
    billed = Math.ceil(m/30)*30;
  } else if (billingMode === 'MINUTE') {
    billed = m;
  } else {
    billed = Math.max(60, Math.ceil(m/60)*60);
  }

  if (billed < minM) billed = minM;
  if (billed === 0 && minM > 0) billed = minM;
  if (billed === 0) billed = 1; // mínimo 1 minuto para no cobrar 0
  return billed;
}

/**
 * Registra la entrada de un vehículo. Payload: plate, vehicleType (CARRO|MOTO), notes (opcional).
 * @param {string} actorEmail - Email del usuario
 * @param {{ plate: string, vehicleType: string, notes?: string }} payload
 * @returns {Promise<{ ok: boolean, message?: string, vehicle?: object }>}
 */
async function registerEntry(actorEmail, { plate, vehicleType, notes }) {
  const role = auth.getUserRole(actorEmail);
  if (!role) return { ok: false, message: MSG.USER_INVALID };
  if (![ROLES.ADMIN, ROLES.CAJERO, ROLES.OPERADOR].includes(role)) return { ok: false, message: MSG.PERMISSION_DENIED };

  plate = normalizePlate(plate);
  if (!plate) return { ok: false, message: MSG.PLATE_REQUIRED };
  const vt = (vehicleType || '').toUpperCase();
  if (![VEHICLE_TYPE.CARRO, VEHICLE_TYPE.MOTO].includes(vt)) return { ok: false, message: MSG.VEHICLE_TYPE_INVALID };

  const siteId = await settingsSvc.getCurrentSiteId();
  const site = db.get('SELECT id, capacity_max FROM sites WHERE id=?', [siteId]);
  if (site && site.capacity_max != null && Number(site.capacity_max) > 0) {
    const count = db.get('SELECT COUNT(1) AS c FROM vehicles WHERE site_id=? AND status=?', [siteId, VEHICLE_STATUS.ACTIVE]);
    if (Number(count?.c || 0) >= Number(site.capacity_max)) {
      return { ok: false, message: MSG.PARKING_FULL, full: true };
    }
  }

  const existing = db.get('SELECT id FROM vehicles WHERE plate=? AND status=? AND site_id=?', [plate, VEHICLE_STATUS.ACTIVE, siteId]);
  if (existing) return { ok: false, message: MSG.PLATE_ALREADY_ACTIVE };

  const id = uuidv4();
  const entry = nowIso();
  db.run(
    'INSERT INTO vehicles(id, site_id, plate, vehicle_type, notes, entry_time, status, created_at) VALUES(?,?,?,?,?,?,?,?)',
    [id, siteId, plate, vt, notes || null, entry, VEHICLE_STATUS.ACTIVE, entry]
  );
  reservationsSvc.markUsed(siteId, plate);
  return { ok: true, vehicle: { id, plate, vehicle_type: vt, entry_time: entry } };
}

/**
 * Lista vehículos activos (dentro del parqueadero) en la sede actual.
 * @returns {Promise<{ ok: boolean, rows: Array }>}
 */
async function listActive() {
  const siteId = await settingsSvc.getCurrentSiteId();
  const rows = db.all(
    'SELECT id, plate, vehicle_type, notes, entry_time FROM vehicles WHERE status=? AND site_id=? ORDER BY entry_time DESC',
    [VEHICLE_STATUS.ACTIVE, siteId]
  );
  return { ok: true, rows };
}

/**
 * Busca un vehículo activo por placa en la sede actual.
 * @param {string} plate - Placa del vehículo
 * @returns {Promise<{ ok: boolean, message?: string, vehicle?: object }>}
 */
async function findActiveByPlate(plate) {
  plate = normalizePlate(plate);
  if (!plate) return { ok: false, message: MSG.PLATE_REQUIRED };
  const siteId = await settingsSvc.getCurrentSiteId();
  const row = db.get('SELECT id, plate, vehicle_type, notes, entry_time FROM vehicles WHERE plate=? AND status=? AND site_id=?', [plate, VEHICLE_STATUS.ACTIVE, siteId]);
  if (!row) return { ok: false, message: 'No hay vehículo activo con esa placa.' };
  return { ok: true, row };
}

/**
 * Calcula el monto a cobrar y minutos para un vehículo (sin registrar cobro).
 * @param {string} vehicleId - ID del vehículo
 * @returns {Promise<{ ok: boolean, message?: string, minutes?: number, amount_cents?: number, vehicle?: object }>}
 */
async function calculateExit(vehicleId) {
  const v = db.get('SELECT id, plate, vehicle_type, entry_time, status, site_id FROM vehicles WHERE id=?', [vehicleId]);
  if (!v) return { ok: false, message: MSG.VEHICLE_NOT_FOUND };
  if (v.status !== VEHICLE_STATUS.ACTIVE) return { ok: false, message: MSG.VEHICLE_ALREADY_CLOSED };

  const s = await settingsSvc.getSettings();
  const siteId = v.site_id || await settingsSvc.getCurrentSiteId();
  const exitTime = nowIso();
  const minutes = minutesBetween(v.entry_time, exitTime);
  const grace = Math.max(0, parseInt(String(s.minutes_grace || '0'), 10) || 0);
  const minutesAfterGrace = Math.max(0, minutes - grace);
  const billed_minutes = calcBilledMinutes(minutesAfterGrace, s.billing_mode, s.min_bill_minutes);

  // Abonado
  const sub = subscribersSvc.getActiveSubscriberByPlate(siteId, v.plate);
  let amount_cents = 0;
  let subscriber = null;
  if (sub) {
    subscriber = { id: sub.id, name: sub.name };
    if (sub.special_rate_cents_per_hour && Number(sub.special_rate_cents_per_hour) > 0) {
      amount_cents = Math.max(0, Math.ceil((billed_minutes * Number(sub.special_rate_cents_per_hour)) / 60));
    } else {
      amount_cents = 0;
    }
  } else {
    // Tarifas avanzadas por horarios/rangos/tope
    tariffsSvc.createDefaultIfNone(siteId);
    const festiveCsv = s.festive_dates || '';
    const res = tariffsSvc.calcForSite(siteId, v.vehicle_type, billed_minutes, exitTime, festiveCsv);
    amount_cents = Number(res.amount_cents||0);
  }

  return {
    ok: true,
    calc: {
      vehicleId: v.id,
      plate: v.plate,
      vehicleType: v.vehicle_type,
      entry_time: v.entry_time,
      exit_time: exitTime,
      minutes,
      billed_minutes,
      amount_cents,
      subscriber,
      currency: s.currency
    }
  };
}

async function confirmExit(actorEmail, { vehicleId, paymentMethod = 'EFECTIVO' }) {
  const role = auth.getUserRole(actorEmail);
  if (!role) return { ok: false, message: MSG.USER_INVALID };
  if (role === ROLES.OPERADOR) return { ok: false, message: MSG.OPERATOR_NO_CHARGE };

  const currentSiteId = await settingsSvc.getCurrentSiteId();
  const shift = db.get('SELECT id, site_id FROM shifts WHERE status=? AND site_id=? LIMIT 1', [SHIFT_STATUS.OPEN, currentSiteId]);
  if (!shift) return { ok: false, message: MSG.OPEN_SHIFT_REQUIRED };

  const v = db.get('SELECT id, site_id, plate, vehicle_type, entry_time, status FROM vehicles WHERE id=?', [vehicleId]);
  if (!v) return { ok: false, message: MSG.VEHICLE_NOT_FOUND };
  if (v.status !== VEHICLE_STATUS.ACTIVE) return { ok: false, message: MSG.VEHICLE_ALREADY_CLOSED };

  const existingTx = db.get('SELECT id FROM transactions WHERE vehicle_id=? AND site_id=? LIMIT 1', [vehicleId, currentSiteId]);
  if (existingTx) {
    db.run('UPDATE vehicles SET status=? WHERE id=?', [VEHICLE_STATUS.CLOSED, vehicleId]);
    return { ok: false, message: MSG.ALREADY_PAID };
  }

  const calc = await calculateExit(vehicleId);
  if (!calc.ok) return calc;

  // Consecutivo por sede
  const site = db.get('SELECT next_ticket_no FROM sites WHERE id=?', [currentSiteId]);
  const ticketNo = Math.max(1, Number(site?.next_ticket_no||1));
  db.run('UPDATE sites SET next_ticket_no=? WHERE id=?', [ticketNo + 1, currentSiteId]);

  const c = calc.calc;

  // Cerrar vehículo (bloquea doble cobro)
  db.run('UPDATE vehicles SET exit_time=?, status=? WHERE id=? AND status=?', [c.exit_time, VEHICLE_STATUS.CLOSED, vehicleId, VEHICLE_STATUS.ACTIVE]);

  const txId = uuidv4();
  db.run(
    `INSERT INTO transactions(
      id, site_id, shift_id, vehicle_id, plate, vehicle_type, entry_time, exit_time,
      minutes, billed_minutes, ticket_no, amount_cents, payment_method, subscriber_id, created_at
    ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      txId, currentSiteId, shift.id, vehicleId, c.plate, c.vehicleType, c.entry_time, c.exit_time,
      c.minutes, c.billed_minutes, ticketNo, c.amount_cents, String(paymentMethod||'EFECTIVO'), (c.subscriber?c.subscriber.id:null), nowIso()
    ]
  );

  return { ok: true, transaction: { id: txId, ticket_no: ticketNo, shiftId: shift.id, ...c, paymentMethod: String(paymentMethod || 'EFECTIVO') } };
}

/**
 * Obtiene la última transacción del turno actual (para reimpresión de ticket).
 * @param {string} actorEmail - Email del usuario
 * @returns {Promise<{ ok: boolean, message?: string, transaction?: object }>}
 */
async function getLastTransaction(actorEmail) {
  const role = auth.getUserRole(actorEmail);
  if (!role) return { ok: false, message: MSG.USER_INVALID };
  if (role === ROLES.OPERADOR) return { ok: false, message: MSG.PERMISSION_DENIED };

  let shift = db.get('SELECT id FROM shifts WHERE status=? ORDER BY opened_at DESC LIMIT 1', [SHIFT_STATUS.OPEN]);
  if (!shift) {
    shift = db.get('SELECT id FROM shifts ORDER BY closed_at DESC LIMIT 1', []);
  }
  if (!shift) return { ok: false, message: MSG.NO_SHIFTS };

  const tx = db.get(
    `SELECT id, plate, vehicle_type, entry_time, exit_time, minutes, billed_minutes, ticket_no, amount_cents, payment_method, created_at
     FROM transactions WHERE shift_id=? ORDER BY created_at DESC LIMIT 1`,
    [shift.id]
  );
  if (!tx) return { ok: false, message: MSG.NO_TX_IN_SHIFT };

  return {
    ok:true,
    transaction: {
      id: tx.id,
      plate: tx.plate,
      vehicleType: tx.vehicle_type,
      entry_time: tx.entry_time,
      exit_time: tx.exit_time,
      minutes: tx.minutes,
      billed_minutes: tx.billed_minutes ?? tx.minutes,
      ticket_no: tx.ticket_no ?? null,
      amount_cents: tx.amount_cents,
      amount_formatted: null,
      currency: (await settingsSvc.getSettings()).currency || 'COP',
      paymentMethod: tx.payment_method
    }
  };
}

/** Historial por placa: todas las transacciones y entradas/salidas de una placa */
async function historyByPlate(actorEmail, { plate, limit = 100 } = {}) {
  const role = auth.getUserRole(actorEmail);
  if (!role) return { ok: false, message: MSG.USER_INVALID };
  const p = normalizePlate(plate);
  if (!p) return { ok: false, message: MSG.PLATE_REQUIRED };
  const siteId = await settingsSvc.getCurrentSiteId();
  const rows = db.all(
    `SELECT id, ticket_no, plate, vehicle_type, entry_time, exit_time, minutes, billed_minutes,
            amount_cents, payment_method, COALESCE(status,'VALID') AS status, created_at
     FROM transactions
     WHERE plate=? AND site_id=?
     ORDER BY created_at DESC
     LIMIT ?`,
    [p, siteId, Math.max(1, Math.min(500, Number(limit) || 100))]
  );
  return { ok: true, rows };
}

// Buscar ticket(s) para reimpresión (por # o por placa)
/**
 * Busca tickets por número de ticket o placa. Payload: ticketNo, plate, limit (opcional).
 * @param {string} actorEmail - Email del usuario
 * @param {{ ticketNo?: string|number, plate?: string, limit?: number }} [payload]
 * @returns {Promise<{ ok: boolean, message?: string, rows?: Array }>}
 */
async function searchTickets(actorEmail, { ticketNo, plate, limit = 50 } = {}) {
  const role = auth.getUserRole(actorEmail);
  if (!role) return { ok: false, message: MSG.USER_INVALID };
  if (role === ROLES.OPERADOR) return { ok: false, message: MSG.PERMISSION_DENIED };

  const conditions = [];
  const params = [];
  if (ticketNo !== undefined && ticketNo !== null && String(ticketNo).trim() !== '') {
    const n = parseInt(String(ticketNo), 10);
    if (Number.isNaN(n)) return { ok: false, message: MSG.TICKET_NO_INVALID };
    conditions.push('ticket_no = ?');
    params.push(n);
  }
  if (plate && String(plate).trim()) {
    const p = normalizePlate(plate);
    conditions.push('plate LIKE ?');
    params.push(`%${p}%`);
  }
  if (conditions.length === 0) return { ok: false, message: MSG.SEARCH_TICKET_OR_PLATE };

  const rows = db.all(
    `SELECT id, ticket_no, plate, vehicle_type, entry_time, exit_time, minutes, billed_minutes,
            amount_cents, payment_method, COALESCE(status,'VALID') AS status,
            voided_at, voided_by, void_reason, created_at
     FROM transactions
     WHERE ${conditions.join(' AND ')}
     ORDER BY created_at DESC
     LIMIT ${Math.max(1, Math.min(200, Number(limit)||50))}`,
    params
  );
  return { ok: true, rows };
}

// Obtener ticket por id (para reimpresión desde reportes)
async function getTicketById(actorEmail, txId) {
  const role = auth.getUserRole(actorEmail);
  if (!role) return { ok: false, message: MSG.USER_INVALID };
  if (role === ROLES.OPERADOR) return { ok: false, message: MSG.PERMISSION_DENIED };

  const tx = db.get(
    `SELECT id, ticket_no, plate, vehicle_type, entry_time, exit_time, minutes, billed_minutes,
            amount_cents, payment_method, COALESCE(status,'VALID') AS status,
            voided_at, voided_by, void_reason, created_at
     FROM transactions WHERE id=? LIMIT 1`,
    [txId]
  );
  if (!tx) return { ok: false, message: MSG.TICKET_NOT_FOUND };
  const s = await settingsSvc.getSettings();
  return {
    ok: true,
    ticket: {
      id: tx.id,
      ticket_no: tx.ticket_no,
      plate: tx.plate,
      vehicleType: tx.vehicle_type,
      entry_time: tx.entry_time,
      exit_time: tx.exit_time,
      minutes: tx.minutes,
      billed_minutes: tx.billed_minutes ?? tx.minutes,
      amount_cents: tx.amount_cents,
      currency: s.currency,
      paymentMethod: tx.payment_method,
      status: tx.status,
      void_reason: tx.void_reason,
      voided_at: tx.voided_at,
      voided_by: tx.voided_by,
    }
  };
}

// Anular ticket (solo ADMIN). No borra, marca VOID y guarda motivo.
/**
 * Anula un ticket (solo ADMIN/CAJERO). Payload: txId, reason (obligatorio).
 * @param {string} actorEmail - Email del usuario
 * @param {{ txId?: string, reason?: string }} [payload]
 * @returns {Promise<{ ok: boolean, message?: string }>}
 */
async function voidTicket(actorEmail, { txId, reason } = {}) {
  const role = auth.getUserRole(actorEmail);
  if (!role) return { ok: false, message: MSG.USER_INVALID };
  if (role !== ROLES.ADMIN) return { ok: false, message: MSG.PERMISSION_ADMIN_ONLY };

  const r = (reason || '').trim();
  if (!r) return { ok: false, message: MSG.VOID_REASON_REQUIRED };

  const tx = db.get('SELECT id, COALESCE(status,\'VALID\') AS status FROM transactions WHERE id=?', [txId]);
  if (!tx) return { ok: false, message: MSG.TICKET_NOT_FOUND };
  if (tx.status === TX_STATUS.VOID) return { ok: false, message: MSG.TICKET_ALREADY_VOID };

  db.run(
    `UPDATE transactions
     SET status=?, voided_at=?, voided_by=?, void_reason=?
     WHERE id=?`,
    [TX_STATUS.VOID, nowIso(), actorEmail, r, txId]
  );
  return { ok: true };
}

module.exports = {
  getLastTransaction,
  registerEntry,
  listActive,
  findActiveByPlate,
  calculateExit,
  confirmExit,
  searchTickets,
  getTicketById,
  voidTicket,
  historyByPlate,
};


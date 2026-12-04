const { v4: uuidv4 } = require('uuid');
/**
 * Celda CSV segura: comillas escapadas y sin "inyección de fórmulas"
 * (un concepto que empiece por = + - @ se abriría en Excel como fórmula).
 */
function csvCell(c) {
  let v = String(c ?? '');
  if (/^[=+\-@\t\r]/.test(v)) v = "'" + v;
  return `"${v.replace(/"/g, '""')}"`;
}

// exceljs reemplaza a xlsx 0.18.5 (sin mantenimiento en npm, CVE-2023-30533 y CVE-2024-22363).
const ExcelJS = require('exceljs');
const db = require('./db');
const auth = require('./auth');
const settingsSvc = require('./settings');
const { nowIso } = require('./utils');
const { ROLES, SHIFT_STATUS, MOVEMENT_TYPE, TX_STATUS, VEHICLE_STATUS } = require('./constants');
const MSG = require('./messages');

function todayRange() {
  const d = new Date();
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).toISOString();
  const end = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).toISOString();
  return { start, end };
}

/**
 * Obtiene el turno de caja abierto en la sede actual, si existe.
 * @returns {Promise<{ ok: boolean, shift: object|null }>}
 */
async function getActiveShift() {
  const siteId = await settingsSvc.getCurrentSiteId();
  const s = db.get('SELECT * FROM shifts WHERE status=? AND site_id=? LIMIT 1', [SHIFT_STATUS.OPEN, siteId]);
  return { ok: true, shift: s || null };
}

/**
 * Abre un turno de caja (solo ADMIN o CAJERO). openingCents en pesos (se convierte a centavos).
 * @param {string} actorEmail - Email del usuario
 * @param {number} [openingCents] - Monto de apertura en pesos (opcional)
 * @returns {Promise<{ ok: boolean, message?: string, shiftId?: string }>}
 */
async function openShift(actorEmail, openingCents) {
  const role = auth.getUserRole(actorEmail);
  if (!role) return { ok: false, message: MSG.USER_INVALID };
  if (role === ROLES.OPERADOR) return { ok: false, message: MSG.PERMISSION_DENIED };

  const siteId = await settingsSvc.getCurrentSiteId();
  const existing = db.get('SELECT id FROM shifts WHERE status=? AND site_id=? LIMIT 1', [SHIFT_STATUS.OPEN, siteId]);
  if (existing) return { ok: false, message: MSG.SHIFT_ALREADY_OPEN };

  const id = uuidv4();
  db.run(
    'INSERT INTO shifts(id, site_id, opened_by, opened_at, opening_cents, status) VALUES(?,?,?,?,?,?)',
    [id, siteId, actorEmail, nowIso(), Number(openingCents || 0), SHIFT_STATUS.OPEN]
  );
  return { ok: true, shiftId: id };
}

async function closeShift(actorEmail, payload) {
  const role = auth.getUserRole(actorEmail);
  if (!role) return { ok: false, message: MSG.USER_INVALID };
  if (role === ROLES.OPERADOR) return { ok: false, message: MSG.PERMISSION_DENIED };

  const siteId = await settingsSvc.getCurrentSiteId();
  const s = db.get('SELECT id, opening_cents FROM shifts WHERE status=? AND site_id=? LIMIT 1', [SHIFT_STATUS.OPEN, siteId]);
  if (!s) return { ok: false, message: MSG.NO_SHIFT_OPEN };

  const expected = await getExpectedCashForShift(s.id);
  const counted = Math.round(Number(payload?.counted || 0) * 100);
  const breakdown = payload?.breakdown || null;
  const diff = counted - expected;

  db.run(
    'UPDATE shifts SET closed_at=?, closing_cents=?, closing_counted_cents=?, closing_diff_cents=?, closing_breakdown_json=?, status=? WHERE id=?',
    [nowIso(), expected, counted, diff, breakdown ? JSON.stringify(breakdown) : null, SHIFT_STATUS.CLOSED, s.id]
  );
  return { ok: true, expected_cents: expected, counted_cents: counted, diff_cents: diff };
}

/**
 * Registra un movimiento de caja (ingreso o egreso). Payload: movementType, concept, amount (en pesos).
 * Los egresos de CAJERO requieren aprobación de ADMIN.
 * @param {string} actorEmail - Email del usuario
 * @param {{ movementType: string, concept: string, amount: number }} payload
 * @returns {Promise<{ ok: boolean, message?: string, requires_admin?: boolean }>}
 */
async function addMovement(actorEmail, payload) {
  const role = auth.getUserRole(actorEmail);
  if (!role) return { ok: false, message: MSG.USER_INVALID };
  if (role === ROLES.OPERADOR) return { ok: false, message: MSG.PERMISSION_DENIED };

  const siteId = await settingsSvc.getCurrentSiteId();
  const shift = db.get('SELECT id FROM shifts WHERE status=? AND site_id=? LIMIT 1', [SHIFT_STATUS.OPEN, siteId]);
  if (!shift) return { ok: false, message: MSG.OPEN_SHIFT_REQUIRED_MOVEMENTS };

  const type = String(payload.movementType || '').toUpperCase();
  if (![MOVEMENT_TYPE.INCOME, MOVEMENT_TYPE.EXPENSE].includes(type)) return { ok: false, message: MSG.MOVEMENT_TYPE_INVALID };

  const concept = String(payload.concept||'').trim();
  if (!concept) return { ok: false, message: MSG.CONCEPT_REQUIRED };

  const amountCents = Math.round(Number(payload.amount || 0) * 100);
  if (amountCents <= 0) return { ok: false, message: MSG.AMOUNT_INVALID };

  const requiresAdmin = (type === MOVEMENT_TYPE.EXPENSE && role === ROLES.CAJERO) ? 1 : 0;
  const approvedBy = (requiresAdmin === 0) ? actorEmail : null;
  const approvedAt = (requiresAdmin === 0) ? nowIso() : null;

  db.run(
    'INSERT INTO movements(id, site_id, shift_id, movement_type, concept, amount_cents, created_at, created_by, requires_admin, approved_by, approved_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
    [uuidv4(), siteId, shift.id, type, concept, amountCents, nowIso(), actorEmail, requiresAdmin, approvedBy, approvedAt]
  );
  return { ok: true, requires_admin: requiresAdmin === 1 };
}

/**
 * Aprueba o rechaza un movimiento pendiente (solo ADMIN).
 * @param {string} actorEmail - Email del administrador
 * @param {string} movementId - ID del movimiento
 * @param {boolean} [approve=true] - true = aprobar, false = rechazar
 * @returns {Promise<{ ok: boolean, message?: string }>}
 */
async function approveMovement(actorEmail, movementId, approve = true) {
  const role = auth.getUserRole(actorEmail);
  if (!role) return { ok: false, message: MSG.USER_INVALID };
  if (role !== ROLES.ADMIN) return { ok: false, message: MSG.PERMISSION_ADMIN_ONLY };

  const m = db.get('SELECT id, requires_admin FROM movements WHERE id=?', [movementId]);
  if (!m) return { ok: false, message: MSG.MOVEMENT_NOT_FOUND };
  if (Number(m.requires_admin || 0) !== 1) return { ok: false, message: MSG.MOVEMENT_NOT_PENDING };

  if (!approve) {
    db.run('UPDATE movements SET approved_by=?, approved_at=? WHERE id=?', ['REJECTED', nowIso(), movementId]);
    return { ok: true };
  }
  db.run('UPDATE movements SET approved_by=?, approved_at=? WHERE id=?', [actorEmail, nowIso(), movementId]);
  return { ok: true };
}

/**
 * Lista los movimientos del turno de caja abierto (solo ADMIN o CAJERO).
 * @param {string} actorEmail - Email del usuario
 * @returns {Promise<{ ok: boolean, message?: string, rows?: Array }>}
 */
async function listMovementsForShift(actorEmail) {
  const role = auth.getUserRole(actorEmail);
  if (!role) return { ok: false, message: MSG.USER_INVALID };
  if (role === ROLES.OPERADOR) return { ok: false, message: MSG.PERMISSION_DENIED };
  const siteId = await settingsSvc.getCurrentSiteId();
  const shift = db.get('SELECT id FROM shifts WHERE status=? AND site_id=? LIMIT 1', [SHIFT_STATUS.OPEN, siteId]);
  if (!shift) return { ok: true, rows: [] };
  const rows = db.all(
    `SELECT id, movement_type, concept, amount_cents, created_at, created_by, requires_admin, approved_by, approved_at,
            (CASE WHEN approved_by IS NOT NULL AND trim(COALESCE(approved_by,''))<>'' THEN 1 ELSE 0 END) AS is_approved
     FROM movements WHERE shift_id=? ORDER BY created_at DESC`,
    [shift.id]
  );
  return { ok:true, rows };
}

async function getExpectedCashForShift(shiftId) {
  const shift = db.get('SELECT opening_cents FROM shifts WHERE id=?', [shiftId]);
  const opening = Number(shift?.opening_cents||0);
  const tx = db.get(
    `SELECT COALESCE(SUM(amount_cents),0) AS total
     FROM transactions WHERE shift_id=? AND COALESCE(status,'VALID')=?`,
    [shiftId, TX_STATUS.VALID]
  );
  const income = db.get(
    `SELECT COALESCE(SUM(amount_cents),0) AS total FROM movements
     WHERE shift_id=? AND movement_type=?`,
    [shiftId, MOVEMENT_TYPE.INCOME]
  );
  const expense = db.get(
    `SELECT COALESCE(SUM(amount_cents),0) AS total FROM movements
     WHERE shift_id=? AND movement_type=?
       AND (requires_admin=0 OR approved_by IS NOT NULL) AND COALESCE(approved_by,'')!='REJECTED'`,
    [shiftId, MOVEMENT_TYPE.EXPENSE]
  );
  return opening + Number(tx?.total||0) + Number(income?.total||0) - Number(expense?.total||0);
}

/**
 * Resumen de caja del día o del turno abierto: ingresos, egresos, conteo de transacciones.
 * @param {string} actorEmail - Email del usuario
 * @returns {Promise<{ ok: boolean, message?: string, summary?: object }>}
 */
async function getTodaySummary(actorEmail) {
  const role = auth.getUserRole(actorEmail);
  if (!role) return { ok: false, message: MSG.USER_INVALID };
  if (role === ROLES.OPERADOR) return { ok: false, message: MSG.PERMISSION_DENIED };

  const { start, end } = todayRange();
  const siteId = await settingsSvc.getCurrentSiteId();
  const shift = db.get('SELECT id, opening_cents FROM shifts WHERE status=? AND site_id=? LIMIT 1', [SHIFT_STATUS.OPEN, siteId]);

  // Regla: si hay turno abierto, el resumen se hace por turno; si no, por hoy.
  let txWhere = 'created_at >= ? AND created_at <= ?';
  let txParams = [start, end];
  if (shift) {
    txWhere = 'shift_id = ?';
    txParams = [shift.id];
  }

  // Transacciones válidas (no anuladas)
  const parking = db.get(
    `SELECT COALESCE(SUM(amount_cents),0) AS total, COUNT(1) AS c
     FROM transactions WHERE ${txWhere} AND COALESCE(status,'VALID')='VALID'`,
    txParams
  );

  // Movimientos por el mismo alcance (turno o día)
  let movWhere = 'created_at >= ? AND created_at <= ?';
  let movParams = [start, end];
  if (shift) {
    movWhere = 'shift_id = ?';
    movParams = [shift.id];
  }

  const extra = db.get(
    `SELECT COALESCE(SUM(amount_cents),0) AS total FROM movements
     WHERE movement_type=? AND ${movWhere}`,
    [MOVEMENT_TYPE.INCOME, ...movParams]
  );
  const exp = db.get(
    `SELECT COALESCE(SUM(amount_cents),0) AS total FROM movements
     WHERE movement_type=? AND ${movWhere}
       AND (requires_admin=0 OR approved_by IS NOT NULL) AND COALESCE(approved_by,'')!='REJECTED'`,
    [MOVEMENT_TYPE.EXPENSE, ...movParams]
  );

  const parking_income_cents = Number(parking?.total || 0);
  const extra_income_cents = Number(extra?.total || 0);
  const expenses_cents = Number(exp?.total || 0);
  const total_in_cents = parking_income_cents + extra_income_cents;
  const net_cents = total_in_cents - expenses_cents;

  // Conteos de facturas/tickets
  const txCountToday = db.get(
    `SELECT COUNT(1) AS c FROM transactions
     WHERE created_at BETWEEN ? AND ? AND COALESCE(status,'VALID')='VALID'`,
    [start, end]
  );
  const tx_count_today = Number(txCountToday?.c || 0);

  let tx_count_shift = 0;
  if (shift) {
    const txCountShift = db.get(
      `SELECT COUNT(1) AS c FROM transactions WHERE shift_id=? AND COALESCE(status,'VALID')='VALID'`,
      [shift.id]
    );
    tx_count_shift = Number(txCountShift?.c || 0);
  }

  return {
    ok: true,
    summary: {
      parking_income_cents,
      extra_income_cents,
      expenses_cents,
      total_in_cents,
      net_cents,
      tx_count_today,
      tx_count_shift,
      opening_cents: Number(shift?.opening_cents || 0),
      expected_cash_cents: shift ? await getExpectedCashForShift(shift.id) : null,
    }
  };
}

/**
 * Reporte de transacciones (cobros) en un rango de fechas. range: { from, to } en ISO.
 * @param {string} actorEmail - Email del usuario
 * @param {{ from: string, to: string }} range
 * @returns {Promise<{ ok: boolean, message?: string, rows?: Array }>}
 */
async function reportTransactions(actorEmail, range) {
  const role = auth.getUserRole(actorEmail);
  if (!role) return { ok: false, message: MSG.USER_INVALID };
  if (role === ROLES.OPERADOR) return { ok: false, message: MSG.PERMISSION_DENIED };

  const from = range?.from;
  const to = range?.to;
  if (!from || !to) return { ok: false, message: MSG.RANGE_INVALID };

  const rows = db.all(
    `SELECT t.id, t.site_id, s.name AS site_name, t.ticket_no, t.plate, t.vehicle_type,
            t.entry_time, t.exit_time, t.minutes, t.billed_minutes,
            t.amount_cents, t.payment_method, t.status, t.voided_at, t.voided_by, t.void_reason, t.created_at
     FROM transactions t
     LEFT JOIN sites s ON s.id=t.site_id
     WHERE t.created_at >= ? AND t.created_at <= ?
     ORDER BY t.created_at DESC`,
    [from, to]
  );

  return { ok: true, rows };
}

/**
 * Reporte de movimientos de caja en un rango de fechas. range: { from, to } en ISO.
 * @param {string} actorEmail - Email del usuario
 * @param {{ from: string, to: string }} range
 * @returns {Promise<{ ok: boolean, message?: string, rows?: Array }>}
 */
async function reportMovements(actorEmail, range) {
  const role = auth.getUserRole(actorEmail);
  if (!role) return { ok: false, message: MSG.USER_INVALID };
  if (role === ROLES.OPERADOR) return { ok: false, message: MSG.PERMISSION_DENIED };

  const from = range?.from;
  const to = range?.to;
  if (!from || !to) return { ok: false, message: MSG.RANGE_INVALID };

  const rows = db.all(
    `SELECT m.site_id, s.name AS site_name, m.movement_type, m.concept, m.amount_cents, m.created_at, m.created_by,
            m.requires_admin, m.approved_by, m.approved_at
     FROM movements m
     LEFT JOIN sites s ON s.id=m.site_id
     WHERE m.created_at >= ? AND m.created_at <= ?
     ORDER BY m.created_at DESC`,
    [from, to]
  );

  return { ok: true, rows };
}

/** Dashboard: ocupados, capacidad, libres, ingresos del día por sede actual */
async function getDashboard(actorEmail) {
  const role = auth.getUserRole(actorEmail);
  if (!role) return { ok: false, message: MSG.USER_INVALID };

  const siteId = await settingsSvc.getCurrentSiteId();
  const site = db.get('SELECT id, name, capacity_max FROM sites WHERE id=?', [siteId]);
  const ocupados = db.get('SELECT COUNT(1) AS c FROM vehicles WHERE site_id=? AND status=?', [siteId, VEHICLE_STATUS.ACTIVE]);
  const count = Number(ocupados?.c || 0);
  const capacity_max = site?.capacity_max != null && site.capacity_max !== '' ? Number(site.capacity_max) : null;
  const libres = capacity_max != null && capacity_max > 0 ? Math.max(0, capacity_max - count) : null;

  const { start, end } = todayRange();
  const ing = db.get(
    `SELECT COALESCE(SUM(amount_cents),0) AS total FROM transactions
     WHERE site_id=? AND created_at BETWEEN ? AND ? AND COALESCE(status,'VALID')=?`,
    [siteId, start, end, TX_STATUS.VALID]
  );
  const ingresos_hoy_cents = Number(ing?.total || 0);

  return {
    ok: true,
    dashboard: {
      site_id: siteId,
      site_name: site?.name || siteId,
      ocupados: count,
      capacity_max,
      libres,
      ingresos_hoy_cents,
    },
  };
}

/**
 * Exporta reporte a CSV (transacciones o movimientos). type: 'tx' | 'mov', from/to en ISO.
 * @param {string} actorEmail - Email del usuario
 * @param {{ type: string, from: string, to: string }} opts
 * @returns {Promise<{ ok: boolean, message?: string, csv?: string, filename?: string }>}
 */
async function exportReportAsCsv(actorEmail, { type, from, to }) {
  const role = auth.getUserRole(actorEmail);
  if (!role) return { ok: false, message: MSG.USER_INVALID };
  if (role === ROLES.OPERADOR) return { ok: false, message: MSG.PERMISSION_DENIED };
  if (!from || !to) return { ok: false, message: MSG.RANGE_REQUIRED };

  if (type === 'tx') {
    const res = await reportTransactions(actorEmail, { from, to });
    if (!res.ok) return res;
    const headers = 'Ticket#,Placa,Tipo,Entrada,Salida,Min,Min Cobrado,Total (centavos),Pago,Estado,Fecha';
    const lines = [headers, ...(res.rows || []).map(r =>
      [
        r.ticket_no ?? '',
        r.plate ?? '',
        r.vehicle_type ?? '',
        r.entry_time ?? '',
        r.exit_time ?? '',
        r.minutes ?? '',
        r.billed_minutes ?? '',
        r.amount_cents ?? '',
        r.payment_method ?? '',
        r.status ?? '',
        r.created_at ?? '',
      ].map(csvCell).join(',')
    )];
    const fromShort = String(from).slice(0, 10);
    const toShort = String(to).slice(0, 10);
    return { ok: true, csv: lines.join('\r\n'), filename: `transacciones_${fromShort}_${toShort}.csv` };
  }
  if (type === 'mov') {
    const res = await reportMovements(actorEmail, { from, to });
    if (!res.ok) return res;
    const headers = 'Sede,Tipo,Concepto,Monto (centavos),Fecha,Creado por,Aprobado por';
    const lines = [headers, ...(res.rows || []).map(r =>
      [
        r.site_name ?? '',
        r.movement_type ?? '',
        r.concept ?? '',
        r.amount_cents ?? '',
        r.created_at ?? '',
        r.created_by ?? '',
        r.approved_by ?? '',
      ].map(csvCell).join(',')
    )];
    const fromShort = String(from).slice(0, 10);
    const toShort = String(to).slice(0, 10);
    return { ok: true, csv: lines.join('\r\n'), filename: `movimientos_${fromShort}_${toShort}.csv` };
  }
  return { ok: false, message: MSG.REPORT_TYPE_INVALID };
}

/** Exportar reporte a Excel (.xlsx) (transacciones o movimientos). Devuelve { ok, buffer, filename } o { ok: false, message }. */
async function exportReportAsExcel(actorEmail, { type, from, to }) {
  const role = auth.getUserRole(actorEmail);
  if (!role) return { ok: false, message: MSG.USER_INVALID };
  if (role === ROLES.OPERADOR) return { ok: false, message: MSG.PERMISSION_DENIED };
  if (!from || !to) return { ok: false, message: MSG.RANGE_REQUIRED };

  const wb = new ExcelJS.Workbook();
  let filename;
  // Cada valor se escribe como dato (nunca como fórmula).
  const addSheet = (name, headers, rows) => {
    const ws = wb.addWorksheet(name);
    ws.addRow(headers);
    rows.forEach((r) => ws.addRow(r));
  };

  if (type === 'tx') {
    const res = await reportTransactions(actorEmail, { from, to });
    if (!res.ok) return res;
    const headers = ['Ticket#', 'Placa', 'Tipo', 'Entrada', 'Salida', 'Min', 'Min Cobrado', 'Total (centavos)', 'Pago', 'Estado', 'Fecha'];
    const rows = (res.rows || []).map(r => [
      r.ticket_no ?? '',
      r.plate ?? '',
      r.vehicle_type ?? '',
      r.entry_time ?? '',
      r.exit_time ?? '',
      r.minutes ?? '',
      r.billed_minutes ?? '',
      r.amount_cents ?? '',
      r.payment_method ?? '',
      r.status ?? '',
      r.created_at ?? '',
    ]);
    addSheet('Cobros', headers, rows);
    const fromShort = String(from).slice(0, 10);
    const toShort = String(to).slice(0, 10);
    filename = `transacciones_${fromShort}_${toShort}.xlsx`;
  } else if (type === 'mov') {
    const res = await reportMovements(actorEmail, { from, to });
    if (!res.ok) return res;
    const headers = ['Sede', 'Tipo', 'Concepto', 'Monto (centavos)', 'Fecha', 'Creado por', 'Aprobado por'];
    const rows = (res.rows || []).map(r => [
      r.site_name ?? '',
      r.movement_type ?? '',
      r.concept ?? '',
      r.amount_cents ?? '',
      r.created_at ?? '',
      r.created_by ?? '',
      r.approved_by ?? '',
    ]);
    addSheet('Movimientos', headers, rows);
    const fromShort = String(from).slice(0, 10);
    const toShort = String(to).slice(0, 10);
    filename = `movimientos_${fromShort}_${toShort}.xlsx`;
  } else {
    return { ok: false, message: MSG.REPORT_TYPE_INVALID };
  }

  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  return { ok: true, buffer, filename };
}

module.exports = {
  getActiveShift,
  openShift,
  closeShift,
  addMovement,
  approveMovement,
  listMovementsForShift,
  getTodaySummary,
  reportTransactions,
  reportMovements,
  getDashboard,
  exportReportAsCsv,
  exportReportAsExcel,
};

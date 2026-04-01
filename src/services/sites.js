const { v4: uuidv4 } = require('uuid');
const db = require('./db');
const { nowIso } = require('./utils');

function list() {
  const rows = db.all(
    `SELECT id, name, address, next_ticket_no, is_active, capacity_max, created_at
     FROM sites ORDER BY created_at DESC`,
    []
  );
  return { ok: true, rows };
}

function create(payload) {
  const id = uuidv4();
  const name = String(payload?.name || '').trim() || 'Nueva sede';
  const address = String(payload?.address || '').trim() || null;
  const capacity_max = payload?.capacity_max != null && payload.capacity_max !== '' ? Number(payload.capacity_max) : null;
  db.run(
    'INSERT INTO sites(id, name, address, next_ticket_no, is_active, capacity_max, created_at) VALUES(?,?,?,?,?,?,?)',
    [id, name, address, 1, 1, capacity_max, nowIso()]
  );
  return { ok: true, id };
}

function update(id, payload) {
  const s = db.get('SELECT id FROM sites WHERE id=?', [id]);
  if (!s) return { ok: false, message: 'Sede no encontrada' };
  const name = String(payload?.name || '').trim() || 'Sede';
  const address = String(payload?.address || '').trim() || null;
  const is_active = payload?.is_active ? 1 : 0;
  const capacity_max = payload?.capacity_max != null && payload.capacity_max !== '' ? Number(payload.capacity_max) : null;
  db.run('UPDATE sites SET name=?, address=?, is_active=?, capacity_max=? WHERE id=?', [name, address, is_active, capacity_max, id]);
  return { ok: true };
}

module.exports = { list, create, update };


const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const { app } = require('electron');

let SQL;
let db;
let dbPath;

/**
 * Ruta absoluta del archivo de base de datos SQLite.
 * @returns {string|undefined}
 */
function getDbPath() { return dbPath; }

/**
 * Inicializa SQL.js, carga o crea la DB, aplica esquema y migraciones.
 * @returns {Promise<void>}
 */
async function init() {
  if (!SQL) {
    // locate wasm in node_modules
    const wasmPath = path.join(__dirname, '..', '..', 'node_modules', 'sql.js', 'dist');
    SQL = await initSqlJs({ locateFile: file => path.join(wasmPath, file) });
  }

  dbPath = path.join(app.getPath('userData'), 'mr-smartparking.db');

  let fileBuffer = null;
  if (fs.existsSync(dbPath)) {
    fileBuffer = fs.readFileSync(dbPath);
  }

  db = fileBuffer ? new SQL.Database(new Uint8Array(fileBuffer)) : new SQL.Database();
  ensureSchema();
  ensureMigrations();
  flushPersist();
}

function ensureSchema() {
  db.run(`
    PRAGMA foreign_keys = ON;

    -- Multi-sede (capacity_max = NULL sin límite)
    CREATE TABLE IF NOT EXISTS sites(
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      address TEXT,
      next_ticket_no INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1,
      capacity_max INTEGER,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS meta(
      key TEXT PRIMARY KEY,
      value TEXT
    );

    CREATE TABLE IF NOT EXISTS settings(
      key TEXT PRIMARY KEY,
      value TEXT
    );

    CREATE TABLE IF NOT EXISTS users(
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      role TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS shifts(
      id TEXT PRIMARY KEY,
      site_id TEXT,
      opened_by TEXT NOT NULL,
      opened_at TEXT NOT NULL,
      opening_cents INTEGER NOT NULL DEFAULT 0,
      closed_at TEXT,
      closing_cents INTEGER,
      closing_counted_cents INTEGER,
      closing_diff_cents INTEGER,
      closing_breakdown_json TEXT,
      status TEXT NOT NULL,
      FOREIGN KEY(opened_by) REFERENCES users(email),
      FOREIGN KEY(site_id) REFERENCES sites(id)
    );

    CREATE TABLE IF NOT EXISTS vehicles(
      id TEXT PRIMARY KEY,
      site_id TEXT,
      plate TEXT NOT NULL,
      vehicle_type TEXT NOT NULL,
      notes TEXT,
      entry_time TEXT NOT NULL,
      exit_time TEXT,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_vehicles_plate_status ON vehicles(plate, status);
    CREATE INDEX IF NOT EXISTS idx_vehicles_site_status ON vehicles(site_id, status);

    CREATE TABLE IF NOT EXISTS transactions(
      id TEXT PRIMARY KEY,
      site_id TEXT,
      shift_id TEXT NOT NULL,
      vehicle_id TEXT NOT NULL,
      plate TEXT NOT NULL,
      vehicle_type TEXT NOT NULL,
      entry_time TEXT NOT NULL,
      exit_time TEXT NOT NULL,
      minutes INTEGER NOT NULL,
      billed_minutes INTEGER NOT NULL,
      ticket_no INTEGER,
      amount_cents INTEGER NOT NULL,
      payment_method TEXT NOT NULL,
      subscriber_id TEXT,
      status TEXT NOT NULL DEFAULT 'VALID',
      voided_at TEXT,
      voided_by TEXT,
      void_reason TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY(shift_id) REFERENCES shifts(id),
      FOREIGN KEY(site_id) REFERENCES sites(id)
    );
    CREATE INDEX IF NOT EXISTS idx_tx_created ON transactions(created_at);
    CREATE INDEX IF NOT EXISTS idx_tx_plate ON transactions(plate);

    CREATE TABLE IF NOT EXISTS movements(
      id TEXT PRIMARY KEY,
      site_id TEXT,
      shift_id TEXT NOT NULL,
      movement_type TEXT NOT NULL, -- INCOME|EXPENSE
      concept TEXT NOT NULL,
      amount_cents INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      created_by TEXT NOT NULL,
      requires_admin INTEGER NOT NULL DEFAULT 0,
      approved_by TEXT,
      approved_at TEXT,
      FOREIGN KEY(shift_id) REFERENCES shifts(id),
      FOREIGN KEY(created_by) REFERENCES users(email),
      FOREIGN KEY(site_id) REFERENCES sites(id)
    );

    -- Abonados / mensualidades
    CREATE TABLE IF NOT EXISTS subscribers(
      id TEXT PRIMARY KEY,
      site_id TEXT,
      name TEXT NOT NULL,
      doc TEXT,
      phone TEXT,
      email TEXT,
      plan_type TEXT NOT NULL DEFAULT 'MONTHLY',
      valid_from TEXT NOT NULL,
      valid_until TEXT NOT NULL,
      special_rate_cents_per_hour INTEGER,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      FOREIGN KEY(site_id) REFERENCES sites(id)
    );
    CREATE INDEX IF NOT EXISTS idx_subscribers_site_active ON subscribers(site_id, is_active);

    CREATE TABLE IF NOT EXISTS subscriber_plates(
      id TEXT PRIMARY KEY,
      subscriber_id TEXT NOT NULL,
      plate TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(subscriber_id) REFERENCES subscribers(id)
    );
    CREATE INDEX IF NOT EXISTS idx_subscriber_plates_plate ON subscriber_plates(plate);

    -- Tarifas por horarios / rangos / tope diario
    CREATE TABLE IF NOT EXISTS tariff_profiles(
      id TEXT PRIMARY KEY,
      site_id TEXT,
      name TEXT NOT NULL,
      vehicle_type TEXT NOT NULL,
      rules_json TEXT NOT NULL,
      daily_cap_cents INTEGER,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      FOREIGN KEY(site_id) REFERENCES sites(id)
    );
    CREATE INDEX IF NOT EXISTS idx_tariff_profiles_site_active ON tariff_profiles(site_id, is_active);
  `);
}

const PERSIST_DEBOUNCE_MS = 400;

let persistTimer = null;

/**
 * Vuelca la base de datos en memoria al archivo en disco.
 */
function persist() {
  const data = db.export();
  fs.writeFileSync(dbPath, Buffer.from(data));
}

/**
 * Asegura que cualquier escritura pendiente se vuelque a disco (ej. antes de exportar).
 */
function flushPersist() {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
    persist();
  }
}

function schedulePersist() {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    persist();
  }, PERSIST_DEBOUNCE_MS);
}

/**
 * Ejecuta una consulta SELECT y devuelve todas las filas como array de objetos.
 * @param {string} sql - Sentencia SQL con placeholders ?
 * @param {Array} [params=[]] - Parámetros para los placeholders
 * @returns {Array<object>}
 */
function all(sql, params=[]) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}

/**
 * Ejecuta una consulta SELECT y devuelve la primera fila o null.
 * @param {string} sql - Sentencia SQL con placeholders ?
 * @param {Array} [params=[]] - Parámetros
 * @returns {object|null}
 */
function get(sql, params=[]) {
  const rows = all(sql, params);
  return rows[0] || null;
}

/**
 * Ejecuta una sentencia INSERT/UPDATE/DELETE y programa persistencia.
 * @param {string} sql - Sentencia SQL
 * @param {Array} [params=[]] - Parámetros
 */
function run(sql, params=[]) {
  db.run(sql, params);
  schedulePersist();
}

/**
 * Copia el archivo de base de datos al path indicado (exportar backup).
 * @param {string} filePath - Ruta destino
 */
function exportTo(filePath) {
  flushPersist();
  fs.copyFileSync(dbPath, filePath);
}

/**
 * Reemplaza la base de datos actual por la del archivo e reinicializa.
 * @param {string} filePath - Ruta del archivo .db
 * @returns {Promise<void>}
 */
async function importFrom(filePath) {
  fs.copyFileSync(filePath, dbPath);
  await init();
}

function tableHasColumn(table, col) {
  try {
    const res = db.exec(`PRAGMA table_info(${table});`);
    const rows = (res && res[0] && res[0].values) ? res[0].values : [];
    // columns: cid, name, type, notnull, dflt_value, pk
    return rows.some(r => String(r[1]).toLowerCase() === String(col).toLowerCase());
  } catch {
    return false;
  }
}

function getTableColumns(table) {
  try {
    const res = db.exec(`PRAGMA table_info(${table});`);
    const rows = (res && res[0] && res[0].values) ? res[0].values : [];
    return rows.map(r => String(r[1]));
  } catch {
    return [];
  }
}

// En algunos casos (DB vieja / SQL.js) el ALTER TABLE puede fallar silenciosamente.
// Esta función reconstruye la tabla manteniendo los datos existentes.
function rebuildTransactionsTable() {
  try {
    const existingCols = getTableColumns('transactions');
    if (!existingCols.length) return;

    // Esquema “nuevo” (compatible con v0.6+)
    db.run(`
      CREATE TABLE IF NOT EXISTS transactions_new(
        id TEXT PRIMARY KEY,
        site_id TEXT,
        shift_id TEXT NOT NULL,
        vehicle_id TEXT NOT NULL,
        plate TEXT NOT NULL,
        vehicle_type TEXT NOT NULL,
        entry_time TEXT NOT NULL,
        exit_time TEXT NOT NULL,
        minutes INTEGER NOT NULL,
        billed_minutes INTEGER NOT NULL,
        ticket_no INTEGER,
        amount_cents INTEGER NOT NULL,
        payment_method TEXT NOT NULL,
        subscriber_id TEXT,
        status TEXT NOT NULL DEFAULT 'VALID',
        voided_at TEXT,
        voided_by TEXT,
        void_reason TEXT,
        created_at TEXT NOT NULL
      );
    `);

    const desiredCols = [
      'id','site_id','shift_id','vehicle_id','plate','vehicle_type','entry_time','exit_time',
      'minutes','billed_minutes','ticket_no','amount_cents','payment_method','subscriber_id',
      'status','voided_at','voided_by','void_reason','created_at'
    ];

    const common = desiredCols.filter(c => existingCols.map(x=>x.toLowerCase()).includes(c.toLowerCase()));
    if (common.length) {
      db.run(`INSERT INTO transactions_new(${common.join(',')}) SELECT ${common.join(',')} FROM transactions;`);
    }

    // Backfills seguros
    if (!existingCols.map(x=>x.toLowerCase()).includes('billed_minutes')) {
      db.run('UPDATE transactions_new SET billed_minutes = minutes WHERE billed_minutes IS NULL');
    }
    db.run("UPDATE transactions_new SET status='VALID' WHERE status IS NULL");

    // Reemplazar tabla
    db.run('DROP TABLE transactions;');
    db.run('ALTER TABLE transactions_new RENAME TO transactions;');
    db.run('CREATE INDEX IF NOT EXISTS idx_tx_created ON transactions(created_at);');
    db.run('CREATE INDEX IF NOT EXISTS idx_tx_plate ON transactions(plate);');
  } catch {
    // si algo sale mal, no rompemos el arranque
    try { db.run('DROP TABLE IF EXISTS transactions_new;'); } catch {}
  }
}

function ensureMigrations() {
  // Ensure there is at least one site
  try {
    const hasSite = db.exec("SELECT id FROM sites LIMIT 1;");
    const rows = (hasSite && hasSite[0] && hasSite[0].values) ? hasSite[0].values : [];
    if (!rows || rows.length === 0) {
      db.run('INSERT INTO sites(id,name,address,next_ticket_no,is_active,capacity_max,created_at) VALUES(?,?,?,?,?,?,?)',
        ['site-1', 'Sede principal', null, 1, 1, null, new Date().toISOString()]
      );
    }
  } catch {}

  // Add new columns safely (idempotent)
  if (!tableHasColumn('shifts','site_id')) { try { db.run('ALTER TABLE shifts ADD COLUMN site_id TEXT'); } catch {} }
  if (!tableHasColumn('shifts','closing_counted_cents')) { try { db.run('ALTER TABLE shifts ADD COLUMN closing_counted_cents INTEGER'); } catch {} }
  if (!tableHasColumn('shifts','closing_diff_cents')) { try { db.run('ALTER TABLE shifts ADD COLUMN closing_diff_cents INTEGER'); } catch {} }
  if (!tableHasColumn('shifts','closing_breakdown_json')) { try { db.run('ALTER TABLE shifts ADD COLUMN closing_breakdown_json TEXT'); } catch {} }

  if (!tableHasColumn('vehicles','site_id')) { try { db.run('ALTER TABLE vehicles ADD COLUMN site_id TEXT'); } catch {} }

  if (!tableHasColumn('transactions','site_id')) { try { db.run('ALTER TABLE transactions ADD COLUMN site_id TEXT'); } catch {} }
  if (!tableHasColumn('transactions','subscriber_id')) { try { db.run('ALTER TABLE transactions ADD COLUMN subscriber_id TEXT'); } catch {} }

  if (!tableHasColumn('movements','site_id')) { try { db.run('ALTER TABLE movements ADD COLUMN site_id TEXT'); } catch {} }
  if (!tableHasColumn('movements','requires_admin')) { try { db.run('ALTER TABLE movements ADD COLUMN requires_admin INTEGER NOT NULL DEFAULT 0'); } catch {} }
  if (!tableHasColumn('movements','approved_by')) { try { db.run('ALTER TABLE movements ADD COLUMN approved_by TEXT'); } catch {} }
  if (!tableHasColumn('movements','approved_at')) { try { db.run('ALTER TABLE movements ADD COLUMN approved_at TEXT'); } catch {} }

  if (!tableHasColumn('transactions', 'ticket_no')) {
    try { db.run('ALTER TABLE transactions ADD COLUMN ticket_no INTEGER'); } catch {}
  }
  if (!tableHasColumn('transactions', 'billed_minutes')) {
    try { db.run('ALTER TABLE transactions ADD COLUMN billed_minutes INTEGER'); } catch {}
  }
  if (!tableHasColumn('transactions', 'status')) {
    try { db.run("ALTER TABLE transactions ADD COLUMN status TEXT NOT NULL DEFAULT 'VALID'"); } catch {}
  }
  if (!tableHasColumn('transactions', 'voided_at')) {
    try { db.run('ALTER TABLE transactions ADD COLUMN voided_at TEXT'); } catch {}
  }
  if (!tableHasColumn('transactions', 'voided_by')) {
    try { db.run('ALTER TABLE transactions ADD COLUMN voided_by TEXT'); } catch {}
  }
  if (!tableHasColumn('transactions', 'void_reason')) {
    try { db.run('ALTER TABLE transactions ADD COLUMN void_reason TEXT'); } catch {}
  }

  // -----------------------------
  // Abonados (compat con DB viejas)
  // -----------------------------
  if (!tableHasColumn('subscribers','site_id')) { try { db.run('ALTER TABLE subscribers ADD COLUMN site_id TEXT'); } catch {} }
  if (!tableHasColumn('subscribers','doc')) { try { db.run('ALTER TABLE subscribers ADD COLUMN doc TEXT'); } catch {} }
  if (!tableHasColumn('subscribers','phone')) { try { db.run('ALTER TABLE subscribers ADD COLUMN phone TEXT'); } catch {} }
  if (!tableHasColumn('subscribers','email')) { try { db.run('ALTER TABLE subscribers ADD COLUMN email TEXT'); } catch {} }
  if (!tableHasColumn('subscribers','plan_type')) { try { db.run("ALTER TABLE subscribers ADD COLUMN plan_type TEXT NOT NULL DEFAULT 'MONTHLY'"); } catch {} }
  if (!tableHasColumn('subscribers','valid_from')) { try { db.run('ALTER TABLE subscribers ADD COLUMN valid_from TEXT'); } catch {} }
  if (!tableHasColumn('subscribers','valid_until')) { try { db.run('ALTER TABLE subscribers ADD COLUMN valid_until TEXT'); } catch {} }
  if (!tableHasColumn('subscribers','special_rate_cents_per_hour')) { try { db.run('ALTER TABLE subscribers ADD COLUMN special_rate_cents_per_hour INTEGER'); } catch {} }
  if (!tableHasColumn('subscribers','is_active')) { try { db.run('ALTER TABLE subscribers ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1'); } catch {} }
  if (!tableHasColumn('subscribers','created_at')) { try { db.run('ALTER TABLE subscribers ADD COLUMN created_at TEXT'); } catch {} }

  // Si vienes de una DB vieja donde había subscribers.plate / subscribers.plates_csv,
  // creamos entradas en subscriber_plates para que el módulo de abonados funcione.
  try {
    const platesCount = get('SELECT COUNT(1) AS c FROM subscriber_plates');
    const c = Number(platesCount?.c || 0);
    if (c === 0) {
      const now = new Date().toISOString();
      if (tableHasColumn('subscribers','plates_csv')) {
        const rows = all("SELECT id, plates_csv FROM subscribers WHERE plates_csv IS NOT NULL AND TRIM(plates_csv)<>''");
        for (const r of rows) {
          const plates = String(r.plates_csv||'').split(',').map(x=>x.trim().toUpperCase()).filter(Boolean);
          for (const p of plates) {
            try { db.run('INSERT INTO subscriber_plates(id, subscriber_id, plate, created_at) VALUES(?,?,?,?)', [require('uuid').v4(), r.id, p, now]); } catch {}
          }
        }
      } else if (tableHasColumn('subscribers','plate')) {
        const rows = all("SELECT id, plate FROM subscribers WHERE plate IS NOT NULL AND TRIM(plate)<>''");
        for (const r of rows) {
          const p = String(r.plate||'').trim().toUpperCase();
          if (!p) continue;
          try { db.run('INSERT INTO subscriber_plates(id, subscriber_id, plate, created_at) VALUES(?,?,?,?)', [require('uuid').v4(), r.id, p, now]); } catch {}
        }
      }
    }
  } catch {}

  // -----------------------------
  // Tarifas (compat con DB viejas)
  // -----------------------------
  if (!tableHasColumn('tariff_profiles','site_id')) { try { db.run('ALTER TABLE tariff_profiles ADD COLUMN site_id TEXT'); } catch {} }
  if (!tableHasColumn('tariff_profiles','daily_cap_cents')) { try { db.run('ALTER TABLE tariff_profiles ADD COLUMN daily_cap_cents INTEGER'); } catch {} }
  if (!tableHasColumn('tariff_profiles','is_active')) { try { db.run('ALTER TABLE tariff_profiles ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1'); } catch {} }
  if (!tableHasColumn('tariff_profiles','created_at')) { try { db.run('ALTER TABLE tariff_profiles ADD COLUMN created_at TEXT'); } catch {} }
  if (!tableHasColumn('tariff_profiles','rules_json')) { try { db.run("ALTER TABLE tariff_profiles ADD COLUMN rules_json TEXT NOT NULL DEFAULT '{}' "); } catch {} }
  if (!tableHasColumn('tariff_profiles','vehicle_type')) { try { db.run("ALTER TABLE tariff_profiles ADD COLUMN vehicle_type TEXT NOT NULL DEFAULT 'CARRO'"); } catch {} }
  if (!tableHasColumn('tariff_profiles','name')) { try { db.run("ALTER TABLE tariff_profiles ADD COLUMN name TEXT NOT NULL DEFAULT 'Tarifa'"); } catch {} }

  // Capacidad máxima por sede (null = sin límite)
  if (!tableHasColumn('sites', 'capacity_max')) { try { db.run('ALTER TABLE sites ADD COLUMN capacity_max INTEGER'); } catch {} }

  // Tabla de reservas (opcional)
  try {
    db.run(`
      CREATE TABLE IF NOT EXISTS reservations(
        id TEXT PRIMARY KEY,
        site_id TEXT NOT NULL,
        plate TEXT NOT NULL,
        vehicle_type TEXT NOT NULL,
        start_time TEXT NOT NULL,
        end_time TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'PENDING',
        notes TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY(site_id) REFERENCES sites(id)
      );
      CREATE INDEX IF NOT EXISTS idx_reservations_site_status ON reservations(site_id, status);
      CREATE INDEX IF NOT EXISTS idx_reservations_plate ON reservations(plate);
    `);
  } catch {}

  // Si después de intentar ALTER TABLE aún faltan columnas críticas, reconstruimos la tabla.
  // Esto evita errores tipo: "table transactions has no column named subscriber_id".
  if (!tableHasColumn('transactions', 'subscriber_id') || !tableHasColumn('transactions', 'billed_minutes')) {
    rebuildTransactionsTable();
  }

  // Backfill site_id for legacy rows
  try {
    db.run("UPDATE shifts SET site_id='site-1' WHERE site_id IS NULL");
    db.run("UPDATE vehicles SET site_id='site-1' WHERE site_id IS NULL");
    db.run("UPDATE transactions SET site_id='site-1' WHERE site_id IS NULL");
    db.run("UPDATE movements SET site_id='site-1' WHERE site_id IS NULL");
    db.run("UPDATE subscribers SET site_id='site-1' WHERE site_id IS NULL");
    db.run("UPDATE tariff_profiles SET site_id='site-1' WHERE site_id IS NULL");
  } catch {}
}

module.exports = { init, getDbPath, persist, flushPersist, all, get, run, exportTo, importFrom };
const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');
const db = require('./db');
const { nowIso } = require('./utils');
const { ROLES } = require('./constants');
const MSG = require('./messages');

function hashPassword(password, salt) {
  const iter = 120000;
  const keylen = 32;
  const digest = 'sha256';
  const buf = crypto.pbkdf2Sync(password, salt, iter, keylen, digest);
  return `pbkdf2$${digest}$${iter}$${buf.toString('hex')}`;
}

function verifyPassword(password, salt, stored) {
  const hp = Buffer.from(hashPassword(password, salt));
  const st = Buffer.from(String(stored || ''));
  // timingSafeEqual lanza error si las longitudes difieren (p. ej. hash corrupto).
  if (hp.length !== st.length) return false;
  return crypto.timingSafeEqual(hp, st);
}

/** Contraseña temporal aleatoria (antes era siempre 123456 / admin123). */
function randomTempPassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(10);
  let out = '';
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}

const MIN_PASSWORD = 8;

/**
 * Obtiene el rol del usuario (para permisos en parking, cash, etc.).
 * @param {string} email - Email del usuario
 * @returns {string|null} - ROLES.ADMIN | ROLES.CAJERO | ROLES.OPERADOR o null si inválido
 */
function getUserRole(email) {
  const u = db.get('SELECT role, is_active FROM users WHERE email=?', [email]);
  if (!u || Number(u.is_active) !== 1) return null;
  return u.role;
}

/**
 * Exige que el actor sea administrador. Uso: permisos en operaciones admin-only.
 * @param {string} actorEmail - Email del usuario que ejecuta la acción
 * @returns {{ ok: boolean, message?: string, user?: object }}
 */
function requireAdmin(actorEmail) {
  const u = db.get('SELECT email, role, is_active FROM users WHERE email=?', [actorEmail]);
  if (!u || Number(u.is_active) !== 1) return { ok: false, message: MSG.USER_INVALID };
  if (u.role !== ROLES.ADMIN) return { ok: false, message: MSG.PERMISSION_ADMIN_ONLY };
  return { ok: true, user: u };
}

/**
 * Antes creaba admin@local / admin123 en CADA arranque si ese correo no existía
 * (o sea, también después de que el wizard lo renombrara), y cualquiera en la
 * red podía entrar como admin. Ahora no crea nada: si no hay usuarios, el
 * wizard de primera instalación obliga a crear el administrador con su clave.
 *
 * Instalaciones viejas: si todavía existe admin@local con la clave admin123,
 * se le pone una clave aleatoria (nadie la conoce) y se reactiva el wizard
 * para que el dueño defina la suya.
 * @returns {Promise<void>}
 */
async function ensureAdmin() {
  const legacy = db.get('SELECT email, password_hash, salt FROM users WHERE email=?', ['admin@local']);
  if (!legacy) return;
  if (!verifyPassword('admin123', legacy.salt, legacy.password_hash)) return;
  const salt = crypto.randomBytes(16).toString('hex');
  const password_hash = hashPassword(crypto.randomBytes(32).toString('hex'), salt);
  db.run('UPDATE users SET password_hash=?, salt=? WHERE email=?', [password_hash, salt, 'admin@local']);
  const others = db.get('SELECT COUNT(1) AS c FROM users WHERE email<>?', ['admin@local']);
  if (Number(others?.c || 0) > 0) {
    // Ya hay usuarios reales: el admin por defecto sobra, se desactiva.
    db.run('UPDATE users SET is_active=0 WHERE email=?', ['admin@local']);
  } else {
    // Es el único usuario: se vuelve a mostrar el wizard para crear el admin real.
    db.run('DELETE FROM meta WHERE key=?', [META_FIRST_RUN_WIZARD]);
  }
  console.warn('[auth] admin@local tenía la clave por defecto: se bloqueó. Usa el asistente de primera instalación.');
}

/**
 * Inicio de sesión. Valida email/contraseña y devuelve usuario y rol.
 * @param {string} email - Correo del usuario
 * @param {string} password - Contraseña
 * @returns {Promise<{ ok: boolean, message?: string, user?: { email: string, role: string } }>}
 */
async function login(email, password) {
  email = (email || '').trim().toLowerCase();
  const u = db.get('SELECT email, password_hash, salt, role, is_active FROM users WHERE email=?', [email]);
  if (!u || Number(u.is_active) !== 1) return { ok:false, message: MSG.LOGIN_FAILED };
  const ok = verifyPassword(password || '', u.salt, u.password_hash);
  if (!ok) return { ok:false, message: MSG.LOGIN_FAILED };
  return { ok:true, user:{ email:u.email, role:u.role } };
}

/**
 * Cambia la contraseña del usuario (exige contraseña actual).
 * @param {string} email - Correo del usuario
 * @param {string} oldPass - Contraseña actual
 * @param {string} newPass - Nueva contraseña
 * @returns {Promise<{ ok: boolean, message?: string }>}
 */
async function changePassword(email, oldPass, newPass) {
  email = (email || '').trim().toLowerCase();
  if (String(newPass || '').length < MIN_PASSWORD) {
    return { ok: false, message: `La contraseña debe tener al menos ${MIN_PASSWORD} caracteres.` };
  }
  const u = db.get('SELECT email, password_hash, salt FROM users WHERE email=?', [email]);
  if (!u) return { ok:false, message: MSG.USER_NOT_FOUND };
  if (!verifyPassword(oldPass || '', u.salt, u.password_hash)) return { ok:false, message: MSG.PASSWORD_CURRENT_WRONG };

  const salt = crypto.randomBytes(16).toString('hex');
  const password_hash = hashPassword(newPass || '', salt);
  db.run('UPDATE users SET password_hash=?, salt=? WHERE email=?', [password_hash, salt, email]);
  return { ok:true };
}

/**
 * Lista usuarios (solo ADMIN). Devuelve email, role, is_active, created_at.
 * @param {string} actorEmail - Email del administrador
 * @returns {Promise<{ ok: boolean, message?: string, rows?: Array }>}
 */
async function listUsers(actorEmail) {
  const perm = requireAdmin(actorEmail);
  if (!perm.ok) return perm;
  const rows = db.all('SELECT email, role, is_active, created_at FROM users ORDER BY created_at DESC');
  return { ok:true, rows };
}

/**
 * Crea un usuario (solo ADMIN). Payload: email, role, tempPassword (opcional).
 * @param {string} actorEmail - Email del administrador
 * @param {{ email: string, role: string, tempPassword?: string }} payload
 * @returns {Promise<{ ok: boolean, message?: string, tempPassword?: string }>}
 */
async function createUser(actorEmail, payload) {
  const perm = requireAdmin(actorEmail);
  if (!perm.ok) return perm;

  const email = (payload.email || '').trim().toLowerCase();
  const role = (payload.role || 'CAJERO').toUpperCase();
  if (!email.includes('@')) return { ok:false, message: MSG.EMAIL_INVALID };
  if (![ROLES.ADMIN, ROLES.CAJERO, ROLES.OPERADOR].includes(role)) return { ok: false, message: MSG.ROLE_INVALID };

  const exists = db.get('SELECT email FROM users WHERE email=?', [email]);
  if (exists) return { ok:false, message: MSG.USER_ALREADY_EXISTS };

  const tempPass = (payload.tempPassword || '').trim() || randomTempPassword();
  if (tempPass.length < MIN_PASSWORD) {
    return { ok: false, message: `La contraseña debe tener al menos ${MIN_PASSWORD} caracteres.` };
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const password_hash = hashPassword(tempPass, salt);

  db.run(
    'INSERT INTO users(id,email,password_hash,salt,role,is_active,created_at) VALUES(?,?,?,?,?,?,?)',
    [uuidv4(), email, password_hash, salt, role, 1, nowIso()]
  );
  return { ok:true, tempPassword: tempPass };
}

/**
 * Restablece la contraseña de un usuario a una temporal aleatoria (solo ADMIN).
 * @param {string} actorEmail - Email del administrador
 * @param {string} userEmail - Email del usuario a restablecer
 * @returns {Promise<{ ok: boolean, message?: string, tempPassword?: string }>}
 */
async function resetPassword(actorEmail, userEmail) {
  const perm = requireAdmin(actorEmail);
  if (!perm.ok) return perm;

  const email = (userEmail || '').trim().toLowerCase();
  const u = db.get('SELECT email FROM users WHERE email=?', [email]);
  if (!u) return { ok:false, message: MSG.USER_NOT_FOUND };

  const newPass = randomTempPassword();
  const salt = crypto.randomBytes(16).toString('hex');
  const password_hash = hashPassword(newPass, salt);
  db.run('UPDATE users SET password_hash=?, salt=? WHERE email=?', [password_hash, salt, email]);
  return { ok:true, tempPassword: newPass };
}

const META_FIRST_RUN_WIZARD = 'first_run_wizard_done';

/**
 * Indica si debe mostrarse el wizard de primera instalación (crear usuario administrador).
 * Se muestra si no hay usuarios o si el único es el antiguo admin@local.
 * @returns {Promise<{ showWizard: boolean }>}
 */
async function getFirstRunWizardStatus() {
  const row = db.get('SELECT value FROM meta WHERE key=?', [META_FIRST_RUN_WIZARD]);
  const done = row && String(row.value || '').trim() === '1';
  if (done) return { showWizard: false };
  const count = db.get('SELECT COUNT(1) AS c FROM users');
  const n = Number(count?.c || 0);
  const only = db.get('SELECT email FROM users LIMIT 1');
  // Mostrar wizard solo si: no hay usuarios, o el único es admin@local (para reemplazarlo)
  const needWizard = n === 0 || (n === 1 && only && only.email === 'admin@local');
  return { showWizard: needWizard };
}

/**
 * Crea o reemplaza el usuario administrador en la primera instalación.
 * Si no hay usuarios, crea uno nuevo. Si solo existe admin@local, lo reemplaza por el nuevo email/clave.
 * @param {string} email - Correo del administrador
 * @param {string} password - Contraseña
 * @returns {Promise<{ ok: boolean, message?: string }>}
 */
async function createFirstAdmin(email, password) {
  email = (email || '').trim().toLowerCase();
  if (!email || !email.includes('@')) return { ok: false, message: MSG.EMAIL_INVALID };
  const pwd = String(password || '').trim();
  if (pwd.length < MIN_PASSWORD) return { ok: false, message: `La contraseña debe tener al menos ${MIN_PASSWORD} caracteres.` };

  const count = db.get('SELECT COUNT(1) AS c FROM users');
  const n = Number(count?.c || 0);

  if (n === 0) {
    const salt = crypto.randomBytes(16).toString('hex');
    const password_hash = hashPassword(pwd, salt);
    db.run(
      'INSERT INTO users(id,email,password_hash,salt,role,is_active,created_at) VALUES(?,?,?,?,?,?,?)',
      [uuidv4(), email, password_hash, salt, ROLES.ADMIN, 1, nowIso()]
    );
  } else if (n === 1) {
    const only = db.get('SELECT id, email FROM users LIMIT 1');
    if (only && only.email === 'admin@local') {
      const salt = crypto.randomBytes(16).toString('hex');
      const password_hash = hashPassword(pwd, salt);
      db.run('UPDATE users SET email=?, password_hash=?, salt=? WHERE email=?', [email, password_hash, salt, 'admin@local']);
    } else {
      return { ok: false, message: 'Ya hay usuarios configurados. Usa la pantalla de inicio de sesión.' };
    }
  } else {
    return { ok: false, message: 'Ya hay usuarios configurados. Usa la pantalla de inicio de sesión.' };
  }

  db.run('INSERT OR REPLACE INTO meta(key, value) VALUES(?,?)', [META_FIRST_RUN_WIZARD, '1']);
  return { ok: true };
}

const RESET_FILE_NAME = 'RESTABLECER_ADMIN.txt';

/**
 * Recuperación de la clave del administrador.
 * Antes: un botón en el login ponía admin123 al primer admin SIN pedir nada.
 * Ahora: solo funciona si existe el archivo RESTABLECER_ADMIN.txt en la carpeta
 * de datos de la app. Crear ese archivo exige acceso al sistema operativo de
 * ESTE PC (no se puede hacer desde la red ni desde la pantalla de login).
 * La clave nueva es aleatoria y el archivo se borra tras usarlo.
 * @param {string} userDataPath - Carpeta userData de Electron
 * @returns {{ ok: boolean, message?: string, email?: string, tempPassword?: string }}
 */
function resetFirstAdminPassword(userDataPath) {
  const fs = require('fs');
  const path = require('path');
  const marker = path.join(String(userDataPath || ''), RESET_FILE_NAME);
  if (!userDataPath || !fs.existsSync(marker)) {
    return {
      ok: false,
      message:
        `Por seguridad, para restablecer la clave crea un archivo vacío llamado ${RESET_FILE_NAME} ` +
        `en esta carpeta del PC y vuelve a pulsar el botón: ${userDataPath}`,
    };
  }
  const admin = db.get('SELECT email FROM users WHERE role=? AND is_active=1 ORDER BY created_at ASC LIMIT 1', [ROLES.ADMIN]);
  if (!admin) return { ok: false, message: 'No hay usuario administrador en el sistema.' };
  const tempPassword = randomTempPassword();
  const salt = crypto.randomBytes(16).toString('hex');
  const password_hash = hashPassword(tempPassword, salt);
  db.run('UPDATE users SET password_hash=?, salt=? WHERE email=?', [password_hash, salt, admin.email]);
  try { fs.unlinkSync(marker); } catch {}
  return { ok: true, email: admin.email, tempPassword };
}

module.exports = {
  ensureAdmin,
  login,
  changePassword,
  listUsers,
  createUser,
  resetPassword,
  requireAdmin,
  getUserRole,
  getFirstRunWizardStatus,
  createFirstAdmin,
  resetFirstAdminPassword,
};

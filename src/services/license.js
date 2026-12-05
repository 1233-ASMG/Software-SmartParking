const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const MSG = require('./messages');

// ✅ Debe coincidir con el software_id en tu ecommerce (Parqueadero = 3)
// Si re-usas este sistema para otros softwares, cambia este ID.
const SOFTWARE_ID = 3;

// ✅ Debe coincidir con el major del software (v1 -> 1, v2 -> 2, etc.)
// Si el cliente compra upgrade, le generas otra licencia con major_max >= APP_MAJOR.
const APP_MAJOR = 1;

// 🔐 Public key (RS256) para verificar la licencia (JWT)
// IMPORTANTE: este public key debe corresponder al PRIVATE_KEY que usas en tu API.
// Puedes reemplazarlo por una variable de entorno si lo prefieres.
const LICENSE_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA3ACtZakO9r/InruVdwAb\nOkxin8HKL+g6rU+YWgF9RgScstrG3mn9TkomfqDAnTyG3PtM1G8NLniVpJ2b3Mmk\nsCxBH+xp1rHxwC5S7Uis6LBitx/CcKA2pP20WXoSfnmbp/l+JxGpZUHaDJtYgLwp\nNM9K2zSoZiwcPSmWQd1vLDlrawe1pTsSM5fggXW/ZATGtxJMRpzLXv1t6xFjkVh6\nI6IxhHwquD4Nt7V4rilD9gK3xfYRinY4Wd7eXtBAlYtqXrpRrnefjlG/Bic/gBiP\nW3HUz815KG8QySL1xQmCKcaTl6VuOyQZc5nLv0DWQiAWZqsQ7KZPBj8tpuNkP5Qe\nJwIDAQAB\n-----END PUBLIC KEY-----`;
// Llaves aceptadas. La primera es la original (su privada se perdió): se deja
// para que las licencias ya emitidas sigan valiendo. Las nuevas se firman con
// la llave de LICENSE_PUBLIC_KEYS_EXTRA (pareja de SMARTPARKING_LICENCIA_PRIVADA
// en Vercel). Para agregar una llave, pega su PEM público en esa lista.
const LICENSE_PUBLIC_KEYS_EXTRA = [
  // 2026-12-05: pareja de SMARTPARKING_LICENCIA_PRIVADA en Vercel (sha256 SPKI f1fbf730facd7e35).
  `-----BEGIN PUBLIC KEY-----\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAs4a/KtGJ3UnAH17xMH3z\nCrI0n7jfMpNekFb/UpTCJuB6eDI5cmi8l/J+eCd2sCm6dKMGUG5KVBqMROHXah08\naHg4XWKBr3nMqT9KDkkitqRMreerE+1b8YiJHfDZffLBI56CRGJGUqNGorIa7gCw\nK6WTWi3iFt+79MVAmgVdOQMaGkerQGWmn/WBlpbhE/OFWplte3rD8lrtwdzDTHbX\nth/afbdLAKMBvbihJT/h8ldgo+YWbBihoRyzqNpWP2gxFCk0fQUbMHvZaYqADbZ1\n+kfwltzK0P44DIuDiA3Sg6nT7gdGYEf23hgP24w/0LHHirn8U2bG3roX9KWj0hxt\nqwIDAQAB\n-----END PUBLIC KEY-----`,
];
let publicKeysInUse = [LICENSE_PUBLIC_KEY, ...LICENSE_PUBLIC_KEYS_EXTRA];

// Margen para relojes que se corrigen solos (NTP, cambio de hora): 1 día.
const CLOCK_TOLERANCE_MS = 24 * 60 * 60 * 1000;

const { execFileSync } = require('child_process');

/** MachineGuid de `reg query`, IOPlatformUUID de `ioreg` o machine-id de Linux. */
function parseRegMachineGuid(salida) {
  const m = /MachineGuid\s+REG_SZ\s+([0-9a-fA-F-]{36})/.exec(String(salida || ''));
  return m ? m[1].toLowerCase() : '';
}

function parseIoregUuid(salida) {
  const m = /"IOPlatformUUID"\s*=\s*"([0-9A-Fa-f-]{36})"/.exec(String(salida || ''));
  return m ? m[1].toLowerCase() : '';
}

function readTrim(fp) {
  try {
    return fs.readFileSync(fp, 'utf8').trim();
  } catch {
    return '';
  }
}

function osMachineSource(platform = process.platform) {
  try {
    if (platform === 'win32') {
      const reg = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
      return parseRegMachineGuid(execFileSync(reg,
        ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'],
        { encoding: 'utf8', windowsHide: true, timeout: 5000 }));
    }
    if (platform === 'darwin') {
      return parseIoregUuid(execFileSync('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'],
        { encoding: 'utf8', timeout: 5000 }));
    }
    return readTrim('/etc/machine-id') || readTrim('/var/lib/dbus/machine-id');
  } catch {
    return '';
  }
}

let machineSource = osMachineSource;

/**
 * Machine ID: 16 hex en mayúscula, a partir del identificador del sistema
 * operativo (MachineGuid / IOPlatformUUID / machine-id). No depende del
 * nombre del PC ni de las tarjetas de red: cambiar el hostname o una MAC (o
 * conectar una VPN) ya no cambia el ID, y copiar userData a otro PC no sirve.
 * Si el sistema no da un identificador, usa la fórmula anterior.
 */
function getMachineId() {
  const fuente = machineSource();
  if (fuente) {
    return crypto.createHash('sha256').update(`smartparking-equipo-v2|${fuente}`).digest('hex').slice(0, 16).toUpperCase();
  }
  return getLegacyMachineId();
}

/**
 * Fórmula anterior (hostname, plataforma, CPU y MACs). Solo para aceptar las
 * licencias ya emitidas con ese ID.
 */
function getLegacyMachineId() {
  // Combinamos varios identificadores para que sea estable por PC.
  const nics = os.networkInterfaces();
  const macs = [];
  for (const k of Object.keys(nics)) {
    for (const i of (nics[k] || [])) {
      if (i && i.mac && i.mac !== '00:00:00:00:00:00') macs.push(i.mac);
    }
  }

  // Solo datos estables: os.cpus() trae contadores de uso (times) y velocidad
  // actual (speed) que cambian a cada instante; usarlo completo hacía que el
  // Machine ID cambiara en cada llamada y ninguna licencia atada al PC validara.
  const cpus = os.cpus() || [];
  const cpuModelo = cpus.length ? String(cpus[0].model || '').trim() : '';
  const raw = [
    os.hostname(),
    os.platform(),
    os.arch(),
    `${cpuModelo}x${cpus.length}`,
    [...new Set(macs.map((m) => m.toLowerCase()))].sort().join(','),
  ].join('|');

  const hash = crypto.createHash('sha256').update(raw).digest('hex');
  // corto, pero suficiente
  return hash.slice(0, 16).toUpperCase();
}

function licenseFilePath(userDataPath) {
  return path.join(userDataPath, 'license.json');
}

function readLocalLicense(userDataPath) {
  try {
    const fp = licenseFilePath(userDataPath);
    if (!fs.existsSync(fp)) return null;
    const txt = fs.readFileSync(fp, 'utf8');
    const obj = JSON.parse(txt || '{}');
    return obj && typeof obj === 'object' ? obj : null;
  } catch {
    return null;
  }
}

function writeLocalLicense(userDataPath, data) {
  const fp = licenseFilePath(userDataPath);
  fs.writeFileSync(fp, JSON.stringify(data, null, 2), 'utf8');
}

/**
 * Verifica firma, emisor y vencimiento. El vencimiento se compara contra la
 * fecha más alta vista en este PC (`last_seen`), no solo contra el reloj:
 * atrasar el reloj de Windows no revive una licencia vencida.
 */
function verifyToken(token, lastSeenMs = 0) {
  const ahora = Math.max(Date.now(), Number(lastSeenMs) || 0);
  let ultimoError;
  for (const llave of publicKeysInUse) {
    try {
      return jwt.verify(token, llave, {
        algorithms: ['RS256'],
        issuer: 'mrsmartservice',
        clockTimestamp: Math.floor(ahora / 1000),
      });
    } catch (e) {
      ultimoError = e;
      // Firma de otra llave: probar la siguiente. Vencida o mal formada: no sirve con ninguna.
      if (!(e && e.name === 'JsonWebTokenError' && /signature/.test(String(e.message)))) throw e;
    }
  }
  throw ultimoError || new Error('invalid signature');
}

/** true si el reloj del PC está más de un día antes de la última fecha vista. */
function clockWentBack(lastSeenMs, now = Date.now()) {
  const visto = Number(lastSeenMs) || 0;
  return visto > 0 && now < visto - CLOCK_TOLERANCE_MS;
}

function machineMatches(payloadMid, ids) {
  return ids.some((id) => id && String(id).trim().toUpperCase() === payloadMid);
}

/**
 * @param {object} payload
 * @param {string|string[]} currentMachineIds ID actual (y el anterior, para licencias viejas)
 * @param {{ allowUnbound?: boolean }} opciones allowUnbound: solo para una licencia
 *   sin machine_id que ya estaba activada en este PC antes de esta versión.
 */
function validatePayload(payload, currentMachineIds, opciones = {}) {
  const sid = Number(payload?.sid);
  const majorMax = Number(payload?.major_max);
  if (!Number.isFinite(sid) || sid !== SOFTWARE_ID) {
    return { ok: false, message: MSG.LICENSE_WRONG_SOFTWARE };
  }
  if (!Number.isFinite(majorMax) || majorMax < APP_MAJOR) {
    return { ok: false, message: MSG.LICENSE_WRONG_VERSION };
  }
  const ids = Array.isArray(currentMachineIds) ? currentMachineIds : [currentMachineIds];
  const payloadMid = payload?.machine_id ? String(payload.machine_id).trim().toUpperCase() : '';
  if (!payloadMid) {
    // Una licencia sin equipo serviría en cualquier PC.
    return opciones.allowUnbound ? { ok: true } : { ok: false, message: MSG.LICENSE_NO_MACHINE };
  }
  if (!machineMatches(payloadMid, ids)) {
    return { ok: false, message: MSG.LICENSE_WRONG_MACHINE };
  }
  return { ok: true };
}

function getStatus(userDataPath) {
  const local = readLocalLicense(userDataPath);
  if (!local || !local.token) {
    return { ok: true, active: false };
  }
  const now = Date.now();
  if (clockWentBack(local.last_seen, now)) {
    return { ok: true, active: false, reason: MSG.LICENSE_CLOCK_BACK };
  }
  try {
    const payload = verifyToken(local.token, local.last_seen);
    const currentMid = getMachineId();
    const legacyMid = getLegacyMachineId();
    // Licencia sin equipo activada con una versión anterior: sigue valiendo solo
    // en el PC donde se activó (el ID quedó guardado en license.json).
    const allowUnbound = Boolean(local.machine_id) &&
      machineMatches(String(local.machine_id).trim().toUpperCase(), [currentMid, legacyMid]);
    const v = validatePayload(payload, [currentMid, legacyMid], { allowUnbound });
    if (!v.ok) return { ok: true, active: false, reason: v.message };
    if (!local.last_seen || now > Number(local.last_seen)) {
      try {
        writeLocalLicense(userDataPath, { ...local, last_seen: now });
      } catch {
        // Solo lectura: la licencia sigue activa.
      }
    }
    return {
      ok: true,
      active: true,
      payload,
      machine_id: local.machine_id,
      activated_at: local.activated_at,
    };
  } catch (e) {
    return { ok: true, active: false, reason: MSG.LICENSE_INVALID };
  }
}

/**
 * Activa la licencia guardando el token JWT en userData. Valida software, versión y máquina.
 * @param {string} userDataPath - Ruta de userData de Electron
 * @param {string} token - Token JWT de la licencia
 * @returns {{ ok: boolean, message?: string, machine_id?: string, payload?: object }}
 */
function activate(userDataPath, token) {
  if (!token || typeof token !== 'string') {
    return { ok: false, message: MSG.LICENSE_EMPTY };
  }
  const machineId = getMachineId();
  // Pegada desde un chat o un correo puede traer espacios o saltos de línea; un JWT no usa ninguno.
  token = token.replace(/\s+/g, '');
  if (!token) return { ok: false, message: MSG.LICENSE_EMPTY };
  try {
    const previa = readLocalLicense(userDataPath);
    if (previa && clockWentBack(previa.last_seen)) {
      return { ok: false, message: MSG.LICENSE_CLOCK_BACK };
    }
    const payload = verifyToken(token, previa?.last_seen);
    const v = validatePayload(payload, [machineId, getLegacyMachineId()]);
    if (!v.ok) return { ok: false, message: v.message };

    writeLocalLicense(userDataPath, {
      token,
      machine_id: machineId,
      activated_at: new Date().toISOString(),
      last_seen: Math.max(Date.now(), Number(previa?.last_seen) || 0),
    });

    return { ok: true, machine_id: machineId, payload };
  } catch (e) {
    return { ok: false, message: MSG.LICENSE_INVALID };
  }
}

/** Solo para pruebas (`node --test`): otra llave pública y otra fuente de ID. */
function _setForTests({ publicKey, source } = {}) {
  if (!process.env.NODE_TEST_CONTEXT) throw new Error('Solo en pruebas');
  if (publicKey) publicKeysInUse = Array.isArray(publicKey) ? publicKey : [publicKey];
  if (source !== undefined) machineSource = typeof source === 'function' ? source : () => source;
}

module.exports = {
  SOFTWARE_ID,
  APP_MAJOR,
  getMachineId,
  getLegacyMachineId,
  parseRegMachineGuid,
  parseIoregUuid,
  clockWentBack,
  validatePayload,
  getStatus,
  activate,
  _setForTests,
};

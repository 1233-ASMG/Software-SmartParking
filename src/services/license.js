/**
 * Licencia de MR SmartParking.
 *
 * - La licencia es un JWT RS256 firmado por el portal de URVICOD (iss mrsmartservice, sid 3).
 *   El portal firma con la llave nueva (2026-12-05, huella f1fbf730facd7e35). La original se
 *   sigue aceptando para que las licencias ya entregadas no dejen de valer (ver PUBLIC_KEYS).
 * - Atrasar el reloj no revive una licencia vencida: se guarda la fecha más alta vista (last_seen).
 * - La licencia SIEMPRE va atada a un equipo (machine_id). El ID v2 sale del identificador
 *   que el sistema operativo asigna al instalarse (MachineGuid en Windows), no de la red
 *   ni del nombre del PC, así que no cambia al conectar un wifi o una VPN.
 * - Plan B: el cliente escribe su clave de producto y el programa se activa por internet
 *   una sola vez. Una vez al mes, si hay internet, pregunta si la licencia sigue vigente.
 * - license.json lleva un HMAC atado al equipo: editarlo o copiarlo a otro PC lo invalida.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const jwt = require('jsonwebtoken');
const MSG = require('./messages');

// ✅ Debe coincidir con el software_id del portal (Parqueadero = 3)
const SOFTWARE_ID = 3;

// ✅ Debe coincidir con el major del software (v1 -> 1, v2 -> 2, etc.)
const APP_MAJOR = 1;

// 🔐 Llaves públicas aceptadas (RS256). Las privadas solo están en el servidor del portal.
// - Original: con ella se emitieron las licencias hasta 0.5.2. ⚠️ Su privada quedó expuesta en el
//   historial de otro repositorio: cuando se hayan reemitido las licencias viejas, quitarla.
// - Nueva (2026-12-05, huella f1fbf730facd7e35): pareja de SMARTPARKING_LICENCIA_PRIVADA en Vercel.
const LICENSE_PUBLIC_KEY_ORIGINAL = `-----BEGIN PUBLIC KEY-----\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA3ACtZakO9r/InruVdwAb\nOkxin8HKL+g6rU+YWgF9RgScstrG3mn9TkomfqDAnTyG3PtM1G8NLniVpJ2b3Mmk\nsCxBH+xp1rHxwC5S7Uis6LBitx/CcKA2pP20WXoSfnmbp/l+JxGpZUHaDJtYgLwp\nNM9K2zSoZiwcPSmWQd1vLDlrawe1pTsSM5fggXW/ZATGtxJMRpzLXv1t6xFjkVh6\nI6IxhHwquD4Nt7V4rilD9gK3xfYRinY4Wd7eXtBAlYtqXrpRrnefjlG/Bic/gBiP\nW3HUz815KG8QySL1xQmCKcaTl6VuOyQZc5nLv0DWQiAWZqsQ7KZPBj8tpuNkP5Qe\nJwIDAQAB\n-----END PUBLIC KEY-----`;
const LICENSE_PUBLIC_KEY_NUEVA = `-----BEGIN PUBLIC KEY-----\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAs4a/KtGJ3UnAH17xMH3z\nCrI0n7jfMpNekFb/UpTCJuB6eDI5cmi8l/J+eCd2sCm6dKMGUG5KVBqMROHXah08\naHg4XWKBr3nMqT9KDkkitqRMreerE+1b8YiJHfDZffLBI56CRGJGUqNGorIa7gCw\nK6WTWi3iFt+79MVAmgVdOQMaGkerQGWmn/WBlpbhE/OFWplte3rD8lrtwdzDTHbX\nth/afbdLAKMBvbihJT/h8ldgo+YWbBihoRyzqNpWP2gxFCk0fQUbMHvZaYqADbZ1\n+kfwltzK0P44DIuDiA3Sg6nT7gdGYEf23hgP24w/0LHHirn8U2bG3roX9KWj0hxt\nqwIDAQAB\n-----END PUBLIC KEY-----`;
let publicKeysInUse = [LICENSE_PUBLIC_KEY_NUEVA, LICENSE_PUBLIC_KEY_ORIGINAL];

// Margen para relojes que se corrigen solos (NTP, cambio de hora): 1 día.
const CLOCK_TOLERANCE_MS = 24 * 60 * 60 * 1000;

/** Solo pruebas (node --test): verificar con otra llave. */
function useTestPublicKey(pem) {
  if (!process.env.NODE_TEST_CONTEXT) {
    throw new Error('La llave pública no se cambia en el programa instalado');
  }
  publicKeysInUse = Array.isArray(pem) ? pem : [pem];
}

const PORTAL_URL = 'https://urvicod-web.vercel.app';
const VERIFY_EVERY_MS = 30 * 24 * 3600 * 1000;
const TIMEOUT_MS = 15000;
const KEY_FORMAT = /^SMPK-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/;

// ---------------------------------------------------------------- ID del equipo

let hardwareCache = null;

function readIfExists(file) {
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    return '';
  }
}

/** MachineGuid de `reg query` e IOPlatformUUID de `ioreg`. */
function parseRegMachineGuid(salida) {
  const m = /MachineGuid\s+REG_SZ\s+([0-9a-fA-F-]{36})/.exec(String(salida || ''));
  return m ? m[1].toLowerCase() : '';
}

function parseIoregUuid(salida) {
  const m = /"IOPlatformUUID"\s*=\s*"([0-9A-Fa-f-]{36})"/.exec(String(salida || ''));
  return m ? m[1].toLowerCase() : '';
}

function systemId() {
  try {
    if (process.platform === 'win32') {
      // Ruta completa: un reg.exe puesto en otra carpeta del PATH no se ejecuta.
      const reg = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
      return parseRegMachineGuid(execFileSync(reg,
        ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64'],
        { encoding: 'utf8', windowsHide: true, timeout: 5000 }));
    }
    if (process.platform === 'darwin') {
      return parseIoregUuid(execFileSync('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'],
        { encoding: 'utf8', timeout: 5000 }));
    }
    return readIfExists('/etc/machine-id') || readIfExists('/var/lib/dbus/machine-id');
  } catch {
    return '';
  }
}

let testSource;

function hardwareId() {
  if (process.env.NODE_TEST_CONTEXT && testSource !== undefined) return testSource();
  if (process.env.NODE_TEST_CONTEXT && process.env.SMARTPARKING_HW_PRUEBA !== undefined) {
    return process.env.SMARTPARKING_HW_PRUEBA;
  }
  if (hardwareCache === null) hardwareCache = systemId();
  return hardwareCache;
}

/** Solo pruebas: olvida el identificador leído. */
function forgetHardware() {
  hardwareCache = null;
}

/**
 * Machine ID v1 (hasta 0.5.x): hostname, red y CPU. Cambiaba al conectar otra red o
 * renombrar el PC. Se sigue aceptando para licencias emitidas con él.
 */
function getLegacyMachineId() {
  const nics = os.networkInterfaces();
  const macs = [];
  for (const k of Object.keys(nics)) {
    for (const i of (nics[k] || [])) {
      if (i && i.mac && i.mac !== '00:00:00:00:00:00') macs.push(i.mac);
    }
  }
  const cpus = os.cpus() || [];
  const cpuModelo = cpus.length ? String(cpus[0].model || '').trim() : '';
  const raw = [
    os.hostname(),
    os.platform(),
    os.arch(),
    `${cpuModelo}x${cpus.length}`,
    [...new Set(macs.map((m) => m.toLowerCase()))].sort().join(','),
  ].join('|');
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16).toUpperCase();
}

/**
 * Machine ID v2 (16 hex en mayúscula): el que se envía al portal y va en la licencia.
 * @returns {string}
 */
function getMachineId() {
  const hw = hardwareId();
  if (!hw) return getLegacyMachineId();
  return crypto.createHash('sha256').update(`smartparking-equipo-v2|${hw}`).digest('hex').slice(0, 16).toUpperCase();
}

// ---------------------------------------------------------------- license.json (con HMAC)

function licenseFilePath(userDataPath) {
  return path.join(userDataPath, 'license.json');
}

const CAMPOS_FIRMADOS = ['token', 'machine_id', 'activated_at', 'last_seen', 'clave', 'estado', 'motivo', 'ultima_verificacion'];

function firmaLocal(datos) {
  const texto = JSON.stringify(CAMPOS_FIRMADOS.map((k) => (datos[k] === undefined ? null : datos[k])));
  // Se usa el ID v2; si el sistema no da identificador no se usa el v1 (cambia con la red y
  // dejaría la licencia "alterada" al conectar otro Wi-Fi).
  const llave = hardwareId() ? getMachineId() : 'sin-identificador';
  return crypto.createHmac('sha256', `smartparking-licencia|${llave}`).update(texto).digest('hex');
}

function readLocalLicense(userDataPath) {
  try {
    const fp = licenseFilePath(userDataPath);
    if (!fs.existsSync(fp)) return null;
    const obj = JSON.parse(fs.readFileSync(fp, 'utf8') || '{}');
    if (!obj || typeof obj !== 'object' || !obj.token) return null;
    // Archivos de 0.5.x (sin firma ni estado): se firman al leerlos y se consulta al servidor
    // en el siguiente arranque. Uno de 0.6 al que le quitaron la firma cuenta como alterado.
    if (!obj.firma && obj.estado !== undefined) return { alterado: true };
    if (!obj.firma) {
      writeLocalLicense(userDataPath, { ...obj, estado: 'vigente', motivo: null, ultima_verificacion: null });
      return readLocalLicense(userDataPath);
    }
    const esperada = Buffer.from(firmaLocal(obj), 'hex');
    const recibida = Buffer.from(String(obj.firma), 'hex');
    if (esperada.length !== recibida.length || !crypto.timingSafeEqual(esperada, recibida)) return { alterado: true };
    return obj;
  } catch {
    return null;
  }
}

function writeLocalLicense(userDataPath, data) {
  const limpio = {};
  for (const k of CAMPOS_FIRMADOS) limpio[k] = data[k] === undefined ? null : data[k];
  limpio.firma = firmaLocal(limpio);
  fs.writeFileSync(licenseFilePath(userDataPath), JSON.stringify(limpio, null, 2), { encoding: 'utf8', mode: 0o600 });
}

// ---------------------------------------------------------------- validación

/**
 * Verifica firma, emisor y vencimiento. El vencimiento se compara contra la fecha más alta
 * vista en este PC (last_seen), no solo contra el reloj.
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
 * @param {string[]} [currentMachineIds] ID actual y el anterior (licencias viejas)
 * @param {{ allowUnbound?: boolean }} [opciones] allowUnbound: solo para una licencia sin
 *   machine_id que ya estaba activada en este PC antes de 0.5.3.
 */
function validatePayload(payload, currentMachineIds = [getMachineId(), getLegacyMachineId()], opciones = {}) {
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
  if (!machineMatches(payloadMid, ids)) return { ok: false, message: MSG.LICENSE_WRONG_MACHINE };
  return { ok: true };
}

function remoteBlock(local) {
  if (local.estado === 'liberada') return MSG.LICENSE_RELEASED;
  if (local.estado === 'anulada' && local.motivo === 'fraude') return MSG.LICENSE_REVOKED;
  return null;
}

function getStatus(userDataPath) {
  const local = readLocalLicense(userDataPath);
  if (!local) return { ok: true, active: false };
  if (local.alterado) return { ok: true, active: false, reason: MSG.LICENSE_TAMPERED };
  const now = Date.now();
  if (clockWentBack(local.last_seen, now)) return { ok: true, active: false, reason: MSG.LICENSE_CLOCK_BACK };
  try {
    const payload = verifyToken(local.token, local.last_seen);
    const ids = [getMachineId(), getLegacyMachineId()];
    // Licencia sin equipo activada con una versión anterior: sigue valiendo solo en el PC
    // donde se activó (el ID quedó guardado en license.json, que va firmado).
    const allowUnbound = Boolean(local.machine_id) && machineMatches(String(local.machine_id).trim().toUpperCase(), ids);
    const v = validatePayload(payload, ids, { allowUnbound });
    if (!v.ok) return { ok: true, active: false, reason: v.message };
    const bloqueo = remoteBlock(local);
    if (bloqueo) return { ok: true, active: false, reason: bloqueo };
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
      machine_id: getMachineId(),
      activated_at: local.activated_at,
      clave: local.clave ? `SMPK-••••-••••-${String(local.clave).slice(-4)}` : null,
      aviso: local.estado === 'anulada' ? MSG.LICENSE_REVOKED_NOTICE : null,
    };
  } catch (e) {
    return { ok: true, active: false, reason: MSG.LICENSE_INVALID };
  }
}

/**
 * Activa la licencia guardando el token JWT en userData. Valida software, versión y máquina.
 * @param {string} userDataPath - Ruta de userData de Electron
 * @param {string} token - Token JWT de la licencia
 * @param {string|null} [clave] - Clave de producto con que se obtuvo (activación en línea)
 * @returns {{ ok: boolean, message?: string, machine_id?: string, payload?: object }}
 */
function activate(userDataPath, token, clave = null) {
  if (!token || typeof token !== 'string') {
    return { ok: false, message: MSG.LICENSE_EMPTY };
  }
  // Pegada desde un chat o un correo puede traer espacios o saltos de línea; un JWT no usa ninguno.
  token = token.replace(/\s+/g, '');
  if (!token) return { ok: false, message: MSG.LICENSE_EMPTY };
  try {
    const previa = readLocalLicense(userDataPath);
    const lastSeen = previa && !previa.alterado ? Number(previa.last_seen) || 0 : 0;
    if (clockWentBack(lastSeen)) return { ok: false, message: MSG.LICENSE_CLOCK_BACK };
    const payload = verifyToken(token, lastSeen);
    const v = validatePayload(payload);
    if (!v.ok) return { ok: false, message: v.message };
    const machineId = getMachineId();
    writeLocalLicense(userDataPath, {
      token,
      machine_id: machineId,
      activated_at: new Date().toISOString(),
      last_seen: Math.max(Date.now(), lastSeen),
      clave,
      estado: 'vigente',
      motivo: null,
      // Licencia manual: se consulta al servidor en el próximo arranque.
      ultima_verificacion: clave ? new Date().toISOString() : null,
    });
    return { ok: true, machine_id: machineId, payload };
  } catch (e) {
    return { ok: false, message: MSG.LICENSE_INVALID };
  }
}

// ---------------------------------------------------------------- activación en línea

/** true en el programa instalado (Electron empaquetado). En pruebas (node --test), false. */
function programaInstalado() {
  try {
    const electron = require('electron');
    return typeof electron === 'object' && !!(electron.app && electron.app.isPackaged);
  } catch {
    return false;
  }
}

function portalUrl() {
  // El portal solo se cambia en pruebas y desarrollo. En el programa instalado no: un servidor
  // falso no puede firmar licencias, pero sí podría responder "vigente" a una licencia liberada.
  const prueba = programaInstalado() ? '' : process.env.URVICOD_PORTAL_URL;
  return String(prueba || PORTAL_URL).replace(/\/+$/, '');
}

function normalizeKey(text) {
  const limpio = String(text || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (limpio.length !== 16) return String(text || '').trim().toUpperCase();
  return `${limpio.slice(0, 4)}-${limpio.slice(4, 8)}-${limpio.slice(8, 12)}-${limpio.slice(12)}`;
}

async function callPortal(accion, cuerpo, version) {
  let res;
  try {
    res = await fetch(`${portalUrl()}/api/activacion/${accion}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ producto: 'smartparking', version: String(version || ''), ...cuerpo }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'error',
    });
  } catch {
    return { ok: false, offline: true, message: MSG.LICENSE_OFFLINE };
  }
  let data = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  if (!res.ok || data.ok !== true) {
    const msg = typeof data.error === 'string' && data.error.length < 300 ? data.error : MSG.LICENSE_SERVER_ERROR;
    return { ok: false, message: msg };
  }
  return { ok: true, data };
}

/**
 * Activa con la clave de producto: el portal devuelve la licencia firmada para este equipo.
 * @returns {Promise<{ ok: boolean, message?: string }>}
 */
async function activateOnline(userDataPath, claveEscrita, version) {
  const clave = normalizeKey(claveEscrita);
  if (!KEY_FORMAT.test(clave)) return { ok: false, message: MSG.LICENSE_KEY_FORMAT };
  const r = await callPortal('activar', { clave, equipo: getMachineId() }, version);
  if (!r.ok) return r;
  if (typeof r.data.licencia !== 'string') return { ok: false, message: MSG.LICENSE_SERVER_ERROR };
  return activate(userDataPath, r.data.licencia, clave);
}

/** Libera la clave para activarla en otro computador y deja este sin licencia. */
async function releaseOnline(userDataPath, version) {
  const local = readLocalLicense(userDataPath);
  if (!local || local.alterado || !local.clave) return { ok: false, message: MSG.LICENSE_RELEASE_MANUAL };
  const r = await callPortal('liberar', { clave: local.clave, equipo: getMachineId() }, version);
  if (!r.ok) return r;
  writeLocalLicense(userDataPath, { ...local, estado: 'liberada', motivo: null, ultima_verificacion: new Date().toISOString() });
  return { ok: true };
}

/**
 * Pregunta al portal si la licencia sigue vigente, cada 30 días (o ya, si nunca se ha
 * preguntado o el reloj está atrasado). Sin internet no cambia nada.
 */
async function verifyIfDue(userDataPath, version, ahora = Date.now()) {
  const local = readLocalLicense(userDataPath);
  if (!local || local.alterado) return null;
  const ultima = local.ultima_verificacion ? Date.parse(local.ultima_verificacion) : NaN;
  if (Number.isFinite(ultima) && ultima <= ahora && ahora - ultima < VERIFY_EVERY_MS) return local;
  const r = await callPortal('verificar', { equipo: getMachineId(), clave: local.clave || '' }, version);
  if (!r.ok) return local;
  const estados = ['vigente', 'liberada', 'anulada', 'desconocida'];
  const estado = estados.includes(r.data.estado) ? r.data.estado : 'desconocida';
  const nuevo = {
    ...local,
    estado,
    motivo: typeof r.data.motivo === 'string' ? r.data.motivo : null,
    ultima_verificacion: new Date(ahora).toISOString(),
  };
  writeLocalLicense(userDataPath, nuevo);
  return nuevo;
}

module.exports = {
  SOFTWARE_ID,
  APP_MAJOR,
  getMachineId,
  getLegacyMachineId,
  getStatus,
  activate,
  activateOnline,
  releaseOnline,
  verifyIfDue,
  parseRegMachineGuid,
  parseIoregUuid,
  clockWentBack,
  validatePayload,
  // pruebas
  useTestPublicKey,
  forgetHardware,
  readLocalLicense,
  writeLocalLicense,
  _setForTests,
};

/** Solo para pruebas (`node --test`): otra llave pública y otra fuente de ID. */
function _setForTests({ publicKey: llave, source } = {}) {
  if (!process.env.NODE_TEST_CONTEXT) throw new Error('Solo en pruebas');
  if (llave) publicKeysInUse = Array.isArray(llave) ? llave : [llave];
  if (source !== undefined) testSource = typeof source === 'function' ? source : () => source;
}

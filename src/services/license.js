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

/**
 * Identificador único de la máquina (para validación de licencia).
 * @returns {string} Hash corto basado en hostname, plataforma, MAC, etc.
 */
function getMachineId() {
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

function verifyToken(token) {
  return jwt.verify(token, LICENSE_PUBLIC_KEY, {
    algorithms: ['RS256'],
    issuer: 'mrsmartservice',
  });
}

function validatePayload(payload, currentMachineId) {
  const sid = Number(payload?.sid);
  const majorMax = Number(payload?.major_max);
  if (!Number.isFinite(sid) || sid !== SOFTWARE_ID) {
    return { ok: false, message: MSG.LICENSE_WRONG_SOFTWARE };
  }
  if (!Number.isFinite(majorMax) || majorMax < APP_MAJOR) {
    return { ok: false, message: MSG.LICENSE_WRONG_VERSION };
  }
  const payloadMid = payload?.machine_id ? String(payload.machine_id).trim().toUpperCase() : null;
  if (payloadMid && currentMachineId) {
    const current = String(currentMachineId).trim().toUpperCase();
    if (current !== payloadMid) {
      return { ok: false, message: MSG.LICENSE_WRONG_MACHINE };
    }
  }
  return { ok: true };
}

function getStatus(userDataPath) {
  const local = readLocalLicense(userDataPath);
  if (!local || !local.token) {
    return { ok: true, active: false };
  }
  try {
    const payload = verifyToken(local.token);
    const currentMid = getMachineId();
    const v = validatePayload(payload, currentMid);
    if (!v.ok) return { ok: true, active: false, reason: v.message };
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
    const payload = verifyToken(token);
    const v = validatePayload(payload, machineId);
    if (!v.ok) return { ok: false, message: v.message };

    writeLocalLicense(userDataPath, {
      token,
      machine_id: machineId,
      activated_at: new Date().toISOString(),
    });

    return { ok: true, machine_id: machineId, payload };
  } catch (e) {
    return { ok: false, message: MSG.LICENSE_INVALID };
  }
}

module.exports = {
  SOFTWARE_ID,
  APP_MAJOR,
  getMachineId,
  getStatus,
  activate,
};

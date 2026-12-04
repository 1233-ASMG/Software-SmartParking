/**
 * Sesiones del lado del proceso principal (main).
 *
 * Antes cada acción se autorizaba con el email que mandaba la interfaz
 * (actorEmail), así que bastaba escribir el email del admin para actuar como él.
 * Ahora:
 *  - IPC local: la sesión se guarda en main al hacer login; el actorEmail que
 *    mande la interfaz se IGNORA y se reemplaza por el de la sesión.
 *  - LAN: el login devuelve un token aleatorio que expira; el cliente lo manda
 *    en la cabecera Authorization y el servidor lo traduce a email.
 */
const crypto = require('crypto');

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 h

// Métodos que reciben el actor como PRIMER parámetro.
// (El resto: o no reciben actor, o es auth:login.)
const NO_ACTOR_METHODS = new Set([
  'settings:get',
  'parking:active',
  'parking:findActiveByPlate',
  'parking:calcExit',
  'shift:getActive',
]);
const PUBLIC_METHODS = new Set(['auth:login']);

const lanTokens = new Map(); // token -> { email, expiresAt }
let localSession = null; // { email }

function newToken() {
  return crypto.randomBytes(32).toString('hex');
}

function createLanSession(email) {
  const token = newToken();
  lanTokens.set(token, { email, expiresAt: Date.now() + TOKEN_TTL_MS });
  return token;
}

function resolveLanToken(token) {
  if (!token || typeof token !== 'string') return null;
  const s = lanTokens.get(token);
  if (!s) return null;
  if (Date.now() > s.expiresAt) {
    lanTokens.delete(token);
    return null;
  }
  return s;
}

function setLocalSession(email) {
  localSession = email ? { email } : null;
}

function getLocalSession() {
  return localSession;
}

/** Reemplaza el actor que manda el cliente por el de la sesión. */
function bindActor(method, args, email) {
  if (NO_ACTOR_METHODS.has(method)) return args;
  const rest = args.slice(1);
  return [email, ...rest];
}

// --- Límite de intentos de login (por IP / origen) ---
const attempts = new Map(); // key -> { count, resetAt }
const MAX_FAILS = 5;
const WINDOW_MS = 5 * 60 * 1000;

function loginBlocked(key) {
  const a = attempts.get(key);
  if (!a) return false;
  if (Date.now() > a.resetAt) {
    attempts.delete(key);
    return false;
  }
  return a.count >= MAX_FAILS;
}

function registerLoginResult(key, ok) {
  if (ok) {
    attempts.delete(key);
    return;
  }
  const now = Date.now();
  const a = attempts.get(key);
  if (!a || now > a.resetAt) attempts.set(key, { count: 1, resetAt: now + WINDOW_MS });
  else a.count += 1;
}

module.exports = {
  NO_ACTOR_METHODS,
  PUBLIC_METHODS,
  createLanSession,
  resolveLanToken,
  setLocalSession,
  getLocalSession,
  bindActor,
  loginBlocked,
  registerLoginResult,
};

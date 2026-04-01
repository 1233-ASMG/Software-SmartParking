/**
 * Utilidades compartidas entre servicios.
 */

/**
 * @returns {string} ISO string de la fecha/hora actual
 */
function nowIso() {
  return new Date().toISOString();
}

/**
 * Normaliza placa: mayúsculas, sin espacios extra.
 * @param {string} p - Placa en bruto
 * @returns {string}
 */
function normalizePlate(p) {
  return (p || '').trim().toUpperCase().replace(/\s+/g, '');
}

module.exports = {
  nowIso,
  normalizePlate,
};

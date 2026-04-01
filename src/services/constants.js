/**
 * Constantes del sistema para evitar strings mágicos.
 */

/** Rol de usuario */
const ROLES = {
  ADMIN: 'ADMIN',
  CAJERO: 'CAJERO',
  OPERADOR: 'OPERADOR',
};

/** Estado de vehículo */
const VEHICLE_STATUS = {
  ACTIVE: 'ACTIVE',
  CLOSED: 'CLOSED',
};

/** Estado de turno */
const SHIFT_STATUS = {
  OPEN: 'OPEN',
  CLOSED: 'CLOSED',
};

/** Estado de transacción */
const TX_STATUS = {
  VALID: 'VALID',
  VOID: 'VOID',
};

/** Tipo de movimiento de caja */
const MOVEMENT_TYPE = {
  INCOME: 'INCOME',
  EXPENSE: 'EXPENSE',
};

/** Tipo de vehículo */
const VEHICLE_TYPE = {
  CARRO: 'CARRO',
  MOTO: 'MOTO',
};

/** Sede por defecto cuando no hay multi-sede */
const DEFAULT_SITE_ID = 'site-1';

/** Estado de reserva */
const RESERVATION_STATUS = {
  PENDING: 'PENDING',
  USED: 'USED',
  CANCELLED: 'CANCELLED',
  EXPIRED: 'EXPIRED',
};

module.exports = {
  ROLES,
  VEHICLE_STATUS,
  SHIFT_STATUS,
  TX_STATUS,
  MOVEMENT_TYPE,
  VEHICLE_TYPE,
  DEFAULT_SITE_ID,
  RESERVATION_STATUS,
};

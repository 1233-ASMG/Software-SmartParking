/**
 * Mensajes amigables para el usuario (evitar texto técnico en pantalla).
 * Uso: require('./messages').MSG_XXX en servicios.
 */
module.exports = {
  // Auth
  USER_INVALID: 'Usuario no reconocido o inactivo.',
  PERMISSION_DENIED: 'No tienes permiso para esta acción.',
  PERMISSION_ADMIN_ONLY: 'Solo un administrador puede realizar esta acción.',
  LOGIN_FAILED: 'Correo o contraseña incorrectos.',
  USER_NOT_FOUND: 'No existe un usuario con ese correo.',
  PASSWORD_CURRENT_WRONG: 'La contraseña actual no es correcta.',
  EMAIL_INVALID: 'Ingresa un correo electrónico válido.',
  USER_ALREADY_EXISTS: 'Ya hay un usuario registrado con ese correo.',
  ROLE_INVALID: 'Selecciona un rol válido (Administrador, Cajero u Operador).',

  // Parking / general
  PLATE_REQUIRED: 'Ingresa la placa del vehículo.',
  VEHICLE_TYPE_INVALID: 'Selecciona tipo de vehículo (Carro o Moto).',
  PARKING_FULL: 'Parqueadero lleno. No hay cupos disponibles.',
  PLATE_ALREADY_ACTIVE: 'Ya hay un vehículo registrado con esa placa.',
  VEHICLE_NOT_FOUND: 'Vehículo no encontrado.',
  VEHICLE_ALREADY_CLOSED: 'Este vehículo ya fue cerrado.',
  OPEN_SHIFT_REQUIRED: 'Debes abrir caja antes de cobrar.',
  OPEN_SHIFT_REQUIRED_MOVEMENTS: 'Debes abrir caja antes de registrar movimientos.',
  SHIFT_ALREADY_OPEN: 'Ya hay una caja abierta en esta sede.',
  NO_SHIFT_OPEN: 'No hay caja abierta.',
  ALREADY_PAID: 'Este vehículo ya fue cobrado anteriormente.',

  // Cash
  CONCEPT_REQUIRED: 'Escribe el concepto del movimiento.',
  AMOUNT_INVALID: 'Monto inválido.',
  MOVEMENT_NOT_PENDING: 'Este movimiento no requiere aprobación.',
  DATE_RANGE_REQUIRED: 'Selecciona el rango de fechas.',
  REPORT_TYPE_INVALID: 'Tipo de reporte inválido (cobros o movimientos).',

  // License
  LICENSE_INVALID: 'Licencia inválida o expirada.',
  LICENSE_WRONG_SOFTWARE: 'Esta licencia no corresponde a este software.',
  LICENSE_WRONG_VERSION: 'Esta licencia no cubre esta versión del programa.',
  LICENSE_WRONG_MACHINE: 'Esta licencia no es válida para este equipo.',
  LICENSE_NO_MACHINE: 'Esta licencia no está atada a un equipo. Pide una nueva con el Machine ID de este PC.',
  LICENSE_CLOCK_BACK: 'La fecha del computador está atrasada. Corrígela y vuelve a abrir el programa.',
  LICENSE_EMPTY: 'Pega la licencia que te envió el administrador.',
  LICENSE_KEY_FORMAT: 'La clave de producto tiene la forma SMPK-XXXX-XXXX-XXXX. Revísala.',
  LICENSE_OFFLINE: 'No hay conexión con el servidor de licencias. Revisa el internet o usa la activación manual.',
  LICENSE_SERVER_ERROR: 'El servidor de licencias no respondió bien. Intenta más tarde.',
  LICENSE_RELEASED: 'Esta licencia se liberó para usarla en otro computador. Actívala de nuevo con tu clave de producto.',
  LICENSE_REVOKED: 'Esta licencia fue anulada. Comunícate con URVICOD.',
  LICENSE_REVOKED_NOTICE: 'URVICOD anuló esta licencia: el programa sigue funcionando, pero ya no recibe actualizaciones.',
  LICENSE_TAMPERED: 'El archivo de licencia fue modificado o copiado de otro equipo. Activa de nuevo con tu clave de producto.',
  LICENSE_RELEASE_MANUAL: 'Esta licencia no se activó con clave de producto. Para moverla, pide el traslado a URVICOD.',

  // Tickets / reports
  TICKET_NOT_FOUND: 'Ticket no encontrado.',
  TICKET_ALREADY_VOID: 'Este ticket ya está anulado.',
  VOID_REASON_REQUIRED: 'Indica el motivo de la anulación.',
  SEARCH_TICKET_OR_PLATE: 'Escribe el número de ticket o la placa para buscar.',
  TICKET_NO_INVALID: 'Número de ticket inválido.',
  NO_SHIFTS: 'No hay turnos registrados.',
  NO_TX_IN_SHIFT: 'Aún no hay cobros en este turno.',
  OPERATOR_NO_CHARGE: 'Tu rol no permite cobrar. Solo Cajero o Administrador.',
  MOVEMENT_TYPE_INVALID: 'Selecciona tipo de movimiento (Ingreso o Egreso).',
  MOVEMENT_NOT_FOUND: 'Movimiento no encontrado.',
  RANGE_INVALID: 'Rango de fechas inválido.',
  RANGE_REQUIRED: 'Selecciona el rango de fechas.',
};

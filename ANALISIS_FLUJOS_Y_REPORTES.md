# Análisis de flujos y reportes – MR SMARTPARKING

## 1. Flujos principales

### 1.1 Flujo de licencia (inicio de app)

| Paso | Dónde | Qué pasa |
|------|--------|----------|
| 1 | `app.js` → `ensureLicenseOrPrompt()` | Se llama a `getLicenseStatus()` (siempre IPC local). |
| 2 | `license.js` → `getStatus()` | Lee `license.json` en userData; si hay token, verifica JWT (RS256, issuer mrsmartservice) y valida `sid=3`, `major_max>=1`, y opcionalmente `machine_id`. |
| 3 | Si no activa | Se abre modal con Machine ID (solo lectura) y textarea para pegar JWT. |
| 4 | Usuario pega JWT y pulsa Activar | `activateLicense(token)` → `license.activate()` guarda token + machine_id + activated_at en `license.json`. |
| 5 | Si licencia OK | La app continúa al login. |

**Permisos:** No requiere usuario; es previo al login.  
**Datos:** Licencia en `userData/license.json`; clave pública en `license.js`.

---

### 1.2 Flujo de login (local y LAN CLIENT)

| Paso | Dónde | Qué pasa |
|------|--------|----------|
| 1 | Usuario escribe correo y clave → Entrar | `api.login(u, p)` → IPC `auth:login` (local) o POST `/rpc` con `method: 'auth:login', params: [u,p]` (LAN). |
| 2 | Backend | `auth.login()` verifica usuario en `users`; devuelve `{ ok, user: { email, role } }`. En LAN HOST, además se genera token UUID y se guarda en `tokenStore` (token → email). |
| 3 | Respuesta LAN | Si OK: `{ ok, user, token }`. El renderer guarda `state.actor = res.token` en modo CLIENT para usarlo en todas las llamadas siguientes. |
| 4 | Respuesta local | `state.actor = state.user.email`. |
| 5 | Tras login | Se oculta loginView, se muestra appView; se cargan settings, impresoras, turno, activos, sedes, abonados, reservas, tarifas, backups. |

**Permisos:** Cualquier usuario en `users` con `is_active=1`.  
**Roles:** ADMIN, CAJERO, OPERADOR (afectan qué vistas y acciones están permitidas).

---

### 1.3 Flujo de entrada de vehículo

| Paso | Dónde | Qué pasa |
|------|--------|----------|
| 1 | Vista Entrada → formulario (placa, tipo, notas) | Al escribir placa se consulta reserva pendiente (`getReservationPendingByPlate`) y se muestra aviso si hay. |
| 2 | Guardar entrada | `registerEntry(actorEmail, { plate, vehicleType, notes })` → `parking.registerEntry()`. |
| 3 | Backend | Valida rol (ADMIN/CAJERO/OPERADOR), placa normalizada, tipo CARRO/MOTO. Comprueba capacidad de la sede (`sites.capacity_max`); si lleno → `full: true`. Comprueba que no exista entrada activa para esa placa en la sede. |
| 4 | Escritura | `INSERT` en `vehicles` (site_id, plate, vehicle_type, notes, entry_time, status=ACTIVE). `reservations.markUsed(site_id, plate)` si había reserva. |
| 5 | UI | Se actualiza lista de activos; toast de éxito o error (incl. “Parqueadero lleno”). |

**Permisos:** ADMIN, CAJERO, OPERADOR.  
**Datos:** Sede actual por `settings.getCurrentSiteId()`; capacidad en `sites`.

---

### 1.4 Flujo de salida / cobro

| Paso | Dónde | Qué pasa |
|------|--------|----------|
| 1 | Vista Salida | Usuario puede buscar por placa (`findActiveByPlate`) o elegir de la lista de activos. |
| 2 | Calcular | `calcExit(vehicleId)` → `parking.calculateExit()`. Calcula minutos (entry → now), aplica cortesía (`minutes_grace`), modo de facturación (`billing_mode`, `min_bill_minutes`), luego tarifa (abonado con tarifa especial o `tariffs.calcForSite` con horarios/rangos/tope diario). Devuelve `calc` con amount_cents, minutos, etc. |
| 3 | Confirmar salida | Usuario elige método de pago y pulsa Confirmar → `confirmExit(actorEmail, { vehicleId, paymentMethod })`. |
| 4 | Backend | Exige caja abierta; verifica vehículo activo; recalcula con `calculateExit`; obtiene `next_ticket_no` de la sede; actualiza vehículo (exit_time, status=CLOSED); `INSERT` en `transactions` (site_id, shift_id, vehicle_id, plate, vehicle_type, entry_time, exit_time, minutes, billed_minutes, ticket_no, amount_cents, payment_method, subscriber_id). |
| 5 | UI | Se muestra último ticket (reimpresión opcional); se actualizan lista de activos y resumen de caja. |

**Permisos:** ADMIN, CAJERO (OPERADOR no puede cobrar).  
**Datos:** Turno abierto obligatorio; sede actual; tarifas y abonados.

---

### 1.5 Flujo de caja y turnos

| Paso | Dónde | Qué pasa |
|------|--------|----------|
| 1 | Abrir turno | Usuario (ADMIN/CAJERO) indica monto de apertura → `openShift(actorEmail, openingCents)`. Se comprueba que no haya otro turno abierto en la sede. `INSERT` en `shifts` (site_id, opened_by, opened_at, opening_cents, status=OPEN). |
| 2 | Cerrar turno | Usuario indica monto contado y desglose → `closeShift(actorEmail, payload)`. Se calcula esperado (apertura + transacciones válidas + ingresos - egresos aprobados); se guarda cierre en `shifts` (closed_at, closing_cents, closing_counted_cents, closing_diff_cents, closing_breakdown_json, status=CLOSED). |
| 3 | Resumen hoy | `getCashSummaryToday(actorEmail)` devuelve parking_income, extra_income, expenses, total_in, net, tx_count_today, tx_count_shift, opening_cents, expected_cash_cents (si hay turno abierto). Alcance: turno abierto o día actual. |
| 4 | Movimientos | `listMovementsForShift(actorEmail)` lista movimientos del turno abierto (INCOME/EXPENSE); cada fila incluye `is_approved` (1 si approved_by no vacío). Egresos con `requires_admin=1` y sin aprobar se muestran en “Aprobaciones”. |
| 5 | Aprobar/Rechazar | ADMIN llama `approveMovement(actorEmail, movementId, true|false)`. Si false se guarda approved_by='REJECTED'. |

**Permisos:** OPERADOR no abre/cierra ni ve movimientos; CAJERO puede agregar egresos que requieren aprobación ADMIN.  
**Datos:** `shifts`, `movements`, `transactions` por site_id y shift_id.

---

### 1.6 Flujos de configuración (ADMIN)

- **Sedes:** `sites:list`, `create`, `update`, `setCurrent`. Sede actual en settings (`current_site_id`).
- **Usuarios:** `users:list`, `create`, `resetPassword` (clave temporal).
- **Settings:** `settings:get`, `settings:save` (moneda, tarifas por defecto, facturación, cortesía, ticket, impresión, LAN, festivos).
- **Abonados:** Por sede; `subscribers:list`, `create`, `update`, `delete`; placas en `subscriber_plates`.
- **Tarifas:** Por sede y tipo de vehículo; perfiles con reglas (horarios/rangos), tope diario; `tariffs:list`, `create`, `update`, `setActive`.
- **Reservas:** Por sede; `reservations:list`, `create`, `cancel`; `getPendingByPlate` para aviso en entrada.

---

### 1.7 Flujo de backup (siempre local)

- **Listar:** `backup:list` (IPC) → `backup.listBackups()` → lee carpeta userData/backups, archivos .db con name, path, mtime, size; devuelve `rows`/`files`.
- **Exportar a carpeta:** Usuario elige carpeta → `backup:export` (IPC) → copia DB actual a esa carpeta.
- **Restaurar:** Usuario elige archivo .db → `backup:restore` (IPC) → `db.importFrom(filePath)` + reinicio recomendado.

---

## 2. Reportes

### 2.1 Reporte de transacciones (cobros)

| Qué | Detalle |
|-----|--------|
| **Método** | `report:tx` → `cash.reportTransactions(actorEmail, range)`. |
| **Entrada** | `range = { from, to }` en ISO (ej. inicio/fin del día). |
| **Consulta** | `transactions` + `sites` (site_name). Columnas: id, site_id, site_name, ticket_no, plate, vehicle_type, **entry_time, exit_time**, minutes, billed_minutes, amount_cents, payment_method, status, voided_at, voided_by, void_reason, created_at. |
| **UI** | Reportes → Desde/Hasta → Cargar. Lista en `#reportTx` con ticket #, placa, tipo, estado (OK/ANULADO), minutos, método de pago, monto; botones Reimprimir y Anular (solo ADMIN). |
| **Permisos** | ADMIN, CAJERO (OPERADOR no). |

---

### 2.2 Reporte de movimientos (ingresos/egresos de caja)

| Qué | Detalle |
|-----|--------|
| **Método** | `report:mov` → `cash.reportMovements(actorEmail, range)`. |
| **Entrada** | `range = { from, to }`. |
| **Consulta** | `movements` + `sites`. Columnas: site_id, site_name, movement_type, concept, amount_cents, created_at, created_by, requires_admin, approved_by, approved_at. |
| **UI** | Misma pantalla Reportes; sección “Movimientos” en `#reportMov`. |
| **Permisos** | ADMIN, CAJERO. |

---

### 2.3 Dashboard (resumen en tiempo real)

| Qué | Detalle |
|-----|--------|
| **Método** | `cash:dashboard` → `cash.getDashboard(actorEmail)`. |
| **Entrada** | Ninguna (sede actual e “hoy” en servidor). |
| **Consulta** | Conteo de vehículos activos en la sede; capacidad máxima; ingresos del día (transacciones válidas) en la sede. |
| **Salida** | `dashboard: { site_id, site_name, ocupados, capacity_max, libres, ingresos_hoy_cents }`. |
| **UI** | Vista Dashboard: vehículos ocupados, libres (si hay capacidad), ingresos del día. |
| **Permisos** | Cualquier rol logueado. |

---

### 2.4 Exportar a CSV

| Qué | Detalle |
|-----|--------|
| **Método** | `report:exportCsv` → `cash.exportReportAsCsv(actorEmail, { type, from, to })`. |
| **Tipos** | `type === 'tx'`: mismo dataset que reportTransactions; CSV con columnas Ticket#, Placa, Tipo, Entrada, Salida, Min, Min Cobrado, Total (centavos), Pago, Estado, Fecha. `type === 'mov'`: mismo que reportMovements; columnas Sede, Tipo, Concepto, Monto (centavos), Fecha, Creado por, Aprobado por. |
| **UI** | Reportes → elegir fechas → “Exportar Cobros (CSV)” o “Exportar Movimientos (CSV)”. Se descarga archivo con BOM UTF-8. |
| **Permisos** | ADMIN, CAJERO. |

---

### 2.5 Historial por placa

| Qué | Detalle |
|-----|--------|
| **Método** | `parking:historyByPlate` → `parking.historyByPlate(actorEmail, { plate, limit })`. |
| **Entrada** | Placa normalizada; limit por defecto 100 (máx 500). |
| **Consulta** | `transactions` filtrado por plate y site_id actual; columnas: id, ticket_no, plate, vehicle_type, entry_time, exit_time, minutes, billed_minutes, amount_cents, payment_method, status, created_at. |
| **UI** | Reportes → “Historial por placa” → placa + Buscar historial. Resultados en `#historyPlateResults` (ticket #, placa, tipo, entrada→salida, minutos, monto, estado). |
| **Permisos** | Cualquier rol logueado. |

---

### 2.6 Búsqueda de tickets (reimpresión / anulación)

| Qué | Detalle |
|-----|--------|
| **Método** | `ticket:search` → `parking.searchTickets(actorEmail, { ticketNo, plate, limit })`. |
| **Entrada** | Ticket # y/o placa (al menos uno). |
| **Consulta** | `transactions` por ticket_no y/o plate LIKE; devuelve filas con datos de ticket y anulación. |
| **UI** | Reportes → Ticket # y/o Placa → Buscar. Lista en `#searchResults` con Reimprimir y Anular (ADMIN). Reimprimir abre modal de ticket y luego `print:ticket`. Anular → `ticket:void` (motivo obligatorio). |
| **Permisos** | ADMIN, CAJERO (OPERADOR no). |

---

## 3. Resumen de correcciones aplicadas en este análisis

1. **reportTransactions:** Se añadieron `entry_time` y `exit_time` al SELECT para que el CSV de transacciones incluya entrada y salida.
2. **listMovementsForShift:** Se añadió campo calculado `is_approved` para que el filtro de pendientes de aprobación en la UI funcione correctamente.
3. **UI aprobaciones:** Se cambió “Motivo: r.reason” por “Concepto: r.concept” (el modelo no tiene `reason` en movements).

---

## 4. Diagrama de dependencias por flujo

- **Licencia** → license.js, license.json.  
- **Login** → auth.js, users; en LAN además tokenStore en main.  
- **Entrada** → parking.js, vehicles, sites, reservations.  
- **Salida/Cobro** → parking.js, cash.js, vehicles, transactions, shifts, sites, tariffs, subscribers, settings.  
- **Caja** → cash.js, shifts, movements, transactions.  
- **Reportes** → cash.js (reportTransactions, reportMovements, getDashboard, exportReportAsCsv), parking.js (historyByPlate, searchTickets, getTicketById, voidTicket).  
- **Configuración** → settings, sites, auth, subscribers, tariffs, reservations (todos por sede actual donde aplica).

Todos los reportes y flujos de negocio usan la sede actual (`settings.getCurrentSiteId()`) y, cuando aplica, el turno abierto de esa sede.

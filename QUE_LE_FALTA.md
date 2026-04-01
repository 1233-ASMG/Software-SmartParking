# Qué le falta al software MR SMARTPARKING

Resumen actualizado: lo que **ya tiene**, lo que **ya se hizo** en mejoras recientes y lo que **sigue faltando** o es opcional.

---

## Lo que ya tiene (implementado)

- Licencia JWT (activación offline, universal o por PC) y generador de licencias.
- Entrada/salida de vehículos, control de capacidad por sede, tarifas (por hora, rangos, tope diario).
- Abonados, reservas, sedes, tarifas avanzadas, caja y turnos.
- Dashboard (ocupados, libres, ingresos del día).
- Reportes: transacciones, movimientos, historial por placa, búsqueda de tickets, reimpresión, anulación.
- Exportar reportes a CSV (cobros y movimientos).
- Modo HOST/CLIENT (varios PC, una base en el servidor).
- Usuarios y roles (ADMIN, CAJERO, OPERADOR).
- Impresión (Windows y ESC/POS térmica).
- Backup (listar, exportar a carpeta, restaurar).
- Compatibilidad Windows, macOS y Linux (Electron + electron-builder).

---

## Mejoras ya aplicadas (sesiones anteriores)

- Credenciales por defecto: sin usuario/contraseña prellenados en el login; texto de ayuda sin exponer claves.
- Servidor LAN: autenticación por token; solo token válido (no email como fallback).
- Persistencia: debounce 400 ms en `db.run()` + `flushPersist()` al cerrar la app.
- Un solo mapa de handlers: `rpcHandlers.js` compartido por IPC y LAN.
- Historial por placa: ya existía; se mejoró la vista (minutos en cada fila).
- Exportar reportes: ya existía; se corrigió el reporte de transacciones (entry_time, exit_time en CSV).
- Aprobaciones de caja: se añadió `is_approved` en movimientos del turno y texto “Concepto” en la UI.
- Backup: API unificada (rows/files) y vista con fecha y tamaño.

---

## Lo que sigue faltando (por prioridad)

### Prioridad alta (seguridad / robustez)

| Tema | Descripción |
|------|-------------|
| **Wizard primera instalación** | Opcional: en la primera vez (sin usuarios), después de activar licencia pedir “Usuario admin” y “Contraseña” para crear el primer usuario en lugar de usar `admin@local` / `admin123` por defecto. |
| **Ventana de impresión** | En `printWindowsTicket`, asegurar que `resolve` se llame siempre (p. ej. en `finally`) aunque `win.close()` falle, para no colgar la promesa. |
| **Verificación periódica de licencia** | Opcional: comprobar cada X horas que la licencia sigue válida (hoy solo se valida al abrir la app). |

### Prioridad media (funcionalidad / UX)

| Tema | Descripción |
|------|-------------|
| **Log de auditoría** | Tabla o archivo de auditoría: quién hizo qué y cuándo (anulación de ticket, cierre de turno, cambios de tarifa, creación de usuarios, etc.). |
| **Mensajes más amigables** | Sustituir mensajes técnicos (“Usuario inválido”, “Permiso denegado”) por textos orientados al usuario. |
| **Exportar a Excel** | Además de CSV, opción de exportar reportes a .xlsx (requiere librería tipo xlsx o similar). |
| **Gráficos en dashboard** | Gráficos simples de ingresos (día/semana) o de ocupación. |
| **Múltiples monedas / tasa de cambio** | Si aplica: segunda moneda o tipo de cambio configurable. |

### Prioridad baja (nice to have)

| Tema | Descripción |
|------|-------------|
| **Facturación electrónica** | Integración con proveedor (ej. Colombia) para emitir factura al cobrar. |
| **QR en ticket** | Código QR en el ticket (pago por app, identificación, etc.). |
| **Multi-idioma (i18n)** | Traducción de etiquetas y mensajes (estructura de vistas ya permite añadir capa i18n). |
| **JSDoc / tipado** | Comentarios JSDoc en funciones exportadas de servicios para mejor autocompletado y documentación. |
| **Reducir código duplicado** | Centralizar `nowIso`, `normalizePlate`, `getUserRole` en `utils.js` / `auth.js` donde aún se repiten. |

---

## Opcionales ya cubiertos en el análisis

- **Cortesía / tiempo gratis:** Ya existe (`minutes_grace` en settings).
- **Control de capacidad:** Ya existe (`sites.capacity_max`, aviso “Parqueadero lleno”).
- **Reservas:** Ya existen (crear, listar, cancelar, aviso al ingresar placa).
- **Historial por placa:** Ya existe (en Reportes).
- **Exportar reportes:** Ya existe (CSV en Reportes).
- **Dashboard en tiempo real:** Ya existe (ocupados, libres, ingresos del día).

---

## Resumen en una frase

**Le falta sobre todo:** wizard de primera instalación (opcional), endurecer el cierre de la ventana de impresión, auditoría de acciones sensibles, mensajes más amigables y, si quieres ampliar, gráficos, Excel, factura electrónica, QR e i18n. El núcleo del parqueadero (entrada, salida, cobro, turnos, reportes, exportar CSV, historial por placa, licencia, LAN, backup) está cubierto.

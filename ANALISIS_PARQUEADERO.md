> **Nota (actualizado):** los puntos de seguridad de este análisis (LAN sin autenticación, `admin@local`/`admin123`, licencia que no bloqueaba) ya están corregidos. Ver `CONEXION_MULTIPLE_PC.md` → Seguridad.

# Análisis del software MR SMARTPARKING

## 1. Bugs y errores detectados

### 1.1 Inconsistencia de permisos: `subscribers:list`
- **Local (IPC):** Cualquier usuario logueado puede listar abonados (no se llama `requireAdmin`).
- **LAN (servidor):** Solo ADMIN puede listar abonados.
- **Ubicación:** `main.js` líneas 256-259 vs 107-111 (handlers LAN).
- **Recomendación:** Unificar: o bien exigir ADMIN también en IPC para `subscribers:list`, o documentar que CAJERO puede ver abonados por diseño.

### 1.2 Servidor LAN sin autenticación
- Cualquier equipo en la red puede llamar a `/rpc` con cualquier método (login, cerrar turno, etc.) sin usuario ni contraseña.
- **Riesgo:** En modo HOST, un atacante en la LAN puede operar la app como si fuera un cliente legítimo.
- **Recomendación:** Añadir autenticación (token JWT o API key) en las peticiones al servidor LAN; el cliente debe enviar credenciales en cada llamada o tras un `auth:login` que devuelva un token.

### 1.3 Persistencia en cada escritura (db.js)
- `db.run()` llama a `persist()` en cada `INSERT`/`UPDATE`, lo que hace un `db.export()` y `writeFileSync` completos.
- **Efecto:** Con muchas operaciones seguidas (entradas/salidas, movimientos) el disco se escribe en cada una y puede haber cuellos de botella.
- **Recomendación:** Persistir por lotes o con un debounce (ej. cada N segundos o cada M operaciones), o usar WAL y escribir solo cuando haya cambios pendientes.

### 1.4 Credenciales por defecto visibles en el HTML
- En `index.html` aparece texto por defecto: "admin@local" / "admin123", y los inputs tienen `value="admin@local"` y `value="admin123"`.
- **Riesgo:** En instalaciones de producción el usuario por defecto queda expuesto.
- **Recomendación:** No poner valores por defecto en producción; o mostrar solo placeholder y crear admin en el primer arranque (wizard).

### 1.5 Cierre de ventana de impresión
- En `printWindowsTicket`, si `win.close()` lanza, el callback de `print` puede seguir ejecutándose; el `try/catch` solo envuelve el close.
- **Recomendación:** Asegurar que `resolve` se llame siempre (en finally) y que el callback no dependa del estado de la ventana.

---

## 2. Código duplicado

### 2.1 `getUserRole(email)` y `nowIso()`
- **parking.js:** `getUserRole`, `nowIso`, `normalizePlate`
- **cash.js:** `getUserRole`, `nowIso`
- **auth.js:** `nowIso`
- **subscribers.js:** `nowIso`, `normalizePlate`
- **sites.js, tariffs.js:** `nowIso`
- **Recomendación:** Crear un módulo común `src/services/utils.js` (o `common.js`) con:
  - `nowIso()`
  - `getUserRole(email)` (que use `db`) o moverlo a `auth.js` y exportarlo desde ahí
  - `normalizePlate(plate)`
  Así se evita duplicar lógica y futuros cambios se hacen en un solo sitio.

### 2.2 Patrón "obtener siteId desde settings"
- En main.js y en varios handlers se repite:
  - `const s = await settings.getSettings();`
  - `s.current_site_id || 'site-1'`
- **Recomendación:** Una función en `settings.js` tipo `getCurrentSiteId()` que devuelva `current_site_id || 'site-1'`, y usarla en servicios y en main.

### 2.3 Handlers IPC vs handlers LAN
- La lista de operaciones (auth, shift, cash, parking, sites, subscribers, tariffs, etc.) está definida dos veces: en `ipcMain.handle(...)` y en el objeto `handlers` del servidor LAN.
- **Recomendación:** Definir un único mapa de métodos → funciones y registrar tanto en IPC como en el servidor LAN desde ese mapa, para no duplicar y reducir riesgo de desincronización (como en `subscribers:list`).

---

## 3. Comunicación del código (claridad y mantenibilidad)

### 3.1 Lo que está bien
- Estructura por servicios (auth, db, parking, cash, settings, license, etc.) clara.
- Nombres de IPC consistentes (`auth:login`, `parking:registerEntry`, etc.).
- Uso de `ok`/`message` en respuestas facilita manejo de errores en el front.
- Migraciones y esquema en `db.js` bien agrupados.

### 3.2 Mejoras sugeridas
- **Constantes mágicas:** `'site-1'`, `'ADMIN'`, `'CAJERO'`, `'OPERADOR'`, `'ACTIVE'`, `'OPEN'` aparecen como strings. Definir constantes en un archivo (ej. `constants.js`) o en cada módulo según corresponda.
- **Comentarios en funciones críticas:** En `parking.js` (cálculo de tarifa, abonados), `cash.js` (arqueo, egresos con aprobación) y `license.js` (validación JWT) unos pocos comentarios de una línea ayudan a quien mantenga el código.
- **Mensajes de error al usuario:** Algunos mensajes son técnicos ("Usuario inválido", "Permiso denegado"). Un mapeo o capa de mensajes amigables mejoraría la experiencia.
- **Tipado:** Aunque sea JS, un JSDoc básico en las funciones exportadas de los servicios ayudaría a IDE y a documentación.

---

## 4. Qué le falta para ser un software de parqueadero “completo”

- **Control de capacidad:** Límite de vehículos por sede (cupo máximo) y aviso cuando se esté lleno.
- **Reservas:** Opcional: reservar espacio por placa/hora (útil en parqueaderos de centros comerciales o empresas).
- **Facturación electrónica:** Integración con proveedores de facturación (ej. Colombia) para generar factura al cobrar.
- **Dashboard en tiempo real:** Contador de ocupados/libres por sede, gráficos de ingresos del día/semana.
- **Historial por placa:** Pantalla para consultar todos los movimientos (entradas/salidas) de una placa.
- **Exportación de reportes:** Exportar reportes de transacciones/movimientos a Excel o CSV.
- **Múltiples monedas o tasas de cambio:** Si aplica en tu contexto.
- **Cortesía / tiempo gratis:** Minutos gratis antes de cobrar (configurable por sede o tipo de vehículo).
- **Impresión de código QR en ticket:** Para pago por app o identificación rápida.
- **Soporte multi-idioma:** Ya tienes estructura por vistas; añadir i18n para etiquetas y mensajes.
- **Log de auditoría:** Tabla de auditoría (quién hizo qué y cuándo) para operaciones sensibles (anulación de ticket, cierre de turno, cambios de tarifa, etc.).
- **Validación de licencia al inicio:** Ya existe; opcional: comprobar periodicamente (ej. cada 24 h) que la licencia sigue válida.

---

## 5. Ideas para la clave/licencia: primera instalación y multicomputo/multicede

### 5.1 Tu idea: “Al instalar por primera vez pida clave y usuario, y esa queda”

- **Flujo sugerido:**
  1. Primera ejecución: no existe `license.json` (o no hay licencia válida).
  2. Mostrar pantalla de “Activación” **antes** del login:
     - Campo “Clave de licencia” (token JWT que ya usas, o un código alfanumérico que tu backend convierte en JWT).
     - Campos “Usuario administrador” y “Contraseña” para crear el primer usuario (que será el que “queda” como admin de esa instalación).
  3. Al activar:
     - Guardar la licencia (como ahora en `license.json` o, si quieres, en SQLite).
     - Si no existe ningún usuario en la tabla `users`, crear el usuario con ese email y contraseña como ADMIN (equivalente a tu `ensureAdmin` pero con datos del wizard).
  4. En arranques siguientes: si hay licencia válida, ir directo a la pantalla de login (usuario/clave de la app, no de la licencia).

Así “la clave” es la licencia del software y “el usuario” es el admin de esa instalación; no mezclas licencia con usuario en un solo paso, pero ambos se configuran en la primera vez.

### 5.2 Dónde guardar la licencia: archivo vs SQLite

- **Ahora:** Licencia en `license.json` (userData); usuarios en SQLite.
- **Si guardas licencia en SQLite:** Puedes tener una tabla `license` (o `meta` con key `license_token`) en la misma base. Ventajas: un solo archivo/copia de seguridad para DB + licencia; restauración de backup incluye la licencia. Desventaja: si copian la DB a otro PC, la licencia va con ella (igual que si copian `license.json`). Para “una instalación por PC” lo importante es atar la licencia al **machine_id** (que ya haces); da igual si guardas el token en JSON o en SQLite.
- **Recomendación:** Mantener `license.json` está bien; si prefieres todo en la base, añade en `meta`: `license_token`, `license_machine_id`, `license_activated_at` y úsalos desde `license.js` leyendo desde `db` en lugar de archivo.

### 5.3 Varios computadores o multisede cuando “las claves se manejan por SQLite”

- **SQLite es por instalación:** Cada PC tiene su propia base en su `userData`. No hay “una sola SQLite” compartida entre varios computadores. Por tanto:
  - **Varios computadores (misma sede):** Hoy ya tienes modo HOST (un PC con la app en modo servidor) y CLIENT (otros PCs como clientes que hablan por LAN). En el PC HOST está la única base SQLite “maestra”; los clientes no tienen base local de negocio, solo config (clientConfig.json) y licencia. Para la licencia en multicatede/multicomputador puedes:
    - **Opción A – Una licencia por PC:** Cada instalación (cada PC) tiene su propia licencia (su `license.json` o su registro en tu ecommerce). Al instalar en el PC 2, el cliente ingresa otra clave (o la misma si tu modelo permite “N instalaciones” por clave). No necesitas SQLite compartida para licencias; cada uno guarda la suya en su userData.
    - **Opción B – Servidor de licencias central:** Un servidor (tu API o un servicio propio) que tenga una base (PostgreSQL/MySQL/SQLite) con: cliente_id, clave, machine_ids permitidos, fecha límite, etc. Cada app, al arrancar o cada X horas, llama a ese servidor con `machine_id` y token; el servidor responde válida/no válida. Así “las claves” se manejan en un solo sitio (el servidor), no en cada SQLite local.
  - **Multisede:** Son varias sedes (varios sites en tu modelo). Cada sede puede ser:
    - Un solo PC con su SQLite y su licencia (una licencia por sede/PC), o
    - Una sede con modo HOST + varios CLIENT: una SQLite en el HOST, varias licencias (una por PC) si quieres limitar por equipo, o una licencia “sede” que permita N máquinas y el servidor de licencias lleva el conteo por `machine_id`.

### 5.4 Resumen práctico

| Escenario | Dónde guardar la licencia | Cómo manejar “varios computadores” |
|-----------|---------------------------|-------------------------------------|
| Un solo PC por sede | `license.json` o tabla en SQLite local | Una licencia por instalación; primera vez: pedir clave + usuario admin. |
| Varios PCs, misma sede (HOST + CLIENT) | En cada PC en su userData (solo el HOST tiene SQLite de negocio; los clientes pueden tener solo licencia) | Cada PC que corre la app (HOST o CLIENT) puede requerir su propia activación con la misma clave si tu modelo permite “N máquinas”. |
| Multisede | Cada instalación (cada sede/PC) su propia licencia en su userData o en su SQLite | Igual: una activación por instalación; las “claves” las generas desde tu ecommerce/panel y, si quieres límite por máquina, usas `machine_id` en el JWT o en un servidor de licencias. |
| Control central de claves | Servidor (API) con DB de licencias | La app valida contra el servidor (online o al inicio); las “claves” viven solo en el servidor; SQLite local solo guarda cache o token de sesión de licencia. |

Para implementar “primera vez pide clave y usuario”:

1. En `init()` del renderer: si no hay licencia válida → mostrar vista de activación (clave + usuario + contraseña admin).
2. Al enviar el formulario: llamar a `license.activate(...)`; si ok, llamar a un nuevo IPC `auth:createFirstAdmin` con email y contraseña, que solo inserta si la tabla `users` está vacía.
3. Guardar en `meta` o en settings que “first_run_done” para no volver a mostrar el wizard de primera vez.
4. Si quieres licencia en SQLite: en `license.js`, además de (o en lugar de) `writeLocalLicense`, escribir en `db` (tabla `meta`: `license_token`, etc.) y leer desde ahí en `getStatus` y `activate`.

Con esto tienes un flujo claro de “clave + usuario en la primera instalación” y opciones para uno o varios computadores y multisede, con o sin servidor de licencias central.

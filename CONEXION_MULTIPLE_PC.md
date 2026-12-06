# Conexión en varios PC o sedes (usuario y clave)

## Resumen

- **Una sola PC tiene la base de datos** (modo **HOST**). Ahí se guardan usuarios, claves, turnos, vehículos, transacciones y sedes.
- **El resto de PC** (otras sedes o puestos) funcionan en modo **CLIENT**: se conectan al PC servidor por la red y usan **los mismos usuarios y claves**.
- Los **roles** (Admin, Cajero, Operador) se definen en el servidor y se respetan en todos los PC.

---

## 1. Primera instalación (PC servidor)

1. Instala el software con el instalador.
2. Activa la licencia cuando lo pida.
3. Inicia sesión con el administrador que creaste en el asistente de primera instalación (ya no existe un usuario por defecto).
4. Ve a **Configuración** → sección **LAN (multi-PC)**.
5. Elige **HOST (servidor en esta PC)**.
6. Pulsa **Guardar LAN** y **reinicia la aplicación**.
7. En **Usuarios** crea los que necesites (cajeros, operadores, otro admin) con su correo y clave temporal. Esos usuarios y claves quedan guardados en esta PC.

---

## 2. Otras PC o sedes (clientes)

1. Instala el software en cada PC (misma red que el PC servidor).
2. Activa la licencia en cada uno.
3. Ve a **Configuración** → **LAN (multi-PC)**.
4. Elige **CLIENT (conectar a servidor)**.
5. En **Server URL** escribe la dirección del PC servidor, por ejemplo:  
   **http://192.168.1.50:4545**  
   (sustituye por la IP real del PC que tiene modo HOST).
6. Pulsa **Guardar LAN** y **reinicia la aplicación**.
7. En la pantalla de login usa **los mismos usuario y clave** que creaste en el servidor (p. ej. cajero@local, operador@local). Cada PC puede tener un usuario distinto según el rol que quieras en ese puesto.

---

## 3. Cómo se conecta todo

| Dónde        | Modo   | Base de datos      | Usuarios y claves      |
|-------------|--------|--------------------|------------------------|
| PC servidor | HOST   | Sí (SQLite local)  | Se crean y guardan aquí |
| PC sede 2   | CLIENT | No (usa la del HOST) | Los mismos que en el servidor |
| PC sede 3   | CLIENT | No                 | Los mismos que en el servidor |

- En cada PC cliente, al iniciar sesión la app envía usuario y clave al PC servidor; si son correctos, el servidor devuelve un token y ese PC queda conectado.
- Todas las operaciones (entradas, salidas, caja, reportes, etc.) se hacen contra la base de datos del servidor, así que todo queda centralizado y los roles se aplican igual en todos los PC.

---

## 4. Sedes en la app

- En el PC servidor (o desde cualquier cliente con usuario Admin) puedes crear **Sedes** (Configuración de sedes).
- Cada sede puede tener su capacidad, tarifas y consecutivo de tickets.
- En cada PC (HOST o CLIENT) se elige **qué sede está usando** esa instalación; los datos se siguen guardando en la misma base del HOST, filtrados por sede.

Si tienes dudas sobre la IP del servidor: en el PC que está en modo HOST, en Configuración → LAN verás la información del servidor; esa IP es la que debes poner en **Server URL** en los PC cliente.


## Seguridad de la red local

- El login devuelve un **token aleatorio que caduca a las 12 h**. Cada PC cliente lo envía en la
  cabecera `Authorization`; el servidor decide quién es el usuario con ese token. El correo que
  mande la interfaz **se ignora** (antes se podía escribir el correo del admin y actuar como él).
- Tras **5 intentos fallidos** de login desde una IP, se bloquea 5 minutos.
- Sin licencia activa el servidor no acepta inicios de sesión.
- La conexión es **HTTP sin cifrar**: úsala solo en una red local de confianza (cable o Wi-Fi con
  contraseña, sin acceso de clientes/invitados) y bloquea el puerto 4545 hacia Internet en el router
  y en el firewall de Windows (permitir solo la subred local).

## ¿Olvidaste la contraseña del administrador?

Al crear el administrador, el programa muestra **una sola vez** un código de recuperación
(forma `XXXX-XXXX-XXXX-XXXX`). Guárdalo fuera del computador (papel, gestor de contraseñas).

1. En la pantalla de inicio pulsa "¿Olvidaste tu contraseña?" y escribe el código.
2. Se genera una **clave temporal aleatoria**. Entra y cámbiala.
3. El código sirve una sola vez: entra a Configuración → Licencia y seguridad y genera uno nuevo.

Si perdiste el código y la contraseña, comunícate con URVICOD. (Hasta la versión 0.5 bastaba
crear el archivo `RESTABLECER_ADMIN.txt`; eso se quitó porque cualquier usuario del PC podía
hacerlo y quedar como administrador.)

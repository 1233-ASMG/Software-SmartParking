# Compatibilidad por plataforma – MR SMARTPARKING

## Sí, es compatible con Windows, macOS y Linux

La aplicación está hecha con **Electron** y el proyecto está configurado para generar instaladores en las tres plataformas.

---

## Configuración actual (package.json)

| Plataforma | Formato de salida | Icono |
|------------|-------------------|--------|
| **Windows** | NSIS (instalador .exe) | `assets/icon.ico` |
| **macOS**   | DMG                 | `assets/icon.png` |
| **Linux**  | AppImage            | `assets/icon.png` |

---

## Cómo generar instaladores por plataforma

Desde la carpeta del proyecto, primero instala dependencias y después genera el instalador:

```powershell
npm install
npm run build
```

En Windows, `npm run build` crea `dist\MR_SMARTPARKING_Setup_0.5.0.exe`.

```bash
# Instalador de la plataforma en la que estás (en Windows, el .exe)
npm run dist

# Por plataforma concreta (desde el SO correspondiente o con máquinas/CI):
# Windows
npm run dist:win

# macOS (suele requerir ejecutarse en Mac para DMG y firma)
npm run dist -- --mac

# Linux
npm run dist -- --linux
```

**Nota:** Para generar el instalador de una plataforma suele ser más fiable ejecutar `npm run dist` en ese mismo sistema (por ejemplo, el .exe en Windows, el .dmg en Mac, el AppImage en Linux). En CI se puede usar una matriz de sistemas.

---

## Comportamiento por sistema operativo

El código ya tiene en cuenta las diferencias:

- **Icono de ventana:** En Windows se usa `.ico`, en macOS y Linux `.png` (`main.js`).
- **Cerrar ventana:** En macOS la app no se cierra al cerrar la ventana (comportamiento estándar); en Windows y Linux sí (`window-all-closed`).
- **Identidad en Windows:** Se llama a `app.setAppUserModelId('com.mr.smartparking')` solo en Windows para notificaciones y anclado a la barra de tareas.
- **Rutas:** Se usa `path.join()` y `app.getPath('userData')`, compatibles en todas las plataformas.
- **Machine ID (licencia):** Se usa `os.platform()` y APIs de Node/OS estándar; funciona en Windows, macOS y Linux.

---

## Impresión

| Modo        | Compatibilidad |
|------------|-----------------|
| **Windows (recomendado)** | Usa el cuadro de impresión del sistema. Funciona en **Windows, macOS y Linux** con cualquier impresora configurada en el SO. |
| **ESC/POS (térmica)**     | Usa el paquete `node-thermal-printer`. Soporta **Windows, macOS y Linux**. En Linux puede hacer falta tener instalado `build-essential` para compilar dependencias nativas. La interfaz por **red (TCP)** funciona en las tres plataformas; USB depende del driver del SO. |

Por defecto el modo de impresión es **WINDOWS**, así que la app puede usarse en cualquier plataforma sin tocar la impresora térmica.

---

## Versiones de sistemas soportadas (orientativo)

- **Electron 31** (la versión que usa el proyecto) suele soportar:
  - **Windows:** 10 y 11 (y versiones actuales con soporte).
  - **macOS:** 10.15 (Catalina) o superior en Intel; Apple Silicon (M1/M2, etc.) también soportado.
  - **Linux:** Distribuciones recientes (Ubuntu 20.04+, Fedora, etc.) con glibc y dependencias gráficas habituales.

Para soporte oficial exacto por versión de OS, conviene revisar las notas de Electron 31.

---

## Resumen

| Pregunta | Respuesta |
|----------|-----------|
| ¿Funciona en Windows? | Sí (instalador NSIS). |
| ¿Funciona en macOS?   | Sí (DMG). |
| ¿Funciona en Linux?   | Sí (AppImage). |
| ¿Varias versiones de cada SO? | Sí; el rango concreto lo marca Electron 31 y la configuración actual (iconos, paths, impresión por sistema) es multiplataforma. |
| ¿Algo solo de Windows? | El instalador .exe y el icono .ico; la lógica de la app es común. La impresión por defecto (modo Windows) y la térmica ESC/POS están pensadas para usarse en las tres plataformas. |

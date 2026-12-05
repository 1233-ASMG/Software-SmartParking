# Rotar la llave de licencias de MR SmartParking

La llave pública **actual** sigue embebida en `src/services/license.js` (`LICENSE_PUBLIC_KEY`). Las licencias ya entregadas, firmadas con su pareja, siguen valiendo.

La llave pública **nueva** se pega en la constante `LICENSE_PUBLIC_KEY_NUEVA`, en el mismo archivo, justo encima de `LICENSE_PUBLIC_KEY`. Hoy dice `PEGAR_AQUI_LA_NUEVA_LLAVE_PUBLICA`. Mientras diga eso, el programa la ignora.

El programa acepta un JWT RS256 (issuer `mrsmartservice`, `sid` 3) si la firma coincide con **cualquiera** de esas dos públicas.

## 1. Generar el par en tu computador

En la raíz de este repositorio:

```bash
node tools/generar-llaves-licencia.mjs
```

- Crea `tools/llaves-licencia/privada.pem` (RSA 2048, solo en este disco, permiso 600). Esa carpeta está en `.gitignore`.
- Muestra en la terminal **solo la pública**.
- Si el archivo ya existe, no lo pisa. `--sobrescribir` genera otro par y la privada anterior deja de servir para firmar.

No subas `privada.pem`, no la pegues en GitHub, en un issue ni en un chat.

## 2. Pegar la pública en el programa

En `src/services/license.js`, sustituye todo el valor de `LICENSE_PUBLIC_KEY_NUEVA` por el PEM que imprimió el script, incluidos `-----BEGIN PUBLIC KEY-----` y `-----END PUBLIC KEY-----`. No borres `LICENSE_PUBLIC_KEY`.

Publica una versión nueva del programa (el instalador de siempre) **después** de ese cambio. Un programa ya instalado solo trae la pública vieja: acepta las licencias viejas y rechaza las firmadas solo con la llave nueva, hasta que el cliente actualice.

## 3. La misma pública en el portal

En el repo `1233-ASMG/urvicod-web`, archivo `lib/llaves-publicas.ts`, constante `LLAVE_PUBLICA_SMARTPARKING`, pega **la misma** pública nueva.

El portal, antes de firmar, comprueba que `SMARTPARKING_LICENCIA_PRIVADA` sea la pareja de esa constante (`esParejaDe` en `app/api/licencias/generar/route.ts`). Si no coinciden, no emite nada.

Hay una rama aparte, `claude/jolly-babbage-mhcsof` en urvicod-web y `cursor/jolly-babbage-mhcsof-44d2` en este repo (Machine ID del sistema, `machine_id` obligatorio y control de reloj). No la mezcles con este cambio. Si más adelante se unen, en `verifyToken` hay que seguir usando `verificarTokenConLlaves`: el `clockTimestamp` de esa rama entra como tercer argumento, no hace falta volver a un solo `jwt.verify`.

## 4. Poner la privada en Vercel

Proyecto del sitio (urvicod-web) → Settings → Environment Variables:

- Nombre: `SMARTPARKING_LICENCIA_PRIVADA`
- Ambientes: **Production** y **Preview**
- Valor: el contenido de `privada.pem`, con las líneas `BEGIN` y `END`

Puedes pegarlo con saltos de línea reales, o en una sola línea usando los dos caracteres `\n` entre líneas. El servidor acepta las dos formas. El valor tiene que incluir `PRIVATE KEY`; si no, el portal lo toma por una ruta de archivo y falla.

Guarda y haz **Redeploy**. Vercel no aplica variables nuevas al despliegue que ya está en el aire.

## 5. Probar

En `/licencias`, genera una licencia de SmartParking. Si la variable falta o está mal formada, el portal responde «No se pudo firmar la licencia». Si la privada no es la pareja de `LLAVE_PUBLICA_SMARTPARKING`, avisa que no corresponde y no emite.

La licencia nueva solo activa en un programa que ya traiga esa pública. La licencia vieja sigue activando en el programa viejo y en el nuevo.

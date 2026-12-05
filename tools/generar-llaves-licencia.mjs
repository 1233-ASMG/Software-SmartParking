#!/usr/bin/env node
/**
 * Genera un par RSA de 2048 bits para licencias de MR SmartParking.
 *
 * La privada se escribe solo en un archivo local (chmod 600) ignorado por git.
 * Por la salida estándar sale únicamente la pública, para pegarla en
 * src/services/license.js (LICENSE_PUBLIC_KEY_NUEVA).
 *
 * Uso:
 *   node tools/generar-llaves-licencia.mjs
 *   node tools/generar-llaves-licencia.mjs --sobrescribir
 *
 * No imprime la privada. No la subas a git ni la pegues en un chat.
 */
import { generateKeyPairSync } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = dirname(fileURLToPath(import.meta.url));
const destino = process.env.LICENCIA_PRIVADA_SALIDA
  ? process.env.LICENCIA_PRIVADA_SALIDA
  : join(aqui, 'llaves-licencia', 'privada.pem');
const sobrescribir = process.argv.includes('--sobrescribir');

if (existsSync(destino) && !sobrescribir) {
  console.error(
    `Ya existe ${destino}. No la reemplacé: si generas otro par, la privada anterior deja de servir para firmar. ` +
      'Vuelve a correr el comando con --sobrescribir solo si estás seguro.',
  );
  process.exit(1);
}

const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

mkdirSync(dirname(destino), { recursive: true, mode: 0o700 });
writeFileSync(destino, privateKey, { encoding: 'utf8', mode: 0o600, flag: 'w' });
try {
  chmodSync(destino, 0o600);
} catch {
  // En Windows el modo unix no aplica; el archivo igual queda solo en este equipo.
}

const publica = String(publicKey).trim();
console.log(`Privada guardada solo en este equipo: ${destino}`);
console.log('Ese archivo está en .gitignore. No lo subas, no lo copies al chat y no lo pegues en el repositorio.');
console.log('');
console.log('Pega esta llave pública en src/services/license.js, reemplazando por completo el valor de LICENSE_PUBLIC_KEY_NUEVA:');
console.log(publica);

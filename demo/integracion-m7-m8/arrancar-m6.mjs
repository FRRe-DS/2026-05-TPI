// Arranca M6 conectado de verdad a M7 y M8 del laboratorio (docker-compose.yml de esta carpeta).
//
//   node arrancar-m6.mjs
//
// Usa el .env de m6-viajes (PostgreSQL, Redis, RabbitMQ, Keycloak) y le suma:
//   - VALIDADOR_QR=m8   → el QR lo valida el M8 del Grupo 10 (http://localhost:3010)
//   - REGISTRO_TARIFA=m7 → al finalizar, M6 le pide la tarifa y registra el pago en el M7 del Grupo 6
//   - M1_CLIENTE_ID=grupo-05 → el token de M6 para llamarlos se pide y se renueva solo
// La clave del cliente grupo-05 se lee del realm público de M1 (como npm run token:keycloak) y no se
// muestra ni se guarda. Se puede indicar con M1_CLIENTE_SECRETO.
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REALM_M1 =
  'https://raw.githubusercontent.com/lucasbarbagallo/2026-TPI-M1/main/keycloak/realm-config/ds-2026-realm.json';
const carpetaM6 = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'm6-viajes');

async function claveGrupo05() {
  if (process.env.M1_CLIENTE_SECRETO) return process.env.M1_CLIENTE_SECRETO;
  const respuesta = await fetch(REALM_M1, { signal: AbortSignal.timeout(10_000) });
  if (!respuesta.ok) throw new Error(`no se pudo leer el realm de M1 (HTTP ${respuesta.status})`);
  const cliente = (await respuesta.json()).clients.find((c) => c.clientId === 'grupo-05');
  if (!cliente?.secret) throw new Error('el realm no tiene el cliente grupo-05');
  return cliente.secret;
}

const entorno = {
  ...process.env,
  AUTENTICACION: 'keycloak',
  JWT_EMISOR: 'http://localhost:8080/realms/ds-2026-realm',
  M1_CLIENTE_ID: 'grupo-05',
  M1_CLIENTE_SECRETO: await claveGrupo05(),
  VALIDADOR_QR: 'm8',
  M8_PROVEEDORES: 'g10',
  M8_G10_URL: process.env.M8_G10_URL ?? 'http://localhost:3010',
  M8_TIMEOUT_MS: '5000',
  REGISTRO_TARIFA: 'm7',
  M7_URL: process.env.M7_URL ?? 'http://localhost:8000',
  M7_TIMEOUT_MS: '5000',
  LOG_FORMATO: 'texto',
};

console.log('M6 integrado: QR con M8 (Grupo 10), cobro con M7 (Grupo 6), token propio de grupo-05.');
const m6 = spawn('npm', ['run', 'start'], { cwd: carpetaM6, env: entorno, stdio: 'inherit', shell: true });
m6.on('exit', (codigo) => process.exit(codigo ?? 0));

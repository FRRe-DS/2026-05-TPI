// Pide un token real al Keycloak compartido de M1 (modo AUTENTICACION=keycloak).
// Uso: npm run token:keycloak -- <usuario o cliente>
//   npm run token:keycloak -- conductor1     (usuario: cliente1, conductor1, operador1, ...)
//   npm run token:keycloak -- grupo-04       (cuenta de servicio de M5, con client credentials)
//
// Las claves de prueba están en el realm del repo de M1 (lucasbarbagallo/2026-TPI-M1), que es
// público. No se copian en este repo: el script las lee de ahí cuando las necesita. Se puede
// indicar otra con KEYCLOAK_CLAVE.
//
// También lo usa scripts/demo.js (require), que pide los tokens solo.
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');

const REALM_M1 =
  'https://raw.githubusercontent.com/lucasbarbagallo/2026-TPI-M1/main/keycloak/realm-config/ds-2026-realm.json';

if (fs.existsSync('.env')) process.loadEnvFile('.env');
const emisor = () => (process.env.JWT_EMISOR || 'http://localhost:8080/realms/ds-2026-realm').replace(/\/+$/, '');
const esServicio = (quien) => /^grupo-\d+$/.test(quien);

let realmEnMemoria;
async function clave(quien) {
  if (process.env.KEYCLOAK_CLAVE) return process.env.KEYCLOAK_CLAVE;
  if (!realmEnMemoria) {
    const respuesta = await fetch(REALM_M1, { signal: AbortSignal.timeout(10_000) });
    if (!respuesta.ok) throw new Error(`no se pudo leer el realm de M1 (HTTP ${respuesta.status}); indicá la clave con KEYCLOAK_CLAVE`);
    realmEnMemoria = await respuesta.json();
  }
  if (esServicio(quien)) {
    const cliente = realmEnMemoria.clients.find((c) => c.clientId === quien);
    if (!cliente?.secret) throw new Error(`el realm no tiene el cliente "${quien}"`);
    return cliente.secret;
  }
  const usuario = realmEnMemoria.users.find((u) => u.username === quien);
  const credencial = usuario?.credentials?.find((c) => c.type === 'password' && c.value);
  if (!credencial) throw new Error(`el realm no tiene el usuario "${quien}" con clave`);
  return credencial.value;
}

/** Pide el token y devuelve { token, claims, roles, venceEnSegundos }. */
async function obtenerToken(quien) {
  const datos = esServicio(quien)
    ? { grant_type: 'client_credentials', client_id: quien, client_secret: await clave(quien) }
    : { grant_type: 'password', client_id: 'm6-desarrollo', username: quien, password: await clave(quien) };

  let respuesta;
  try {
    respuesta = await fetch(`${emisor()}/protocol/openid-connect/token`, {
      method: 'POST',
      body: new URLSearchParams(datos),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new Error(`Keycloak no responde en ${emisor()}. ¿Está levantado? (docker ps)`);
  }
  const cuerpo = await respuesta.json();
  if (!cuerpo.access_token) throw new Error(`Keycloak rechazó el pedido: ${cuerpo.error_description || cuerpo.error}`);

  const token = cuerpo.access_token;
  const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
  const roles = (claims.roles || claims.realm_access?.roles || []).filter((r, i, todos) => todos.indexOf(r) === i);
  return { token, claims, roles, venceEnSegundos: cuerpo.expires_in };
}

module.exports = { obtenerToken };

if (require.main === module) {
  const quien = process.argv[2];
  if (!quien) {
    console.error('Uso: npm run token:keycloak -- <cliente1|conductor1|operador1|grupo-04|...>');
    process.exit(2);
  }
  obtenerToken(quien)
    .then(({ token, claims, roles, venceEnSegundos }) => {
      const copiado = process.platform === 'win32' && spawnSync('clip', { input: token }).status === 0;
      console.log(`Quién:  ${quien} (${esServicio(quien) ? 'cuenta de servicio' : 'usuario'})`);
      console.log(`Roles:  ${roles.join(', ')}`);
      console.log(
        esServicio(quien)
          ? `Id para M6: ${claims.azp} (azp)`
          : `Id para M6: ${claims.sub}   <- usalo como clientId/driverId al crear el viaje`,
      );
      console.log(`Vence:  en ${Math.round(venceEnSegundos / 60)} minutos`);
      console.log(`\nToken${copiado ? ' (ya copiado al portapapeles)' : ''}:\n${token}`);
    })
    .catch((error) => {
      console.error(`Error: ${error.message}`);
      process.exit(1);
    });
}

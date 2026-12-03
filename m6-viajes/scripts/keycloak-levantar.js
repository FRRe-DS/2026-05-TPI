// Levanta el Keycloak compartido de M1 en Docker y espera a que el realm responda.
// Uso: npm run keycloak:levantar      (para detenerlo: npm run keycloak:detener)
//
// Usa el mismo contenedor que docs/guia-demo.md (m1-keycloak, puerto 8080). Si ya existe lo
// arranca, y si ya está corriendo no hace nada, así que se puede ejecutar todas las veces que haga
// falta. También lo usa la opción "con Docker y Keycloak" de Ejecutar y depurar en VS Code.
const { spawnSync } = require('node:child_process');

const CONTENEDOR = 'm1-keycloak';
const IMAGEN = process.env.KEYCLOAK_IMAGEN || 'ghcr.io/lucasbarbagallo/2026-tpi-m1/keycloak:latest';
const REALM = 'http://localhost:8080/realms/ds-2026-realm';
const ESPERA_MAXIMA_SEGUNDOS = 180;

function docker(...argumentos) {
  const resultado = spawnSync('docker', argumentos, { encoding: 'utf8' });
  if (resultado.error) {
    console.error('No se encontró el comando "docker". Instalar Docker Desktop y volver a abrir VS Code.');
    process.exit(1);
  }
  return resultado;
}

function salirConError(mensaje, resultado) {
  console.error(mensaje);
  if (resultado?.stderr) console.error(resultado.stderr.trim());
  process.exit(1);
}

async function realmResponde() {
  try {
    const respuesta = await fetch(`${REALM}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(2000) });
    return respuesta.ok;
  } catch {
    return false;
  }
}

async function main() {
  if (docker('info').status !== 0) {
    salirConError('Docker no responde. Abrir Docker Desktop, esperar a que diga "Engine running" y repetir.');
  }

  const estado = docker('ps', '-a', '--filter', `name=^/${CONTENEDOR}$`, '--format', '{{.State}}').stdout.trim();
  if (estado === 'running') {
    console.log(`El contenedor ${CONTENEDOR} ya está corriendo.`);
  } else if (estado) {
    console.log(`Arrancando el contenedor ${CONTENEDOR}...`);
    const resultado = docker('start', CONTENEDOR);
    if (resultado.status !== 0) salirConError(`No se pudo arrancar ${CONTENEDOR}.`, resultado);
  } else {
    console.log(`Creando el contenedor ${CONTENEDOR} con ${IMAGEN} (la primera vez descarga la imagen)...`);
    const resultado = spawnSync(
      'docker',
      ['run', '-d', '--name', CONTENEDOR, '-p', '8080:8080', '-e', 'KEYCLOAK_ADMIN=admin', '-e', 'KEYCLOAK_ADMIN_PASSWORD=admin', IMAGEN],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
    );
    if (resultado.status !== 0) {
      salirConError('No se pudo crear el contenedor. Si el puerto 8080 está ocupado, detener lo que lo use y repetir.');
    }
  }

  process.stdout.write('Esperando a que Keycloak cargue el realm ds-2026-realm');
  const limite = Date.now() + ESPERA_MAXIMA_SEGUNDOS * 1000;
  while (Date.now() < limite) {
    if (await realmResponde()) {
      console.log(`\nKeycloak listo en ${REALM}`);
      return;
    }
    process.stdout.write('.');
    await new Promise((resolver) => setTimeout(resolver, 2000));
  }
  salirConError(`\nKeycloak no respondió en ${ESPERA_MAXIMA_SEGUNDOS} segundos. Ver qué pasó con: docker logs ${CONTENEDOR}`);
}

main().catch((error) => salirConError(`Error inesperado: ${error.message}`));

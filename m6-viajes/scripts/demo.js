// Demo de M6 de punta a punta, para la presentación (ver docs/guion-exposicion.md).
//
//   npm run demo                       recorre todo seguido
//   npm run demo -- --pausa            se detiene antes de cada paso (Enter para seguir)
//   npm run demo:resiliencia           apaga RabbitMQ, muestra que M6 sigue y que los eventos no se pierden
//
// Necesita: Docker con PostgreSQL, RabbitMQ y Redis (npm run infra:levantar), el Keycloak compartido
// en el puerto 8080 y M6 corriendo en modo AUTENTICACION=keycloak (docs/guia-demo.md).
// Los tokens se piden solos a Keycloak, con los usuarios del realm compartido.
const { randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const readline = require('node:readline');
const amqp = require('amqplib');
const { obtenerToken } = require('./token-keycloak');

const M6 = process.env.M6_URL || 'http://localhost:3000';
const RABBIT = process.env.DEMO_RABBITMQ_URL || 'amqp://m6:m6@localhost:5672';
const ID_CLIENTE = 'c1e00000-0000-4000-8000-000000000001'; // cliente1 en el realm compartido
const ID_CONDUCTOR = 'c0d00000-0000-4000-8000-000000000001'; // conductor1
const PAUSA = process.argv.includes('--pausa');
const RESILIENCIA = process.argv.includes('--resiliencia');

// ───── salida en pantalla ─────
const c = (codigo) => (texto) => (process.stdout.isTTY ? `\x1b[${codigo}m${texto}\x1b[0m` : texto);
const negrita = c('1');
const verde = c('32');
const rojo = c('31');
const gris = c('90');
const cian = c('36');
let fallas = 0;

async function titulo(numero, texto, queDecir) {
  console.log(`\n${cian('━'.repeat(78))}\n${negrita(`${numero}. ${texto}`)}`);
  if (queDecir) console.log(gris(`   ${queDecir}`));
  if (PAUSA) await esperarEnter();
}

// Un solo lector del teclado para toda la demo: las líneas que llegan se guardan y cada pausa toma una.
let teclado;
const lineas = [];
const esperando = [];
function esperarEnter() {
  if (!teclado) {
    teclado = readline.createInterface({ input: process.stdin });
    teclado.on('line', () => (esperando.length ? esperando.shift()() : lineas.push(true)));
  }
  process.stdout.write(gris('   [Enter para ejecutar] '));
  if (lineas.length) {
    lineas.shift();
    return Promise.resolve();
  }
  return new Promise((r) => esperando.push(r));
}

function resultado(esperado, obtenido, texto, detalle) {
  const ok = esperado === obtenido;
  if (!ok) fallas++;
  const marca = ok ? verde('✔') : rojo('✘');
  console.log(`   ${marca} ${texto.padEnd(46, '.')} ${ok ? verde(obtenido) : rojo(`${obtenido} (se esperaba ${esperado})`)}${detalle ? `  ${gris(detalle)}` : ''}`);
}

// ───── llamadas ─────
const tokens = {};
async function token(quien) {
  // Los tokens de Keycloak duran 5 minutos: se piden de nuevo si están por vencer.
  const t = tokens[quien];
  if (!t || Date.now() > t.vence) {
    const { token: valor, venceEnSegundos } = await obtenerToken(quien);
    tokens[quien] = { valor, vence: Date.now() + (venceEnSegundos - 30) * 1000 };
  }
  return tokens[quien].valor;
}

async function m6(metodo, ruta, quien, cuerpo, headers = {}) {
  const r = await fetch(M6 + ruta, {
    method: metodo,
    headers: {
      'content-type': 'application/json',
      ...(quien && { authorization: `Bearer ${await token(quien)}` }),
      ...headers,
    },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  let body = null;
  try {
    body = await r.json();
  } catch {
    // sin cuerpo
  }
  return { status: r.status, body, headers: r.headers };
}

function docker(...args) {
  const r = spawnSync('docker', ['compose', ...args], { encoding: 'utf8' });
  return (r.stdout || '') + (r.stderr || '');
}
const sql = (consulta) => docker('exec', '-T', 'postgres', 'psql', '-U', 'm6', '-d', 'm6_viajes', '-c', consulta);
const sangria = (texto) => texto.trimEnd().split('\n').map((l) => `      ${l}`).join('\n');

function cuerpoViaje(vehicleType = 'AUTO') {
  return {
    requestId: randomUUID(),
    clientId: ID_CLIENTE,
    driverId: ID_CONDUCTOR,
    vehicleId: randomUUID(),
    vehicleType,
    originLatitude: -27.4512,
    originLongitude: -58.9866,
    destinationLatitude: -27.4692,
    destinationLongitude: -58.8306,
  };
}

/** Cola propia enlazada a m6.events, como haría el módulo de otro grupo. */
async function escucharEventos(nombre, durable) {
  const conexion = await amqp.connect(RABBIT);
  const canal = await conexion.createChannel();
  await canal.assertExchange('m6.events', 'topic', { durable: true });
  const { queue } = await canal.assertQueue(nombre, durable ? { durable: true } : { exclusive: true });
  await canal.purgeQueue(queue);
  await canal.bindQueue(queue, 'm6.events', 'trip.#');
  return { conexion, canal, queue };
}

async function leerEventos(canal, queue) {
  const eventos = [];
  for (;;) {
    const m = await canal.get(queue, { noAck: true });
    if (!m) return eventos;
    eventos.push({ routingKey: m.fields.routingKey, evento: JSON.parse(m.content.toString()) });
  }
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
async function salud() {
  try {
    return (await m6('GET', '/health/details')).body;
  } catch {
    return null;
  }
}

// ───── demo principal ─────
async function demo() {
  await titulo(0, 'Preparación: todo está sano (RNF-14)', 'GET /health/details: M6 y sus dependencias responden.');
  const s = await salud();
  if (!s) throw new Error(`M6 no responde en ${M6}. Arrancalo con npm run start:dev (docs/guia-demo.md).`);
  resultado('OK', s.status, 'Estado general', `postgres ${s.components.postgres.status} · rabbitmq ${s.components.rabbitmq.status} · redis ${s.components.redis.status} · outbox pendientes ${s.outbox?.pending}`);
  const roles = {};
  for (const quien of ['grupo-04', 'conductor1', 'cliente1', 'operador1']) {
    const { roles: r } = await obtenerToken(quien);
    roles[quien] = r.join(', ');
  }
  console.log(gris(`   Tokens reales de Keycloak (RS256): grupo-04 [${roles['grupo-04']}] · conductor1 [${roles.conductor1}] · cliente1 [${roles.cliente1}] · operador1 [${roles.operador1}]`));
  const { conexion, canal, queue } = await escucharEventos('', false);

  await titulo(1, 'M5 crea el viaje (RF-6.1)', 'POST /trips con el token de servicio de M5 (grupo-04). Repetirlo no duplica el viaje.');
  const cuerpo = cuerpoViaje();
  let r = await m6('POST', '/trips', 'grupo-04', cuerpo);
  resultado(201, r.status, 'M5 crea el viaje', `${r.body?.state} · versión ${r.body?.version} · id ${r.body?.id}`);
  const id = r.body?.id;
  r = await m6('POST', '/trips', 'grupo-04', cuerpo);
  resultado(200, r.status, 'M5 repite el mismo pedido (idempotencia)', r.body?.id === id ? 'devuelve el mismo viaje, no crea otro' : 'OTRO id');

  await titulo(2, 'Las reglas se cumplen (RF-6.1, RNF-12)', 'Roles, estados y token: M6 rechaza lo que no corresponde.');
  r = await m6('POST', '/trips', 'conductor1', cuerpo);
  resultado(403, r.status, 'El conductor intenta crear un viaje', r.body?.detail);
  r = await m6('POST', `/trips/${id}/start`, 'conductor1', { verificationToken: `QR-${id}` });
  resultado(409, r.status, 'El conductor inicia sin haber llegado', r.body?.code);
  r = await m6('POST', `/trips/${id}/arrived`, 'cliente1');
  resultado(403, r.status, 'El cliente registra el arribo', r.body?.detail);
  r = await m6('GET', `/trips/${id}`, null);
  resultado(401, r.status, 'Pedido sin token', r.body?.code);

  await titulo(3, 'El conductor llega (RF-6.3)', 'POST /trips/{id}/arrived con el token de conductor1.');
  r = await m6('POST', `/trips/${id}/arrived`, 'conductor1');
  resultado(200, r.status, 'Arribo', `${r.body?.state} · versión ${r.body?.version}`);

  await titulo(4, 'Inicio con el QR (RF-6.4) y concurrencia (RNF-08)', 'El QR se valida (con M8 en la demo integrada). If-Match evita que dos pedidos se pisen.');
  r = await m6('POST', `/trips/${id}/start`, 'conductor1', { verificationToken: 'QR-falso' });
  resultado(422, r.status, 'QR incorrecto', r.body?.code);
  r = await m6('POST', `/trips/${id}/start`, 'conductor1', { verificationToken: `QR-${id}` }, { 'If-Match': '"1"' });
  resultado(412, r.status, 'If-Match con una versión vieja', r.body?.detail);
  r = await m6('POST', `/trips/${id}/start`, 'conductor1', { verificationToken: `QR-${id}` }, { 'If-Match': '"2"' });
  resultado(200, r.status, 'Inicio con el QR correcto', `${r.body?.state} · versión ${r.body?.version}`);
  r = await m6('POST', `/trips/${id}/start`, 'conductor1', { verificationToken: `QR-${id}` });
  resultado(409, r.status, 'Reusar el QR (es de un solo uso)', r.body?.code);

  await titulo(5, 'Finalización (RF-6.5) e idempotencia con Redis (RNF-09)', 'POST /complete con Idempotency-Key. Repetirlo devuelve la respuesta guardada en Redis.');
  const clave = `demo-${randomUUID()}`;
  r = await m6('POST', `/trips/${id}/complete`, 'conductor1', { distanceKm: 12.4 }, { 'Idempotency-Key': clave });
  resultado(200, r.status, 'Finalización', `${r.body?.state} · ${r.body?.closure?.distanceKm} km · ${r.body?.durationMinutes} min`);
  r = await m6('POST', `/trips/${id}/complete`, 'conductor1', { distanceKm: 12.4 }, { 'Idempotency-Key': clave });
  resultado(200, r.status, 'Repetir con la misma Idempotency-Key', `Idempotent-Replayed: ${r.headers.get('idempotent-replayed')}`);

  await titulo(6, 'Consultas e historial (RF-6.2, RF-6.8)', 'El cliente ve su viaje; el operador ve el historial, que no se puede modificar.');
  r = await m6('GET', `/trips/${id}`, 'cliente1');
  resultado(200, r.status, 'El cliente consulta su viaje', r.body?.state);
  r = await m6('GET', `/trips/${id}/history`, 'operador1');
  resultado(200, r.status, 'El operador ve el historial', '');
  for (const t of r.body?.transitions ?? []) {
    console.log(gris(`      ${String(t.sequence).padStart(2)}. ${(t.from ?? '—').padEnd(16)} → ${t.to.padEnd(16)} ${t.actor?.role ?? ''}`));
  }

  await titulo(7, 'Cancelación (RF-6.6, RF-6.7)', 'Cada rol tiene sus motivos. Si cancela el conductor, la solicitud vuelve a M5 (requiresRedispatch).');
  r = await m6('POST', '/trips', 'grupo-04', cuerpoViaje('MOTO'));
  const id2 = r.body?.id;
  resultado(201, r.status, 'M5 crea un segundo viaje (moto)', id2);
  r = await m6('POST', `/trips/${id2}/cancel`, 'cliente1', { reason: 'VEHICLE_PROBLEM' });
  resultado(422, r.status, 'El cliente usa un motivo del conductor', r.body?.code);
  r = await m6('POST', `/trips/${id2}/cancel`, 'conductor1', { reason: 'VEHICLE_PROBLEM', detail: 'Pinché una goma' });
  resultado(200, r.status, 'El conductor cancela (VEHICLE_PROBLEM)', `${r.body?.state} · requiresRedispatch ${r.body?.cancellation?.requiresRedispatch}`);

  await titulo(8, 'Eventos en RabbitMQ (RNF-10, contrato con el Grupo 12)', 'Una cola enlazada a trip.# en el exchange m6.events, como la de otro módulo.');
  await esperar(2500); // el relevador publica cada segundo
  const eventos = (await leerEventos(canal, queue)).filter((e) => [id, id2].includes(e.evento.tripId));
  for (const { routingKey, evento } of eventos) {
    console.log(`      ${cian(routingKey.padEnd(15))} ${evento.eventType.padEnd(14)} ${gris(JSON.stringify(evento.payload).slice(0, 90))}`);
  }
  resultado(
    'trip.created,trip.arrived,trip.started,trip.completed,trip.created,trip.cancelled',
    eventos.map((e) => e.routingKey).join(','),
    'Llegaron los 6 eventos, en orden',
  );
  await conexion.close();

  await titulo(9, 'La base de datos (persistencia, outbox)', 'El viaje, su historial y los eventos se guardan en la misma transacción.');
  console.log(sangria(sql(`SELECT estado, version, cierre FROM viajes WHERE id = '${id}';`)));
  console.log(sangria(sql(`SELECT secuencia, desde, hacia, actor_rol FROM transiciones_viaje WHERE viaje_id = '${id}' ORDER BY secuencia;`)));
  console.log(sangria(sql(`SELECT tipo, routing_key, publicado_en IS NOT NULL AS publicado FROM eventos_salientes WHERE cuerpo->>'tripId' IN ('${id}', '${id2}') ORDER BY secuencia;`)));

  await titulo(10, 'Redis (idempotencia y límite de pedidos)', 'Las respuestas guardadas por Idempotency-Key y los contadores por usuario.');
  const claves = docker('exec', '-T', 'redis', 'redis-cli', '--scan', '--pattern', `m6:idempotencia:*${clave}`).trim();
  console.log(sangria(claves || '(no se encontró la clave)'));
  resultado(true, claves.includes(clave), 'La respuesta de la finalización está en Redis');

  return id;
}

// ───── resiliencia: RabbitMQ caído ─────
async function resiliencia() {
  await titulo('R1', 'Todo sano', 'GET /health/details antes de romper algo.');
  let s = await salud();
  if (!s) throw new Error(`M6 no responde en ${M6}.`);
  resultado('OK', s.status, 'Estado general', `rabbitmq ${s.components.rabbitmq.status} · outbox pendientes ${s.outbox?.pending}`);
  const { conexion } = await escucharEventos('demo-resiliencia', true);
  await conexion.close();

  await titulo('R2', 'Se cae RabbitMQ', 'docker compose stop rabbitmq');
  docker('stop', 'rabbitmq');
  await esperar(1500);
  s = await salud();
  resultado('DEGRADED', s?.status, 'Estado de M6 sin RabbitMQ', `rabbitmq ${s?.components?.rabbitmq?.status}`);

  await titulo('R3', 'M6 sigue atendiendo', 'Se crea un viaje y se registra el arribo con RabbitMQ caído (RNF-13).');
  let r = await m6('POST', '/trips', 'grupo-04', cuerpoViaje());
  const id = r.body?.id;
  resultado(201, r.status, 'M5 crea un viaje', id);
  r = await m6('POST', `/trips/${id}/arrived`, 'conductor1');
  resultado(200, r.status, 'El conductor llega', r.body?.state);
  await esperar(1500);
  console.log(gris('      Los eventos quedaron guardados en la bandeja de salida (outbox), sin publicar:'));
  console.log(sangria(sql(`SELECT tipo, routing_key, publicado_en IS NOT NULL AS publicado, intentos FROM eventos_salientes WHERE cuerpo->>'tripId' = '${id}' ORDER BY secuencia;`)));

  await titulo('R4', 'Vuelve RabbitMQ', 'docker compose start rabbitmq: el relevador publica solo lo pendiente, sin perder nada.');
  docker('start', 'rabbitmq');
  let pendientes = -1;
  for (let i = 0; i < 40; i++) {
    await esperar(2000);
    s = await salud();
    pendientes = s?.outbox?.pending;
    if (s?.status === 'OK' && pendientes === 0) break;
    process.stdout.write(gris('.'));
  }
  console.log();
  resultado('OK', s?.status, 'Estado de M6', `outbox pendientes ${pendientes}`);
  const otra = await escucharEventosSinPurgar('demo-resiliencia');
  const eventos = (await leerEventos(otra.canal, otra.queue)).filter((e) => e.evento.tripId === id);
  for (const { routingKey, evento } of eventos) console.log(`      ${cian(routingKey.padEnd(15))} ${evento.eventType}`);
  resultado('trip.created,trip.arrived', eventos.map((e) => e.routingKey).join(','), 'Los eventos llegaron después de la caída');
  await otra.canal.deleteQueue(otra.queue);
  await otra.conexion.close();
}

async function escucharEventosSinPurgar(nombre) {
  const conexion = await amqp.connect(RABBIT);
  const canal = await conexion.createChannel();
  return { conexion, canal, queue: nombre };
}

(async () => {
  console.log(negrita(`\nM6 – Viajes y Ciclo de Vida · demo ${RESILIENCIA ? 'de resiliencia' : 'completa'} contra ${M6}`));
  if (RESILIENCIA) await resiliencia();
  else await demo();
  console.log(`\n${cian('━'.repeat(78))}`);
  console.log(fallas ? rojo(negrita(`${fallas} verificación(es) no dieron lo esperado`)) : verde(negrita('Todo dio lo esperado ✔')));
  process.exit(fallas ? 1 : 0);
})().catch((error) => {
  console.error(rojo(`\nError: ${error.message}`));
  if (RESILIENCIA) docker('start', 'rabbitmq'); // nunca dejar RabbitMQ apagado
  process.exit(1);
});

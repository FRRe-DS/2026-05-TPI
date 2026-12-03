// Demo de integración real: M6 (Grupo 5) + M7 (Grupo 6) + M8 (Grupo 10), con el Keycloak de M1.
//
//   node demo.mjs            todo seguido
//   node demo.mjs --pausa    se detiene antes de cada paso (Enter para seguir)
//
// Antes: docker compose up -d --wait (esta carpeta), npm run infra:levantar (m6-viajes),
// el contenedor m1-keycloak y M6 con `node arrancar-m6.mjs`. Ver README.md.
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const aqui = dirname(fileURLToPath(import.meta.url));
const carpetaM6 = join(aqui, '..', '..', 'm6-viajes');
process.chdir(carpetaM6); // token-keycloak.js lee el .env de m6-viajes
const { obtenerToken } = createRequire(import.meta.url)(join(carpetaM6, 'scripts', 'token-keycloak.js'));

const M6 = 'http://localhost:3000/api/v1';
const M7 = 'http://localhost:8000/api/v1';
const M8 = 'http://localhost:3010/api/v1';
const RABBIT = 'http://localhost:15672/api';
const MAILPIT = 'http://localhost:8025/api/v1';
const CLIENTE = { id: 'c1e00000-0000-4000-8000-000000000001', email: 'cliente1@ejemplo.test' };
const CONDUCTOR = { id: 'c0d00000-0000-4000-8000-000000000001', email: 'conductor1@ejemplo.test' };
const PAUSA = process.argv.includes('--pausa');

// ───── salida ─────
const c = (n) => (t) => (process.stdout.isTTY ? `\x1b[${n}m${t}\x1b[0m` : String(t));
const [negrita, verde, rojo, gris, cian] = [c('1'), c('32'), c('31'), c('90'), c('36')];
let fallas = 0;
const lineas = [];
let teclado;
async function titulo(n, texto, nota) {
  console.log(`\n${cian('━'.repeat(78))}\n${negrita(`${n}. ${texto}`)}`);
  if (nota) console.log(gris(`   ${nota}`));
  if (PAUSA) {
    teclado ??= readline.createInterface({ input: process.stdin }).on('line', (l) => lineas.push(l));
    process.stdout.write(gris('   (Enter para seguir) '));
    while (!lineas.length) await esperar(100);
    lineas.shift();
  }
}
function resultado(esperado, obtenido, texto, detalle = '') {
  const ok = esperado === obtenido;
  if (!ok) fallas++;
  console.log(`   ${ok ? verde('✔') : rojo('✘')} ${texto.padEnd(52, '.')} ${ok ? verde(obtenido) : rojo(`${obtenido} (se esperaba ${esperado})`)}${detalle ? `  ${gris(detalle)}` : ''}`);
}
const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));
const dato = (texto) => console.log(gris(`      ${texto}`));

// ───── pedidos ─────
const tokens = {};
async function pedir(base, metodo, ruta, quien, cuerpo) {
  const headers = { 'content-type': 'application/json' };
  if (quien) {
    // Los tokens de Keycloak duran 5 minutos: con --pausa la demo puede tardar más, así que se pide
    // otro cuando faltan menos de 30 segundos para que venza.
    if (!tokens[quien] || Date.now() > tokens[quien].vence) {
      const { token, venceEnSegundos } = await obtenerToken(quien);
      tokens[quien] = { valor: token, vence: Date.now() + (venceEnSegundos - 30) * 1000 };
    }
    headers.authorization = `Bearer ${tokens[quien].valor}`;
  }
  try {
    const r = await fetch(base + ruta, { method: metodo, headers, body: cuerpo ? JSON.stringify(cuerpo) : undefined, signal: AbortSignal.timeout(15_000) });
    const texto = await r.text();
    let body;
    try { body = JSON.parse(texto); } catch { body = texto; }
    return { status: r.status, body };
  } catch (error) {
    return { status: 0, body: { error: String(error) } };
  }
}
const rabbit = (ruta) => fetch(RABBIT + ruta, { headers: { authorization: `Basic ${Buffer.from('m6:m6').toString('base64')}` } }).then((r) => r.json());

function cuerpoViaje(tipo = 'AUTO') {
  return {
    requestId: randomUUID(),
    clientId: CLIENTE.id,
    driverId: CONDUCTOR.id,
    vehicleId: randomUUID(),
    vehicleType: tipo,
    originLatitude: -27.4512, originLongitude: -58.9866, // Resistencia
    destinationLatitude: -27.4692, destinationLongitude: -58.8306, // Corrientes
  };
}

async function main() {
  console.log(negrita('\nIntegración real M6 (Grupo 5) + M7 (Grupo 6) + M8 (Grupo 10) · Keycloak de M1 · RabbitMQ m6.events'));

  await titulo(0, 'Los tres módulos están sanos', 'Cada uno con su propia base; comparten RabbitMQ y Keycloak.');
  resultado(200, (await pedir(M6, 'GET', '/health')).status, 'M6 Viajes (Grupo 5)            :3000');
  resultado(200, (await pedir('http://localhost:8000', 'GET', '/health')).status, 'M7 Tarifas y Pagos (Grupo 6)   :8000');
  resultado(200, (await pedir(M8, 'GET', '/health')).status, 'M8 Notificaciones (Grupo 10)   :3010');
  const colas = (await rabbit('/exchanges/%2F/m6.events/bindings/source')).map((b) => b.destination);
  resultado(true, colas.includes('m7.trips') && colas.includes('m8_notifications_queue'), 'M7 y M8 escuchan el exchange m6.events', [...new Set(colas)].join(', '));

  await titulo(1, 'M5 crea el viaje en M6', 'Token real de grupo-04 (solicitud-be). M6 publica trip.created: M7 guarda el tipo de vehículo. M5 le avisa la asignación a M8 (simulado).');
  let r = await pedir(M6, 'POST', '/trips', 'grupo-04', cuerpoViaje());
  const id = r.body?.id;
  resultado(201, r.status, 'M6 crea el viaje', `id ${id}`);
  // M5 le avisa a M8 la asignación (VIAJE_ASIGNADO) con los contactos: así M8 sabe a qué email
  // escribir cuando después lleguen los eventos de M6, que sólo traen los ids (RNF-19).
  const asignado = await pedir(M8, 'POST', '/eventos', 'grupo-04', {
    eventoId: randomUUID(),
    tipo: 'VIAJE_ASIGNADO',
    origen: 'M5 (simulado en el laboratorio)',
    ocurridoEn: new Date().toISOString(),
    viajeId: id,
    destinatarios: [
      { usuarioId: CLIENTE.id, rol: 'CLIENTE', email: CLIENTE.email },
      { usuarioId: CONDUCTOR.id, rol: 'CONDUCTOR', email: CONDUCTOR.email },
    ],
  });
  resultado(true, asignado.status >= 200 && asignado.status < 300, 'M5 avisa la asignación a M8 (con los emails)', `HTTP ${asignado.status}`);

  await titulo(2, 'El conductor llega', 'trip.arrived → M8 avisa al cliente que el conductor llegó.');
  r = await pedir(M6, 'POST', `/trips/${id}/arrived`, 'conductor1');
  resultado(200, r.status, 'M6 registra el arribo', r.body?.state);

  await titulo(3, 'El cliente pide su QR a M8', 'M8 genera un QR de un solo uso para ese viaje (RF-8.3).');
  await esperar(1500);
  r = await pedir(M8, 'POST', `/viajes/${id}/qr`, 'cliente1', { clienteId: CLIENTE.id });
  const qr = r.body?.token;
  resultado(201, r.status, 'M8 genera el QR', qr ? `${qr.slice(0, 22)}…` : JSON.stringify(r.body).slice(0, 80));
  if (r.body?.imagenPng) {
    const archivo = join(aqui, `qr-${id.slice(0, 8)}.png`);
    writeFileSync(archivo, Buffer.from(r.body.imagenPng, 'base64'));
    dato(`Imagen del QR: ${archivo}`);
  }

  await titulo(4, 'El conductor inicia el viaje con el QR', 'M6 le pregunta a M8 si el QR es válido, con su propio token de grupo-05 (RF-6.4).');
  r = await pedir(M6, 'POST', `/trips/${id}/start`, 'conductor1', { verificationToken: 'qr_falso_0000' });
  resultado(422, r.status, 'QR inventado: M8 no lo conoce', r.body?.code);
  r = await pedir(M6, 'POST', `/trips/${id}/start`, 'conductor1', { verificationToken: qr });
  resultado(200, r.status, 'QR real de M8: M8 lo acepta y lo consume', r.body?.state);

  await titulo(5, 'El conductor finaliza y M7 cobra', 'M6 le pide a M7 la tarifa final y registra el pago (RF-6.5, RF-7.1, RF-7.3).');
  await esperar(3000); // que el viaje dure algunos segundos
  r = await pedir(M6, 'POST', `/trips/${id}/complete`, 'conductor1', { distanceKm: 12.4 });
  resultado(200, r.status, 'M6 finaliza el viaje', `${r.body?.state} · ${r.body?.closure?.distanceKm} km`);
  await esperar(1500);
  const tarifa = await pedir(M7, 'GET', `/tarifas/viajes/${id}/tarifa-final`, 'grupo-05');
  resultado(200, tarifa.status, 'M7 calculó la tarifa final', `total ${tarifa.body?.desglose?.total ?? tarifa.body?.total ?? '?'}`);
  const pagos = await pedir(M7, 'GET', `/pagos?viaje_id=${id}`, 'grupo-05');
  const pago = (pagos.body?.items ?? pagos.body ?? [])[0];
  resultado(true, !!pago, 'M7 registró el pago del viaje', pago ? `monto ${pago.monto} · estado ${pago.estado}` : `HTTP ${pagos.status}`);

  await titulo(6, 'Cancelación con cargo', 'El cliente cancela con el conductor ya en el lugar: regla R6-05 → M6 le pide a M7 el cargo.');
  r = await pedir(M6, 'POST', '/trips', 'grupo-04', cuerpoViaje('MOTO'));
  const id2 = r.body?.id;
  await pedir(M6, 'POST', `/trips/${id2}/arrived`, 'conductor1');
  r = await pedir(M6, 'POST', `/trips/${id2}/cancel`, 'cliente1', { reason: 'CHANGE_OF_PLANS' });
  resultado(200, r.status, 'El cliente cancela después del arribo', r.body?.state);
  await esperar(1500);
  const cargos = await pedir(M7, 'GET', `/pagos?viaje_id=${id2}`, 'grupo-05');
  const cargo = (cargos.body?.items ?? cargos.body ?? [])[0];
  resultado(true, !!cargo, 'M7 registró el cargo de cancelación', cargo ? `monto ${cargo.monto} · ${cargo.concepto ?? cargo.tipo ?? ''}` : `HTTP ${cargos.status}`);

  await titulo(7, 'M7 y M8 consumieron los eventos de M6', 'Cada uno con su propia cola en el exchange m6.events (RNF-10).');
  await esperar(2000);
  for (const cola of ['m7.trips', 'm8_notifications_queue']) {
    // Se espera hasta 10 s a que terminen de procesar lo último que llegó.
    let q = await rabbit(`/queues/%2F/${cola}`);
    for (let i = 0; i < 20 && q.messages !== 0; i++) {
      await esperar(500);
      q = await rabbit(`/queues/%2F/${cola}`);
    }
    resultado(0, q.messages ?? -1, `Cola ${cola}: sin mensajes pendientes`, `${q.message_stats?.ack ?? 0} procesados en total`);
  }

  await titulo(8, 'Los emails que mandó M8', `Mailpit: http://localhost:8025`);
  // Los emails de los dos viajes de esta corrida (el id del viaje va en el asunto).
  const mails = await fetch(`${MAILPIT}/messages?limit=200`).then((x) => x.json()).catch(() => ({ messages: [] }));
  const deEstosViajes = (mails.messages ?? []).filter((m) => [id, id2].some((v) => v && m.Subject?.includes(v))).reverse();
  for (const m of deEstosViajes) dato(`${(m.To?.[0]?.Address ?? '').padEnd(24)} ·  ${m.Subject.replace(/: [0-9a-f-]{36}$/, '')}`);
  resultado(true, deEstosViajes.length > 0, 'M8 notificó al cliente y al conductor', `${deEstosViajes.length} emails de estos dos viajes`);

  console.log(`\n${fallas === 0 ? verde(negrita('Integración completa: todo dio lo esperado ✔')) : rojo(negrita(`${fallas} paso(s) no dieron lo esperado`))}`);
  console.log(gris(`Viajes: ${id} (completado) y ${id2} (cancelado)\n`));
}

main()
  .catch((error) => {
    console.error(rojo(`\nError: ${error.message}`));
    fallas++;
  })
  .finally(() => {
    teclado?.close();
    process.exit(fallas ? 1 : 0);
  });

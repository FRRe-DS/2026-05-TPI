// Interfaz del cliente de M6 con datos reales.
// - El celular consulta GET /api/v1/trips/{id} cada 2 segundos con el token del cliente y, si la versión
//   cambió, también /history. Así muestra el estado, las etapas y el historial que guarda M6.
// - El panel de pruebas (INTERFAZ_PRUEBAS=true) pide tokens a /cliente/tokens y actúa como M5, el
//   conductor y el operador con la misma API que usan los otros módulos.
// No usa bibliotecas: la página la sirve M6 y su política de seguridad sólo admite scripts propios.
'use strict';

(() => {
  const API = '/api/v1';
  const INTERVALO_MS = 2000;
  const INTERVALO_MAXIMO_MS = 10000;
  const AZUL = '#4C8DFF';
  const VERDE = '#4FD08A';

  const ORDEN = ['PENDING_ARRIVAL', 'DRIVER_ARRIVED', 'IN_PROGRESS', 'COMPLETED'];
  const CORTO = { PENDING_ARRIVAL: 'Asignado', DRIVER_ARRIVED: 'Llegó', IN_PROGRESS: 'En viaje', COMPLETED: 'Llegada' };
  // Motivos que el cliente puede elegir (MOTIVOS_POR_ROL de CLIENT en src/viajes/dominio/maquina-estados.ts).
  const MOTIVOS_CLIENTE = [
    { id: 'CHANGE_OF_PLANS', texto: 'Cambié de planes' },
    { id: 'EXCESSIVE_DELAY', texto: 'El conductor está demorando mucho' },
    { id: 'DRIVER_NO_SHOW', texto: 'El conductor no se presentó' },
    { id: 'OTHER', texto: 'Otro motivo' },
  ];
  // Cómo se le cuenta al cliente el motivo de una cancelación que hizo otro.
  const MOTIVOS_DE_OTROS = {
    VEHICLE_PROBLEM: 'tuvo un problema con el vehículo',
    ORIGIN_UNREACHABLE: 'no pudo llegar al punto de origen',
    CLIENT_NO_SHOW: 'no pudo encontrarte en el punto de origen',
    SECURITY_INCIDENT: 'incidente de seguridad durante el viaje',
    ADMINISTRATIVE_BLOCK: 'bloqueo administrativo',
    OTHER: 'otro motivo',
  };
  // Nombre y vehículo los aporta M3, que todavía no está integrado: se muestran datos de ejemplo.
  const CONDUCTOR_EJEMPLO = {
    nombre: 'Carlos Gómez',
    corto: 'Carlos',
    AUTO: 'Toyota Etios gris · ABC 123',
    MOTO: 'Honda Wave roja · A123 BCD',
  };
  // Datos del viaje que crea el panel: Resistencia → Corrientes, los mismos puntos que `npm run demo`.
  const VIAJE_DE_PRUEBA = {
    originLatitude: -27.4512,
    originLongitude: -58.9866,
    destinationLatitude: -27.4692,
    destinationLongitude: -58.8306,
    originAddress: 'Av. Sarmiento 1600, Resistencia',
    destinationAddress: 'Junín 1100, Corrientes',
  };

  const ICONOS = {
    cerrar: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    sol: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
    luna: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>',
    tilde: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#111111" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg>',
    cruz: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#111111" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    estrella: '<svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l3 7 7 .6-5.3 4.6 1.6 7.3L12 17.7 5.7 21.5l1.6-7.3L2 9.6 9 9z"/></svg>',
    campana: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#111111" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/></svg>',
    avatar: '<svg width="48" height="48" viewBox="0 0 48 48" role="img" aria-label="Foto de perfil del conductor"><path d="M6 50c1-10 8-15 18-15s17 5 18 15z" fill="#FFFFFF" stroke="#111111" stroke-width="2"/><path d="M19 30h10v6c0 2-2 4-5 4s-5-2-5-4z" fill="#E2A97E" stroke="#111111" stroke-width="2"/><ellipse cx="24" cy="21" rx="9" ry="10" fill="#E9B78E" stroke="#111111" stroke-width="2"/><path d="M15 20c-1-7 4-11 9-11 6 0 10 3 10 10-3-1-6-4-7-6-2 3-7 6-12 7z" fill="#2B2420" stroke="#111111" stroke-width="2" stroke-linejoin="round"/><circle cx="20.5" cy="22" r="1.2" fill="#111111"/><circle cx="27.5" cy="22" r="1.2" fill="#111111"/><path d="M21 26.5c1.8 1.5 4.2 1.5 6 0" fill="none" stroke="#111111" stroke-width="1.6" stroke-linecap="round"/></svg>',
  };

  // ---------- Estado de la página ----------
  const estado = {
    config: null,
    tokens: {}, // rol -> { token, id, venceEn }
    tokenManual: null, // token de cliente pegado a mano (sin panel de pruebas)
    viajeId: null,
    viaje: null,
    historial: [],
    cargando: false,
    noEncontrado: null, // texto si el viaje no existe o el token no puede verlo
    sinConexion: false,
    desde: null, // hora del último dato bueno
    simularSinConexion: false,
    intervalo: INTERVALO_MS,
    temporizador: null,
    falla: null, // { titulo, texto, version } que se muestra en el celular
    hoja: false,
    hojaConCargo: false,
    versionAlAbrirHoja: null,
    motivoElegido: 'CHANGE_OF_PLANS',
    enviando: false,
    oscuro: leerPreferencia('m6-oscuro') === 'si',
    aviso: false,
    pasosAntes: null,
    qrM8: null, // { viajeId, token, imagen } o { viajeId, error, reintentarEn } con VALIDADOR_QR=m8
  };

  const $ = (id) => document.getElementById(id);
  const celular = $('celular');

  function leerPreferencia(clave) {
    try { return localStorage.getItem(clave); } catch { return null; }
  }
  function guardarPreferencia(clave, valor) {
    try { localStorage.setItem(clave, valor); } catch { /* sin almacenamiento: no pasa nada */ }
  }
  const nuevoId = () => (crypto.randomUUID ? crypto.randomUUID()
    : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));
  const escapar = (texto) => String(texto ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hora = (iso) => (iso ? new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : '');
  const km = (valor) => (valor == null ? '' : Number(valor).toLocaleString('es-AR', { maximumFractionDigits: 1 }));

  // ---------- Tokens y pedidos ----------
  async function token(rol) {
    if (rol === 'CLIENT' && estado.tokenManual) return estado.tokenManual;
    const guardado = estado.tokens[rol];
    if (guardado && guardado.venceEn - Date.now() > 30000) return guardado.token;
    if (!estado.config?.panelDePruebas) throw new Error('Hace falta un token de cliente para seguir el viaje.');
    const respuesta = await fetch('/cliente/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // En modo secreto se conserva el mismo id al renovar, así el viaje sigue siendo de ese cliente.
      body: JSON.stringify({ rol, ...(guardado && { id: guardado.id }) }),
    });
    const datos = await respuesta.json().catch(() => ({}));
    if (!respuesta.ok) throw new Error(datos.detail || `No se pudo obtener el token de ${rol} (HTTP ${respuesta.status})`);
    estado.tokens[rol] = { token: datos.token, id: datos.id, venceEn: Date.now() + datos.venceEnSegundos * 1000 };
    return datos.token;
  }

  /** Pedido a la API de M6. Devuelve { ok, status, datos, red } y, si corresponde, lo anota en el registro. */
  async function pedir(metodo, ruta, rol, { cuerpo, ifMatch, registrar = true, base = API } = {}) {
    let respuesta;
    try {
      const headers = { Authorization: `Bearer ${await token(rol)}`, 'X-Correlation-Id': nuevoId() };
      if (cuerpo !== undefined) headers['Content-Type'] = 'application/json';
      if (metodo === 'POST') headers['Idempotency-Key'] = nuevoId();
      if (ifMatch !== undefined) headers['If-Match'] = `"${ifMatch}"`;
      respuesta = await fetch(base + ruta, { method: metodo, headers, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
    } catch (error) {
      const resultado = { ok: false, status: 0, datos: { detail: error.message }, red: true };
      if (registrar) anotar(metodo, base + ruta, rol, resultado);
      return resultado;
    }
    const datos = await respuesta.json().catch(() => ({}));
    // Un 401 con el panel encendido suele ser un token vencido (Keycloak los da por 5 minutos): se pide otro y se reintenta una vez.
    if (respuesta.status === 401 && estado.tokens[rol] && !estado.tokens[rol].reintentado) {
      estado.tokens[rol].venceEn = 0;
      estado.tokens[rol].reintentado = true;
      return pedir(metodo, ruta, rol, { cuerpo, ifMatch, registrar, base });
    }
    if (estado.tokens[rol]) estado.tokens[rol].reintentado = false;
    const resultado = { ok: respuesta.ok, status: respuesta.status, datos };
    if (registrar) anotar(metodo, base + ruta, rol, resultado);
    return resultado;
  }

  const NOMBRE_ROL = { CLIENT: 'cliente', DRIVER: 'conductor', OPERATOR: 'operador', SYSTEM: 'M5' };
  const anotaciones = [];
  function anotar(metodo, ruta, rol, { ok, status, datos, red }) {
    const detalle = red
      ? `Sin respuesta: ${datos.detail}`
      : ok
        ? (datos.state ? `Estado: ${datos.state} · versión ${datos.version}` : datos.token ? 'QR generado por M8' : '')
        : `${datos.code ?? ''} ${datos.detail ?? ''}`.trim();
    anotaciones.unshift({ texto: `${metodo} ${ruta}`, quien: NOMBRE_ROL[rol] ?? rol, status: red ? '—' : status, ok, red, detalle, hora: new Date() });
    anotaciones.length = Math.min(anotaciones.length, 30);
    $('registro').innerHTML = anotaciones.map((a) => `
      <li>
        <span class="codigo-http${a.red ? ' red' : a.ok ? '' : ' error'}">${a.status}</span>
        <div><div class="linea">${escapar(a.texto)}</div>
          <div class="detalle">Como ${escapar(a.quien)} · ${a.hora.toLocaleTimeString('es-AR', { hourCycle: 'h23' })}${a.detalle ? ' · ' + escapar(a.detalle) : ''}</div></div>
      </li>`).join('');
  }

  // ---------- Seguimiento del viaje (lo que hace la app del cliente) ----------
  function programar(ms) {
    clearTimeout(estado.temporizador);
    estado.temporizador = setTimeout(consultar, ms);
  }

  async function consultar() {
    if (!estado.viajeId) return;
    let resultado;
    if (estado.simularSinConexion) {
      resultado = { ok: false, status: 0, red: true, datos: {} };
    } else {
      resultado = await pedir('GET', `/trips/${estado.viajeId}`, 'CLIENT', { registrar: false });
    }

    if (resultado.red || resultado.status >= 500 || resultado.status === 429) {
      // Sin conexión, M6 caído o demasiados pedidos: se muestra el último dato y se reintenta con espera creciente.
      estado.sinConexion = true;
      estado.intervalo = Math.min(estado.intervalo * 2, INTERVALO_MAXIMO_MS);
      dibujar();
      return programar(estado.intervalo);
    }
    estado.intervalo = INTERVALO_MS;
    const volvio = estado.sinConexion;
    estado.sinConexion = false;
    estado.cargando = false;

    if (!resultado.ok) {
      estado.noEncontrado = resultado.status === 404
        ? 'No existe un viaje con ese id.'
        : resultado.status === 403
          ? 'Este viaje es de otro cliente: el token no lo puede ver.'
          : resultado.status === 401
            ? 'El token del cliente venció o no es válido.'
            : `M6 respondió ${resultado.status}: ${resultado.datos.detail ?? ''}`;
      dibujar();
      return programar(INTERVALO_MAXIMO_MS);
    }

    estado.noEncontrado = null;
    estado.desde = new Date();
    const anterior = estado.viaje;
    if (!anterior || anterior.version !== resultado.datos.version) {
      await actualizarViaje(resultado.datos, anterior);
    } else if (volvio) {
      dibujar();
    }
    pedirQrM8(estado.viaje);
    programar(INTERVALO_MS);
  }

  /**
   * Con VALIDADOR_QR=m8 el QR lo genera M8. Cuando el conductor llega, el celular se lo pide con el
   * token del cliente (a través de M6, que sólo reenvía el pedido) y muestra la imagen real. El panel
   * del conductor recibe el mismo código, como si lo hubiera escaneado.
   */
  async function pedirQrM8(viaje) {
    if (estado.config?.validadorQr !== 'm8' || !viaje || viaje.state !== 'DRIVER_ARRIVED') return;
    const actual = estado.qrM8;
    if (actual?.viajeId === viaje.id && (actual.token || actual.cargando || Date.now() < actual.reintentarEn)) return;
    estado.qrM8 = { viajeId: viaje.id, cargando: true };
    const r = await pedir('POST', `/qr/${viaje.id}`, 'CLIENT', { cuerpo: { clienteId: viaje.clientId }, base: '/cliente' });
    if (estado.qrM8?.viajeId !== viaje.id) return;
    estado.qrM8 = r.ok && r.datos.token
      ? { viajeId: viaje.id, token: r.datos.token, imagen: r.datos.imagenPng }
      : { viajeId: viaje.id, error: r.datos.detail || r.datos.message || `M8 respondió ${r.status}`, reintentarEn: Date.now() + 10000 };
    if (estado.qrM8.token && estado.viajeId === viaje.id) $('campo-codigo').value = estado.qrM8.token;
    dibujar();
  }

  function codigoQr() {
    if (estado.config?.validadorQr !== 'm8') return qrIlustrativo(estado.viaje.id);
    const qr = estado.qrM8?.viajeId === estado.viaje.id ? estado.qrM8 : null;
    if (qr?.imagen) return `<img src="data:image/png;base64,${escapar(qr.imagen)}" alt="Código QR para iniciar el viaje">`;
    if (qr?.token) return `<span class="mono">${escapar(qr.token)}</span>`;
    if (qr?.error) return `<span class="suave">M8 no entregó el código: ${escapar(qr.error)}</span>`;
    return '<span class="suave">Pidiendo el código a M8…</span>';
  }

  /** Guarda el viaje nuevo, trae el historial y dibuja el cambio con su aviso. */
  async function actualizarViaje(viaje, anterior) {
    const historial = await pedir('GET', `/trips/${viaje.id}/history`, 'CLIENT', { registrar: false });
    estado.pasosAntes = anterior ? vista(anterior, estado.historial).pasos : null;
    estado.viaje = viaje;
    if (historial.ok) estado.historial = historial.datos.transitions;
    estado.aviso = Boolean(anterior);
    // El aviso de un rechazo se borra cuando el viaje vuelve a cambiar después de mostrarlo.
    if (estado.falla && estado.falla.version != null && viaje.version > estado.falla.version) estado.falla = null;
    dibujar();
    dibujarDatos();
  }

  function seguir(viajeId) {
    estado.viajeId = viajeId;
    estado.viaje = null;
    estado.historial = [];
    estado.cargando = true;
    estado.noEncontrado = null;
    estado.falla = null;
    estado.hoja = false;
    estado.intervalo = INTERVALO_MS;
    $('campo-codigo').value = estado.config?.validadorQr === 'simulado' ? `QR-${viajeId}` : '';
    dibujar();
    dibujarDatos();
    consultar();
  }

  // ---------- Qué muestra el celular ----------
  function vista(viaje, historial) {
    const estadoViaje = viaje.state;
    const cancelado = estadoViaje === 'CANCELLED';
    const finalizado = estadoViaje === 'COMPLETED';
    const c = viaje.cancellation || {};
    const desde = c.previousState;
    const ultimo = cancelado ? ORDEN.indexOf(desde) : ORDEN.indexOf(estadoViaje);
    const porCliente = cancelado && c.cancelledBy === 'CLIENT';
    const porConductor = cancelado && c.cancelledBy === 'DRIVER';
    const porOperador = cancelado && c.cancelledBy === 'OPERATOR';
    const redespacho = cancelado && c.requiresRedispatch === true;
    // Regla R6-05 (src/viajes/dominio/cargo-cancelacion.ts): M6 decide si hay cargo y M7 calcula el importe.
    const cargo = (porCliente && desde === 'DRIVER_ARRIVED') || (porConductor && c.reason === 'CLIENT_NO_SHOW');
    const motivoCliente = (MOTIVOS_CLIENTE.find((m) => m.id === c.reason) || MOTIVOS_CLIENTE[3]).texto;
    const motivoOtro = MOTIVOS_DE_OTROS[c.reason] || MOTIVOS_DE_OTROS.OTHER;
    const origen = viaje.originAddress || `${viaje.originLatitude.toFixed(4)}, ${viaje.originLongitude.toFixed(4)}`;
    const destino = viaje.destinationAddress || `${viaje.destinationLatitude.toFixed(4)}, ${viaje.destinationLongitude.toFixed(4)}`;
    const vehiculo = CONDUCTOR_EJEMPLO[viaje.vehicleType] || CONDUCTOR_EJEMPLO.AUTO;
    const nombre = CONDUCTOR_EJEMPLO.corto;

    let titulo, sub, badge, aviso;
    if (!cancelado) {
      [titulo, sub, badge] = {
        PENDING_ARRIVAL: [`${nombre} va hacia vos`, `Te avisamos apenas llegue a ${origen}.`, 'Conductor en camino'],
        DRIVER_ARRIVED: [`${nombre} te está esperando`, `Buscá el ${vehiculo.replace(' · ', ', patente ')}.`, 'Conductor en el origen'],
        IN_PROGRESS: ['Rumbo a destino', `Vas camino a ${destino}.`, 'En curso'],
        COMPLETED: ['Llegaste a destino', 'Gracias por viajar con nosotros.', 'Finalizado'],
      }[estadoViaje];
      aviso = {
        PENDING_ARRIVAL: { titulo: 'Conductor asignado', detalle: `${CONDUCTOR_EJEMPLO.nombre} va hacia el punto de origen.`, color: AZUL },
        DRIVER_ARRIVED: { titulo: 'Tu conductor llegó', detalle: `Te espera en ${origen}. Tené a mano tu código.`, color: AZUL },
        IN_PROGRESS: { titulo: 'Comenzó el viaje', detalle: `Vas rumbo a ${destino}.`, color: AZUL },
        COMPLETED: { titulo: 'Llegaste a destino', detalle: 'Gracias por viajar con nosotros.', color: VERDE },
      }[estadoViaje];
    } else if (porOperador) {
      titulo = 'Soporte canceló el viaje';
      sub = `Motivo: ${motivoOtro}. Te vamos a contactar para ayudarte.`;
      badge = 'Cancelado por soporte';
      aviso = { titulo: 'Viaje cancelado por soporte', detalle: 'Te vamos a contactar para ayudarte.', color: '#FFFFFF' };
    } else if (redespacho) {
      titulo = `${nombre} canceló el viaje`;
      sub = `El conductor ${motivoOtro}. Ya estamos buscando otro conductor para vos.`;
      badge = 'Buscando otro conductor';
      aviso = { titulo: `${nombre} canceló el viaje`, detalle: 'Ya estamos buscando otro conductor.', color: AZUL };
    } else if (porConductor) {
      titulo = c.reason === 'CLIENT_NO_SHOW' ? 'El conductor te esperó y canceló' : `${nombre} canceló el viaje`;
      sub = c.reason === 'CLIENT_NO_SHOW' ? `${nombre} te esperó en ${origen} y no pudo encontrarte.` : `Motivo: ${motivoOtro}.`;
      badge = 'Cancelado';
      aviso = { titulo: 'El conductor canceló', detalle: sub, color: '#FFFFFF' };
    } else {
      titulo = 'Cancelaste el viaje';
      sub = `Motivo: ${motivoCliente}.`;
      badge = 'Cancelado';
      aviso = { titulo: 'Viaje cancelado', detalle: 'Registramos el motivo de la cancelación.', color: '#FFFFFF' };
    }

    const etapas = ORDEN.map((id, i) => {
      const hecha = i < ultimo || (i === ultimo && (finalizado || cancelado));
      const actual = !cancelado && !finalizado && i === ultimo;
      const cortada = cancelado && i === ultimo + 1;
      const clase = cortada ? 'cortada' : actual ? 'actual' : hecha ? 'hecha' : 'pendiente';
      const marca = cortada ? ICONOS.cruz : hecha ? ICONOS.tilde : String(i + 1);
      return { clase, marca, texto: cortada ? 'Cancelado' : CORTO[id] };
    });

    // El historial sale de GET /trips/{id}/history: una línea por transición, de la más nueva a la más vieja.
    const eventos = historial.map((t) => {
      switch (t.action) {
        case 'CREATE': return { titulo: 'Conductor asignado', detalle: `${CONDUCTOR_EJEMPLO.nombre} aceptó tu viaje y va hacia el punto de origen.` };
        case 'REGISTER_ARRIVAL': return { titulo: 'El conductor llegó', detalle: 'El conductor confirmó la llegada al punto de origen.' };
        case 'START': return { titulo: 'Comenzó el viaje', detalle: `${nombre} escaneó tu código y salieron rumbo a ${destino}.` };
        case 'COMPLETE': return { titulo: 'Llegaste a destino', detalle: viaje.distanceKm != null ? `Recorrieron ${km(viaje.distanceKm)} km en ${viaje.durationMinutes} min.` : 'El viaje terminó.' };
        case 'CANCEL': {
          if (t.actor.role === 'OPERATOR') return { titulo: 'Viaje cancelado por soporte', detalle: `Motivo: ${MOTIVOS_DE_OTROS[t.reason] || 'otro motivo'}.` };
          if (t.actor.role === 'DRIVER') {
            if (t.reason === 'CLIENT_NO_SHOW') {
              const espera = viaje.arrivedAt ? Math.round((new Date(t.occurredAt) - new Date(viaje.arrivedAt)) / 60000) : null;
              return { titulo: 'El conductor canceló', detalle: `${espera != null ? `Te esperó ${espera} min en el origen` : 'Te esperó en el origen'} y no pudo encontrarte. Se aplica un cargo de cancelación.` };
            }
            return { titulo: `${nombre} canceló el viaje`, detalle: `Motivo: ${MOTIVOS_DE_OTROS[t.reason] || 'otro motivo'}.${redespacho ? ' Tu pedido volvió a la búsqueda de conductores.' : ''}` };
          }
          const texto = (MOTIVOS_CLIENTE.find((m) => m.id === t.reason) || MOTIVOS_CLIENTE[3]).texto;
          return { titulo: 'Cancelaste el viaje', detalle: `Motivo: ${texto}.${cargo ? ' Se aplica un cargo de cancelación.' : ''}` };
        }
        default: return { titulo: t.action, detalle: '' };
      }
    }).map((e, i) => ({ ...e, hora: hora(historial[i].occurredAt) })).reverse();

    let recuadro = null;
    if (cancelado) {
      if (cargo) {
        recuadro = { sin: false, texto: `Se cobra un cargo de cancelación, porque ${porConductor ? 'el conductor esperó en el origen' : 'el conductor ya había llegado'}. El importe lo vas a ver en el detalle de pagos.` };
      } else if (porCliente) {
        recuadro = { sin: true, texto: 'Sin cargo: el conductor todavía no había llegado.' };
      } else {
        recuadro = { sin: true, texto: 'Sin cargo para vos.' };
      }
    }

    const pies = {
      PENDING_ARRIVAL: 'Podés cancelar sin cargo mientras el conductor no haya llegado.',
      DRIVER_ARRIVED: 'Podés cancelar hasta que empiece el viaje. Como el conductor ya llegó, se cobra un cargo.',
      IN_PROGRESS: 'El viaje ya empezó: no se puede cancelar desde la app. Ante un problema, contactá a soporte.',
      COMPLETED: 'Este viaje ya terminó.',
      CANCELLED: redespacho ? 'Te avisamos apenas otro conductor acepte tu viaje.' : 'Este viaje fue cancelado.',
    };

    return {
      titulo, sub, badge, aviso, redespacho, recuadro, etapas, eventos, origen, destino, vehiculo,
      colorEstado: redespacho ? AZUL : cancelado ? null : finalizado ? VERDE : AZUL,
      anillo: finalizado ? VERDE : cancelado ? 'var(--t-suave)' : 'var(--t-tinta)',
      pasos: ultimo + 1,
      mostrarQr: estadoViaje === 'DRIVER_ARRIVED',
      resumen: finalizado ? { km: km(viaje.distanceKm), minutos: viaje.durationMinutes } : null,
      puedeCancelar: estadoViaje === 'PENDING_ARRIVAL' || estadoViaje === 'DRIVER_ARRIVED',
      pie: pies[estadoViaje],
      inicio: hora(viaje.createdAt),
    };
  }

  // Dibujo ilustrativo de un QR, distinto para cada viaje, para el modo simulado. Con VALIDADOR_QR=m8 se muestra el de M8.
  function qrIlustrativo(semillaTexto) {
    const n = 25;
    let semilla = [...semillaTexto].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 2147483647, 7);
    const azar = () => { semilla = (semilla * 1103515245 + 12345) % 2147483648; return semilla / 2147483648; };
    const esquinas = [[0, 0], [n - 7, 0], [0, n - 7]];
    const enBuscador = (x, y) => esquinas.some(([bx, by]) => x >= bx - 1 && x <= bx + 7 && y >= by - 1 && y <= by + 7);
    let d = '';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!enBuscador(x, y) && azar() < 0.48) d += `M${x} ${y}h1v1h-1z`;
    const buscadores = esquinas.map(([bx, by]) =>
      `<rect x="${bx + 0.5}" y="${by + 0.5}" width="6" height="6" fill="none" stroke="#111111" stroke-width="1"/><rect x="${bx + 2}" y="${by + 2}" width="3" height="3" fill="#111111"/>`).join('');
    return `<svg viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" role="img" aria-label="Código QR para iniciar el viaje"><rect width="${n}" height="${n}" fill="#FFFFFF"/><path d="${d}" fill="#111111"/>${buscadores}</svg>`;
  }

  function marcoTelefono(contenido, pie = '', extra = '') {
    return `
      <div class="tel${estado.oscuro ? ' oscuro' : ''}">
        ${extra}
        <div class="scroll${estado.sinConexion ? ' desactualizado' : ''}">
          <div class="arriba">
            <button type="button" class="circulo" aria-label="Cerrar">${ICONOS.cerrar}</button>
            <button type="button" class="modo" data-accion="modo" aria-label="${estado.oscuro ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}">
              <span class="sol">${ICONOS.sol}</span><span class="luna">${ICONOS.luna}</span>
            </button>
          </div>
          ${contenido}
        </div>
        ${pie}
      </div>`;
  }

  function bloqueFallas() {
    let html = '';
    if (estado.sinConexion) {
      html += `
        <div class="falla" role="alert">
          <div class="signo">!</div>
          <div><b>Sin conexión</b><span>${estado.desde ? `Te mostramos lo último que sabemos, de las ${hora(estado.desde.toISOString())}.` : 'Todavía no pudimos traer tu viaje.'} Cuando vuelva la señal, la pantalla se actualiza sola.</span>
            <span class="reintento"><i></i>Reintentando</span></div>
        </div>`;
    }
    if (estado.falla) {
      html += `
        <div class="falla" role="alert">
          <div class="signo">!</div>
          <div><b>${escapar(estado.falla.titulo)}</b><span>${escapar(estado.falla.texto)}</span>
            <div><button type="button" class="cerrar-falla" data-accion="cerrar-falla">Entendido</button></div></div>
        </div>`;
    }
    return html;
  }

  function dibujar() {
    const titulo = (inicio) => `<div class="titulo"><h1>Tu viaje</h1><span class="suave" style="font-size: 13px; font-weight: 600">${inicio ? `Hoy · ${inicio}` : ''}</span></div>`;

    if (!estado.viaje) {
      const texto = estado.noEncontrado
        ? `<b>No podemos mostrar este viaje</b><span class="suave">${escapar(estado.noEncontrado)}</span>`
        : estado.cargando
          ? '<b>Buscando tu viaje…</b><span class="suave">En un momento aparece el estado.</span>'
          : `<b>Todavía no hay un viaje</b><span class="suave">${estado.config?.panelDePruebas ? 'Crealo desde el panel con "Crear viaje nuevo".' : 'Indicá el id de un viaje y un token de cliente en el panel.'}</span>`;
      celular.innerHTML = marcoTelefono(`${titulo('')}${bloqueFallas()}<div class="bloque vacio">${texto}</div>`);
      return;
    }

    const d = vista(estado.viaje, estado.historial);
    const circ = 2 * Math.PI * 40;
    const hasta = (circ * d.pasos / 4).toFixed(1);
    const desdeAnillo = estado.pasosAntes != null ? (circ * estado.pasosAntes / 4).toFixed(1) : hasta;
    const nuevo = estado.aviso;

    const etapas = d.etapas.map((e) => `<div class="etapa ${e.clase}"><div class="punto">${e.marca}</div><span>${e.texto}</span></div>`).join('');
    const eventos = d.eventos.map((h, i) => `
      <div class="evento${i === 0 && nuevo ? ' nuevo' : ''}">
        <div class="eje"><i style="${i === 0 ? 'background: ' + (d.colorEstado || 'var(--t-tinta)') : ''}"></i>${i < d.eventos.length - 1 ? '<u></u>' : ''}</div>
        <div class="cuerpo">
          <div><b>${escapar(h.titulo)}${i === 0 && nuevo ? '<span class="ahora">Ahora</span>' : ''}</b><span class="suave">${h.hora}</span></div>
          <span class="suave">${escapar(h.detalle)}</span>
        </div>
      </div>`).join('');

    const aviso = nuevo ? `
      <div class="aviso" role="status" style="background: ${d.aviso.color}">
        <div class="campana">${ICONOS.campana}</div>
        <div><b>${escapar(d.aviso.titulo)}</b><span>${escapar(d.aviso.detalle)}</span></div>
      </div>` : '';

    const recuadro = d.recuadro ? `
      <div class="cargo${d.recuadro.sin ? ' sin' : ''}"><div class="signo">${d.recuadro.sin ? ICONOS.tilde : '$'}</div><span>${d.recuadro.texto}</span></div>` : '';

    const qr = d.mostrarQr ? `
      <div style="display: flex; flex-direction: column; gap: 10px">
        <span class="rotulo">Código para empezar</span>
        <div class="bloque qr">
          <div class="codigo">${codigoQr()}</div>
          <div class="explica">
            <b>Mostrale este código a ${CONDUCTOR_EJEMPLO.corto}</b>
            <span class="suave">Lo escanea para empezar el viaje. Sirve una sola vez y funciona aunque no tengas señal.</span>
          </div>
        </div>
      </div>` : '';

    const resumen = d.resumen ? `
      <div style="display: flex; flex-direction: column; gap: 10px">
        <span class="rotulo">Resumen del viaje</span>
        <div class="bloque resumen">
          <div><small>Distancia</small><b>${d.resumen.km} km</b></div>
          <div><small>Duración</small><b>${d.resumen.minutos} min</b></div>
          <div class="nota">El importe y el comprobante te llegan por correo.</div>
        </div>
      </div>` : '';

    const badge = d.redespacho
      ? `<span style="display: inline-flex; align-items: center; gap: 8px">${d.badge}<span class="buscando"><i></i><i></i><i></i></span></span>`
      : d.badge;

    const motivos = MOTIVOS_CLIENTE.map((m) =>
      `<button type="button" class="motivo${m.id === estado.motivoElegido ? ' elegido' : ''}" data-accion="motivo" data-motivo="${m.id}">${m.texto}</button>`).join('');

    const hoja = estado.hoja ? `
      <div class="velo">
        <div class="hoja">
          <h2>¿Por qué cancelás?</h2>
          <span class="suave" style="font-size: 13px">Elegí un motivo. El conductor y el operador lo van a ver.</span>
          <div style="display: flex; flex-direction: column; gap: 10px">${motivos}</div>
          ${estado.hojaConCargo
            ? `<div class="cargo"><div class="signo">$</div><span>Como ${CONDUCTOR_EJEMPLO.corto} ya llegó, se cobra un cargo de cancelación.</span></div>`
            : `<div class="cargo sin"><div class="signo">${ICONOS.tilde}</div><span>Sin cargo: el conductor todavía no llegó.</span></div>`}
          <div class="dos">
            <button type="button" class="pastilla" data-accion="cerrar">Volver</button>
            <button type="button" class="pastilla llena" data-accion="confirmar"${estado.enviando ? ' disabled' : ''}>${estado.enviando ? 'Cancelando…' : estado.hojaConCargo ? 'Cancelar con cargo' : 'Cancelar viaje'}</button>
          </div>
        </div>
      </div>` : '';

    const contenido = `
      ${titulo(d.inicio)}
      ${bloqueFallas()}
      <div class="bloque hero${nuevo ? ' resaltar' : ''}">
        <div class="izq">
          <div style="display: flex; flex-direction: column; gap: 2px">
            <span class="suave" style="font-size: 14px">Estado de tu viaje</span>
            <strong>${escapar(d.titulo)}</strong>
          </div>
          <span class="suave" style="font-size: 13px; line-height: 18px">${escapar(d.sub)}</span>
          <span class="badge${d.colorEstado ? '' : ' apagado'}" style="${d.colorEstado ? `background: ${d.colorEstado}` : ''}">${badge}</span>
        </div>
        <div class="anillo">
          <svg width="96" height="96" viewBox="0 0 96 96" aria-hidden="true">
            <circle cx="48" cy="48" r="40" fill="none" stroke="var(--t-pista)" stroke-width="8"/>
            <circle class="avance" cx="48" cy="48" r="40" fill="none" stroke="${d.anillo}" stroke-width="8" stroke-linecap="round"
              transform="rotate(-90 48 48)" style="--desde: ${desdeAnillo}; --hasta: ${hasta}; stroke-dasharray: ${hasta} 252"/>
          </svg>
          <div class="centro"><b>${d.pasos}/4</b><span>pasos</span></div>
        </div>
      </div>
      ${recuadro}
      <div style="display: flex; flex-direction: column; gap: 10px">
        <span class="rotulo">Etapas</span>
        <div class="etapas">${etapas}</div>
      </div>
      ${qr}
      ${resumen}
      <div style="display: flex; flex-direction: column; gap: 10px">
        <span class="rotulo">${d.redespacho ? 'Conductor que canceló' : 'Tu conductor'}</span>
        <div class="bloque conductor">
          <div class="persona">
            <div class="avatar"><div class="foto">${ICONOS.avatar}</div><div class="nota">${ICONOS.estrella}<span>4,9</span></div></div>
            <div style="display: flex; flex-direction: column; gap: 2px">
              <span style="font-size: 16px; font-weight: 800">${CONDUCTOR_EJEMPLO.nombre}</span>
              <span class="suave" style="font-size: 13px">${escapar(d.vehiculo)}</span>
            </div>
          </div>
          <div class="ruta">
            <div><i style="border-radius: 6px; background: ${AZUL}"></i><span><small>Origen</small><b>${escapar(d.origen)}</b></span></div>
            <div><i style="border-radius: 3px; background: ${VERDE}"></i><span><small>Destino</small><b>${escapar(d.destino)}</b></span></div>
          </div>
        </div>
      </div>
      <div style="display: flex; flex-direction: column; gap: 10px">
        <span class="rotulo">Historial de cambios</span>
        <div class="bloque historial">${eventos}</div>
      </div>`;

    const pie = `
      <div class="pie">
        ${d.puedeCancelar ? '<button type="button" class="pastilla" data-accion="abrir">Cancelar viaje</button>' : ''}
        <span class="suave" style="line-height: 17px">${d.pie}</span>
      </div>`;

    celular.innerHTML = marcoTelefono(contenido, pie + hoja, aviso);
    estado.aviso = false;
    estado.pasosAntes = null;
  }

  // ---------- Datos del viaje en M6 (panel) ----------
  function dibujarDatos() {
    const v = estado.viaje;
    const filas = [];
    if (estado.viajeId) filas.push(['Viaje', `<code>${escapar(estado.viajeId)}</code>`]);
    if (v) {
      filas.push(['Estado', `<code>${v.state}</code> · versión ${v.version} (ETag <code>"${v.version}"</code>)`]);
      filas.push(['Cliente', `<code>${escapar(v.clientId)}</code>`]);
      filas.push(['Conductor', `<code>${escapar(v.driverId)}</code>`]);
      if (v.distanceKm != null) filas.push(['Cierre', `${km(v.distanceKm)} km · ${v.durationMinutes} min`]);
      if (v.cancellation) {
        const c = v.cancellation;
        filas.push(['Cancelación', `por <code>${c.cancelledBy}</code>, motivo <code>${c.reason}</code>, desde <code>${c.previousState}</code>, redespacho: ${c.requiresRedispatch ? 'sí' : 'no'}`]);
      }
    }
    $('datos-viaje').innerHTML = filas.map(([t, d]) => `<dt>${t}</dt><dd>${d}</dd>`).join('');
  }

  // ---------- Acciones ----------
  async function crearViaje() {
    const boton = $('boton-crear');
    boton.disabled = true;
    try {
      await Promise.all(['CLIENT', 'DRIVER', 'OPERATOR', 'SYSTEM'].map((rol) => token(rol)));
      const cuerpo = {
        requestId: nuevoId(),
        clientId: estado.tokens.CLIENT.id,
        driverId: estado.tokens.DRIVER.id,
        vehicleId: nuevoId(),
        vehicleType: $('tipo-vehiculo').value,
        ...VIAJE_DE_PRUEBA,
      };
      const resultado = await pedir('POST', '/trips', 'SYSTEM', { cuerpo });
      if (resultado.ok) seguir(resultado.datos.id);
    } catch (error) {
      anotar('POST', '/trips', 'SYSTEM', { ok: false, status: 0, red: true, datos: { detail: error.message } });
    } finally {
      boton.disabled = false;
    }
  }

  async function accionPanel(accion) {
    if (!estado.viajeId) {
      anotar('POST', '/trips/…', 'DRIVER', { ok: false, status: 0, red: true, datos: { detail: 'Primero creá o seguí un viaje.' } });
      return;
    }
    const id = estado.viajeId;
    const acciones = {
      arrived: ['DRIVER', `/trips/${id}/arrived`, undefined],
      start: ['DRIVER', `/trips/${id}/start`, { verificationToken: $('campo-codigo').value.trim() || `QR-${id}` }],
      complete: ['DRIVER', `/trips/${id}/complete`, $('campo-km').value ? { distanceKm: Number($('campo-km').value) } : {}],
      'cancelar-conductor': ['DRIVER', `/trips/${id}/cancel`, { reason: $('motivo-conductor').value }],
      'cancelar-operador': ['OPERATOR', `/trips/${id}/cancel`, { reason: $('motivo-operador').value }],
    };
    const [rol, ruta, cuerpo] = acciones[accion];
    const resultado = await pedir('POST', ruta, rol, { cuerpo });
    if (resultado.ok) {
      clearTimeout(estado.temporizador);
      consultar();
    }
  }

  async function confirmarCancelacion() {
    if (estado.enviando) return;
    estado.enviando = true;
    dibujar();
    // If-Match con la versión que el cliente estaba viendo al abrir la hoja: si el viaje cambió en el medio,
    // M6 responde 412 y no se cancela algo distinto de lo que el cliente vio (RNF-08).
    const resultado = await pedir('POST', `/trips/${estado.viajeId}/cancel`, 'CLIENT', {
      cuerpo: { reason: estado.motivoElegido },
      ifMatch: estado.versionAlAbrirHoja,
    });
    estado.enviando = false;
    estado.hoja = false;
    estado.versionAlAbrirHoja = null;
    if (resultado.ok) {
      estado.falla = null;
      await actualizarViaje(resultado.datos, estado.viaje);
      return;
    }
    const codigo = resultado.datos.code;
    if (resultado.red) {
      estado.falla = { titulo: 'No se pudo cancelar', texto: 'No hay conexión. Revisá la señal y volvé a intentarlo.' };
    } else if (codigo === 'PRECONDITION_FAILED' || codigo === 'INVALID_STATE_TRANSITION' || codigo === 'CONCURRENCY_CONFLICT') {
      estado.falla = {
        titulo: 'No se pudo cancelar',
        texto: 'El viaje cambió mientras elegías el motivo, así que la cancelación no se hizo. Ya actualizamos la pantalla con el estado real.',
      };
    } else {
      estado.falla = { titulo: 'No se pudo cancelar', texto: resultado.datos.detail || 'Intentá de nuevo en unos segundos.' };
    }
    // Se trae el estado real para que la pantalla muestre por qué no se pudo cancelar.
    clearTimeout(estado.temporizador);
    const actual = await pedir('GET', `/trips/${estado.viajeId}`, 'CLIENT', { registrar: false });
    if (actual.ok && actual.datos.version !== estado.viaje.version) await actualizarViaje(actual.datos, estado.viaje);
    estado.falla.version = estado.viaje.version;
    dibujar();
    programar(INTERVALO_MS);
  }

  celular.addEventListener('click', (evento) => {
    const boton = evento.target.closest('[data-accion]');
    if (!boton) return;
    const accion = boton.dataset.accion;
    if (accion === 'modo') {
      estado.oscuro = !estado.oscuro;
      guardarPreferencia('m6-oscuro', estado.oscuro ? 'si' : 'no');
    }
    if (accion === 'abrir') {
      estado.hoja = true;
      estado.versionAlAbrirHoja = estado.viaje.version;
      estado.hojaConCargo = estado.viaje.state === 'DRIVER_ARRIVED';
    }
    if (accion === 'cerrar') { estado.hoja = false; estado.versionAlAbrirHoja = null; }
    if (accion === 'motivo') estado.motivoElegido = boton.dataset.motivo;
    if (accion === 'cerrar-falla') estado.falla = null;
    if (accion === 'confirmar') return void confirmarCancelacion();
    dibujar();
  });

  document.querySelectorAll('.panel [data-accion]').forEach((boton) => {
    boton.addEventListener('click', async () => {
      boton.disabled = true;
      try { await accionPanel(boton.dataset.accion); } finally { boton.disabled = false; }
    });
  });
  $('boton-crear').addEventListener('click', crearViaje);
  $('boton-seguir').addEventListener('click', () => {
    const id = $('campo-viaje').value.trim();
    const tokenPegado = $('campo-token').value.trim().replace(/^Bearer\s+/i, '');
    if (!id) return;
    estado.tokenManual = tokenPegado || null;
    seguir(id);
  });
  $('simular-sin-conexion').addEventListener('change', (evento) => {
    estado.simularSinConexion = evento.target.checked;
    estado.intervalo = INTERVALO_MS;
    clearTimeout(estado.temporizador);
    consultar();
  });

  // ---------- Arranque ----------
  async function iniciar() {
    try {
      const respuesta = await fetch('/cliente/configuracion');
      estado.config = await respuesta.json();
      $('chip-servicio').textContent = 'en línea';
      $('luz-servicio').classList.add('ok');
    } catch {
      estado.config = { panelDePruebas: false, autenticacion: '—', validadorQr: '—' };
      $('chip-servicio').textContent = 'sin respuesta';
      $('luz-servicio').classList.add('mal');
    }
    $('chip-autenticacion').textContent = estado.config.autenticacion === 'keycloak' ? 'Keycloak (M1)' : estado.config.autenticacion;
    $('chip-qr').textContent = estado.config.validadorQr === 'm8' ? 'M8' : estado.config.validadorQr;
    const conPanel = estado.config.panelDePruebas;
    $('crear').classList.toggle('oculto', !conPanel);
    $('panel-apagado').classList.toggle('oculto', conPanel);
    document.querySelectorAll('.solo-pruebas').forEach((el) => el.classList.toggle('oculto', !conPanel));
    if (!conPanel) $('seguir-existente').open = true;

    // /cliente#<id> sigue ese viaje directamente (con el panel encendido).
    const desdeEnlace = location.hash.slice(1);
    if (desdeEnlace && conPanel) seguir(desdeEnlace);
    else dibujar();
  }

  iniciar();
})();

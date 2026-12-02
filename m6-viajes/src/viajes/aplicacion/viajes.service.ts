import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { conSpan, medirOperacion, registrarTransicion } from '../../telemetria/metricas';
import { correspondeCargoCancelacion } from '../dominio/cargo-cancelacion';
import { AccionNoPermitidaError, DatosInvalidosError } from '../dominio/errores';
import { AccionViaje, Actor, Rol, TransicionViaje } from '../dominio/tipos';
import {
  ConfiguracionViaje,
  DatosFinalizacion,
  DatosNuevoViaje,
  SolicitudCancelacion,
  Viaje,
} from '../dominio/viaje';
import {
  CodigoVerificacionInvalidoError,
  ConsultaNoPermitidaError,
  PrecondicionFallidaError,
  SolicitudConDatosDistintosError,
  ViajeNoEncontradoError,
} from './errores';
import { eventoDeUltimaTransicion } from './eventos';
import {
  CONFIGURACION_VIAJES,
  FiltrosViajes,
  PaginaDeViajes,
  REGISTRADOR_COBRO,
  RegistradorCobro,
  RELOJ,
  Reloj,
  REPOSITORIO_VIAJES,
  RepositorioViajes,
  VALIDADOR_CODIGO,
  ValidadorCodigoVerificacion,
} from './puertos';

/** Datos comunes a cada pedido: quién lo hace y con qué id de correlación. */
export interface Contexto {
  actor: Actor;
  correlationId: string;
  /**
   * Roles de módulo del token de servicio (`solicitud-be`, `clientes-be`, ...). Si es undefined
   * (token de desarrollo sin rol de módulo), no se controla qué módulo llama.
   */
  modulos?: readonly string[];
}

/** Permisos por módulo del contrato 4.1.0, iguales a los del Grupo 12. */
const MODULO_M5 = 'solicitud-be';
const MODULO_M2 = 'clientes-be';
const MODULO_M4 = 'ubicacion-be';

/** True si quien llama es un servicio con permisos de módulo y no tiene ninguno de los indicados. */
function moduloNoAutorizado(ctx: Contexto, ...permitidos: string[]): boolean {
  return ctx.actor.role === Rol.SYSTEM && ctx.modulos !== undefined && !ctx.modulos.some((m) => permitidos.includes(m));
}

/** Versión del If-Match, si el cliente la envió. */
type VersionEsperada = number | undefined;

/**
 * Casos de uso de M6. Coordina el dominio (Viaje) con los puertos: repositorio y validador del QR.
 * Los eventos no se publican acá: se guardan con el viaje en la bandeja de salida y el
 * RelevadorDeEventos los publica después (patrón outbox). No sabe nada de HTTP.
 */
@Injectable()
export class ViajesService {
  constructor(
    @Inject(REPOSITORIO_VIAJES) private readonly repositorio: RepositorioViajes,
    @Inject(VALIDADOR_CODIGO) private readonly validadorCodigo: ValidadorCodigoVerificacion,
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(CONFIGURACION_VIAJES) private readonly config: ConfiguracionViaje,
    @Inject(REGISTRADOR_COBRO) private readonly registradorCobro: RegistradorCobro,
  ) {}

  /**
   * Crea el viaje de una solicitud. Idempotente por requestId, como en el Grupo 12: si ya existe un viaje
   * con esos mismos datos se devuelve (`creado: false`); si el requestId existe con datos distintos, 409.
   */
  crear(datos: Omit<DatosNuevoViaje, 'id'>, ctx: Contexto): Promise<{ viaje: Viaje; creado: boolean }> {
    return medirOperacion(AccionViaje.CREATE, undefined, () => this.crearViaje(datos, ctx));
  }

  private async crearViaje(datos: Omit<DatosNuevoViaje, 'id'>, ctx: Contexto): Promise<{ viaje: Viaje; creado: boolean }> {
    // El permiso se controla antes de buscar por requestId: si no, cualquiera con token podría
    // repetir el requestId de un viaje existente y recibirlo completo (con datos de otros).
    if (ctx.actor.role !== Rol.SYSTEM) {
      throw new AccionNoPermitidaError(ctx.actor.role, AccionViaje.CREATE, 'sólo M5 (servicio) crea viajes');
    }
    if (moduloNoAutorizado(ctx, MODULO_M5)) {
      throw new ConsultaNoPermitidaError('Sólo el módulo de despacho M5 (solicitud-be) puede crear viajes');
    }
    const existente = await this.repositorio.buscarPorSolicitud(datos.requestId);
    if (existente) {
      return { viaje: this.mismosDatos(existente, datos), creado: false };
    }

    const nuevo = Viaje.crear({ ...datos, id: randomUUID() }, ctx.actor, this.reloj.ahora());
    const guardado = await this.repositorio.insertar(nuevo, [eventoDeUltimaTransicion(nuevo, ctx.correlationId)]);
    // Si otro pedido con el mismo requestId lo guardó primero, se devuelve ese (y no hay evento nuevo).
    if (guardado === nuevo) registrarTransicion(guardado.history[guardado.history.length - 1]);
    return guardado === nuevo
      ? { viaje: guardado, creado: true }
      : { viaje: this.mismosDatos(guardado, datos), creado: false };
  }

  private mismosDatos(viaje: Viaje, datos: Omit<DatosNuevoViaje, 'id'>): Viaje {
    if (!viaje.coincideCon(datos)) {
      throw new SolicitudConDatosDistintosError(datos.requestId);
    }
    return viaje;
  }

  async obtener(tripId: string, ctx: Contexto): Promise<Viaje> {
    if (moduloNoAutorizado(ctx, MODULO_M2)) {
      throw new ConsultaNoPermitidaError('Sólo el módulo M2 (clientes-be) puede consultar un viaje por id');
    }
    const viaje = await this.repositorio.buscarPorId(tripId);
    if (!viaje || !this.puedeVer(viaje, ctx.actor)) {
      throw new ViajeNoEncontradoError(tripId);
    }
    return viaje;
  }

  async history(tripId: string, ctx: Contexto): Promise<readonly TransicionViaje[]> {
    if (ctx.actor.role === Rol.SYSTEM) {
      throw new ConsultaNoPermitidaError('El historial sólo lo consultan el cliente, el conductor o un operador');
    }
    return (await this.obtener(tripId, ctx)).history;
  }

  async listar(filtros: FiltrosViajes, ctx: Contexto): Promise<PaginaDeViajes> {
    const { actor } = ctx;
    const efectivos: FiltrosViajes = { ...filtros };
    if (actor.role === Rol.CLIENT) {
      efectivos.clientId = actor.id;
    } else if (actor.role === Rol.DRIVER) {
      efectivos.driverId = actor.id;
    } else if (actor.role === Rol.SYSTEM && !filtros.clientId && !filtros.driverId) {
      throw new DatosInvalidosError('Un servicio debe indicar clientId o driverId');
    } else if (actor.role === Rol.SYSTEM && ctx.modulos !== undefined) {
      // M2 lista el historial de un cliente (RF-2.4) y M4 el de un conductor (RF-4.7); nadie más.
      const m2 = ctx.modulos.includes(MODULO_M2) && !!filtros.clientId && !filtros.driverId;
      const m4 = ctx.modulos.includes(MODULO_M4) && !!filtros.driverId && !filtros.clientId;
      if (!m2 && !m4) {
        throw new ConsultaNoPermitidaError(
          'Sólo M2 (clientes-be, filtrando por clientId) y M4 (ubicacion-be, filtrando por driverId) listan viajes',
        );
      }
    }
    return this.repositorio.listar(efectivos);
  }

  registrarArribo(tripId: string, versionEsperada: VersionEsperada, ctx: Contexto): Promise<Viaje> {
    return this.ejecutar(AccionViaje.REGISTER_ARRIVAL, tripId, versionEsperada, ctx, (viaje, ahora) => viaje.registrarArribo(ctx.actor, ahora));
  }

  iniciar(tripId: string, code: string, versionEsperada: VersionEsperada, ctx: Contexto): Promise<Viaje> {
    return this.ejecutar(AccionViaje.START, tripId, versionEsperada, ctx, async (viaje, ahora) => {
      // Primero se prueba la transición sobre una copia: si no es válida, no se gasta el QR.
      Viaje.reconstituir(viaje.toProps()).iniciar(ctx.actor, ahora);

      const resultado = await conSpan('m8.validarCodigo', () =>
        this.validadorCodigo.validarYConsumir(viaje.id, code, ctx.correlationId),
      );
      if (resultado !== 'VALIDO') {
        throw new CodigoVerificacionInvalidoError();
      }
      viaje.iniciar(ctx.actor, ahora);
    });
  }

  /** Completa el viaje y, ya guardado, le pide a M7 la tarifa final y el pago. */
  async finalizar(tripId: string, datos: DatosFinalizacion, versionEsperada: VersionEsperada, ctx: Contexto): Promise<Viaje> {
    const viaje = await this.ejecutar(AccionViaje.COMPLETE, tripId, versionEsperada, ctx, (v, ahora) => v.finalizar(ctx.actor, datos, ahora));
    await conSpan('m7.viajeCompletado', () => this.registradorCobro.viajeCompletado(viaje, ctx.correlationId));
    return viaje;
  }

  /** Cancela el viaje y, ya guardado, le pide a M7 el cargo si la regla R6-05 lo indica. */
  async cancelar(
    tripId: string,
    solicitud: SolicitudCancelacion,
    versionEsperada: VersionEsperada,
    ctx: Contexto,
  ): Promise<Viaje> {
    const viaje = await this.ejecutar(AccionViaje.CANCEL, tripId, versionEsperada, ctx, (v, ahora) =>
      v.cancelar(ctx.actor, solicitud, ahora, this.config),
    );
    if (correspondeCargoCancelacion(viaje.toProps().cancellation)) {
      await conSpan('m7.cargoCancelacion', () => this.registradorCobro.cargoCancelacion(viaje, ctx.correlationId));
    }
    return viaje;
  }

  /**
   * Esqueleto común de todas las transiciones:
   * leer → verificar If-Match → aplicar la acción → guardar viaje y evento juntos, con control de versión.
   */
  private ejecutar(
    operacion: AccionViaje,
    tripId: string,
    versionEsperada: VersionEsperada,
    ctx: Contexto,
    action: (viaje: Viaje, ahora: Date) => void | Promise<void>,
  ): Promise<Viaje> {
    // Cada operación queda en un span propio y su duración se mide (telemetría, ver telemetria/metricas.ts).
    return medirOperacion(operacion, tripId, async () => {
      const viaje = await this.aplicarTransicion(tripId, versionEsperada, ctx, action);
      registrarTransicion(viaje.history[viaje.history.length - 1]);
      return viaje;
    });
  }

  private async aplicarTransicion(
    tripId: string,
    versionEsperada: VersionEsperada,
    ctx: Contexto,
    action: (viaje: Viaje, ahora: Date) => void | Promise<void>,
  ): Promise<Viaje> {
    const viaje = await this.repositorio.buscarPorId(tripId);
    if (!viaje) {
      throw new ViajeNoEncontradoError(tripId);
    }
    const versionLeida = viaje.version;
    if (versionEsperada !== undefined && versionEsperada !== versionLeida) {
      throw new PrecondicionFallidaError(versionEsperada, versionLeida);
    }

    await action(viaje, this.reloj.ahora());
    await this.repositorio.actualizar(viaje, versionLeida, [eventoDeUltimaTransicion(viaje, ctx.correlationId)]);
    return viaje;
  }

  private puedeVer(viaje: Viaje, actor: Actor): boolean {
    const { clientId, driverId } = viaje.toProps();
    switch (actor.role) {
      case Rol.CLIENT:
        return actor.id === clientId;
      case Rol.DRIVER:
        return actor.id === driverId;
      default:
        return true;
    }
  }
}

import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from '../src/app.module';
import { CONFIGURACION_LIMITE, ConfiguracionLimite } from '../src/comun/limite/limite-pedidos.guard';
import { configurarRutas } from '../src/comun/rutas';
import { configurarSeguridad } from '../src/comun/seguridad';
import { ALMACEN_IDEMPOTENCIA, AlmacenIdempotencia } from '../src/comun/idempotencia/almacen';
import {
  PUBLICADOR_EVENTOS,
  REGISTRADOR_COBRO,
  RegistradorCobro,
  VALIDADOR_CODIGO,
  ValidadorCodigoVerificacion,
} from '../src/viajes/aplicacion/puertos';
import { RelevadorDeEventos } from '../src/viajes/aplicacion/relevador-de-eventos';
import { PublicadorEventosEnLog } from '../src/viajes/infraestructura/publicador-eventos.log';
import { Pool } from 'pg';
import { POOL_POSTGRES } from '../src/viajes/infraestructura/postgres/conexion';
import { SECRETO_TESTS } from './entorno';
import { EMISOR_TOKENS_PRUEBA, PEDIDOR_QR } from '../src/interfaz/interfaz.controller';
import { PedidorQr } from '../src/interfaz/qr-m8';
import { EmisorTokensDePrueba } from '../src/interfaz/tokens-de-prueba';


export interface AppDePrueba {
  app: INestApplication;
  eventos: PublicadorEventosEnLog;
  relevador: RelevadorDeEventos;
}

export interface OpcionesApp {
  validador?: ValidadorCodigoVerificacion;
  almacenIdempotencia?: AlmacenIdempotencia;
  limite?: ConfiguracionLimite;
  registradorCobro?: RegistradorCobro;
  /** Enciende el panel de pruebas de /cliente con este emisor de tokens (como INTERFAZ_PRUEBAS=true). */
  emisorTokensPrueba?: EmisorTokensDePrueba;
  /** Habilita POST /cliente/qr/{viajeId} con este M8 (como VALIDADOR_QR=m8). */
  pedidorQr?: PedidorQr;
}

/** Levanta la aplicación completa, opcionalmente reemplazando el validador de QR o el almacén de idempotencia. */
export async function crearApp(opciones: OpcionesApp = {}): Promise<AppDePrueba> {
  let builder = Test.createTestingModule({ imports: [AppModule] });
  if (opciones.validador) {
    builder = builder.overrideProvider(VALIDADOR_CODIGO).useValue(opciones.validador);
  }
  if (opciones.limite) {
    builder = builder.overrideProvider(CONFIGURACION_LIMITE).useValue(opciones.limite);
  }
  if (opciones.registradorCobro) {
    builder = builder.overrideProvider(REGISTRADOR_COBRO).useValue(opciones.registradorCobro);
  }
  if (opciones.emisorTokensPrueba) {
    builder = builder.overrideProvider(EMISOR_TOKENS_PRUEBA).useValue(opciones.emisorTokensPrueba);
  }
  if (opciones.pedidorQr) {
    builder = builder.overrideProvider(PEDIDOR_QR).useValue(opciones.pedidorQr);
  }
  if (opciones.almacenIdempotencia) {
    builder = builder.overrideProvider(ALMACEN_IDEMPOTENCIA).useValue(opciones.almacenIdempotencia);
  }
  const modulo = await builder.compile();
  const app = modulo.createNestApplication<NestExpressApplication>({ logger: false });
  configurarRutas(app);
  configurarSeguridad(app, 'https://front.example');
  await app.init();
  const pool = app.get<Pool | null>(POOL_POSTGRES);
  if (pool) {
    // Cada archivo de tests arranca con la base vacía (TRUNCATE no dispara el trigger del historial).
    await pool.query('TRUNCATE transiciones_viaje, viajes, eventos_salientes');
  }
  return { app, eventos: app.get(PUBLICADOR_EVENTOS), relevador: app.get(RelevadorDeEventos) };
}

const jwt = new JwtService({ secret: SECRETO_TESTS });

export const bearer = (role: string, id: string) => `Bearer ${jwt.sign({ sub: id, role }, { expiresIn: '1h' })}`;

/** Token de servicio con rol de módulo, como los de Keycloak (`grupo-04` → `solicitud-be`). */
export const bearerModulo = (modulo: string, cliente = `cliente-${modulo}`) =>
  `Bearer ${jwt.sign({ sub: randomUUID(), azp: cliente, roles: ['SERVICIO', modulo] }, { expiresIn: '1h' })}`;

export function nuevosIds() {
  return {
    requestId: randomUUID(),
    clientId: randomUUID(),
    driverId: randomUUID(),
    vehicleId: randomUUID(),
  };
}

export function cuerpoCrearViaje(ids = nuevosIds()) {
  return {
    ...ids,
    vehicleType: 'AUTO',
    originLatitude: -34.6037,
    originLongitude: -58.3816,
    originAddress: 'Av. Corrientes 1000',
    destinationLatitude: -34.5889,
    destinationLongitude: -58.3974,
    destinationAddress: 'Av. Santa Fe 3000',
  };
}

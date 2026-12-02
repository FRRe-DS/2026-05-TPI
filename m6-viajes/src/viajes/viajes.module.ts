import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool } from 'pg';
import {
  BANDEJA_DE_SALIDA,
  CONFIGURACION_VIAJES,
  PUBLICADOR_EVENTOS,
  REGISTRADOR_COBRO,
  RELOJ,
  REPOSITORIO_VIAJES,
  VALIDADOR_CODIGO,
} from './aplicacion/puertos';
import { CONFIGURACION_RELEVADOR, ConfiguracionRelevador, RelevadorDeEventos } from './aplicacion/relevador-de-eventos';
import { ViajesService } from './aplicacion/viajes.service';
import { ConfiguracionViaje } from './dominio/viaje';
import { ViajesController } from './http/viajes.controller';
import { PublicadorEventosEnLog } from './infraestructura/publicador-eventos.log';
import { PublicadorEventosRabbitMQ } from './infraestructura/publicador-eventos.rabbitmq';
import { BandejaDeSalidaPostgres } from './infraestructura/postgres/bandeja-de-salida.postgres';
import { CierrePoolPostgres, crearPoolPostgres, POOL_POSTGRES } from './infraestructura/postgres/conexion';
import { RepositorioViajesPostgres } from './infraestructura/postgres/repositorio-viajes.postgres';
import { RegistradorCobroM7 } from './infraestructura/registrador-cobro.m7';
import { RegistradorCobroNinguno } from './infraestructura/registrador-cobro.ninguno';
import { RepositorioViajesEnMemoria } from './infraestructura/repositorio-viajes.memoria';
import { proveedoresDesdeEntorno, ValidadorCodigoM8 } from './infraestructura/validador-codigo.m8';
import { ValidadorCodigoSimulado } from './infraestructura/validador-codigo.simulado';
import { TokenServicio, TokenServicioKeycloak } from '../comun/token-servicio';

/** Token con el que M6 llama a M8 y M7 (ver tokenServicioDesdeEntorno). */
export const TOKEN_SERVICIO = Symbol('TokenServicio');

/**
 * Si están M1_CLIENTE_ID y M1_CLIENTE_SECRETO, M6 pide su propio token a Keycloak (client
 * credentials) y lo renueva antes de que venza. Si no, cada integración usa su token fijo, si tiene.
 */
export function tokenServicioDesdeEntorno(config: ConfigService): TokenServicio {
  const clientId = config.get<string>('M1_CLIENTE_ID');
  const clientSecret = config.get<string>('M1_CLIENTE_SECRETO');
  if (!clientId || !clientSecret) return undefined;
  const emisor = (config.get<string>('JWT_EMISOR') ?? '').replace(/\/+$/, '');
  return new TokenServicioKeycloak({
    urlToken: config.get<string>('M1_TOKEN_URL') || `${emisor}/protocol/openid-connect/token`,
    clientId,
    clientSecret,
    timeoutMs: Number(config.get('M1_TOKEN_TIMEOUT_MS', 3000)),
  });
}

/**
 * Arma el módulo de viajes: acá se decide qué implementación usa cada puerto.
 * El repositorio se elige con PERSISTENCIA (`postgres` o `memoria`) y el destino de los eventos con
 * PUBLICADOR_EVENTOS (`rabbitmq` o `log`).
 */
@Module({
  controllers: [ViajesController],
  providers: [
    ViajesService,
    {
      provide: POOL_POSTGRES,
      inject: [ConfigService],
      useFactory: (config: ConfigService): Promise<Pool> | null =>
        config.get('PERSISTENCIA', 'memoria') === 'postgres'
          ? crearPoolPostgres(config.getOrThrow('BASE_DATOS_URL'))
          : null,
    },
    CierrePoolPostgres,
    {
      provide: REPOSITORIO_VIAJES,
      inject: [POOL_POSTGRES],
      useFactory: (pool: Pool | null) =>
        pool ? new RepositorioViajesPostgres(pool) : new RepositorioViajesEnMemoria(),
    },
    {
      provide: BANDEJA_DE_SALIDA,
      inject: [POOL_POSTGRES, REPOSITORIO_VIAJES],
      // En memoria, el mismo repositorio guarda los eventos pendientes.
      useFactory: (pool: Pool | null, repositorio: RepositorioViajesEnMemoria) =>
        pool ? new BandejaDeSalidaPostgres(pool) : repositorio,
    },
    {
      provide: PUBLICADOR_EVENTOS,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        config.get('PUBLICADOR_EVENTOS', 'log') === 'rabbitmq'
          ? new PublicadorEventosRabbitMQ(
              config.getOrThrow('RABBITMQ_URL'),
              Number(config.get('RABBITMQ_TIMEOUT_MS', 5000)),
              config.get<string>('RABBITMQ_EXCHANGE') || undefined,
            )
          : new PublicadorEventosEnLog(),
    },
    {
      provide: CONFIGURACION_RELEVADOR,
      inject: [ConfigService],
      useFactory: (config: ConfigService): ConfiguracionRelevador => ({
        intervaloMs: Number(config.get('OUTBOX_INTERVALO_MS', 1000)),
        tamanioLote: Number(config.get('OUTBOX_TAMANIO_LOTE', 50)),
      }),
    },
    RelevadorDeEventos,
    { provide: RELOJ, useValue: { ahora: () => new Date() } },
    {
      provide: CONFIGURACION_VIAJES,
      inject: [ConfigService],
      useFactory: (config: ConfigService): ConfiguracionViaje => ({
        esperaMinimaArriboMinutos: Number(config.get('ESPERA_MINIMA_ARRIBO_MINUTOS', 5)),
      }),
    },
    {
      provide: TOKEN_SERVICIO,
      inject: [ConfigService],
      useFactory: tokenServicioDesdeEntorno,
    },
    {
      provide: VALIDADOR_CODIGO,
      inject: [ConfigService, TOKEN_SERVICIO],
      useFactory: (config: ConfigService, token: TokenServicio) =>
        config.get('VALIDADOR_QR', 'simulado') === 'm8'
          ? new ValidadorCodigoM8(
              proveedoresDesdeEntorno(
                (nombre) => config.get<string>(nombre),
                Number(config.get('M8_TIMEOUT_MS', 2000)),
                token,
              ),
            )
          : new ValidadorCodigoSimulado(),
    },
    {
      provide: REGISTRADOR_COBRO,
      inject: [ConfigService, TOKEN_SERVICIO],
      useFactory: (config: ConfigService, token: TokenServicio) =>
        config.get('REGISTRO_TARIFA', 'ninguno') === 'm7'
          ? new RegistradorCobroM7(
              config.getOrThrow('M7_URL'),
              Number(config.get('M7_TIMEOUT_MS', 2000)),
              token ?? (config.get<string>('M7_TOKEN') || undefined),
            )
          : new RegistradorCobroNinguno(),
    },
  ],
  // Los usa el health check detallado (salud/).
  exports: [POOL_POSTGRES, PUBLICADOR_EVENTOS, BANDEJA_DE_SALIDA],
})
export class ViajesModule {}

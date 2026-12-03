import { join } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { Body, Controller, Get, Headers, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Res } from '@nestjs/common';
import { IsEnum, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { Response } from 'express';
import { NoAutenticadoError } from '../comun/errores-http';
import { Publico } from '../comun/publico.decorator';
import { Rol } from '../viajes/dominio/tipos';
import { PedidorQr } from './qr-m8';
import { EmisorTokensDePrueba, TokenDePrueba } from './tokens-de-prueba';

/** Carpeta `m6-viajes/interfaz-cliente`, tanto desde src/ como desde dist/. */
export const CARPETA_INTERFAZ = join(__dirname, '..', '..', 'interfaz-cliente');

/** Archivos que se sirven. Una lista cerrada evita servir cualquier otra cosa de la carpeta. */
const ARCHIVOS: Record<string, string> = {
  'app.js': 'application/javascript; charset=utf-8',
  'estilos.css': 'text/css; charset=utf-8',
};

export const EMISOR_TOKENS_PRUEBA = Symbol('EmisorTokensDePrueba');
export const PEDIDOR_QR = Symbol('PedidorQr');

export class PedirTokenDto {
  @IsEnum(Rol)
  rol!: Rol;

  /** Id a usar en modo secreto. En modo keycloak lo decide Keycloak. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  id?: string;
}

export class PedirQrDto {
  @IsUUID()
  clienteId!: string;
}

/**
 * Interfaz del cliente: una página que muestra el viaje como lo vería el cliente, leyendo los datos
 * reales de esta misma API (`GET /api/v1/trips/{id}` y `/history`). Al ser el mismo origen que la
 * API no necesita CORS.
 *
 * `POST /cliente/tokens` alimenta el panel de pruebas y sólo existe con INTERFAZ_PRUEBAS=true.
 * `POST /cliente/qr/{viajeId}` pide el QR real a M8 y sólo existe con VALIDADOR_QR=m8.
 */
@Controller('cliente')
export class InterfazController {
  constructor(
    @Inject(EMISOR_TOKENS_PRUEBA) private readonly tokens: EmisorTokensDePrueba | null,
    @Inject(PEDIDOR_QR) private readonly qr: PedidorQr | null,
    private readonly config: ConfigService,
  ) {}

  @Get()
  @Publico()
  pagina(@Res() res: Response): void {
    res.setHeader('Cache-Control', 'no-cache');
    res.type('html').sendFile(join(CARPETA_INTERFAZ, 'index.html'));
  }

  /** Configuración que la página necesita para armar el panel de pruebas. */
  @Get('configuracion')
  @Publico()
  configuracion(): { panelDePruebas: boolean; autenticacion: string; validadorQr: string } {
    return {
      panelDePruebas: this.tokens !== null,
      autenticacion: this.config.get<string>('AUTENTICACION', 'secreto'),
      validadorQr: this.config.get<string>('VALIDADOR_QR', 'simulado'),
    };
  }

  @Get(':archivo')
  @Publico()
  archivo(@Param('archivo') archivo: string, @Res() res: Response): void {
    const tipo = ARCHIVOS[archivo];
    if (!tipo) throw new NotFoundException();
    res.setHeader('Cache-Control', 'no-cache');
    res.type(tipo).sendFile(join(CARPETA_INTERFAZ, archivo));
  }

  @Post('tokens')
  @Publico()
  @HttpCode(200)
  pedirToken(@Body() cuerpo: PedirTokenDto): Promise<TokenDePrueba> {
    if (!this.tokens) throw new NotFoundException();
    return this.tokens.emitir(cuerpo.rol, cuerpo.id);
  }

  /**
   * QR real del viaje, generado por M8 con el token del cliente (ver qr-m8.ts). Responde lo mismo
   * que M8: 201 con { token, imagenPng, ... } o el error de M8 (401, 403, 422...).
   */
  @Post('qr/:viajeId')
  @Publico()
  async pedirQr(
    @Param('viajeId', new ParseUUIDPipe()) viajeId: string,
    @Body() cuerpo: PedirQrDto,
    @Headers('authorization') autorizacion: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    if (!this.qr) throw new NotFoundException();
    if (!autorizacion?.startsWith('Bearer ')) throw new NoAutenticadoError('Falta el token del cliente: Authorization: Bearer <token>');
    const { status, cuerpo: respuesta } = await this.qr.generar(viajeId, cuerpo.clienteId, autorizacion);
    res.status(status).json(respuesta);
  }
}

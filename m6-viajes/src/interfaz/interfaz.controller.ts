import { join } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, Post, Res } from '@nestjs/common';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { Response } from 'express';
import { Publico } from '../comun/publico.decorator';
import { Rol } from '../viajes/dominio/tipos';
import { EmisorTokensDePrueba, TokenDePrueba } from './tokens-de-prueba';

/** Carpeta `m6-viajes/interfaz-cliente`, tanto desde src/ como desde dist/. */
export const CARPETA_INTERFAZ = join(__dirname, '..', '..', 'interfaz-cliente');

/** Archivos que se sirven. Una lista cerrada evita servir cualquier otra cosa de la carpeta. */
const ARCHIVOS: Record<string, string> = {
  'app.js': 'application/javascript; charset=utf-8',
  'estilos.css': 'text/css; charset=utf-8',
};

export const EMISOR_TOKENS_PRUEBA = Symbol('EmisorTokensDePrueba');

export class PedirTokenDto {
  @IsEnum(Rol)
  rol!: Rol;

  /** Id a usar en modo secreto. En modo keycloak lo decide Keycloak. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  id?: string;
}

/**
 * Interfaz del cliente: una página que muestra el viaje como lo vería el cliente, leyendo los datos
 * reales de esta misma API (`GET /api/v1/trips/{id}` y `/history`). Al ser el mismo origen que la
 * API no necesita CORS.
 *
 * `POST /cliente/tokens` alimenta el panel de pruebas y sólo existe con INTERFAZ_PRUEBAS=true.
 */
@Controller('cliente')
export class InterfazController {
  constructor(
    @Inject(EMISOR_TOKENS_PRUEBA) private readonly tokens: EmisorTokensDePrueba | null,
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
}

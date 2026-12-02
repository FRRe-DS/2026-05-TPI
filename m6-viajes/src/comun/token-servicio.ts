import { Logger } from '@nestjs/common';

/**
 * Token que M6 manda cuando llama a otro módulo (M8 para el QR, M7 para el cobro).
 *
 * Los tokens del Keycloak compartido (M1) vencen a los 5 minutos, así que un token fijo copiado en
 * el .env deja de servir enseguida. TokenServicioKeycloak le pide a Keycloak su propio token con
 * client credentials (client_id grupo-05), lo guarda y pide otro antes de que venza.
 *
 * Se acepta también un texto fijo (M8_G10_TOKEN, M7_TOKEN) para pruebas contra módulos que no
 * validan la firma.
 */
export interface FuenteTokenServicio {
  /** Devuelve un token vigente. Lanza si no lo puede conseguir. */
  obtener(): Promise<string>;
  /** Descarta el token guardado (por ejemplo, si el otro módulo respondió 401). */
  invalidar(): void;
}

export type TokenServicio = string | FuenteTokenServicio | undefined;

/** Devuelve el token a mandar, o undefined si no hay ninguno configurado. Lanza si Keycloak falla. */
export async function tokenParaEnviar(token: TokenServicio): Promise<string | undefined> {
  if (!token) return undefined;
  return typeof token === 'string' ? token : token.obtener();
}

/** Si el otro módulo rechazó el token, la próxima llamada pide uno nuevo. */
export function descartarToken(token: TokenServicio): void {
  if (token && typeof token !== 'string') token.invalidar();
}

export interface ConfiguracionTokenKeycloak {
  /** .../realms/<realm>/protocol/openid-connect/token */
  urlToken: string;
  clientId: string;
  clientSecret: string;
  timeoutMs: number;
  /** Se pide otro token cuando falta menos que esto para que venza. */
  margenSegundos?: number;
}

export class TokenServicioKeycloak implements FuenteTokenServicio {
  private readonly logger = new Logger(TokenServicioKeycloak.name);
  private token?: string;
  private venceEnMs = 0;
  private pedidoEnCurso?: Promise<string>;

  constructor(
    private readonly config: ConfiguracionTokenKeycloak,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly ahora: () => number = Date.now,
  ) {}

  async obtener(): Promise<string> {
    const margenMs = (this.config.margenSegundos ?? 30) * 1000;
    if (this.token && this.ahora() < this.venceEnMs - margenMs) return this.token;
    // Si llegan varias llamadas juntas mientras se pide el token, todas esperan el mismo pedido.
    this.pedidoEnCurso ??= this.pedir().finally(() => (this.pedidoEnCurso = undefined));
    return this.pedidoEnCurso;
  }

  invalidar(): void {
    this.token = undefined;
    this.venceEnMs = 0;
  }

  private async pedir(): Promise<string> {
    let respuesta: Response;
    try {
      respuesta = await this.fetchImpl(this.config.urlToken, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
        }).toString(),
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
    } catch (error) {
      throw new Error(`Keycloak no respondió al pedir el token de servicio: ${String(error)}`);
    }
    const cuerpo = (await respuesta.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
    };
    if (!respuesta.ok || !cuerpo.access_token) {
      throw new Error(`Keycloak rechazó el pedido del token de servicio (${respuesta.status} ${cuerpo.error ?? ''})`.trim());
    }
    this.token = cuerpo.access_token;
    this.venceEnMs = this.ahora() + (cuerpo.expires_in ?? 60) * 1000;
    this.logger.log(`Token de servicio de ${this.config.clientId} renovado (vence en ${cuerpo.expires_in ?? 60} s)`);
    return this.token;
  }
}

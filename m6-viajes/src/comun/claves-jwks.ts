import { createPublicKey, JsonWebKey, KeyObject } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { DependenciaNoDisponibleError } from '../viajes/aplicacion/errores';
import { NoAutenticadoError } from './errores-http';

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const MINIMO_ENTRE_DESCARGAS_MS = 10_000;

export interface OpcionesJwks {
  /** URL del JWKS de Keycloak: `<emisor>/protocol/openid-connect/certs`. */
  url: string;
  /** Plazo máximo para bajar el JWKS (RNF-13: nunca esperar indefinidamente). */
  timeoutMs: number;
  /** Cuánto se usan las claves bajadas antes de volver a pedirlas. */
  cacheMs?: number;
  /** Después de un fallo, cuánto se espera antes de volver a intentar (para no castigar a Keycloak). */
  esperaTrasFalloMs?: number;
}

/**
 * Claves públicas con las que M1 (Keycloak) firma los tokens (JWKS, RS256).
 *
 * - Se bajan una vez y se guardan en memoria; una descarga sirve para todos los pedidos simultáneos.
 * - Si llega un token con un `kid` desconocido (Keycloak rotó las claves), se vuelve a bajar el JWKS.
 * - Si Keycloak no responde y ya hay claves guardadas, se siguen usando: M6 sigue atendiendo (RNF-13).
 * - Si no responde y no hay con qué verificar, es un 503 (DEPENDENCY_UNAVAILABLE), no un 401: el
 *   token puede ser válido y el problema es nuestro.
 */
export class ClavesJwks {
  private readonly logger = new Logger('JWKS');
  private claves = new Map<string, KeyObject>();
  private bajadasEn = 0;
  private ultimoFalloEn = 0;
  private enCurso?: Promise<void>;
  private readonly cacheMs: number;
  private readonly esperaTrasFalloMs: number;

  constructor(
    private readonly opciones: OpcionesJwks,
    private readonly fetchImpl: Fetch = fetch,
  ) {
    this.cacheMs = opciones.cacheMs ?? 10 * 60_000;
    this.esperaTrasFalloMs = opciones.esperaTrasFalloMs ?? 5_000;
  }

  async clave(kid: string): Promise<KeyObject> {
    const antiguedad = Date.now() - this.bajadasEn;
    const vigentes = this.claves.size > 0 && antiguedad < this.cacheMs;
    // Un kid desconocido puede ser una rotación de claves, pero también un token inventado: se
    // vuelve a bajar el JWKS como mucho una vez cada 10 s, para que nadie lo pueda forzar a cada rato.
    const kidNuevo = !this.claves.has(kid) && antiguedad >= MINIMO_ENTRE_DESCARGAS_MS;
    if (!vigentes || kidNuevo) {
      await this.actualizar(kid);
    }
    const clave = this.claves.get(kid);
    if (!clave) throw new NoAutenticadoError('M1 no publica la clave con la que se firmó el token');
    return clave;
  }

  private async actualizar(kid: string): Promise<void> {
    // Recién falló: no se reintenta en cada pedido (un Keycloak colgado haría esperar a todos).
    if (Date.now() - this.ultimoFalloEn < this.esperaTrasFalloMs) {
      if (this.claves.has(kid)) return;
      throw new DependenciaNoDisponibleError('M1 (Keycloak)');
    }
    try {
      this.enCurso ??= this.bajar().finally(() => (this.enCurso = undefined));
      await this.enCurso;
    } catch (error) {
      this.ultimoFalloEn = Date.now();
      if (this.claves.has(kid)) {
        this.logger.warn(`No se pudo actualizar el JWKS; se usan las claves guardadas: ${String(error)}`);
        return;
      }
      this.logger.error(`No se pudo bajar el JWKS de ${this.opciones.url}: ${String(error)}`);
      throw new DependenciaNoDisponibleError('M1 (Keycloak)');
    }
  }

  private async bajar(): Promise<void> {
    const respuesta = await this.fetchImpl(this.opciones.url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(this.opciones.timeoutMs),
    });
    if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);

    const { keys = [] } = (await respuesta.json()) as { keys?: (JsonWebKey & { kid?: string; use?: string })[] };
    const nuevas = new Map<string, KeyObject>();
    for (const jwk of keys) {
      if (jwk.kty !== 'RSA' || !jwk.kid || (jwk.use && jwk.use !== 'sig')) continue;
      try {
        nuevas.set(jwk.kid, createPublicKey({ key: jwk, format: 'jwk' }));
      } catch {
        // Una clave mal formada no invalida las demás.
      }
    }
    if (nuevas.size === 0) throw new Error('el JWKS no tiene claves RSA de firma');
    this.claves = nuevas;
    this.bajadasEn = Date.now();
  }
}

import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { ErrorDominio } from '../viajes/dominio/errores';
import { Rol } from '../viajes/dominio/tipos';
import { ClavesJwks } from './claves-jwks';
import { PedidoConContexto } from './contexto';
import { NoAutenticadoError } from './errores-http';
import { ES_PUBLICO } from './publico.decorator';

/** Claims del JWT que usa M6. Keycloak manda muchos más; el resto se ignora. */
interface ClaimsToken {
  sub?: unknown;
  /** Alternativa a `sub` que puede emitir M1. */
  identidad_id?: unknown;
  /** En los tokens de servicio de Keycloak (client credentials), el cliente que lo pidió: `grupo-04`. */
  azp?: unknown;
  client_id?: unknown;
  role?: unknown;
  /** Lista de roles, como la arma el realm compartido: `["CLIENTE"]`, `["solicitud-be", "SERVICIO"]`. */
  roles?: unknown;
  /** Donde Keycloak pone los roles del realm si no hay un mapper que los copie a `roles`. */
  realm_access?: { roles?: unknown };
  exp?: unknown;
}

/**
 * Nombres que M1 y otros módulos usan para cada rol. Igual que el Grupo 12 (M6 compartido): se
 * aceptan los nombres canónicos, sus alias en castellano y los roles de módulo de Keycloak
 * (`solicitud-be`, `clientes-be`, ...), que son cuentas de servicio y valen como SYSTEM.
 */
const ALIAS_DE_ROL: Record<string, Rol> = {
  CLIENT: Rol.CLIENT,
  CLIENTE: Rol.CLIENT,
  DRIVER: Rol.DRIVER,
  CONDUCTOR: Rol.DRIVER,
  OPERATOR: Rol.OPERATOR,
  OPERADOR: Rol.OPERATOR,
  SYSTEM: Rol.SYSTEM,
  SERVICIO: Rol.SYSTEM,
  SERVICE: Rol.SYSTEM,
};

const aRol = (valor: unknown): Rol | undefined => {
  if (typeof valor !== 'string') return undefined;
  const nombre = valor.trim().toUpperCase();
  return ALIAS_DE_ROL[nombre] ?? (/^[A-Z0-9]+-BE$/.test(nombre) ? Rol.SYSTEM : undefined);
};

const lista = (valor: unknown): unknown[] => (Array.isArray(valor) ? valor : []);

/**
 * Rol del token. Se miran `role`, `roles` y `realm_access.roles`. Si trae un rol de persona
 * (cliente, conductor u operador) gana ese, como en el Grupo 12; si sólo trae roles de servicio,
 * es SYSTEM. Los roles que M6 no conoce (`offline_access`, `default-roles-...`) se ignoran.
 */
export function rolDelToken(claims: Pick<ClaimsToken, 'role' | 'roles' | 'realm_access'>): Rol | undefined {
  const roles = [claims.role, ...lista(claims.roles), ...lista(claims.realm_access?.roles)]
    .map(aRol)
    .filter((r): r is Rol => r !== undefined);
  return roles.find((r) => r !== Rol.SYSTEM) ?? roles[0];
}

/**
 * Roles de módulo del token (`solicitud-be`, `clientes-be`, ...). Con ellos se decide qué módulo
 * puede hacer qué (contrato 4.1.0): sólo M5 crea viajes, sólo M2 y M4 listan, sólo M2 consulta uno.
 */
export function modulosDelToken(claims: Pick<ClaimsToken, 'role' | 'roles' | 'realm_access'>): string[] {
  const nombres = [claims.role, ...lista(claims.roles), ...lista(claims.realm_access?.roles)]
    .filter((r): r is string => typeof r === 'string')
    .map((r) => r.trim().toLowerCase())
    .filter((r) => /^[a-z0-9]+-be$/.test(r));
  return [...new Set(nombres)];
}

/** Id del que llama. En un token de servicio de Keycloak, el `sub` es un id interno: vale el cliente (`azp`). */
function idDelToken(claims: ClaimsToken, rol: Rol): string | undefined {
  const candidatos =
    rol === Rol.SYSTEM
      ? [claims.azp, claims.client_id, claims.sub, claims.identidad_id]
      : [claims.sub, claims.identidad_id];
  return candidatos.find((c): c is string => typeof c === 'string' && c.length > 0);
}

export interface ConfiguracionJwt {
  /**
   * `secreto` (por defecto): tokens HS256 firmados con JWT_SECRETO (`npm run token`), para desarrollo
   * y tests. `keycloak`: tokens RS256 de M1, verificados con las claves públicas de su JWKS.
   */
  modo: 'secreto' | 'keycloak';
  /** `iss` esperado (JWT_EMISOR). Obligatorio en modo keycloak. */
  emisor?: string;
  /** Si se configura (JWT_AUDIENCIA), el claim `aud` debe incluirla. */
  audiencia?: string;
  /** Claves públicas de Keycloak (sólo en modo keycloak). */
  jwks?: ClavesJwks;
}

export const CONFIGURACION_JWT = Symbol('ConfiguracionJwt');

/** Tolera hasta 30 s de diferencia de reloj entre servidores. */
const TOLERANCIA_RELOJ_S = 30;

/**
 * Verifica el `Authorization: Bearer <JWT>` y deja el actor (id y rol) en el pedido.
 *
 * - Modo `keycloak`: sólo RS256, firma verificada con el JWKS de M1 y `iss` obligatorio. Rechazar
 *   cualquier otro algoritmo evita que alguien firme un token con HS256 usando la clave pública.
 * - Modo `secreto`: sólo HS256 con JWT_SECRETO.
 */
@Injectable()
export class AutenticacionGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
    @Inject(CONFIGURACION_JWT) private readonly config: ConfiguracionJwt,
  ) {}

  async canActivate(ejecucion: ExecutionContext): Promise<boolean> {
    const esPublico = this.reflector.getAllAndOverride<boolean>(ES_PUBLICO, [
      ejecucion.getHandler(),
      ejecucion.getClass(),
    ]);
    if (esPublico) {
      return true;
    }

    const pedido = ejecucion.switchToHttp().getRequest<PedidoConContexto>();
    const [esquema, token] = (pedido.header('authorization') ?? '').split(' ');
    if (esquema !== 'Bearer' || !token) {
      throw new NoAutenticadoError('Falta el header Authorization: Bearer <token>');
    }

    const claims = await this.verificar(token);
    const rol = rolDelToken(claims);
    const id = rol && idDelToken(claims, rol);
    if (!rol || !id) {
      throw new NoAutenticadoError('El token no tiene los claims esperados: sub (o azp) y un rol (role, roles o realm_access.roles)');
    }
    // Un token sin vencimiento serviría para siempre si alguien lo roba (RNF-12).
    if (typeof claims.exp !== 'number') {
      throw new NoAutenticadoError('El token debe tener vencimiento (claim exp)');
    }

    pedido.actor = { id, role: rol };
    if (rol === Rol.SYSTEM) {
      // Con Keycloak, un servicio sin rol de módulo no tiene permisos de módulo (se rechaza por defecto,
      // como en el Grupo 12). Los tokens de desarrollo (modo secreto, `npm run token`) pueden no traerlo:
      // ahí no se controla el módulo.
      const modulos = modulosDelToken(claims);
      pedido.modulos = this.config.modo === 'keycloak' || modulos.length > 0 ? modulos : undefined;
    }
    return true;
  }

  private async verificar(token: string): Promise<ClaimsToken> {
    const comunes = {
      clockTolerance: TOLERANCIA_RELOJ_S,
      ...(this.config.emisor && { issuer: this.config.emisor }),
      ...(this.config.audiencia && { audience: this.config.audiencia }),
    };
    try {
      if (this.config.modo !== 'keycloak') {
        return await this.jwt.verifyAsync<ClaimsToken>(token, { ...comunes, algorithms: ['HS256'] });
      }
      const cabecera = (this.jwt.decode(token, { complete: true }) as { header?: { alg?: string; kid?: string } } | null)
        ?.header;
      if (cabecera?.alg !== 'RS256' || !cabecera.kid) {
        throw new NoAutenticadoError('El token debe estar firmado por M1 (RS256, con kid)');
      }
      const clave = await (this.config.jwks as ClavesJwks).clave(cabecera.kid);
      return await this.jwt.verifyAsync<ClaimsToken>(token, {
        ...comunes,
        algorithms: ['RS256'],
        // Va en `secret` y no en `publicKey`: @nestjs/jwt usa primero el `secret` del módulo
        // (JWT_SECRETO, si está en el .env) y la `publicKey` del pedido quedaría ignorada.
        secret: clave.export({ type: 'spki', format: 'pem' }).toString(),
      });
    } catch (error) {
      // Keycloak caído (503) o un motivo ya explicado: se respeta. Cualquier otro fallo de la
      // verificación (firma, vencimiento, emisor) es un 401 sin más detalle.
      if (error instanceof ErrorDominio) throw error;
      throw new NoAutenticadoError('El token es inválido o venció');
    }
  }
}

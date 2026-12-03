import { randomUUID } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import { DependenciaNoDisponibleError } from '../viajes/aplicacion/errores';
import { Rol } from '../viajes/dominio/tipos';

/**
 * Tokens para el panel de pruebas de la interfaz del cliente (`/cliente`).
 *
 * Sólo existen si INTERFAZ_PRUEBAS=true. Cumplen el mismo papel que `npm run token` y
 * `npm run token:keycloak`, pero los pide el navegador, así la interfaz puede actuar como M5, el
 * conductor, el cliente y el operador sin copiar tokens a mano. No deben habilitarse en un entorno
 * publicado: quien llegue a la página obtiene tokens de cualquier rol.
 */
export interface TokenDePrueba {
  token: string;
  /** Id con el que M6 identifica a ese actor: el que va en clientId o driverId al crear el viaje. */
  id: string;
  rol: Rol;
  venceEnSegundos: number;
}

export interface EmisorTokensDePrueba {
  emitir(rol: Rol, id?: string): Promise<TokenDePrueba>;
}

/** Modo `secreto`: tokens HS256 firmados con JWT_SECRETO, como `npm run token`. */
export class TokensDePruebaSecreto implements EmisorTokensDePrueba {
  private static readonly DURACION_SEGUNDOS = 60 * 60;

  constructor(
    private readonly jwt: JwtService,
    private readonly emisor?: string,
    private readonly audiencia?: string,
  ) {}

  emitir(rol: Rol, id?: string): Promise<TokenDePrueba> {
    const idFinal = id ?? (rol === Rol.SYSTEM ? 'm5-despacho' : randomUUID());
    const token = this.jwt.sign(
      { sub: idFinal, role: rol },
      {
        expiresIn: TokensDePruebaSecreto.DURACION_SEGUNDOS,
        ...(this.emisor && { issuer: this.emisor }),
        ...(this.audiencia && { audience: this.audiencia }),
      },
    );
    return Promise.resolve({ token, id: idFinal, rol, venceEnSegundos: TokensDePruebaSecreto.DURACION_SEGUNDOS });
  }
}

/** Realm público del repositorio de M1, de donde se leen las claves de los usuarios de prueba. */
export const REALM_M1 =
  'https://raw.githubusercontent.com/lucasbarbagallo/2026-TPI-M1/main/keycloak/realm-config/ds-2026-realm.json';

/** Usuario del realm compartido que representa a cada rol (los mismos que usa `npm run demo`). */
export const USUARIO_POR_ROL: Record<Rol, string> = {
  [Rol.CLIENT]: 'cliente1',
  [Rol.DRIVER]: 'conductor1',
  [Rol.OPERATOR]: 'operador1',
  [Rol.SYSTEM]: 'grupo-04',
};

interface RealmM1 {
  users?: { username: string; credentials?: { type: string; value?: string }[] }[];
  clients?: { clientId: string; secret?: string }[];
}

/**
 * Modo `keycloak`: pide tokens reales al Keycloak compartido, como `npm run token:keycloak`.
 * Personas con password grant (cliente `m6-desarrollo`) y M5 con client credentials (`grupo-04`).
 * El id del actor es el que decide Keycloak (`sub`, o `azp` para el servicio), no el que se pide.
 */
export class TokensDePruebaKeycloak implements EmisorTokensDePrueba {
  private realm?: RealmM1;

  constructor(
    private readonly emisor: string,
    private readonly timeoutMs = 10_000,
    private readonly claveFija?: string,
  ) {}

  async emitir(rol: Rol): Promise<TokenDePrueba> {
    const quien = USUARIO_POR_ROL[rol];
    const servicio = rol === Rol.SYSTEM;
    const clave = await this.clave(quien, servicio);
    const datos: Record<string, string> = servicio
      ? { grant_type: 'client_credentials', client_id: quien, client_secret: clave }
      : { grant_type: 'password', client_id: 'm6-desarrollo', username: quien, password: clave };

    let cuerpo: { access_token?: string; expires_in?: number; error?: string; error_description?: string };
    try {
      const respuesta = await fetch(`${this.emisor}/protocol/openid-connect/token`, {
        method: 'POST',
        body: new URLSearchParams(datos),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      cuerpo = (await respuesta.json()) as typeof cuerpo;
    } catch {
      throw new DependenciaNoDisponibleError('Keycloak (M1)');
    }
    if (!cuerpo.access_token) {
      throw new DependenciaNoDisponibleError(`Keycloak (M1) rechazó el pedido de ${quien}: ${cuerpo.error_description ?? cuerpo.error}`);
    }
    const claims = JSON.parse(Buffer.from(cuerpo.access_token.split('.')[1], 'base64url').toString()) as {
      sub?: string;
      azp?: string;
    };
    return {
      token: cuerpo.access_token,
      id: (servicio ? claims.azp : claims.sub) ?? quien,
      rol,
      venceEnSegundos: cuerpo.expires_in ?? 300,
    };
  }

  private async clave(quien: string, servicio: boolean): Promise<string> {
    if (this.claveFija) return this.claveFija;
    if (!this.realm) {
      try {
        const respuesta = await fetch(REALM_M1, { signal: AbortSignal.timeout(this.timeoutMs) });
        if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);
        this.realm = (await respuesta.json()) as RealmM1;
      } catch {
        throw new DependenciaNoDisponibleError('El realm de M1 en GitHub (para leer las claves de prueba)');
      }
    }
    const clave = servicio
      ? this.realm.clients?.find((c) => c.clientId === quien)?.secret
      : this.realm.users?.find((u) => u.username === quien)?.credentials?.find((c) => c.type === 'password')?.value;
    if (!clave) {
      throw new DependenciaNoDisponibleError(`El realm de M1 no tiene la clave de "${quien}"`);
    }
    return clave;
  }
}

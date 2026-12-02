import { generateKeyPairSync, KeyObject } from 'node:crypto';
import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { DependenciaNoDisponibleError } from '../viajes/aplicacion/errores';
import { Rol } from '../viajes/dominio/tipos';
import { AutenticacionGuard, modulosDelToken, rolDelToken } from './autenticacion.guard';
import { ClavesJwks } from './claves-jwks';
import { NoAutenticadoError } from './errores-http';

/**
 * Modo keycloak: tokens RS256 de M1 verificados con su JWKS, como los emite el realm compartido
 * (lucasbarbagallo/2026-TPI-M1). Se simula Keycloak con un par de claves propio y un JWKS falso.
 */
const EMISOR = 'http://localhost:8080/realms/ds-2026-realm';
const JWKS_URL = `${EMISOR}/protocol/openid-connect/certs`;

function parDeClaves(): { privada: KeyObject; publica: KeyObject } {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return { privada: privateKey, publica: publicKey };
}

const keycloak = parDeClaves();
const jwks = (publica: KeyObject, kid: string) => ({ keys: [{ ...publica.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256' }] });

function firmar(claims: Record<string, unknown>, opciones: { kid?: string; clave?: KeyObject; expiresIn?: number } = {}) {
  const pem = (opciones.clave ?? keycloak.privada).export({ type: 'pkcs8', format: 'pem' }).toString();
  return new JwtService().sign(
    { iss: EMISOR, ...claims },
    { algorithm: 'RS256', privateKey: pem, keyid: opciones.kid ?? 'clave-1', expiresIn: opciones.expiresIn ?? 300 },
  );
}

/** Pedido HTTP mínimo que entiende el guard. */
function contexto(token: string) {
  const pedido: { header: (n: string) => string | undefined; actor?: { id: string; role: Rol }; modulos?: string[] } = {
    header: (nombre) => (nombre === 'authorization' ? `Bearer ${token}` : undefined),
  };
  const ejecucion = {
    getHandler: () => () => undefined,
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => pedido }),
  } as unknown as ExecutionContext;
  return { pedido, ejecucion };
}

describe('AutenticacionGuard en modo keycloak (tokens de M1)', () => {
  let fetchFalso: jest.Mock;
  let guard: AutenticacionGuard;

  beforeEach(() => {
    fetchFalso = jest.fn(async () => new Response(JSON.stringify(jwks(keycloak.publica, 'clave-1')), { status: 200 }));
    const claves = new ClavesJwks({ url: JWKS_URL, timeoutMs: 500, esperaTrasFalloMs: 0 }, fetchFalso);
    guard = new AutenticacionGuard(new JwtService(), new Reflector(), { modo: 'keycloak', emisor: EMISOR, jwks: claves });
  });

  const autenticar = async (token: string) => {
    const { pedido, ejecucion } = contexto(token);
    await guard.canActivate(ejecucion);
    return pedido.actor;
  };

  it('token de usuario (cliente1): rol CLIENTE en `roles`, id = sub', async () => {
    const actor = await autenticar(firmar({ sub: 'u-cliente-1', azp: 'm6-desarrollo', roles: ['offline_access', 'CLIENTE'] }));
    expect(actor).toEqual({ id: 'u-cliente-1', role: Rol.CLIENT });
    expect(fetchFalso).toHaveBeenCalledWith(JWKS_URL, expect.anything());
  });

  it('acepta el token aunque JWT_SECRETO también esté configurado (el .env de ejemplo lo trae)', async () => {
    // Regresión: @nestjs/jwt priorizaba el secreto del módulo y rechazaba todo token RS256 real.
    const claves = new ClavesJwks({ url: JWKS_URL, timeoutMs: 500 }, fetchFalso);
    guard = new AutenticacionGuard(new JwtService({ secret: 'secreto-de-desarrollo-cambiar-en-entornos-compartidos' }), new Reflector(), {
      modo: 'keycloak',
      emisor: EMISOR,
      jwks: claves,
    });
    await expect(autenticar(firmar({ sub: 'u-1', roles: ['CLIENTE'] }))).resolves.toEqual({ id: 'u-1', role: Rol.CLIENT });
  });

  it('token de servicio de M5 (client credentials): solicitud-be + SERVICIO → SYSTEM, id = azp', async () => {
    const actor = await autenticar(firmar({ sub: 'id-interno-keycloak', azp: 'grupo-04', roles: ['solicitud-be', 'SERVICIO'] }));
    expect(actor).toEqual({ id: 'grupo-04', role: Rol.SYSTEM });
  });

  it('guarda los roles de módulo del servicio; con Keycloak, un servicio sin rol de módulo queda sin permisos', async () => {
    const m5 = contexto(firmar({ sub: 'x', azp: 'grupo-04', roles: ['solicitud-be', 'SERVICIO'] }));
    await guard.canActivate(m5.ejecucion);
    expect(m5.pedido.modulos).toEqual(['solicitud-be']);

    const sinModulo = contexto(firmar({ sub: 'x', azp: 'otro', roles: ['SERVICIO'] }));
    await guard.canActivate(sinModulo.ejecucion);
    expect(sinModulo.pedido.modulos).toEqual([]);

    const persona = contexto(firmar({ sub: 'u-1', roles: ['CLIENTE'] }));
    await guard.canActivate(persona.ejecucion);
    expect(persona.pedido.modulos).toBeUndefined();
  });

  it('sin mapper de roles: los lee de realm_access.roles', async () => {
    const actor = await autenticar(firmar({ sub: 'u-cond-1', realm_access: { roles: ['default-roles-ds-2026-realm', 'CONDUCTOR'] } }));
    expect(actor).toEqual({ id: 'u-cond-1', role: Rol.DRIVER });
  });

  it('las claves se bajan una vez y se reutilizan', async () => {
    await autenticar(firmar({ sub: 'a', roles: ['CLIENTE'] }));
    await autenticar(firmar({ sub: 'b', roles: ['OPERADOR'] }));
    expect(fetchFalso).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['otro emisor', () => firmar({ sub: 'x', roles: ['CLIENTE'], iss: 'http://otro-keycloak/realms/ds-2026-realm' })],
    ['vencido', () => firmar({ sub: 'x', roles: ['CLIENTE'] }, { expiresIn: -120 })],
    ['firmado con otra clave', () => firmar({ sub: 'x', roles: ['CLIENTE'] }, { clave: parDeClaves().privada })],
    ['HS256 (confusión de algoritmo)', () => new JwtService({ secret: 'secreto-de-desarrollo-1234' }).sign({ iss: EMISOR, sub: 'x', roles: ['OPERADOR'] }, { expiresIn: 60 })],
    ['sin rol que M6 conozca', () => firmar({ sub: 'x', roles: ['offline_access'] })],
  ])('rechaza con 401 un token %s', async (_caso, token) => {
    await expect(autenticar(token())).rejects.toBeInstanceOf(NoAutenticadoError);
  });

  it('kid desconocido: 401, y un token inventado no fuerza otra descarga del JWKS enseguida', async () => {
    await autenticar(firmar({ sub: 'a', roles: ['CLIENTE'] }));
    await expect(autenticar(firmar({ sub: 'x', roles: ['CLIENTE'] }, { kid: 'clave-inventada' }))).rejects.toBeInstanceOf(NoAutenticadoError);
    await expect(autenticar(firmar({ sub: 'x', roles: ['CLIENTE'] }, { kid: 'otra-inventada' }))).rejects.toBeInstanceOf(NoAutenticadoError);
    expect(fetchFalso).toHaveBeenCalledTimes(1);
  });

  it('rotación de claves: si Keycloak cambió la clave, la baja de nuevo y acepta el token', async () => {
    const nueva = parDeClaves();
    fetchFalso.mockResolvedValue(new Response(JSON.stringify(jwks(nueva.publica, 'clave-2')), { status: 200 }));
    const actor = await autenticar(firmar({ sub: 'a', roles: ['CLIENTE'] }, { kid: 'clave-2', clave: nueva.privada }));
    expect(actor).toEqual({ id: 'a', role: Rol.CLIENT });
  });

  it('Keycloak caído y sin claves guardadas: 503 (DEPENDENCY_UNAVAILABLE), no 401', async () => {
    fetchFalso.mockRejectedValue(new Error('ECONNREFUSED'));
    await expect(autenticar(firmar({ sub: 'x', roles: ['CLIENTE'] }))).rejects.toBeInstanceOf(DependenciaNoDisponibleError);
  });

  it('Keycloak caído pero con claves guardadas: sigue atendiendo (RNF-13)', async () => {
    const claves = new ClavesJwks({ url: JWKS_URL, timeoutMs: 500, cacheMs: 0, esperaTrasFalloMs: 0 }, fetchFalso);
    guard = new AutenticacionGuard(new JwtService(), new Reflector(), { modo: 'keycloak', emisor: EMISOR, jwks: claves });
    await autenticar(firmar({ sub: 'a', roles: ['CLIENTE'] }));

    fetchFalso.mockRejectedValue(new Error('ECONNREFUSED'));
    await expect(autenticar(firmar({ sub: 'b', roles: ['CLIENTE'] }))).resolves.toEqual({ id: 'b', role: Rol.CLIENT });
  });
});

describe('rolDelToken', () => {
  it.each([
    [{ roles: ['CLIENTE'] }, Rol.CLIENT],
    [{ role: 'DRIVER' }, Rol.DRIVER],
    [{ roles: ['viajes-be', 'SERVICIO'] }, Rol.SYSTEM],
    [{ roles: ['clientes-be'] }, Rol.SYSTEM],
    // Si trae rol de persona y de servicio, gana el de persona (igual que el Grupo 12).
    [{ roles: ['SERVICIO', 'OPERADOR'] }, Rol.OPERATOR],
    [{ realm_access: { roles: ['uma_authorization', 'CONDUCTOR'] } }, Rol.DRIVER],
    [{ roles: ['offline_access'] }, undefined],
  ])('%j → %s', (claims, esperado) => {
    expect(rolDelToken(claims)).toBe(esperado);
  });
});

describe('modulosDelToken', () => {
  it('junta los roles *-be de role, roles y realm_access.roles, sin repetir', () => {
    expect(
      modulosDelToken({ role: 'clientes-be', roles: ['SERVICIO', 'Solicitud-BE', 'clientes-be'], realm_access: { roles: ['ubicacion-be'] } }),
    ).toEqual(['clientes-be', 'solicitud-be', 'ubicacion-be']);
    expect(modulosDelToken({ roles: ['SERVICIO', 'CLIENTE'] })).toEqual([]);
  });
});

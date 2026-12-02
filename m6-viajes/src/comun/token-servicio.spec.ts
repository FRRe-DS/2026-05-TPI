import { descartarToken, tokenParaEnviar, TokenServicioKeycloak } from './token-servicio';

const URL_TOKEN = 'http://keycloak/realms/ds-2026-realm/protocol/openid-connect/token';

function keycloakFalso(respuestas: Array<{ status?: number; cuerpo?: object } | 'caido'>) {
  const pedidos: Array<{ url: string; cuerpo: URLSearchParams }> = [];
  let i = 0;
  const fetchImpl = jest.fn(async (url: string, init: RequestInit) => {
    pedidos.push({ url, cuerpo: new URLSearchParams(String(init.body)) });
    const r = respuestas[Math.min(i++, respuestas.length - 1)];
    if (r === 'caido') throw new Error('ECONNREFUSED');
    return new Response(JSON.stringify(r.cuerpo ?? {}), { status: r.status ?? 200 });
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, pedidos };
}

const token = (n: number, expiresIn = 300) => ({ cuerpo: { access_token: `token-${n}`, expires_in: expiresIn } });

function crear(fetchImpl: typeof fetch, reloj: { ms: number }) {
  return new TokenServicioKeycloak(
    { urlToken: URL_TOKEN, clientId: 'grupo-05', clientSecret: 'clave', timeoutMs: 1000 },
    fetchImpl,
    () => reloj.ms,
  );
}

describe('TokenServicioKeycloak', () => {
  it('pide el token con client credentials del cliente de M6', async () => {
    const { fetchImpl, pedidos } = keycloakFalso([token(1)]);
    await expect(crear(fetchImpl, { ms: 0 }).obtener()).resolves.toBe('token-1');
    expect(pedidos[0].url).toBe(URL_TOKEN);
    expect(Object.fromEntries(pedidos[0].cuerpo)).toEqual({
      grant_type: 'client_credentials',
      client_id: 'grupo-05',
      client_secret: 'clave',
    });
  });

  it('reusa el token mientras está vigente y pide otro antes de que venza', async () => {
    const reloj = { ms: 0 };
    const { fetchImpl, pedidos } = keycloakFalso([token(1), token(2)]);
    const fuente = crear(fetchImpl, reloj);

    await fuente.obtener();
    reloj.ms = 260_000; // faltan 40 s: todavía sirve
    await expect(fuente.obtener()).resolves.toBe('token-1');
    reloj.ms = 275_000; // faltan 25 s, menos que el margen de 30 s
    await expect(fuente.obtener()).resolves.toBe('token-2');
    expect(pedidos).toHaveLength(2);
  });

  it('varias llamadas juntas hacen un solo pedido a Keycloak', async () => {
    const { fetchImpl, pedidos } = keycloakFalso([token(1)]);
    const fuente = crear(fetchImpl, { ms: 0 });
    const tokens = await Promise.all([fuente.obtener(), fuente.obtener(), fuente.obtener()]);
    expect(tokens).toEqual(['token-1', 'token-1', 'token-1']);
    expect(pedidos).toHaveLength(1);
  });

  it('invalidar obliga a pedir uno nuevo', async () => {
    const { fetchImpl } = keycloakFalso([token(1), token(2)]);
    const fuente = crear(fetchImpl, { ms: 0 });
    await fuente.obtener();
    descartarToken(fuente);
    await expect(fuente.obtener()).resolves.toBe('token-2');
  });

  it('si Keycloak no responde o rechaza la clave, lanza y el próximo intento vuelve a pedir', async () => {
    const { fetchImpl } = keycloakFalso(['caido', { status: 401, cuerpo: { error: 'unauthorized_client' } }, token(3)]);
    const fuente = crear(fetchImpl, { ms: 0 });
    await expect(fuente.obtener()).rejects.toThrow('Keycloak no respondió');
    await expect(fuente.obtener()).rejects.toThrow('unauthorized_client');
    await expect(fuente.obtener()).resolves.toBe('token-3');
  });
});

describe('tokenParaEnviar', () => {
  it('sin token no manda nada y un texto fijo se manda tal cual', async () => {
    await expect(tokenParaEnviar(undefined)).resolves.toBeUndefined();
    await expect(tokenParaEnviar('jwt-fijo')).resolves.toBe('jwt-fijo');
    expect(() => descartarToken('jwt-fijo')).not.toThrow();
  });
});

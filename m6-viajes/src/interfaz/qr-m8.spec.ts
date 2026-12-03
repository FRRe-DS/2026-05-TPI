import { DependenciaNoDisponibleError } from '../viajes/aplicacion/errores';
import { PedidorQrM8, pedidorQrDesdeEntorno } from './qr-m8';

const VIAJE = '0b6f1c1e-7a52-4f0e-9a3f-2d6f4a1b9c10';
const CLIENTE = 'c1e00000-0000-4000-8000-000000000001';

function simularM8(respuesta: { status: number; cuerpo?: unknown } | 'TIMEOUT') {
  const pedidos: { url: string; init: RequestInit }[] = [];
  jest.spyOn(global, 'fetch').mockImplementation(async (entrada, init) => {
    pedidos.push({ url: String(entrada), init: init ?? {} });
    if (respuesta === 'TIMEOUT') throw new DOMException('timeout', 'TimeoutError');
    return new Response(respuesta.cuerpo === undefined ? null : JSON.stringify(respuesta.cuerpo), { status: respuesta.status });
  });
  return pedidos;
}

describe('PedidorQrM8 (QR real para la interfaz del cliente)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('pide el QR con la ruta del contrato coordinado y el token del cliente, sin agregar credenciales de M6', async () => {
    const pedidos = simularM8({ status: 201, cuerpo: { token: 'qr_1', imagenPng: 'png' } });

    const r = await new PedidorQrM8('g10', 'http://m8/', 2000).generar(VIAJE, CLIENTE, 'Bearer del-cliente');

    expect(r).toEqual({ status: 201, cuerpo: { token: 'qr_1', imagenPng: 'png' } });
    expect(pedidos[0].url).toBe(`http://m8/api/v1/viajes/${VIAJE}/qr`);
    expect(pedidos[0].init.method).toBe('POST');
    expect(JSON.parse(String(pedidos[0].init.body))).toEqual({ clienteId: CLIENTE });
    expect((pedidos[0].init.headers as Record<string, string>).Authorization).toBe('Bearer del-cliente');
  });

  it('devuelve los rechazos de M8 (4xx) para que la página los muestre', async () => {
    simularM8({ status: 403, cuerpo: { detail: 'Sin permiso' } });
    const r = await new PedidorQrM8('g10', 'http://m8', 2000).generar(VIAJE, CLIENTE, 'Bearer x');
    expect(r).toEqual({ status: 403, cuerpo: { detail: 'Sin permiso' } });
  });

  it.each([['TIMEOUT' as const], [{ status: 500 }]])('si M8 no responde o falla (%p), es una dependencia no disponible', async (respuesta) => {
    simularM8(respuesta);
    await expect(new PedidorQrM8('g10', 'http://m8', 2000).generar(VIAJE, CLIENTE, 'Bearer x')).rejects.toBeInstanceOf(
      DependenciaNoDisponibleError,
    );
  });

  it('se arma sólo con VALIDADOR_QR=m8, con el primer M8 de M8_PROVEEDORES', () => {
    const env = (valores: Record<string, string>) => (n: string) => valores[n];
    expect(pedidorQrDesdeEntorno(env({ VALIDADOR_QR: 'simulado' }))).toBeNull();
    expect(pedidorQrDesdeEntorno(env({ VALIDADOR_QR: 'm8', M8_PROVEEDORES: 'g10,g7', M8_G10_URL: 'http://g10' }))?.nombre).toBe(
      'M8 (Grupo 10)',
    );
    expect(pedidorQrDesdeEntorno(env({ VALIDADOR_QR: 'm8', M8_PROVEEDORES: 'g7', M8_G7_URL: 'http://g7' }))?.nombre).toBe(
      'M8 (Grupo 7)',
    );
  });
});

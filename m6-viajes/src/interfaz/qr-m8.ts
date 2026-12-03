import { DependenciaNoDisponibleError } from '../viajes/aplicacion/errores';
import { VarianteM8, variantesConfiguradas } from '../viajes/infraestructura/validador-codigo.m8';

/**
 * Pide a M8 el QR de un viaje en nombre del cliente, para que la interfaz (`/cliente`) muestre el
 * código real cuando M6 valida contra M8 (VALIDADOR_QR=m8).
 *
 * En la plataforma, la app del cliente le pide el QR directamente a M8. Acá la página lo pide a M6
 * porque M6 es el único origen que el navegador puede llamar sin CORS, y M6 sólo reenvía el pedido:
 * usa el token del propio cliente (M8 controla que sea suyo) y devuelve la respuesta de M8 tal cual.
 * M6 no agrega credenciales propias.
 *
 * Contrato coordinado de M8 (Grupos 7 y 10): POST /api/v1/viajes/{viajeId}/qr { clienteId } → 201
 * { token, imagenPng, ... }. Se usa el primer M8 de M8_PROVEEDORES.
 */
export interface RespuestaM8 {
  status: number;
  cuerpo: unknown;
}

export interface PedidorQr {
  readonly nombre: string;
  generar(viajeId: string, clienteId: string, autorizacion: string): Promise<RespuestaM8>;
}

const NOMBRES: Record<VarianteM8, string> = { g7: 'M8 (Grupo 7)', g10: 'M8 (Grupo 10)' };

export class PedidorQrM8 implements PedidorQr {
  readonly nombre: string;
  private readonly urlBase: string;

  constructor(
    variante: VarianteM8,
    urlBase: string,
    private readonly timeoutMs: number,
  ) {
    this.nombre = NOMBRES[variante];
    this.urlBase = urlBase.replace(/\/+$/, '');
  }

  async generar(viajeId: string, clienteId: string, autorizacion: string): Promise<RespuestaM8> {
    let respuesta: Response;
    try {
      respuesta = await fetch(`${this.urlBase}/api/v1/viajes/${encodeURIComponent(viajeId)}/qr`, {
        method: 'POST',
        headers: { Authorization: autorizacion, 'Content-Type': 'application/json' },
        body: JSON.stringify({ clienteId }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new DependenciaNoDisponibleError(this.nombre);
    }
    if (respuesta.status >= 500) throw new DependenciaNoDisponibleError(this.nombre);
    return { status: respuesta.status, cuerpo: await respuesta.json().catch(() => ({})) };
  }
}

/** Arma el pedidor con el primer M8 configurado, o null si M6 no valida el QR contra M8. */
export function pedidorQrDesdeEntorno(get: (nombre: string) => string | undefined): PedidorQr | null {
  if (get('VALIDADOR_QR') !== 'm8') return null;
  const variante = variantesConfiguradas(get('M8_PROVEEDORES'))[0];
  const url = get(`M8_${variante.toUpperCase()}_URL`);
  if (!url) return null;
  return new PedidorQrM8(variante, url, Number(get('M8_TIMEOUT_MS') ?? 2000));
}

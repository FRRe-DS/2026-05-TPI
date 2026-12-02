import { INestApplication } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';

/** Prefijo canónico del contrato 4.1.0 (`/api/v1/trips`, `/api/v1/health`), igual que el Grupo 12. */
export const PREFIJO_API = '/api/v1';

/**
 * Las rutas canónicas llevan `/api/v1` y se mantiene el alias sin prefijo por compatibilidad: las dos
 * formas llegan al mismo endpoint. Se resuelve reescribiendo la URL antes del ruteo; `originalUrl`
 * conserva la ruta con la que llegó el pedido (se usa para el header Location).
 */
export function configurarRutas(app: INestApplication): void {
  app.use((pedido: Request, _respuesta: Response, siguiente: NextFunction) => {
    if (pedido.url === PREFIJO_API || pedido.url.startsWith(`${PREFIJO_API}/`) || pedido.url.startsWith(`${PREFIJO_API}?`)) {
      pedido.url = pedido.url.slice(PREFIJO_API.length) || '/';
      if (pedido.url.startsWith('?')) pedido.url = `/${pedido.url}`;
    }
    siguiente();
  });
}

/** `/api/v1` si el pedido llegó por la ruta canónica; vacío si llegó por el alias. */
export function prefijoDelPedido(pedido: Request): string {
  return pedido.originalUrl.startsWith(`${PREFIJO_API}/`) ? PREFIJO_API : '';
}

import { randomUUID } from 'node:crypto';
import { AccionViaje } from '../dominio/tipos';
import { Viaje } from '../dominio/viaje';

/**
 * Sobre común de eventos (`EventEnvelope` de contratos/openapi.yaml, compartido con el Grupo 12).
 * Debe coincidir también con contratos/eventos/m6-viajes.asyncapi.yaml.
 */
export interface SobreEvento {
  eventId: string;
  eventType: string;
  eventVersion: number;
  occurredAt: string;
  tripId: string;
  correlationId?: string;
  payload: Record<string, unknown>;
}

/**
 * Routing key de cada evento en el exchange `m6.events` (convención del contrato compartido con el
 * Grupo 12). Los consumidores enlazan su cola a `trip.#` o a las que les interesen.
 */
export const ROUTING_KEYS: Readonly<Record<string, string>> = {
  TripCreated: 'trip.created',
  DriverArrived: 'trip.arrived',
  TripStarted: 'trip.started',
  TripCompleted: 'trip.completed',
  TripCancelled: 'trip.cancelled',
};

export function routingKeyDe(evento: SobreEvento): string {
  const routingKey = ROUTING_KEYS[evento.eventType];
  if (!routingKey) throw new Error(`No hay routing key para el evento ${evento.eventType}`);
  return routingKey;
}

const iso = (fecha: Date | null) => (fecha ? fecha.toISOString() : null);

/**
 * Arma el evento correspondiente a la última transición del viaje, con los payloads del contrato
 * (`TripCreatedPayload`, `TripStatusPayload`, `TripCompletedPayload`, `TripCancelledPayload`).
 *
 * Privacidad (RNF-19): `TripCreated` no lleva coordenadas ni direcciones, ni `TripCancelled` el
 * `detail` libre. El contrato los declara opcionales, y ningún consumidor los necesita para
 * reaccionar al evento: si hacen falta, se consultan con `GET /trips/{tripId}`, que sí controla
 * quién puede verlos.
 */
export function eventoDeUltimaTransicion(viaje: Viaje, correlationId: string): SobreEvento {
  const v = viaje.toProps();
  const ultima = v.history[v.history.length - 1];
  const partes = { clientId: v.clientId, driverId: v.driverId };

  let eventType: string;
  let payload: Record<string, unknown>;
  switch (ultima.action) {
    case AccionViaje.CREATE:
      eventType = 'TripCreated';
      payload = {
        requestId: v.requestId,
        ...partes,
        vehicleId: v.vehicleId,
        vehicleType: v.vehicleType,
        reservationId: v.reservationId ?? null,
      };
      break;
    case AccionViaje.REGISTER_ARRIVAL:
      eventType = 'DriverArrived';
      payload = partes;
      break;
    case AccionViaje.START:
      eventType = 'TripStarted';
      payload = partes;
      break;
    case AccionViaje.COMPLETE: {
      eventType = 'TripCompleted';
      const cierre = v.closure;
      payload = {
        ...partes,
        vehicleId: v.vehicleId,
        vehicleType: v.vehicleType,
        closure: cierre && {
          distanceKm: cierre.distanceKm,
          durationSeconds: cierre.durationSeconds,
          ...(cierre.finalLatitude !== undefined && { finalLatitude: cierre.finalLatitude }),
          ...(cierre.finalLongitude !== undefined && { finalLongitude: cierre.finalLongitude }),
        },
        startedAt: iso(v.startedAt),
        completedAt: iso(v.completedAt),
        // Solo para mostrar (M7 tarifa con closure.durationSeconds). El contrato exige un entero ≥ 1.
        durationMinutes: Math.max(1, Math.round((cierre?.durationSeconds ?? 0) / 60)),
      };
      break;
    }
    case AccionViaje.CANCEL: {
      eventType = 'TripCancelled';
      const c = v.cancellation;
      payload = {
        requestId: v.requestId,
        ...partes,
        cancelledBy: c?.cancelledBy,
        reason: c?.reason,
        // `detail` es opcional en el contrato y no se manda: es texto libre y puede tener datos
        // personales (RNF-19). Se puede ver en GET /trips/{tripId}.
        previousState: c?.previousState,
        requiresRedispatch: c?.requiresRedispatch,
        secondsSinceCreation: Math.max(0, Math.floor((ultima.occurredAt.getTime() - v.createdAt.getTime()) / 1000)),
      };
      break;
    }
  }

  return {
    eventId: randomUUID(),
    eventType,
    eventVersion: 1,
    occurredAt: ultima.occurredAt.toISOString(),
    tripId: v.id,
    correlationId,
    payload,
  };
}

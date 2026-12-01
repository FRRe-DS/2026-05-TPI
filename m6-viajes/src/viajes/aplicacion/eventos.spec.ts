import { MotivoCancelacion, Rol, TipoVehiculo } from '../dominio/tipos';
import { Viaje } from '../dominio/viaje';
import { eventoDeUltimaTransicion, routingKeyDe } from './eventos';

/**
 * Los eventos tienen que tener la forma del contrato compartido con el Grupo 12
 * (contratos/openapi.yaml: EventEnvelope y los *Payload), para que los consumidores reciban lo mismo
 * de cualquiera de las dos implementaciones de M6.
 */
const T0 = new Date('2026-12-01T12:00:00Z');
const minutos = (n: number) => new Date(T0.getTime() + n * 60_000);
const CONDUCTOR = { role: Rol.DRIVER, id: 'd0000000-0000-4000-8000-000000000002' };
const CLIENTE = { role: Rol.CLIENT, id: 'c0000000-0000-4000-8000-000000000001' };

function nuevoViaje(): Viaje {
  return Viaje.crear(
    {
      id: 'a0000000-0000-4000-8000-000000000000',
      requestId: 'b0000000-0000-4000-8000-000000000000',
      reservationId: null,
      clientId: CLIENTE.id,
      driverId: CONDUCTOR.id,
      vehicleId: 'e0000000-0000-4000-8000-000000000003',
      vehicleType: TipoVehiculo.MOTO,
      originLatitude: -27.45,
      originLongitude: -58.98,
      destinationLatitude: -27.47,
      destinationLongitude: -58.99,
    },
    { role: Rol.SYSTEM, id: 'grupo-04' },
    T0,
  );
}

const SOBRE = ['correlationId', 'eventId', 'eventType', 'eventVersion', 'occurredAt', 'payload', 'tripId'];

describe('Eventos con la forma del contrato compartido', () => {
  it('TripCreated: sobre con tripId arriba, sin coordenadas en el payload, routing key trip.created', () => {
    const evento = eventoDeUltimaTransicion(nuevoViaje(), 'corr-1');

    expect(Object.keys(evento).sort()).toEqual(SOBRE);
    expect(evento).toMatchObject({
      eventType: 'TripCreated',
      eventVersion: 1,
      tripId: 'a0000000-0000-4000-8000-000000000000',
      correlationId: 'corr-1',
      occurredAt: T0.toISOString(),
    });
    expect(evento.payload).toEqual({
      requestId: 'b0000000-0000-4000-8000-000000000000',
      clientId: CLIENTE.id,
      driverId: CONDUCTOR.id,
      vehicleId: 'e0000000-0000-4000-8000-000000000003',
      vehicleType: 'MOTO',
      reservationId: null,
    });
    expect(routingKeyDe(evento)).toBe('trip.created');
  });

  it('DriverArrived y TripStarted: sólo cliente y conductor (TripStatusPayload)', () => {
    const viaje = nuevoViaje();
    viaje.registrarArribo(CONDUCTOR, minutos(1));
    const arribo = eventoDeUltimaTransicion(viaje, 'c');
    viaje.iniciar(CONDUCTOR, minutos(2));
    const inicio = eventoDeUltimaTransicion(viaje, 'c');

    expect(arribo.payload).toEqual({ clientId: CLIENTE.id, driverId: CONDUCTOR.id });
    expect(inicio.payload).toEqual({ clientId: CLIENTE.id, driverId: CONDUCTOR.id });
    expect([routingKeyDe(arribo), routingKeyDe(inicio)]).toEqual(['trip.arrived', 'trip.started']);
  });

  it('TripCompleted: closure anidado, fechas y durationMinutes entero', () => {
    const viaje = nuevoViaje();
    viaje.registrarArribo(CONDUCTOR, minutos(1));
    viaje.iniciar(CONDUCTOR, minutos(2));
    viaje.finalizar(CONDUCTOR, { distanceKm: 4.2 }, minutos(17));
    const evento = eventoDeUltimaTransicion(viaje, 'c');

    expect(evento.payload).toEqual({
      clientId: CLIENTE.id,
      driverId: CONDUCTOR.id,
      vehicleId: 'e0000000-0000-4000-8000-000000000003',
      vehicleType: 'MOTO',
      closure: { distanceKm: 4.2, durationSeconds: 900 },
      startedAt: minutos(2).toISOString(),
      completedAt: minutos(17).toISOString(),
      durationMinutes: 15,
    });
    expect(routingKeyDe(evento)).toBe('trip.completed');
  });

  it('TripCompleted de menos de un minuto informa durationMinutes = 1 (el contrato exige ≥ 1)', () => {
    const viaje = nuevoViaje();
    viaje.registrarArribo(CONDUCTOR, minutos(1));
    viaje.iniciar(CONDUCTOR, minutos(2));
    viaje.finalizar(CONDUCTOR, { distanceKm: 0.3 }, new Date(minutos(2).getTime() + 10_000));

    expect(eventoDeUltimaTransicion(viaje, 'c').payload.durationMinutes).toBe(1);
  });

  it('TripCancelled: requestId, quién y por qué, segundos desde la creación y sin el detalle libre (RNF-19)', () => {
    const viaje = nuevoViaje();
    viaje.cancelar(CLIENTE, { reason: MotivoCancelacion.CHANGE_OF_PLANS, detail: 'me fui' }, minutos(3), {
      esperaMinimaArriboMinutos: 5,
    });
    const evento = eventoDeUltimaTransicion(viaje, 'c');

    expect(evento.payload).toEqual({
      requestId: 'b0000000-0000-4000-8000-000000000000',
      clientId: CLIENTE.id,
      driverId: CONDUCTOR.id,
      cancelledBy: 'CLIENT',
      reason: 'CHANGE_OF_PLANS',
      previousState: 'PENDING_ARRIVAL',
      // Si cancela el cliente, la solicitud no vuelve a M5 a buscar otro conductor.
      requiresRedispatch: false,
      secondsSinceCreation: 180,
    });
    expect(routingKeyDe(evento)).toBe('trip.cancelled');
  });
});

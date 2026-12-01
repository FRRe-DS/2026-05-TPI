# Catálogo de eventos

Versión legible del catálogo común de eventos (RNF-03). La definición formal está en
`contratos/eventos/m6-viajes.asyncapi.yaml`, y la forma de cada mensaje también en
`contratos/openapi.yaml` (`EventEnvelope` y los `*Payload`).

> **Mismo contrato que el Grupo 12.** Las dos implementaciones de M6 publican en el mismo exchange,
> con las mismas routing keys y los mismos campos. Un consumidor no necesita saber cuál de las dos
> le está mandando el evento.

## Convenciones

| Tema         | Convención                                                                                      |
|--------------|-------------------------------------------------------------------------------------------------|
| Broker       | RabbitMQ (RNF-10). Exchange `m6.events`, de tipo `topic` y durable.                              |
| Routing key  | `trip.<evento>`, en minúsculas. Ej: `trip.completed`.                                            |
| Nombre       | `eventType` en PascalCase y en pasado. Ej: `TripCompleted`.                                       |
| Sobre        | `{ eventId, eventType, eventVersion, occurredAt, tripId, correlationId, payload }`                |
| Entrega      | Al menos una vez. El consumidor descarta duplicados por `eventId` (RNF-09).                    |
| Correlación  | `correlationId` viene del header `X-Correlation-Id` y se propaga (RNF-14).                       |
| Privacidad   | Sin el QR ni datos personales (RNF-19). Las coordenadas de `TripCreated` y el `detail` de `TripCancelled` son opcionales y M6 (G5) no los manda. |
| Versionado   | Un cambio incompatible incrementa `eventVersion` y convive con la versión anterior durante la transición. |

### Ejemplo de sobre

```json
{
  "eventId": "6f7a8b9c-0d1e-4f2a-8b3c-4d5e6f7a8b9c",
  "eventType": "TripCompleted",
  "eventVersion": 1,
  "occurredAt": "2026-10-08T12:22:00Z",
  "tripId": "7b0e3a8e-4f7c-4d1a-9a52-1f0c2f9d6b11",
  "correlationId": "0c6a4f0e-8f43-4d3b-a3b7-6a1f2c8e9d10",
  "payload": {
    "clientId": "3f1b2c4d-…",
    "driverId": "9a8b7c6d-…",
    "vehicleId": "1a2b3c4d-…",
    "vehicleType": "AUTO",
    "closure": { "distanceKm": 4.2, "durationSeconds": 900 },
    "startedAt": "2026-10-08T12:07:00Z",
    "completedAt": "2026-10-08T12:22:00Z",
    "durationMinutes": 15
  }
}
```

## Eventos publicados por M6 (Viajes y Ciclo de Vida)

| Evento          | Routing key      | Cuándo                               | `payload`                                                                                         | Consumidores sugeridos |
|-----------------|------------------|--------------------------------------|---------------------------------------------------------------------------------------------------|------------------------|
| `TripCreated`   | `trip.created`   | M5 creó el viaje (`PENDING_ARRIVAL`) | `requestId`, `clientId`, `driverId`, `vehicleId`, `vehicleType`, `reservationId` (puede ser `null`) | M8 (aviso y QR), M9    |
| `DriverArrived` | `trip.arrived`   | → `DRIVER_ARRIVED`                   | `clientId`, `driverId`                                                                            | M8                     |
| `TripStarted`   | `trip.started`   | → `IN_PROGRESS`                      | `clientId`, `driverId`                                                                            | M8, M7                 |
| `TripCompleted` | `trip.completed` | → `COMPLETED`                        | `clientId`, `driverId`, `vehicleId`, `vehicleType`, `closure` (`distanceKm`, `durationSeconds`), `startedAt`, `completedAt`, `durationMinutes` | M7, M8, M2, M3, M4, M9 |
| `TripCancelled` | `trip.cancelled` | → `CANCELLED`                        | `requestId`, `clientId`, `driverId`, `cancelledBy`, `reason`, `previousState`, `requiresRedispatch`, `secondsSinceCreation` | M5, M7, M8, M4, M9 |

### Para qué le sirve cada evento a cada módulo

- **M5 (Despacho):** con `TripCancelled` y `requiresRedispatch = true`, vuelve a buscar conductor
  para la misma `requestId` (RF-6.7).
- **M7 (Pagos):** con `TripCompleted` calcula el importe final con `closure.durationSeconds` y
  `closure.distanceKm`. Con `TripCancelled` puede decidir un cargo usando quién canceló, el motivo,
  el estado previo y los segundos desde la creación. M6 no calcula importes. Además, M6 ya llama a
  M7 por REST al completar o cancelar con cargo (paso 22 de la bitácora).
- **M8 (Notificaciones):** avisa cada hito (RF-8.1). Con `TripCreated` genera el QR de un solo uso
  (RF-8.3) y con `TripCompleted` emite el comprobante (RF-8.4).
- **M2 / M3:** con `TripCompleted` habilitan la calificación del conductor y del cliente
  (RF-2.5, RF-3.7).
- **M4 (Disponibilidad):** con `TripCompleted` o `TripCancelled` libera al conductor (RF-4.4).
- **M9 (Reservas):** si `reservationId` no es `null`, actualiza la reserva vinculada.

## Eventos que consume M6

Por ahora ninguno, porque el viaje se crea por API (`POST /trips`, invocado por M5). Si el
consorcio decide comunicar la asignación mediante un evento, M6 lo consumiría con la misma lógica
idempotente por `requestId`.

## Garantía de publicación: bandeja de salida (outbox)

Este mecanismo ya está implementado. Cada evento se guarda en la tabla `eventos_salientes`
**en la misma transacción** que el cambio del viaje que lo origina. Un proceso independiente, el
`RelevadorDeEventos`, revisa esa tabla cada segundo, publica en orden los pendientes en RabbitMQ
y los marca como publicados.

- Si RabbitMQ está caído, el viaje sigue funcionando y los eventos quedan pendientes hasta que el
  broker vuelve (RNF-13).
- Nunca se publica un evento de un cambio que no se guardó.
- Un evento puede llegar **más de una vez**, por ejemplo si el servicio se cae justo después de
  publicar. Por eso los consumidores deben descartar duplicados por `eventId` (RNF-09).

## Cómo consumir los eventos de M6 (para otros grupos)

1. Conectarse al RabbitMQ del entorno y declarar el exchange `m6.events`, de tipo `topic` y
   durable. Declararlo es idempotente: si ya existe, no pasa nada.
2. Crear una cola **durable propia**, por ejemplo `m7.trips`, y enlazarla con las routing keys que
   interesen: `trip.completed`, o `trip.#` para todas.
3. Procesar cada mensaje y hacer `ack` recién cuando se guardó el resultado. Descartar los
   `eventId` ya procesados.

Si la cola no existe en el momento en que M6 publica, RabbitMQ descarta el mensaje. Por eso cada
consumidor debe crear su cola antes de empezar a recibir eventos.

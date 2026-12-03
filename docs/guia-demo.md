# Guía de la demo de M6 (presentación y coloquio)

Paso a paso para mostrar M6 funcionando de punta a punta, con **tokens reales del Keycloak
compartido (M1)**, PostgreSQL, Redis y RabbitMQ. Cada paso dice qué RF demuestra, qué se espera ver
y qué archivo abrir si el profe pregunta cómo está hecho.

> Todo lo de esta guía se probó el 1/12 con los mismos comandos. Los ids de `cliente1` y
> `conductor1` son fijos en el realm, por eso se pueden dejar escritos acá.

---

## Antes de la presentación (preparar el entorno)

La consigna pide que *"el entorno, los servicios y los datos de prueba"* estén listos antes de
empezar. Hacer esto 15 minutos antes.

### 1. Abrir Docker Desktop

Tecla Windows → escribir **Docker Desktop** → abrirlo. Esperar a que abajo a la izquierda diga
**Engine running**.

### 2. Levantar PostgreSQL, RabbitMQ y Redis

En una terminal (PowerShell), dentro de `m6-viajes`:

```powershell
cd "C:\ruta\al\repo\m6-viajes"
npm run infra:levantar
```

Tiene que terminar con los tres contenedores en `Healthy`.

### 3. Levantar el Keycloak compartido (M1)

```powershell
npm run keycloak:levantar
```

El script crea o arranca el contenedor `m1-keycloak` y espera a que el realm responda. Equivale a:

```powershell
docker run -d --name m1-keycloak -p 8080:8080 -e KEYCLOAK_ADMIN=admin -e KEYCLOAK_ADMIN_PASSWORD=admin ghcr.io/lucasbarbagallo/2026-tpi-m1/keycloak:latest
```

Tarda alrededor de un minuto. Está listo cuando esta página muestra un JSON:
http://localhost:8080/realms/ds-2026-realm/.well-known/openid-configuration

> Si ya existe un contenedor con ese nombre: `docker start m1-keycloak`.
> **Demo integrada con otros grupos:** en lugar de levantar uno propio, todos apuntan al mismo
> Keycloak. Cambiar `JWT_EMISOR` por la URL de ese Keycloak (paso 4).

### 4. Configurar M6 en modo Keycloak

Si no existe, copiar `.env.example` a `.env`. En el `.env` dejar:

```
AUTENTICACION=keycloak
JWT_EMISOR=http://localhost:8080/realms/ds-2026-realm
PERSISTENCIA=postgres
PUBLICADOR_EVENTOS=rabbitmq
IDEMPOTENCIA=redis
VALIDADOR_QR=simulado
```

(`VALIDADOR_QR=m8` si en la demo participa un M8 real; ver el README.)

### 5. Arrancar M6

```powershell
npm run start:dev
```

(La primera vez, antes: `npm ci`.) Está listo cuando aparece `Nest application successfully started`. Dejar esa terminal abierta y
abrir otra para los comandos que siguen.

### 6. Dejar abiertas estas pestañas del navegador

| Pestaña | URL | Para qué |
|---|---|---|
| Swagger de M6 | http://localhost:3000/docs | Hacer todos los pedidos |
| Salud de M6 | http://localhost:3000/health/details | Mostrar que las dependencias responden |
| RabbitMQ | http://localhost:15672 (usuario `m6`, clave `m6`) | Mostrar los eventos |

### 7. Crear la cola para ver los eventos en RabbitMQ

En la consola de RabbitMQ:
1. **Queues and Streams** → **Add a new queue** → nombre `demo-profe` → **Add queue**.
2. Entrar a la cola `demo-profe` → sección **Bindings** → *From exchange*: `m6.events`,
   *Routing key*: `trip.#` → **Bind**.

Así la cola recibe todos los eventos de M6, como lo haría el módulo de otro grupo.

---

## La forma rápida: `npm run demo`

Todo lo de la sección "La demo" se puede correr de una vez, con los tokens pedidos solos:

```powershell
npm run demo                 # todo seguido; termina en "Todo dio lo esperado ✔"
npm run demo -- --pausa      # se detiene antes de cada paso (Enter para seguir): para exponer
npm run demo:resiliencia     # apaga RabbitMQ, muestra que M6 sigue y que los eventos no se pierden
```

El guion de la exposición (quién dice qué) está en [`guion-exposicion.md`](guion-exposicion.md).
Las secciones de abajo explican cómo hacer cada paso a mano en Swagger.

---

## Cómo pedir los tokens

Cada pedido a M6 lleva un token. Se piden al Keycloak con:

```powershell
npm run token:keycloak -- grupo-04
```

| Quién | Comando | Qué es |
|---|---|---|
| M5 (Despacho) | `npm run token:keycloak -- grupo-04` | Cuenta de servicio: crea los viajes |
| Conductor | `npm run token:keycloak -- conductor1` | Id `c0d00000-0000-4000-8000-000000000001` |
| Cliente | `npm run token:keycloak -- cliente1` | Id `c1e00000-0000-4000-8000-000000000001` |
| Operador | `npm run token:keycloak -- operador1` | Ve todo y puede cancelar en curso |

El comando muestra los roles, el id y el token, y **ya lo deja copiado** (Ctrl+V). En Swagger:
**Authorize** (arriba a la derecha) → pegar el token, *sin* escribir `Bearer` → **Authorize** →
**Close**. Para cambiar de usuario: **Authorize** → **Logout** → pegar el otro.

> ⚠️ **Los tokens de Keycloak vencen a los 5 minutos.** Si un pedido responde `401`, pedir uno nuevo.

---

## La demo (presentación grupal)

### Paso 0 – Todo está sano (RNF-14)

Abrir http://localhost:3000/health/details:

```json
{ "status": "OK", "components": { "postgres": {"status":"OK"}, "rabbitmq": {"status":"OK"}, "redis": {"status":"OK"} }, "outbox": {"pending": 0} }
```

**Qué decir:** M6 depende de PostgreSQL, RabbitMQ y Redis; si se cae RabbitMQ o Redis, el estado
pasa a `DEGRADED` y el servicio sigue atendiendo.

### Paso 1 – M5 crea el viaje (RF-6.1)

Token de **grupo-04** → `POST /trips` → **Try it out** → en el cuerpo:

```json
{
  "requestId": "11111111-1111-4111-8111-000000000001",
  "clientId": "c1e00000-0000-4000-8000-000000000001",
  "driverId": "c0d00000-0000-4000-8000-000000000001",
  "vehicleId": "22222222-2222-4222-8222-000000000001",
  "vehicleType": "AUTO",
  "originLatitude": -27.4512,
  "originLongitude": -58.9866,
  "destinationLatitude": -27.4692,
  "destinationLongitude": -58.8306
}
```

**Execute** → mirar **Server response** (no el ejemplo de *Responses*, que está más abajo):

- `201`, `"state": "PENDING_ARRIVAL"`, `"version": 1`. **Copiar el `id`**: se usa en todos los
  pasos que siguen.
- Headers: `Location` y `ETag: "1"`.

**Mostrar la idempotencia:** **Execute** otra vez, con el mismo cuerpo → `200` y **el mismo `id`**:
no se creó un viaje duplicado.

> Para otro viaje, cambiar el último dígito de `requestId` y de `vehicleId`. Si ya ensayaron con
> estos valores, la primera vez va a dar `200` con el viaje del ensayo: cambiarlos antes de la demo.

### Paso 2 – Las reglas se cumplen (RF-6.1)

Antes de avanzar el viaje, mostrar que M6 no deja hacer cualquier cosa:

| Qué intentar | Token | Resultado esperado |
|---|---|---|
| `POST /trips` con el mismo cuerpo | conductor1 | `403 FORBIDDEN`: *sólo M5 (servicio) crea viajes* |
| `POST /trips/{id}/start` sin haber llegado | conductor1 | `409 INVALID_STATE_TRANSITION`: *No se puede ejecutar START sobre un viaje en estado PENDING_ARRIVAL* |
| `POST /trips/{id}/arrived` | cliente1 | `403 FORBIDDEN`: *CLIENT no puede ejecutar REGISTER_ARRIVAL* |
| Cualquier pedido sin **Authorize** | — | `401 UNAUTHENTICATED` |

### Paso 3 – El conductor llega (RF-6.3)

Token de **conductor1** → `POST /trips/{id}/arrived` (pegar el `id`) → `200`,
`"state": "DRIVER_ARRIVED"`, `"version": 2`.

### Paso 4 – Inicio con el QR (RF-6.4)

Con `VALIDADOR_QR=simulado`, el QR válido es `QR-` seguido del id del viaje.

1. **QR incorrecto:** `POST /trips/{id}/start` con `{ "verificationToken": "QR-falso" }` →
   `422 INVALID_VERIFICATION_CODE`.
2. **Concurrencia con `If-Match`:** el mismo pedido con el QR bueno y el header `If-Match: "1"` →
   `412 PRECONDITION_FAILED`, *se esperaba la versión 1 pero el viaje está en la versión 2*. Es lo
   que evita que dos pedidos simultáneos se pisen (RNF-08).
3. **QR bueno:** `{ "verificationToken": "QR-<id del viaje>" }` (con `If-Match: "2"` o vacío) →
   `200`, `"state": "IN_PROGRESS"`, `"version": 3`.
4. **El QR es de un solo uso:** repetirlo → `409`.

**Qué decir:** en la demo integrada, M6 le pregunta a M8 si el QR es válido
(`VALIDADOR_QR=m8`). Si M8 no responde, M6 devuelve `503` y el viaje no cambia (RNF-13).

### Paso 5 – Finalización (RF-6.5)

Token de **conductor1** → `POST /trips/{id}/complete` con `{ "distanceKm": 12.4 }` (si se manda `{}`,
M6 estima la distancia: línea recta hasta el destino × 1,3) y, en el header
`Idempotency-Key`, cualquier texto (por ejemplo `demo-fin-1`) → `200`, `"state": "COMPLETED"`,
`closure` con la distancia y la duración.

**Mostrar la idempotencia con Redis:** **Execute** otra vez con la misma `Idempotency-Key` → la misma
respuesta, con el header `Idempotent-Replayed: true`. No se finalizó dos veces.

**Qué decir:** con `REGISTRO_TARIFA=m7`, en este momento M6 le pide a M7 la tarifa final y registra el
pago (paso 22 de la bitácora).

### Paso 6 – Consultas e historial (RF-6.2 y RF-6.8)

- Token de **cliente1** → `GET /trips/{id}` → `200` con el estado `COMPLETED`.
- Token de **operador1** → `GET /trips/{id}/history` → las 4 transiciones en orden:
  `→ PENDING_ARRIVAL`, `PENDING_ARRIVAL → DRIVER_ARRIVED`, `DRIVER_ARRIVED → IN_PROGRESS`,
  `IN_PROGRESS → COMPLETED`, cada una con quién la hizo y cuándo. El historial no se puede modificar.

### Paso 7 – Cancelación (RF-6.6 y RF-6.7)

Crear otro viaje como en el paso 1 (cambiando `requestId` y `vehicleId`) y, sin registrar el arribo:

1. Token de **cliente1** → `POST /trips/{id}/cancel` con `{ "reason": "VEHICLE_PROBLEM" }` →
   `422 REASON_NOT_ALLOWED`: ese motivo es del conductor, no del cliente.
2. Token de **conductor1** → `{ "reason": "VEHICLE_PROBLEM", "detail": "Pinché una goma" }` → `200`,
   `"state": "CANCELLED"`, con `"requiresRedispatch": true`: la solicitud vuelve a M5 para buscar
   otro conductor (RF-6.7).

### Paso 8 – Los eventos llegaron a RabbitMQ (integración, RNF-10)

En RabbitMQ → cola `demo-profe` → **Get messages** → *Messages*: `10` → **Get Message(s)**. Se ven,
en orden:

| Routing key | Evento |
|---|---|
| `trip.created` | `TripCreated` |
| `trip.arrived` | `DriverArrived` |
| `trip.started` | `TripStarted` |
| `trip.completed` | `TripCompleted`, con `closure: { distanceKm, durationSeconds }` |
| `trip.created` / `trip.cancelled` | Los del segundo viaje: `TripCancelled` con `requiresRedispatch: true` |

**Qué decir:** el exchange `m6.events` y las routing keys `trip.*` son las del **contrato compartido
con el Grupo 12**: un consumidor (M7, M8, M4...) recibe lo mismo de cualquiera de los dos M6. Los
eventos no llevan coordenadas ni el texto libre de la cancelación (privacidad, RNF-19).

### Paso 9 – La base de datos (persistencia)

```powershell
npm run db:consola
```

Dentro de la consola de PostgreSQL:

```sql
\dt
SELECT id, estado, version FROM viajes ORDER BY creado_en DESC LIMIT 3;
SELECT secuencia, desde, hacia, accion, actor_rol FROM transiciones_viaje WHERE viaje_id = '<id>' ORDER BY secuencia;
SELECT tipo, routing_key, publicado_en FROM eventos_salientes ORDER BY secuencia DESC LIMIT 5;
\q
```

**Qué decir:** `eventos_salientes` es la bandeja de salida (*outbox*). El evento se guarda en la
**misma transacción** que el cambio del viaje, y el relevador lo publica después. Si RabbitMQ está
caído, queda con `publicado_en` vacío hasta que vuelve.

### Paso 10 – Redis

```powershell
docker compose exec redis redis-cli --scan --pattern "m6:*"
```

Aparecen las claves `m6:idempotencia:...` (respuestas guardadas por `Idempotency-Key`) y
`m6:limite:...` (contadores del límite de pedidos por minuto).

---

## Para el coloquio individual: qué archivo abrir en cada capa

Cada integrante elige una funcionalidad y la recorre así: **API → negocio → persistencia →
infraestructura → integración**.

| Capa | Dónde está |
|---|---|
| API: endpoints y validaciones | `m6-viajes/src/viajes/http/viajes.controller.ts`, `dtos.ts`; contrato en `contratos/openapi.yaml` |
| Autenticación (Keycloak) | `m6-viajes/src/comun/autenticacion.guard.ts`, `claves-jwks.ts` |
| Caso de uso | `m6-viajes/src/viajes/aplicacion/viajes.service.ts` |
| Reglas de negocio | `m6-viajes/src/viajes/dominio/viaje.ts`, `maquina-estados.ts`, `cargo-cancelacion.ts` |
| Persistencia | `m6-viajes/src/viajes/infraestructura/postgres/repositorio-viajes.postgres.ts`, `m6-viajes/migraciones/` |
| Eventos (RabbitMQ y outbox) | `aplicacion/eventos.ts`, `aplicacion/relevador-de-eventos.ts`, `infraestructura/publicador-eventos.rabbitmq.ts` |
| Idempotencia y límite (Redis) | `m6-viajes/src/comun/idempotencia/`, `m6-viajes/src/comun/limite/` |
| Integración con M8 (QR) | `infraestructura/validador-codigo.m8.ts` |
| Integración con M7 (cobro) | `infraestructura/registrador-cobro.m7.ts` |

Reparto sugerido (una funcionalidad por persona):

| Funcionalidad | Recorrido |
|---|---|
| Crear viaje | DTO y validación → permiso de servicio → idempotencia por `requestId` → `INSERT` → `TripCreated` |
| Iniciar con QR | Transición en la máquina de estados → llamada a M8 con timeout → `503` si M8 cae |
| Finalizar y cobrar | Cálculo de la duración → `UPDATE ... WHERE version = ?` → aviso a M7 |
| Cancelar | Motivos por rol → regla del cargo (R6-05) → `requiresRedispatch` → `TripCancelled` |
| Eventos | Outbox en la misma transacción → relevador → RabbitMQ → qué pasa si el broker se cae |
| Seguridad | Token de Keycloak → JWKS → roles → `401` / `403` / `503` |

---

## Después de la demo

```powershell
docker stop m1-keycloak
npm run infra:detener
```

Y en la terminal donde corre M6, **Ctrl+C**.

## Si algo falla

| Síntoma | Qué hacer |
|---|---|
| `401` en un pedido que antes andaba | El token venció (dura 5 min): pedir otro |
| `503 DEPENDENCY_UNAVAILABLE` en cualquier pedido | Keycloak no responde: revisar `docker ps` y el paso 3 |
| `npm run token:keycloak` dice que Keycloak no responde | Esperar a que termine de arrancar (paso 3) |
| M6 no arranca: *Configuración inválida* | El mensaje dice qué variable falta en el `.env` (paso 4) |
| `health/details` en `DEGRADED` | Se cayó RabbitMQ o Redis: `npm run infra:levantar` |
| No aparecen mensajes en la cola | La cola tiene que existir **antes** de crear el viaje (paso 7 de la preparación) |

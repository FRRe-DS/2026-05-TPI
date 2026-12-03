# Grupo 5 – M6: Viajes y Ciclo de Vida

[![M6 Viajes - CI](https://github.com/FRRe-DS/2026-05-TPI/actions/workflows/m6-viajes.yml/badge.svg?branch=main)](https://github.com/FRRe-DS/2026-05-TPI/actions/workflows/m6-viajes.yml)

Trabajo práctico de Desarrollo de Software (2026). La consigna plantea una plataforma distribuida
de movilidad urbana bajo demanda, organizada en nueve módulos. Al **Grupo 5** le corresponde
**M6 – Viajes y Ciclo de Vida**, que abarca los estados del viaje, el arribo, el inicio, la
finalización, la cancelación y la auditoría.

## Contenido del repositorio

| Ruta | Contenido |
|---|---|
| [`docs/bitacora-del-trabajo.md`](docs/bitacora-del-trabajo.md) | Registro paso a paso del trabajo realizado y de los problemas encontrados al probar. |
| [`docs/acuerdos-con-otros-grupos.md`](docs/acuerdos-con-otros-grupos.md) | Propuestas de integración y mensajes preparados para cada grupo, con su seguimiento. |
| [`docs/m6/maquina-de-estados.md`](docs/m6/maquina-de-estados.md) | Estados, transiciones, reglas de negocio y temas pending de acordar con otros grupos. |
| [`contratos/openapi.yaml`](contratos/openapi.yaml) | Contrato de la API síncrona (OpenAPI 3.1). |
| [`contratos/eventos/m6-viajes.asyncapi.yaml`](contratos/eventos/m6-viajes.asyncapi.yaml) | Eventos que publica M6 (AsyncAPI 3.0). |
| [`docs/catalogo-eventos.md`](docs/catalogo-eventos.md) | Versión legible del catálogo de eventos y convenciones propuestas al consorcio. |
| [`docs/decisiones/`](docs/decisiones) | Registros de decisiones de arquitectura (ADR). |
| [`m6-viajes/`](m6-viajes) | Servicio en TypeScript y NestJS. |
| [`m6-viajes/interfaz-cliente/`](m6-viajes/interfaz-cliente) | Interfaz del cliente: el viaje real visto desde el celular del cliente, con un panel de pruebas. La sirve el propio servicio en `/cliente`. |
| [`.vscode/`](.vscode) | Configuraciones de VS Code para levantar el servicio y abrir la interfaz del cliente con F5. |
| [`demo/integracion-m8/`](demo/integracion-m8) | Laboratorio y demo: M6 con los M8 de los grupos 7 y 10, inicio de viaje con QR real. |
| [`.github/workflows/m6-viajes.yml`](.github/workflows/m6-viajes.yml) | CI: tipos, tests, contratos e imagen Docker en cada push. |

## Servicio `m6-viajes`

Requisitos:
- Node.js 22 (ver `.nvmrc`).
- Docker, para PostgreSQL, RabbitMQ y Redis. GitHub Codespaces ya lo trae instalado.

### Opción A: servicio con Node y base en Docker (para desarrollo)

```bash
cd m6-viajes
cp .env.example .env         # configuración local (sólo la primera vez)
npm ci                       # instala las dependencias exactas del lockfile
npm run infra:levantar       # levanta PostgreSQL, RabbitMQ y Redis en Docker (quedan en segundo plano)
npm run start:dev            # levanta el servicio en http://localhost:3000
```

Al arrancar, el servicio aplica las migraciones pending de `migraciones/` y crea las tablas que
falten. Los datos se conservan aunque se reinicie el servicio o el Codespace.

### Opción B: todo en contenedores (sin Node)

```bash
cd m6-viajes
cp .env.example .env         # sólo la primera vez
npm run docker:levantar      # construye la imagen y levanta toda la infraestructura + el servicio
```

El script equivale a `docker compose up -d --build --wait`, que puede ejecutarse directamente si
no se tiene Node instalado. El servicio queda disponible en http://localhost:3000, igual que con
`start:dev`. Las dos opciones no deben usarse a la vez, porque ambas ocupan el puerto 3000.

### Comandos útiles

| Comando | Para qué |
|---|---|
| `npm test` | Tests unitarios y de integración (con repositorio en memoria, no necesita la base) |
| `npm run test:infra` | Tests de integración contra PostgreSQL, RabbitMQ y Redis reales (necesita `infra:levantar`) |
| `npm run typecheck` | Chequeo de tipos |
| `npm run contratos:validar` | Valida el OpenAPI y el AsyncAPI |
| `npm run infra:levantar` / `infra:detener` | Levanta o detiene PostgreSQL, RabbitMQ y Redis |
| `npm run keycloak:levantar` / `keycloak:detener` | Levanta o detiene el Keycloak compartido de M1 (contenedor `m1-keycloak`, puerto 8080) y espera a que el realm responda |
| `npm run docker:levantar` / `docker:detener` | Levanta o detiene todo (infraestructura y servicio) en contenedores |
| `npm run docker:logs` | Muestra los logs del servicio en contenedor |
| `npm run db:consola` | Abre `psql` dentro de la base, por ejemplo para `SELECT * FROM viajes;` |
| `npm run token -- <ROL> [id]` | Genera un token de prueba (modo `secreto`) |
| `npm run token:keycloak -- <usuario>` | Pide un token real al Keycloak compartido (`conductor1`, `cliente1`, `operador1`, `grupo-04`...) y lo copia al portapapeles |
| `npm run demo` (`-- --pausa`) | Recorre el viaje completo contra M6, Keycloak, RabbitMQ, la base y Redis, y verifica cada respuesta |
| `npm run demo:resiliencia` | Apaga RabbitMQ y muestra que M6 sigue atendiendo y que los eventos salen cuando vuelve |

Para trabajar **sin Docker** se configuran `PERSISTENCIA=memoria`, `PUBLICADOR_EVENTOS=log` e
`IDEMPOTENCIA=memoria` en `.env`. En ese modo los datos se pierden al reiniciar y los eventos se
muestran en la terminal.

### Ver los eventos en RabbitMQ

Con la infraestructura levantada, la consola de RabbitMQ queda en el puerto **15672** (en
Codespaces, desde la pestaña *Puertos*). El usuario y la clave son `m6` / `m6`.
- En **Exchanges** → `m6.events` se ve cuántos mensajes se publican.
- Para ver el contenido de los mensajes hay que crear una cola en **Queues** (por ejemplo
  `pruebas`) y, en **Bindings**, enlazarla al exchange `m6.events` con la routing key
  `trip.#`.
- Después de una acción en Swagger (crear un viaje, registrar un arribo), los mensajes se leen
  desde la cola con **Get messages**.

### Cómo probar la API desde el navegador

> **Demo completa con Keycloak, RabbitMQ y la base** (la de la presentación): ver
> [`docs/guia-demo.md`](docs/guia-demo.md) y el guion para los 7 integrantes en
> [`docs/guion-exposicion.md`](docs/guion-exposicion.md). Lo que sigue es la prueba rápida en modo
> `secreto`.

1. Con el servicio levantado, abrir la raíz (`http://localhost:3000/`, o la URL del puerto 3000 en
   Codespaces). Redirige a **`/docs`**, una página Swagger generada a partir del contrato OpenAPI.
2. En otra terminal, generar tokens de prueba (mientras M1 no esté disponible):
   ```bash
   npm run token -- SYSTEM m5-despacho      # para crear viajes (simula a M5)
   npm run token -- DRIVER <driverId>   # el conductor del viaje
   npm run token -- CLIENT <clientId>       # el cliente del viaje
   npm run token -- OPERATOR                  # un operador
   ```
   Si no se indica un id, el script genera uno al azar y lo muestra.
3. En Swagger, usar **Authorize** y pegar el token (sin la palabra `Bearer`).
4. Recorrido sugerido:
   - Con el token de **SYSTEM**: `POST /trips`. De la respuesta se copia el `id`, y se anotan
     el `clientId` y el `driverId` usados.
   - Con el token del **DRIVER** de ese viaje: `POST /trips/{id}/arrived`, luego
     `POST /trips/{id}/start` con `{"verificationToken": "QR-<id del viaje>"}` (QR simulado) y
     por último `POST /trips/{id}/complete` con `{"distanceKm": 4.2}`. Si se manda `{}`, M6 estima
     la distancia (línea recta hasta el destino × 1,3).
   - Las rutas canónicas llevan `/api/v1` (`/api/v1/trips`); las de sin prefijo siguen funcionando.
     En Swagger se elige con el selector **Servers**.
   - `GET /trips/{id}/history` muestra todas las transiciones.
5. Con `PUBLICADOR_EVENTOS=rabbitmq` (el valor de `.env.example`) los eventos se publican en
   RabbitMQ, como se explica en la sección anterior. Con `PUBLICADOR_EVENTOS=log` aparecen en la
   terminal del servicio, con la etiqueta `[Eventos]`.

### Interfaz del cliente

El servicio sirve en **`/cliente`** (http://localhost:3000/cliente) una página que muestra un viaje
real tal como lo vería el cliente en su celular: estado, etapas, código QR para iniciar, cargo de
cancelación, resumen al finalizar e historial. La página consulta `GET /api/v1/trips/{id}` cada 2
segundos con el token del cliente y, cuando la versión cambia, trae `/history` y muestra el aviso del
cambio. El botón "Cancelar viaje" del celular llama a `POST /trips/{id}/cancel` con `If-Match` e
`Idempotency-Key`, igual que lo haría la app real.

Al lado tiene un **panel de pruebas** para crear el viaje (como M5), hacer las acciones del
conductor y del operador, simular que el celular pierde la conexión y ver cada pedido con su
respuesta real. El panel pide los tokens a `POST /cliente/tokens`, que sólo existe con
`INTERFAZ_PRUEBAS=true` (en modo `secreto` firma tokens de prueba; en modo `keycloak` los pide al
Keycloak compartido con los usuarios `cliente1`, `conductor1`, `operador1` y `grupo-04`). Nunca se
enciende en un entorno publicado. Con el panel apagado, la página igual puede seguir un viaje
existente con su id y un token de cliente.

**Abrirla desde VS Code:** en *Ejecutar y depurar* (Ctrl+Shift+D) elegir una de estas opciones y
apretar F5:

| Opción | Qué levanta | Tokens |
|---|---|---|
| **"M6: servicio e interfaz del cliente (con Docker y Keycloak)"** | PostgreSQL, RabbitMQ, Redis y el Keycloak de M1 en Docker, y el servicio | Reales, de Keycloak (`cliente1`, `conductor1`, `operador1`, `grupo-04`) |
| "(con Docker)" | PostgreSQL, RabbitMQ y Redis en Docker, y el servicio | De desarrollo (modo `secreto`) |
| "(sin Docker, datos en memoria)" | Sólo el servicio | De desarrollo (modo `secreto`) |

Las dos primeras necesitan Docker Desktop abierto, `m6-viajes/.env` (copia de `.env.example`) y
`npm ci` hecho. Antes de arrancar el servicio, VS Code ejecuta `npm run infra:levantar` y, en la
primera opción, también `npm run keycloak:levantar`. La opción fija `AUTENTICACION`, `JWT_EMISOR` e
`INTERFAZ_PRUEBAS` sin tocar el `.env`. Cuando aparece el mensaje
`Interfaz del cliente lista en http://localhost:3000/cliente`, VS Code abre esa dirección en el
navegador. En Codespaces la abre por el puerto reenviado. También se puede abrir a mano después de
`npm run start:dev`. Shift+F5 detiene el servicio; los contenedores siguen corriendo hasta
`npm run infra:detener` y `npm run keycloak:detener`.

Recorrido sugerido para la demo: "Crear viaje nuevo", "Llegué al origen" (aparece el QR),
"Escanear código e iniciar" y "Finalizar viaje". Para ver la cancelación rechazada: con el conductor
en el origen, tocar "Cancelar viaje" en el celular, elegir un motivo, tocar "Escanear código e
iniciar" en el panel y recién ahí confirmar en el celular: M6 responde `412` y la pantalla lo
explica. El motivo "El cliente no se presentó" exige esperar `ESPERA_MINIMA_ARRIBO_MINUTOS`
(5 por defecto) desde el arribo; antes de eso M6 responde `422`.

**Con M8 real** (`VALIDADOR_QR=m8`), cuando el conductor llega el celular le pide el QR a M8 con el
token del cliente y muestra la imagen que genera M8. Lo pide a `POST /cliente/qr/{viajeId}`, que existe
sólo en ese modo: M6 reenvía el pedido al primer M8 de `M8_PROVEEDORES`
(`POST /api/v1/viajes/{viajeId}/qr`) con el mismo token, sin credenciales propias, y devuelve la
respuesta de M8 tal cual. El panel del conductor recibe ese código, así "Escanear código e iniciar"
lo valida contra M8. Con el QR simulado, el celular muestra un dibujo ilustrativo y el código es
`QR-<id del viaje>`.

El nombre del conductor, el vehículo y la calificación son datos de ejemplo hasta integrar M3 y M2;
el resto sale de M6 (y el QR, de M8).

### Estructura

```
m6-viajes/
├── src/
│   ├── main.ts / app.module.ts        # arranque y armado de NestJS
│   ├── configuracion.ts               # validación de variables de entorno
│   ├── salud/                         # GET /health, /health/details y redirección de / a /docs
│   ├── telemetria/                    # OpenTelemetry: arranque, métricas m6_* y spans
│   ├── interfaz/                      # sirve la interfaz del cliente en /cliente y los tokens del panel de pruebas
│   ├── comun/                         # lo transversal a toda la API
│   │   ├── autenticacion.guard.ts     # verifica el JWT y obtiene id y rol
│   │   ├── correlacion.middleware.ts  # X-Correlation-Id
│   │   ├── problemas.filter.ts        # convierte errores en problem+json
│   │   ├── idempotencia/              # Idempotency-Key: interceptor y almacén (Redis o memoria)
│   │   ├── registro/                  # logs JSON y contexto del pedido (correlationId, tripId)
│   │   ├── limite/                    # límite de pedidos por usuario
│   │   ├── redis/                     # conexión a Redis compartida
│   │   ├── seguridad.ts               # helmet, tamaño máximo del cuerpo y CORS
│   │   └── documentacion.ts           # Swagger UI en /docs desde el contrato
│   └── viajes/
│       ├── dominio/                   # reglas de negocio puras (sin NestJS)
│       ├── aplicacion/                # casos de uso (ViajesService), puertos, eventos
│       ├── infraestructura/           # implementaciones: repositorios, eventos al log, QR (M8), cobro (M7)
│       │   ├── postgres/              # repositorio y bandeja de salida en PostgreSQL, migraciones
│       │   └── publicador-eventos.rabbitmq.ts  # publicación en RabbitMQ
│       ├── http/                      # controlador, DTOs y formato de respuestas
│       └── viajes.module.ts           # elige qué implementación usa cada puerto
├── interfaz-cliente/                  # página del cliente: index.html, estilos.css y app.js (sin bibliotecas)
├── migraciones/                       # esquema de la base, en archivos SQL numerados
├── Dockerfile                         # imagen OCI del servicio (se construye desde la raíz)
├── docker-compose.yml                 # PostgreSQL + RabbitMQ + Redis + servicio para desarrollo
├── test/                              # tests de integración (levantan la app y llaman por HTTP)
└── scripts/                           # generar tokens y validar el AsyncAPI
```

**Recorrido de un pedido:** el `controlador` traduce HTTP a datos y llama a `ViajesService`, que
lee el viaje, verifica `If-Match`, aplica la acción del dominio y guarda el viaje y su evento en la
misma transacción. La entidad `Viaje` valida la transición y registra el historial. Por separado,
el `RelevadorDeEventos` publica en RabbitMQ los eventos guardados en la bandeja de salida.

### Salud y logs

- **`GET /health`**: responde `{"estado":"OK"}` si el proceso está vivo. Es el que usa Docker.
- **`GET /health/details`**: informa el estado de PostgreSQL, RabbitMQ y Redis, y cuántos eventos
  esperan ser publicados.
  - `OK`: todas las dependencias responden.
  - `DEGRADED`: falla RabbitMQ o Redis, pero el servicio sigue atendiendo.
  - `ERROR` (HTTP 503): falla PostgreSQL.
- **Logs:** con `LOG_FORMATO=json` (el que usa Docker), cada línea es un JSON con `correlationId`,
  `tripId` y `reservationId`, lo que permite filtrarlas. Por ejemplo:
  ```bash
  npm run docker:logs | grep '"tripId":"<id>"'
  ```
  Con `LOG_FORMATO=texto` (el de `.env.example`) los logs son más legibles durante el desarrollo.

### Telemetría (OpenTelemetry)

Viene **apagada por defecto**. Se activa definiendo `OTEL_EXPORTER_OTLP_ENDPOINT`, y entonces M6
envía por OTLP:

- **Trazas** de cada pedido: HTTP, NestJS, PostgreSQL, Redis, RabbitMQ y las llamadas a M8 y M7, con
  un span por operación del viaje (`trip.create`, `trip.start`, etc.).
- **Métricas propias:** `m6_trip_transitions` (por estado de origen, de destino y rol),
  `m6_trip_cancellations` (por rol y motivo) y `m6_transition_duration` (duración de cada
  operación). También CPU, memoria, event loop y GC.
- **Logs**, que además llevan `trace_id` y `span_id` para saltar del log a la traza en Grafana.

Para verla en el dashboard, levantar el stack de `opsboard-tpi-devops/observabilidad`
(`docker compose up -d`) y en el `.env` poner:

```
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
OTEL_SERVICE_NAME=m6-grupo5
OTEL_RESOURCE_ATTRIBUTES=grupo=5
```

El detalle está en el paso 23 de `docs/bitacora-del-trabajo.md`.

### Seguridad

- **Token obligatorio** y con vencimiento (`exp`). Hay dos modos (`AUTENTICACION`):
  - `secreto` (por defecto): tokens HS256 firmados con `JWT_SECRETO`. `npm run token` genera tokens
    válidos por 8 horas. Es el que usan los tests y el desarrollo sin Keycloak.
  - `keycloak`: tokens RS256 del **Keycloak compartido de M1**
    ([lucasbarbagallo/2026-TPI-M1](https://github.com/lucasbarbagallo/2026-TPI-M1)). M6 baja las
    claves públicas del JWKS, verifica la firma y el emisor (`JWT_EMISOR`) y guarda las claves en
    memoria. Si Keycloak no responde y no hay claves guardadas, responde `503`, no `401`.
- **Roles** (igual que el Grupo 12): se leen de `role`, `roles` o `realm_access.roles`. `CLIENTE`,
  `CONDUCTOR` y `OPERADOR` son personas; `SERVICIO` y los roles de módulo (`solicitud-be`,
  `clientes-be`, ...) son servicios (`SYSTEM`). En un token de servicio, el id es el cliente que lo
  pidió (`azp`, por ejemplo `grupo-04`).
- **Permisos por módulo** (contrato 4.1.0, iguales a los del Grupo 12): sólo M5 (`solicitud-be`) crea
  viajes; como servicio, sólo M2 (`clientes-be`, filtrando por `clientId`) y M4 (`ubicacion-be`,
  filtrando por `driverId`) listan, y sólo M2 consulta un viaje por id. Otro módulo recibe `403`. Con
  Keycloak, un token de servicio sin rol de módulo no tiene esos permisos; los tokens de desarrollo
  (`npm run token -- SYSTEM`) no se controlan.

Para usar Keycloak, levantar la imagen compartida y configurar M6:

```bash
docker run --rm -p 8080:8080 -e KEYCLOAK_ADMIN=admin -e KEYCLOAK_ADMIN_PASSWORD=admin \
  ghcr.io/lucasbarbagallo/2026-tpi-m1/keycloak:latest
```

```
AUTENTICACION=keycloak
JWT_EMISOR=http://localhost:8080/realms/ds-2026-realm
# Sólo con M6 en Docker:
# JWKS_URL=http://host.docker.internal:8080/realms/ds-2026-realm/protocol/openid-connect/certs
```

Token de usuario (`cliente1`, `conductor1`, `operador1`) con el cliente `m6-desarrollo`, o de servicio
(por ejemplo, el de M5) con *client credentials*:

```bash
curl -s http://localhost:8080/realms/ds-2026-realm/protocol/openid-connect/token \
  -d grant_type=password -d client_id=m6-desarrollo -d username=conductor1 -d password=<clave del realm>
curl -s http://localhost:8080/realms/ds-2026-realm/protocol/openid-connect/token \
  -d grant_type=client_credentials -d client_id=grupo-04 -d client_secret=<secreto del realm>
```

Las claves están en el archivo del realm del repo de M1; no se copian acá. El token dura 5 minutos.
- **Token de M6 para llamar a otros módulos** (M8 para el QR, M7 para el cobro): con
  `M1_CLIENTE_ID=grupo-05` y `M1_CLIENTE_SECRETO`, M6 pide su propio token con *client credentials*,
  lo guarda y pide otro 30 segundos antes de que venza. Si el otro módulo responde `401`, lo descarta.
  Si Keycloak no da el token, el inicio del viaje responde `503` (como si M8 estuviera caído) y el
  cobro a M7 queda en el log, sin frenar el viaje. Sin esas variables se usan los tokens fijos
  (`M8_G10_TOKEN`, `M7_TOKEN`), que vencen a los 5 minutos.
- **Límite de 120 pedidos por minuto por usuario** (1200 para servicios). Al superarlo se responde
  `429` con `Retry-After`, y cada respuesta incluye `RateLimit-Remaining`.
- **Headers de seguridad** (helmet), cuerpos de hasta 16 KB y CORS cerrado salvo para
  `CORS_ORIGENES`.
- El detalle está en `docs/decisiones/ADR-005-seguridad-web.md`.

### Configuración (`.env`)

| Variable | Descripción | Por defecto |
|---|---|---|
| `PUERTO` | Puerto HTTP | `3000` |
| `INTERFAZ_PRUEBAS` | `true` enciende el panel de pruebas de `/cliente` (entrega tokens de cualquier rol: sólo desarrollo) | `false` |
| `LOG_FORMATO` | `json` (estructurado) o `texto` | `json` |
| `PERSISTENCIA` | `postgres` o `memoria` | `memoria` |
| `BASE_DATOS_URL` | Conexión a PostgreSQL, si `PERSISTENCIA=postgres` | — |
| `PUBLICADOR_EVENTOS` | `rabbitmq` o `log` | `log` |
| `RABBITMQ_URL` | Conexión a RabbitMQ, si `PUBLICADOR_EVENTOS=rabbitmq` | — |
| `IDEMPOTENCIA` | `redis` o `memoria`: dónde se guardan las `Idempotency-Key` y los contadores del límite | `memoria` |
| `REDIS_URL` | Conexión a Redis, si `IDEMPOTENCIA=redis` | — |
| `LIMITE_PEDIDOS_POR_MINUTO` | Pedidos por minuto por usuario (0 = sin límite) | `120` |
| `LIMITE_PEDIDOS_SERVICIO_POR_MINUTO` | Ídem para servicios (M5, M2) | `1200` |
| `CORS_ORIGENES` | Orígenes web permitidos, separados por coma | (ninguno) |
| `AUTENTICACION` | `secreto` (HS256 con `JWT_SECRETO`) o `keycloak` (RS256 con el JWKS de M1) | `secreto` |
| `JWT_EMISOR` / `JWT_AUDIENCIA` | Emisor (`iss`) y audiencia (`aud`) exigidos en el token. El emisor es obligatorio con `keycloak` | — |
| `JWKS_URL`, `JWKS_TIMEOUT_MS` | De dónde bajar las claves de Keycloak y en cuánto tiempo como máximo | `<JWT_EMISOR>/protocol/openid-connect/certs`, `3000` |
| `RABBITMQ_EXCHANGE` | Exchange donde se publican los eventos (contrato compartido con el Grupo 12) | `m6.events` |
| `OUTBOX_INTERVALO_MS` | Cada cuánto se publican los eventos pending (0 = nunca) | `1000` |
| `JWT_SECRETO` | Secreto para verificar los JWT (obligatorio en modo `secreto`, ≥ 16 caracteres) | — |
| `ESPERA_MINIMA_ARRIBO_MINUTOS` | Espera antes de cancelar por `CLIENT_NO_SHOW` | `5` |
| `M1_CLIENTE_ID`, `M1_CLIENTE_SECRETO` | Cliente de M6 en Keycloak (`grupo-05`): el token para M8 y M7 se pide y se renueva solo | —, — |
| `M1_TOKEN_URL`, `M1_TOKEN_TIMEOUT_MS` | Dónde pedir ese token y en cuánto tiempo como máximo | `<JWT_EMISOR>/protocol/openid-connect/token`, `3000` |
| `VALIDADOR_QR` | `simulado` (código `QR-<tripId>`) o `m8` | `simulado` |
| `M8_PROVEEDORES`, `M8_TIMEOUT_MS` | M8 a consultar (`g7`, `g10` o ambos) y timeout en ms, si `VALIDADOR_QR=m8` | `g7,g10`, `2000` |
| `M8_G7_URL`, `M8_G7_RUTA_QR`, `M8_G7_TOKEN` | URL, ruta de validación del QR y JWT de servicio del M8 del Grupo 7 | —, `/api/v1/qr/validaciones`, — |
| `M8_G10_URL`, `M8_G10_RUTA_QR`, `M8_G10_TOKEN` | Lo mismo para el M8 del Grupo 10 (contrato coordinado con el G7) | —, `/api/v1/qr/validaciones`, — |
| `REGISTRO_TARIFA` | `ninguno` o `m7`: avisa a M7 la tarifa final y el pago al completar, y el cargo al cancelar (regla R6-05) | `ninguno` |
| `M7_URL`, `M7_TOKEN`, `M7_TIMEOUT_MS` | URL de **un** M7 (Grupo 6 u 11), JWT de servicio y timeout en ms, si `REGISTRO_TARIFA=m7` | —, —, `2000` |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Destino OTLP de la telemetría; sin esta variable la telemetría queda apagada | — |
| `OTEL_SERVICE_NAME`, `OTEL_RESOURCE_ATTRIBUTES` | Nombre del servicio y atributos con los que aparece en el dashboard | —, — |
| `OTEL_METRIC_EXPORT_INTERVAL` | Cada cuántos ms se envían las métricas | `5000` |

## Estado

- [x] Máquina de estados del viaje (documento y dominio con tests)
- [x] Contrato OpenAPI
- [x] Catálogo de eventos (AsyncAPI)
- [x] Controladores HTTP de todos los endpoints del contrato, con autenticación JWT, errores
      problem+json, `ETag`/`If-Match`, `Idempotency-Key` y tests de integración
- [ ] Acordar contratos con M5, M7, M8, M1 y el Grupo 12 (ver pending en la máquina de estados)
- [x] Persistencia en PostgreSQL con migraciones, control de versión e historial inmutable
- [x] Dockerfile (imagen versionada `grupo5/m6-viajes:0.1.0`) y docker-compose con base + servicio
- [x] Publicación de eventos en RabbitMQ con bandeja de salida (outbox), sin pérdida de eventos si el broker se cae
- [x] `Idempotency-Key` en Redis: sobrevive a reinicios, funciona con varias instancias y detecta pedidos simultáneos
- [x] CI en GitHub Actions
- [x] Salud y diagnóstico: `/health/details` por dependencia y logs JSON con correlación
- [x] Seguridad web: headers, límite de pedidos, tokens con vencimiento, cuerpos acotados y auditoría de dependencias
- [x] Validación del QR con los dos M8 (Grupos 7 y 10)
- [x] Cobro en M7: tarifa final, pago y cargo de cancelación (falta que el Grupo 6 confirme las decisiones y tenga las rutas de pagos)
- [x] Interfaz del cliente en `/cliente`, conectada a la API real, con panel de pruebas y apertura desde VS Code
- [x] Telemetría con OpenTelemetry: trazas, métricas `m6_*` y logs (falta probarla contra el dashboard de opsboard)

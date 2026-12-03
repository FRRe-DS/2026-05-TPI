# Bitácora del trabajo – M6 Viajes y Ciclo de Vida

Este documento registra, en orden cronológico, el trabajo realizado desde el repositorio vacío
hasta el estado actual del servicio M6. Cada paso indica **qué** se hizo, **por qué** y **cómo
se comprobó**. Al final se incluyen los problemas que aparecieron al probar y cómo se
resolvieron.

---

## Paso 0 – Entender la consigna

La consigna describe una plataforma de movilidad urbana similar a Uber, dividida en 9 módulos
(M1 a M9). Cada módulo lo desarrolla un grupo distinto y luego todos se integran. Al **Grupo 5**
le corresponde **M6 – Viajes y Ciclo de Vida**.

**Responsabilidad de M6:** controlar los estados del viaje (arribo, inicio, finalización y
cancelación) y guardar un historial auditable.

**Con quién se relaciona:**

| Módulo | Relación con M6 |
|---|---|
| M5 – Despacho | Crea el viaje cuando asigna un conductor. Recibe de vuelta la solicitud si el conductor cancela. |
| M7 – Pagos | Cobra cuando el viaje termina y decide el cargo si se cancela. |
| M8 – Notificaciones | Avisa cada hito, genera el QR de inicio y el comprobante. |
| M2 – Clientes | Consulta el historial de viajes del cliente. |
| M1 – Identidad | Emite los tokens con los que se identifica cada usuario. |

**Requerimientos funcionales de M6:**
- RF-6.1: estados y transiciones controladas.
- RF-6.2: consulta del estado.
- RF-6.3: arribo del conductor.
- RF-6.4: inicio validado con QR.
- RF-6.5: finalización.
- RF-6.6 y RF-6.7: cancelación por cliente y por conductor.
- RF-6.8: historial no destructivo.

**Requisitos no funcionales del TP1:** RNF-01 a RNF-08 y RNF-20 (stack justificado, contratos,
contenedores, datos propios, configuración externa, pruebas, concurrencia y documentación).

---

## Paso 1 – Elegir por dónde empezar y con qué tecnología

**Decisión 1: empezar por el contrato y no por el código.** El objetivo del repositorio es
"definir las interfaces entre módulos con OpenAPI", y otros grupos dependen de lo que
publiquemos. Por eso el orden de trabajo fue:

1. máquina de estados;
2. contrato OpenAPI;
3. catálogo de eventos;
4. recién después, el código.

**Decisión 2: TypeScript con NestJS.** El grupo conoce JavaScript y TypeScript, y NestJS aporta
una estructura ordenada (módulos, controladores, servicios), útil para un equipo con poca
experiencia en backend.

- Se usó **NestJS 11** y no la 12: la 12 sólo funciona como "ES Modules", lo que complica los
  tests, y casi toda la documentación disponible es de la 11.
- Se usó **TypeScript 5** y no la 7: la herramienta de tests (ts-jest) todavía no soporta la 7.

La decisión queda documentada en [`docs/decisiones/ADR-001-stack-tecnologico.md`](decisiones/ADR-001-stack-tecnologico.md).
Un ADR ("Architecture Decision Record") es un documento breve que registra una decisión técnica y
su justificación, tal como pide RNF-01.

---

## Paso 2 – Máquina de estados del viaje

**Qué es:** la lista de estados que puede tener un viaje y las reglas para pasar de uno a otro.

```
ASIGNADO → CONDUCTOR_ARRIBADO → EN_CURSO → FINALIZADO
    └──────────┴─────────────────┴──→ CANCELADO (según quién cancele)
```

**Reglas principales:**

- **Quién puede hacer cada cosa:**
  - sólo el **conductor asignado** registra el arribo, inicia y finaliza;
  - el **cliente** puede cancelar antes de que el viaje empiece;
  - el **operador** puede cancelar en cualquier estado no terminal, incluso en curso.
- **Inicio con QR:** el viaje sólo pasa a `EN_CURSO` si el conductor presenta el código QR del
  cliente. El QR lo genera M8; M6 lo valida.
- **Motivos de cancelación** por rol, de una lista cerrada.
- **"Cliente no se presentó":** el conductor sólo puede cancelar con ese motivo después de esperar
  5 minutos (configurable) desde el arribo.
- **Vuelta al despacho:** si cancela el conductor antes del inicio, la solicitud vuelve a M5 para
  buscar otro conductor (`requiereRedespacho`).
- **El cargo de cancelación lo calcula M7, no M6.** M6 sólo informa quién canceló, cuándo y en
  qué estado estaba el viaje.
- **Historial no destructivo:** cada cambio se agrega como un registro nuevo y nunca se modifica
  ni se borra.
- **Concurrencia:** cada viaje tiene una `version`. Si dos pedidos llegan a la vez (por ejemplo,
  dos "finalizar"), sólo uno gana.

**Dónde está:**
- Documento: [`docs/m6/maquina-de-estados.md`](m6/maquina-de-estados.md), que incluye un diagrama
  y la lista de **temas pendientes de acordar con otros grupos**.
- Código: `m6-viajes/src/viajes/dominio/`. Es TypeScript puro, sin NestJS, para poder probarlo
  solo.
  - `maquina-estados.ts`: la tabla de transiciones. Es la única fuente de verdad.
  - `viaje.ts`: la entidad Viaje, que aplica las reglas y registra el historial.
  - `viaje.spec.ts`: tests de todas las reglas.

---

## Paso 3 – Contrato OpenAPI

**Qué es:** un archivo que describe con precisión la API de M6: rutas, datos de entrada,
respuestas y errores posibles. Funciona como el "acuerdo" con los otros grupos.

Archivo: [`contratos/openapi.yaml`](../contratos/openapi.yaml)

| Endpoint | Quién lo usa | Para qué |
|---|---|---|
| `POST /viajes` | M5 (rol SERVICIO) | Crear el viaje al asignar un conductor |
| `GET /viajes` | Cliente, conductor, operador, M2 | Historial resumido, paginado |
| `GET /viajes/{id}` | Partes del viaje, operador | Estado actual |
| `GET /viajes/{id}/historial` | Partes del viaje, operador | Todas las transiciones |
| `POST /viajes/{id}/arribo` | Conductor | Llegó al punto de retiro |
| `POST /viajes/{id}/inicio` | Conductor | Inicia validando el QR |
| `POST /viajes/{id}/finalizacion` | Conductor | Termina con la distancia recorrida |
| `POST /viajes/{id}/cancelacion` | Cliente, conductor, operador | Cancela con motivo |

**Convenciones del contrato:**
- **Errores:** siempre en formato `application/problem+json`, con un `codigo` fijo (por ejemplo
  `TRANSICION_INVALIDA` o `PROHIBIDO`).
- **Versión del viaje:** se devuelve en el header `ETag`. El header opcional `If-Match` sirve para
  asegurarse de actuar sobre la versión vista.
- **`Idempotency-Key`:** repetir un pedido con la misma clave no lo ejecuta dos veces.
- **`X-Correlation-Id`:** un identificador para seguir un pedido a través de logs y eventos.
- **Creación idempotente:** crear dos veces con el mismo `asignacionId` devuelve el mismo viaje.

---

## Paso 4 – Catálogo de eventos

**Qué es:** la descripción de los mensajes que M6 publica para informar a los otros módulos que
ocurrió algo. De esta forma M6 no necesita llamar a cada módulo: publica el aviso y cada uno
reacciona.

Archivos: [`contratos/eventos/m6-viajes.asyncapi.yaml`](../contratos/eventos/m6-viajes.asyncapi.yaml)
(formato AsyncAPI) y [`docs/catalogo-eventos.md`](catalogo-eventos.md) (versión legible).

| Evento | Cuándo | Lo usan |
|---|---|---|
| `ViajeCreado` | Al crear el viaje | M8 (aviso y QR), M9 |
| `ConductorArribado` | Al registrar el arribo | M8 |
| `ViajeIniciado` | Al pasar a `EN_CURSO` | M8, M7 |
| `ViajeFinalizado` | Al finalizar | M7 (cobro), M8 (comprobante), M2/M3 (calificaciones), M4 |
| `ViajeCancelado` | Al cancelar | M5 (redespacho), M7 (cargo), M8, M4, M9 |

Todos usan el mismo "sobre": `idEvento`, `tipo`, `version`, `ocurridoEn`, `productor`,
`idCorrelacion` y `datos`. **Por privacidad no llevan coordenadas ni datos personales.** En esta
etapa los eventos todavía se mostraban en la terminal con la etiqueta `[Eventos]`; la publicación
en RabbitMQ se incorporó en el paso 11.

**Validación:** `npm run contratos:validar` verifica que el OpenAPI y el AsyncAPI sean válidos. Además hay un test (`contrato.spec.ts`) que falla si los valores del código (estados,
motivos, códigos de error) dejan de coincidir con los de los contratos.

---

## Paso 5 – Esqueleto NestJS y primera prueba

Se creó el proyecto `m6-viajes/` con NestJS y un endpoint mínimo `GET /salud`, que responde
`{"estado":"OK"}`.

```bash
cd m6-viajes
npm ci              # instala las dependencias exactas
npm test            # corre los tests
npm run start:dev   # levanta el servidor
```

**Lo que se ve al levantar:** líneas verdes de Nest que terminan en
`Nest application successfully started`. La terminal queda "ocupada" mientras el servidor corre;
`Ctrl + C` lo detiene.

**Primera prueba:** en el Codespace, al abrir `https://<codespace>-3000.app.github.dev/salud`
apareció `{"estado":"OK"}`.

---

## Paso 6 – Controladores: la API completa

Se implementaron todos los endpoints del contrato, separando el código en capas:

```
HTTP → controlador → ViajesService → Viaje (dominio)
                          ↓
             repositorio / eventos / validador QR
```

| Carpeta | Qué hace |
|---|---|
| `viajes/http/` | Controlador y DTOs. Traduce HTTP a datos y valida lo que llega. |
| `viajes/aplicacion/` | `ViajesService`: lee el viaje, verifica la versión, aplica la regla, guarda y publica el evento. También define los "puertos" (interfaces). |
| `viajes/infraestructura/` | Implementaciones reemplazables: repositorio, publicador de eventos y validador del QR. |
| `comun/` | Lo transversal: autenticación, errores, correlación, idempotencia y documentación. |

**Piezas importantes:**

- **Autenticación con JWT.** Cada pedido debe traer `Authorization: Bearer <token>`. El token
  dice quién sos (`sub`) y tu rol (`rol`). Como M1 todavía no existe, el script
  `npm run token -- <ROL> [id]` genera tokens de prueba firmados con `JWT_SECRETO`.
- **QR simulado.** Mientras M8 no exista, el código válido de cada viaje es `QR-<id del viaje>` y
  sólo se puede usar una vez. Con `VALIDADOR_QR=m8` se llama a M8 de verdad, con timeout: si M8 no
  responde, se devuelve 503 en lugar de quedarse esperando.
- **Swagger en `/docs`.** Es una página web generada desde el contrato, que permite probar la API
  desde el navegador. La raíz `/` redirige ahí.
- **Configuración en `.env`** (RNF-06): puerto, secreto JWT, espera mínima y validador del QR.
  `.env.example` es la plantilla; el `.env` real no se sube al repositorio.

**Tests de integración** (`m6-viajes/test/`): levantan la aplicación completa y le hacen pedidos
HTTP reales. Prueban el recorrido completo, los permisos, la validación, el QR de un solo uso, M8
caído, la idempotencia y la concurrencia: con tres finalizaciones simultáneas, una gana y dos
reciben 409.

---

## Paso 7 – Probar la API a mano con Swagger

**Recorrido que hicimos:**

1. **Levantar el servidor.** En la terminal 1: `cd m6-viajes` y `npm run start:dev`.
2. **Generar tokens.** En la terminal 2:
   ```bash
   cd m6-viajes
   npm run token -- SERVICIO m5-despacho
   npm run token -- CONDUCTOR
   npm run token -- CLIENTE
   ```
   Hay que anotar el **Id** del conductor y el del cliente.
3. **Crear el viaje.** En `/docs`: **Authorize** con el token de **SERVICIO**, después
   `POST /viajes` con el `clienteId` y el `conductorId` anotados. Respuesta: **201** y
   `"estado": "ASIGNADO"`. Hay que copiar el `id` del viaje.
4. **Recorrer el viaje como conductor.** **Authorize** → **Logout** → token del **CONDUCTOR**, y:
   - `POST /viajes/{id}/arribo` → `CONDUCTOR_ARRIBADO`
   - `POST /viajes/{id}/inicio` con `{"codigoVerificacion": "QR-<id>"}` → `EN_CURSO`
   - `POST /viajes/{id}/finalizacion` con `{"distanciaRecorridaMetros": 4200}` → `FINALIZADO`
5. **Ver el historial.** `GET /viajes/{id}/historial` muestra todas las transiciones.

**Segunda prueba:** se creó el viaje y la API respondió con `estado: ASIGNADO`, `version: 1`,
`ETag: "1"` y un `x-correlation-id`.

---

## Paso 8 – Base de datos PostgreSQL

Hasta acá los viajes se guardaban en memoria y se perdían al reiniciar. Se agregó PostgreSQL.

**Tablas** (`m6-viajes/migraciones/001_viajes_y_transiciones.sql`):
- `viajes`: el estado actual de cada viaje.
- `transiciones_viaje`: una fila por cada cambio de estado (el historial).

**Reglas que garantiza la base de datos, además del código:**
- **Sin doble finalización:** se guarda con `UPDATE ... WHERE version = <versión leída>`. Si otro
  pedido se adelantó, no se actualiza nada y se responde 409.
- **Historial inmutable:** un *trigger* rechaza cualquier `UPDATE` o `DELETE` sobre el historial.
- **Unicidad:** un viaje por asignación y, como máximo, un viaje activo por solicitud.

**Migraciones:** al arrancar, el servicio aplica los archivos SQL pendientes de `migraciones/` y
los registra en la tabla `migraciones`. Un archivo ya aplicado no se modifica; los cambios van en
un archivo nuevo (`002_...`).

**Para trabajar:**
- `docker-compose.yml` levanta PostgreSQL en Docker con `npm run db:levantar`.
- `PERSISTENCIA=postgres|memoria` en `.env` elige dónde guardar. Con `memoria` se puede trabajar
  sin Docker.
- `npm run test:postgres` corre los tests de integración y del repositorio contra la base real.

Se eligió SQL escrito a mano, sin ORM, para que estas reglas queden visibles. Ver
[`docs/decisiones/ADR-002-persistencia-postgresql.md`](decisiones/ADR-002-persistencia-postgresql.md).

```bash
cd m6-viajes
cp .env.example .env
npm run db:levantar
npm run start:dev        # en el log: [Migraciones] Aplicada 001_viajes_y_transiciones.sql
```

Para mirar la base, desde **otra** terminal:

```bash
cd m6-viajes
npm run db:consola
```

Dentro de la consola:

```sql
SELECT id, estado, version FROM viajes;
SELECT * FROM transiciones_viaje;
\q
```

**Tercera prueba:** con la base recién creada, `SELECT` devolvió `(0 rows)`. Después de crear
un viaje en Swagger, devolvió el viaje `27829121-...` en estado `ASIGNADO`, versión 1.

---

## Paso 9 – Dockerfile: el servicio en un contenedor

**Qué es:** el `Dockerfile` describe cómo construir una **imagen** del servicio: un paquete con
Node, el código compilado y sus dependencias, que se ejecuta de la misma forma en cualquier
máquina. Responde a RNF-04: "imágenes OCI reproducibles y versionadas".

Archivo: [`m6-viajes/Dockerfile`](../m6-viajes/Dockerfile)

**Cómo está armado (dos etapas):**
1. **Compilación:** instala todas las dependencias, compila TypeScript a JavaScript y después
   borra las dependencias de desarrollo.
2. **Ejecución:** parte de una imagen limpia y copia sólo lo necesario para correr: `dist/`,
   `node_modules` de producción, `migraciones/` y el contrato OpenAPI (para `/docs`). No lleva
   TypeScript ni tests.

**Decisiones:**
- **Reproducible:** la imagen base tiene versión exacta (`node:22.23.3-alpine3.24`), lo mismo que
  PostgreSQL (`postgres:16.15-alpine3.24`). Las dependencias se instalan con `npm ci` desde el
  lockfile.
- **Versionada:** la imagen se llama `grupo5/m6-viajes:0.1.0`.
- **Se construye desde la raíz del repo**, porque necesita también `contratos/`. Dentro de la
  imagen se respeta la misma estructura de carpetas que en el repositorio.
- **No corre como root:** usa el usuario `node`.
- **Health check:** Docker consulta `/salud` y marca el contenedor como `healthy`.
- **Sin secretos adentro:** toda la configuración llega por variables de entorno (RNF-06). El
  archivo `.dockerignore` evita que `.env` o `node_modules` entren en la imagen.

**docker-compose.yml** ahora levanta dos servicios:
- `postgres`: la base, como antes.
- `m6-viajes`: el servicio. Espera a que la base esté `healthy`, se conecta a ella por el nombre
  `postgres` (dentro de la red de Docker no es `localhost`) y toma `JWT_SECRETO` del `.env`.

```bash
cd m6-viajes
cp .env.example .env
npm run docker:levantar     # = docker compose up -d --build --wait
npm run docker:logs         # ver los logs del servicio
npm run docker:detener      # apagar todo (los datos quedan en el volumen)
```

**Ajuste que surgió al probar:** al detener el contenedor, Docker tardaba 10 segundos y terminaba
matando el proceso, porque el servicio no escuchaba la señal de apagado. Se agregó
`app.enableShutdownHooks()` en `main.ts`. Ahora se detiene al instante y cierra las conexiones a la
base (en el log aparece `[PostgreSQL] Conexiones cerradas`).

**Prueba:**
- se construyó la imagen;
- `docker compose up` dejó los dos contenedores `healthy`;
- las migraciones se aplicaron solas, `/salud` y `/docs` respondieron;
- se creó un viaje y se registró el arribo;
- se reinició el contenedor y el viaje seguía en `CONDUCTOR_ARRIBADO`, versión 2.

---

## Paso 10 – Preparar los acuerdos con los otros grupos

**Qué es:** M6 depende de cómo lo usen los demás módulos: M5 crea el viaje, M8 valida el QR, M7
cobra, y M2, M3, M4 y M9 consumen sus eventos. Lo definido en el contrato es sólo una
**propuesta** hasta que los otros grupos la acepten.

Archivo: [`docs/acuerdos-con-otros-grupos.md`](acuerdos-con-otros-grupos.md)

**Qué contiene:**
- **Tabla de seguimiento** por módulo: grupos a contactar (cada módulo tiene dos
  implementaciones), prioridad y estado (sin enviar, enviado, en discusión o acordado).
- **Convenciones comunes** para proponer a todos: formato de errores, `X-Correlation-Id`, exchange
  de RabbitMQ, routing keys y sobre de eventos.
- **Una sección por grupo**: qué necesitamos, nuestra propuesta concreta, las preguntas abiertas,
  un **mensaje listo para copiar y mandar** y un lugar para anotar lo acordado.

**Prioridades:**
1. M5: cómo se crea el viaje.
2. M8: cómo se valida el QR.
3. M1: formato del token. La consigna no le asigna grupo, así que la consulta es para la cátedra.
4. Grupo 12: la otra implementación de M6, para tener el mismo contrato.

**Cómo usarlo:**
- mandar los mensajes;
- ir actualizando la columna "Estado";
- anotar lo decidido en "Acordado".

Si un acuerdo cambia el contrato, hay que actualizar `contratos/` y el código, y registrarlo en
esta bitácora.

**Cambio en el flujo de trabajo:** a partir de este paso, los commits y el push los hace el grupo.

---

## Paso 11 – Eventos en RabbitMQ con bandeja de salida (outbox)

**Qué es:** hasta este paso los eventos sólo se mostraban en la terminal. A partir de aquí se
publican en **RabbitMQ** (RNF-10), el broker de mensajería a través del cual los otros módulos
reciben los avisos de M6.

**El problema que resuelve el outbox:** guardar el viaje en la base y publicar el evento en
RabbitMQ son dos operaciones separadas. Si una se completa y la otra falla:
- se finaliza un viaje y el evento se pierde, entonces M7 nunca cobra; o
- se publica un evento de un cambio que no se guardó.

**La solución (patrón *transactional outbox*):**
1. El evento se guarda en la tabla `eventos_salientes` (la "bandeja de salida") **en la misma
   transacción** que el cambio del viaje. O se guardan los dos, o ninguno.
2. Un proceso aparte, el **`RelevadorDeEventos`**, revisa la bandeja cada segundo, publica los
   pendientes en RabbitMQ en orden y los marca como publicados.
3. Si RabbitMQ está caído, el viaje **sigue funcionando**. Los eventos quedan pendientes y se
   publican solos cuando el broker vuelve (RNF-13).

**Qué se agregó:**

| Archivo | Para qué |
|---|---|
| `migraciones/002_bandeja_de_salida.sql` | Tabla `eventos_salientes` |
| `aplicacion/relevador-de-eventos.ts` | Vacía la bandeja hacia el broker cada `OUTBOX_INTERVALO_MS` |
| `infraestructura/postgres/bandeja-de-salida.postgres.ts` | Toma pendientes con `FOR UPDATE SKIP LOCKED`, que es seguro con varias instancias |
| `infraestructura/publicador-eventos.rabbitmq.ts` | Publica con confirmación de RabbitMQ, mensajes persistentes, reconexión y timeout |
| `docker-compose.yml` | Servicio `rabbitmq`, con consola web en el puerto 15672 |
| `docs/decisiones/ADR-003-eventos-rabbitmq-outbox.md` | La decisión y sus consecuencias |

**Cambios en el código existente:**
- `ViajesService` ya no publica: le pasa el evento al repositorio para que lo guarde junto con el
  viaje.
- El pool de PostgreSQL se cierra en la última etapa del apagado, así el relevador termina su vuelta
  antes de que se cierren las conexiones.

**Cambios en la forma de trabajar:**
- `npm run db:levantar` pasó a ser **`npm run infra:levantar`**, que levanta PostgreSQL **y**
  RabbitMQ.
- `npm run test:postgres` pasó a ser **`npm run test:infra`**, que prueba contra los dos.
- `.env.example` tiene `PUBLICADOR_EVENTOS=rabbitmq` y `RABBITMQ_URL`. **Hay que volver a copiarlo:**
  `cp .env.example .env`.
- Sin Docker: `PUBLICADOR_EVENTOS=log` y `PERSISTENCIA=memoria`.

**Aspecto relevante para los otros grupos:** un evento puede llegar **dos veces**, por ejemplo si el
servicio se cae justo después de publicarlo. Cada consumidor debe ignorar los `idEvento` que ya
procesó (RNF-09). Está explicado en `docs/catalogo-eventos.md`, sección "Cómo consumir los eventos
de M6".

**Pruebas:**
- **Tests nuevos:**
  - el relevador publica en orden y no duplica;
  - si el broker está caído no pierde nada;
  - un cambio que no se guarda no deja evento;
  - dos relevadores a la vez no toman el mismo evento;
  - el mensaje llega a RabbitMQ con la routing key y las propiedades correctas;
  - si RabbitMQ no existe, falla rápido.
- **Totales:** 42 unitarios y 47 de integración contra PostgreSQL y RabbitMQ reales.
- **Prueba manual con todo en contenedores:**
  1. se creó un viaje y se registró el arribo; los dos eventos llegaron a una cola;
  2. se **apagó RabbitMQ** y se canceló el viaje: la API respondió 200 y el evento quedó
     pendiente, con 3 reintentos;
  3. se **prendió RabbitMQ**: el evento `ViajeCancelado` llegó solo a la cola y la bandeja quedó
     vacía. En el log apareció "Publicación de eventos restablecida".

---

## Paso 12 – Integración continua (CI) con GitHub Actions

**Qué es:** un *workflow* que GitHub ejecuta automáticamente en cada push o pull request que
modifique M6 o los contratos. Verifica que no se haya roto nada, sin depender de que alguien
recuerde correr los tests (RNF-17).

Archivo: [`.github/workflows/m6-viajes.yml`](../.github/workflows/m6-viajes.yml)

**Qué hace, en dos etapas:**

1. **Tipos, tests y contratos.** Levanta PostgreSQL y RabbitMQ como servicios, con las mismas
   versiones que `docker-compose.yml`, y corre:
   - `npm ci`;
   - `npm run typecheck`;
   - `npm run contratos:validar`;
   - `npm test`;
   - `npm run test:infra`.
2. **Imagen Docker** (sólo si la etapa 1 pasó):
   - construye la imagen con el `Dockerfile`;
   - la arranca y verifica que `/salud` responda;
   - si el push es a la rama `main`, la publica en GitHub Container Registry como
     `ghcr.io/santileconte/m6-viajes:<versión>`, `:sha-<commit>` y `:latest`.

**Detalles:**
- Si llega un push nuevo a la misma rama, se cancela la corrida anterior (`concurrency`).
- También se puede correr a mano desde la pestaña **Actions** → "M6 Viajes - CI" → **Run workflow**.
- El README muestra un *badge* verde o rojo con el estado del último CI.

**Verificación:**
- El workflow pasó **actionlint**, el validador de workflows de GitHub, sin errores.
- Se reprodujeron acá los mismos pasos con las mismas imágenes de PostgreSQL y RabbitMQ: tipos y
  contratos OK, 42 tests unitarios, 47 de integración, y la imagen respondió `/salud`.

**Sobre la rama `main`:** la publicación de la imagen se activa con cada push a `main`, por
ejemplo al mergear un pull request.

---

## Paso 13 – `Idempotency-Key` en Redis

**Qué es:** cuando una app reintenta un pedido, por ejemplo porque se le cortó la conexión justo
después de tocar "finalizar", el header `Idempotency-Key` hace que reciba la misma respuesta sin
que la acción se ejecute dos veces (RNF-09). Hasta este paso esas respuestas se guardaban en la
memoria del servicio. Ahora se guardan en **Redis** (RNF-11), un almacén en memoria de baja
latencia, adecuado para datos con vencimiento automático.

**Qué mejora frente a la versión en memoria:**

| Situación | Antes (memoria) | Ahora (Redis) |
|---|---|---|
| Se reinicia el servicio | Se perdían las claves | Siguen ahí (vencen a las 24 h) |
| Hay varias instancias del servicio | Cada una tenía las suyas | Comparten las mismas |
| Llegan dos pedidos con la misma clave a la vez | Se podían procesar los dos | El segundo recibe `409 PEDIDO_EN_CURSO` |
| Misma clave con otro cuerpo | Devolvía la respuesta vieja | `422 CLAVE_IDEMPOTENCIA_REUTILIZADA` |

**Cómo funciona:**
1. Al llegar un pedido con clave, se **reserva** en Redis de forma atómica (`SET ... NX`). Sólo uno
   puede reservarla.
2. Si el pedido sale bien, se guarda la respuesta por 24 horas. Si falla, se libera la clave para
   que el cliente pueda reintentar.
3. Si llega otra vez la misma clave, se devuelve la respuesta guardada con el header
   `Idempotent-Replayed: true`.
4. **Si Redis se cae**, los pedidos se procesan igual, sin idempotencia, y queda un aviso en el
   log. Las reglas del viaje (versión y estados) siguen evitando que algo se haga dos veces.

**Qué se agregó:**

| Archivo | Para qué |
|---|---|
| `src/comun/idempotencia/` | Interceptor, interfaz del almacén e implementaciones en Redis y en memoria |
| `docker-compose.yml` | Servicio `redis` |
| `contratos/openapi.yaml` | Códigos `PEDIDO_EN_CURSO` y `CLAVE_IDEMPOTENCIA_REUTILIZADA`, y cómo usar `Idempotency-Key` |
| `.github/workflows/m6-viajes.yml` | Redis como servicio en el CI |
| `docs/decisiones/ADR-004-idempotencia-redis.md` | La decisión y por qué se sigue procesando si Redis se cae |

**Cambios en la forma de trabajar:**
- `npm run infra:levantar` ahora levanta PostgreSQL, RabbitMQ **y Redis**.
- `.env.example` tiene `IDEMPOTENCIA=redis` y `REDIS_URL`. **Hay que volver a copiarlo:**
  `cp .env.example .env`.
- Sin Docker: `IDEMPOTENCIA=memoria`.

**Problemas que aparecieron al probar (y quedaron resueltos):**
- **Los primeros pedidos fallaban con "Stream isn't writeable":** el cliente de Redis rechazaba
  los comandos que llegaban antes de terminar de conectarse. Ahora esperan la conexión hasta
  1 segundo.
- **Aviso de "demasiados listeners":** cada pedido que llegaba mientras Redis conectaba agregaba
  su propio listener. Ahora todos comparten la misma espera.
- **Jest tardaba en terminar:** al cerrar, el cliente de Redis esperaba 2 segundos por defecto
  (`disconnectTimeout`). Se alineó con el timeout configurado.

**Pruebas:**
- **Tests nuevos:**
  - de 10 pedidos simultáneos con la misma clave, sólo 1 la reserva;
  - las claves vencen;
  - si Redis no existe, falla rápido;
  - la misma clave con otro cuerpo da 422;
  - un error no se guarda;
  - dos inicios simultáneos con la misma clave dan `[200, 409 PEDIDO_EN_CURSO]`;
  - con Redis caído la API sigue funcionando.
- **Totales:** 45 unitarios y 56 de integración contra PostgreSQL, RabbitMQ y Redis reales. Toda
  la suite de la API corre también con Redis.
- **Prueba manual con todo en contenedores:** se registró un arribo con una `Idempotency-Key` y se
  **reinició el servicio**. Al repetir el pedido con la misma clave, la respuesta fue la original:
  `200` con `Idempotent-Replayed: true`.

---

## Paso 14 – Salud y diagnóstico: health checks y logs estructurados

**Qué es:** RNF-14 pide *health checks, logs estructurados y correlación por identificador de
solicitud, viaje o reserva*. Con esto, el equipo integrador puede responder rápidamente dos
preguntas: "¿M6 funciona correctamente?" y "¿qué pasó con el viaje X?".

### Health checks

| Endpoint | Para qué | Qué revisa |
|---|---|---|
| `GET /salud` | *Liveness*: ¿el proceso está vivo? Lo usa Docker | Nada externo, para que Docker no reinicie el contenedor porque se cayó, por ejemplo, RabbitMQ |
| `GET /salud/detalle` | *Readiness* y diagnóstico | PostgreSQL, RabbitMQ y Redis, con timeout de 1,5 s cada uno, y la bandeja de eventos |

Estados de `/salud/detalle`:
- **OK**: todo responde.
- **DEGRADADO** (200): falla RabbitMQ o Redis, o hay eventos esperando hace más de un minuto. M6
  sigue atendiendo: los eventos esperan en la bandeja y se procesa sin idempotencia.
- **ERROR** (503): falla PostgreSQL. Sin base, M6 no puede atender.

Un componente apagado por configuración (por ejemplo, `IDEMPOTENCIA=memoria`) figura como
`NO_CONFIGURADO`. Los mensajes de error nunca muestran usuarios ni claves.

### Logs estructurados y correlación

- Con `LOG_FORMATO=json` (el que usa Docker), **cada línea de log es un JSON** con `momento`,
  `nivel`, `contexto`, `mensaje` y, si ocurrió durante un pedido, **`idCorrelacion`, `viajeId` y
  `reservaId`**.
- Cada pedido HTTP deja una línea con método, ruta, estado, duración y rol, sin token, cuerpo ni
  coordenadas (RNF-19). Por ejemplo:
  ```json
  {"momento":"...","nivel":"info","contexto":"Pedidos","mensaje":"POST /viajes 201","idCorrelacion":"demo-123","viajeId":"5cc3...","metodo":"POST","ruta":"/viajes","estado":201,"duracionMs":13,"rol":"SERVICIO"}
  ```
- **Cómo funciona por dentro:** el middleware de correlación abre un "contexto del pedido" con
  `AsyncLocalStorage` (Node). Cualquier log dentro de ese pedido lo hereda solo, sin pasar el id a
  mano. Un interceptor le agrega el `viajeId` de la ruta o de la respuesta.
- Para seguir un viaje: `npm run docker:logs | grep '"viajeId":"<id>"'`.
- Con `LOG_FORMATO=texto` (el de `.env.example`) se ven como antes, más cómodos para programar.

### Error importante encontrado al probar

Para probar `/salud/detalle` se fueron apagando las dependencias una por una. **Al apagar
PostgreSQL, se caía el servicio completo.** El pool de conexiones de `pg` emite un evento `error`
cuando la base corta una conexión, y si nadie lo escucha, Node termina el proceso. El bug venía
desde el paso 8.

**Corrección:** se agregó un manejador (`pool.on('error', ...)`) que sólo deja un aviso en el log.
Ahora, con la base caída, los pedidos fallan y `/salud/detalle` responde `ERROR`. Cuando la base
vuelve, todo se recupera solo.

**Pruebas:**
- **Tests nuevos:**
  - el logger escribe JSON válido, con correlación y stack de errores;
  - salud `OK`, `ERROR` (con timeout y sin credenciales) y `DEGRADADO` (RabbitMQ y Redis caídos, o
    eventos viejos);
  - `/salud/detalle` en la API;
  - cada pedido queda registrado con `idCorrelacion` y `viajeId`, y nunca con el token.
- **Totales:** 54 unitarios y 58 de integración contra la infraestructura real.
- **Prueba manual apagando dependencias:**

  | Estado de la infraestructura | `/salud/detalle` |
  |---|---|
  | Todo levantado | `OK` (200) |
  | Sin RabbitMQ | `DEGRADADO` (200) |
  | Sin RabbitMQ ni Redis | `DEGRADADO` (200) |
  | Sin nada | `ERROR` (503), **con el proceso vivo** |
  | Todo de vuelta | `OK` (200), sin reiniciar el servicio |

- En contenedores, los logs salieron en JSON y `/salud/detalle` vio las tres dependencias en `OK`.

---

## Paso 15 – Seguridad web (RNF-12)

**Qué es:** RNF-12 pide autenticación, autorización, validación, HTTPS y "controles básicos de
vulnerabilidades web". Las tres primeras ya estaban implementadas (tokens JWT, roles, dueño del viaje y
DTOs validados). Antes de agregar controles se **probó el servicio desde el punto de vista de un
atacante**, y aparecieron estos problemas:

| Prueba | Antes | Ahora |
|---|---|---|
| Mandar un cuerpo de 200 KB | `500 ERROR_INTERNO` (error) | `413 CUERPO_DEMASIADO_GRANDE` |
| Usar un token **sin vencimiento** | Aceptado (200) | `401`: "El token debe tener vencimiento" |
| Mirar los headers de respuesta | `X-Powered-By: Express`, sin defensas | CSP, HSTS, `nosniff`, `X-Frame-Options`; sin `X-Powered-By` |
| Mandar miles de pedidos | Sin límite | 120 por minuto por usuario; después `429` con `Retry-After` |
| `X-Correlation-Id` con tabulaciones o texto raro | Se copiaba tal cual a los logs | Se reemplaza por un UUID (evita falsificar logs) |
| `npm audit` (dependencias de producción) | 2 vulnerabilidades moderadas (`js-yaml`) | 0 |

**Qué se agregó:**

| Archivo | Para qué |
|---|---|
| `src/comun/seguridad.ts` | `helmet` (headers), cuerpos de hasta 16 KB y CORS configurable |
| `src/comun/limite/` | Límite de pedidos por usuario: contador en Redis (atómico) o en memoria |
| `src/comun/redis/` | Una sola conexión a Redis, compartida por la idempotencia y el límite |
| `autenticacion.guard.ts` | Exige `exp`; verifica `iss` y `aud` si se configuran `JWT_EMISOR` y `JWT_AUDIENCIA` |
| `package.json` → `overrides` | Fuerza `js-yaml` 5.4.3, que corrige la vulnerabilidad |
| CI | Nuevo paso `npm audit`: si aparece una vulnerabilidad moderada o peor, el CI falla |
| Contrato | Respuestas `413` y `429`, códigos nuevos y sección "Seguridad" |
| `docs/decisiones/ADR-005-seguridad-web.md` | Las decisiones y lo pendiente con M1 |

**Cómo funciona el límite de pedidos:**
- Corre **después** de identificar al usuario, así el límite es por usuario y no por IP (en una
  facultad, mucha gente comparte la misma IP).
- Cada respuesta trae `RateLimit-Limit`, `RateLimit-Remaining` y `RateLimit-Reset`. Al pasarse:
  `429 DEMASIADOS_PEDIDOS` y `Retry-After`, que dice en cuántos segundos reintentar.
- Los servicios (M5, M2) tienen un límite más alto (1200 por minuto), porque hacen pedidos en
  nombre de muchos usuarios.
- Los health checks (`/salud`) no cuentan.

**Para los tests:** los tokens de prueba ahora tienen vencimiento (`expiresIn`), como exige el
servicio.

**Pruebas:**
- **Tests nuevos:**
  - headers de seguridad;
  - 413 con cuerpo grande;
  - 400 con JSON roto;
  - 401 con token sin vencimiento o vencido;
  - `X-Correlation-Id` peligroso descartado;
  - CORS sólo para el origen configurado;
  - límite: 3 pedidos OK con restantes 2, 1 y 0, el cuarto da 429;
  - el límite es por usuario, los servicios con 0 no tienen límite y `/salud` no cuenta;
  - contador en Redis atómico con 20 pedidos simultáneos.
- **Totales:** 54 unitarios y 70 de integración contra PostgreSQL, RabbitMQ y Redis reales.
- **Prueba manual:** se repitieron las pruebas de la tabla de arriba contra el servidor real, y se
  comprobó con un navegador que Swagger (`/docs`) sigue cargando sus 10 operaciones sin errores
  bajo la nueva CSP.

---

## Paso 16 – Actualizar los acuerdos con los otros grupos

**Qué se hizo:** se actualizó `docs/acuerdos-con-otros-grupos.md` con lo que cambió desde la
primera versión (paso 10). Los mensajes todavía no se habían mandado, así que se corrigieron antes
de enviarlos.

**Cambios:**
- **Nueva tabla "Novedades"**, con lo que afecta a otros grupos:
  - el límite de pedidos (`429` con `Retry-After`);
  - el token con `exp` obligatorio;
  - que los eventos pueden llegar repetidos;
  - `Idempotency-Key`;
  - los health checks.
- **Convenciones comunes:** se sumaron tokens, límites, reintentos seguros y salud.
- **M5, M8, M2:** los mensajes mencionan el límite de pedidos y que hay que ignorar eventos
  repetidos.
- **M7:** advertencia destacada. Si no ignoran los eventos repetidos, **cobrarían dos veces** el
  mismo viaje.
- **Cátedra:** la sección de M1 pasó a ser una consulta a la cátedra con tres preguntas: quién
  hace M1 y con qué token, si aprueba el stack (RNF-01) y qué entra en cada entrega.
- **Nueva sección "Equipo integrador":**
  - infraestructura compartida y una base por módulo;
  - tabla de puertos y URLs por variables de entorno;
  - imágenes versionadas y health checks;
  - datos de demo con los mismos ids en todos los módulos.

**Avance estimado al cerrar este paso** (estimación propia; la cátedra define el alcance de cada
entrega):

| Etapa | Avance | Qué falta |
|---|---|---|
| RF-6.1 a RF-6.8 | ~95% | QR real de M8 (hoy simulado) y cargo de cancelación en M7 |
| TP1 | ~90% | Acordar el contrato con los otros grupos y que la cátedra apruebe el stack |
| TP2 | ~75% | Integración distribuida con los otros módulos y tokens reales de M1 |
| TP3 | ~25% | Tests E2E, performance (RNF-16), despliegue en la nube (RNF-18) |
| **Total** | **~65%** | Lo que falta depende sobre todo de coordinar con otros grupos |

---

## Paso 17 – Adecuar el código al contrato del Grupo 12

**Qué se hizo:** se comparó el contrato del Grupo 12 (la otra implementación de M6) con el nuestro y
se adecuó el código a dos de las diferencias detectadas, para acercar los dos M6 y que el equipo
integrador pueda usar cualquiera.

**Por qué:** los dos contratos cubrían las mismas funciones (RF-6.1 a RF-6.8), pero no coincidía
ninguna ruta, campo ni evento. Se eligieron dos puntos:
1. **Modelo de datos más preciso:** coordenadas y distancia.
2. **Idioma del dominio:** el Grupo 12 usa inglés (`/trips`, `PENDING_ARRIVAL`).

**Cambios en el modelo de datos:**
- `origen` y `destino` (objetos anidados) pasaron a cuatro campos sueltos de tipo `double`:
  `originLatitude`, `originLongitude`, `destinationLatitude` y `destinationLongitude`. Las
  direcciones quedan como `originAddress` y `destinationAddress`, opcionales.
- La distancia pasó de metros enteros (`distanciaRecorridaMetros`) a kilómetros decimales
  (`distanceKm`), en la API, en el cierre del viaje y en el evento `TripCompleted`.
- La ubicación final pasó a `finalLatitude` y `finalLongitude`, opcionales.

**Cambios de idioma:**

| Qué | Antes | Ahora |
|---|---|---|
| Rutas | `/viajes`, `/arribo`, `/inicio`, `/finalizacion`, `/cancelacion`, `/historial` | `/trips`, `/arrived`, `/start`, `/complete`, `/cancel`, `/history` |
| Health | `/salud`, `/salud/detalle` | `/health`, `/health/details` |
| Estados | `ASIGNADO`, `CONDUCTOR_ARRIBADO`, `EN_CURSO`, `FINALIZADO`, `CANCELADO` | `PENDING_ARRIVAL`, `DRIVER_ARRIVED`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED` |
| Roles (y claim del token) | `CLIENTE`, `CONDUCTOR`, `OPERADOR`, `SERVICIO` (claim `rol`) | `CLIENT`, `DRIVER`, `OPERATOR`, `SYSTEM` (claim `role`) |
| Vehículos y motivos | `AUTO`, `MOTO`, `PROBLEMA_CON_VEHICULO`, … | `CAR`, `MOTORCYCLE`, `VEHICLE_PROBLEM`, … |
| Campos | `clienteId`, `conductorId`, `estado`, `creadoEn`, `pagina`, `tamanio`, … | `clientId`, `driverId`, `state`, `createdAt`, `page`, `pageSize`, … |
| Códigos de error | `TRANSICION_INVALIDA`, `NO_AUTENTICADO`, … | `INVALID_STATE_TRANSITION`, `UNAUTHENTICATED`, … |
| Eventos | `ViajeCreado`, `ViajeFinalizado`, … | `TripCreated`, `TripCompleted`, … |
| Routing keys | `viajes.viaje.finalizado` | `trips.trip.completed` |
| Sobre del evento | `idEvento, tipo, version, ocurridoEn, productor, idCorrelacion, datos` | `eventId, eventType, eventVersion, occurredAt, producer, correlationId, payload` |
| Estado de salud | `{ estado: "OK" }` | `{ status: "UP", timestamp }` (el detalle usa `status`, `components`, `outbox`) |

**Base de datos:** la migración `003_contrato_en_ingles.sql` traduce los valores guardados
(estados, roles, acciones, motivos), convierte metros a kilómetros, pasa `origen`/`destino` de
JSONB a columnas `double precision` y recrea las restricciones. No cambian los nombres de tablas
ni de columnas. Si quedan eventos sin publicar en `eventos_salientes`, la migración se detiene a
propósito: están guardados con el formato viejo y hay que dejar que salgan antes de migrar.

**Qué no se cambió:**
- Nombres internos (clases, métodos, archivos, columnas), mensajes de error y comentarios: siguen
  en español.
- El exchange `movilidad.eventos`, que ya se propuso a todos los grupos.
- El pedido a M8 (`POST /qr/validaciones` con `viajeId` y `codigo`), porque es la API de otro grupo.

**Ajustes de compatibilidad con el Grupo 12** (hechos justo después del cambio de idioma):
- **Errores:** siguen en `application/problem+json`, pero ahora también llevan `message` (igual a
  `detail`) y `timestamp`, así que un cliente hecho para el formato del Grupo 12 también los entiende.
- **Viaje:** la respuesta expone `distanceKm` y `durationMinutes` (redondeados desde los segundos) a
  nivel raíz, como el `Trip` del Grupo 12. `closure` se mantiene con el detalle.
- **Distancia mínima:** `distanceKm` pasó a exigir 0,1 como mínimo (antes 0), igual que ellos. Una
  distancia menor responde `400`.

**Guía para el Grupo 12:** se reescribió la sección "M6 – Otra implementación (Grupo 12)" de
`docs/acuerdos-con-otros-grupos.md` en tres partes: (1) lo que cambiamos nosotros para parecernos a
ellos, (2) un paso a paso con lo que tienen que cambiar ellos para adecuarse a nuestro contrato, y
(3) cuatro puntos para decidir juntos (cancelación en uno o dos estados, `/api/v1` y puerto,
`durationMinutes` y el re-despacho con `requestId` nuevo). Se actualizaron también las novedades, las
convenciones comunes y los mensajes a M2 con los nombres nuevos. Para dejar el `Trip` más parecido al
de ellos se agregó `updatedAt` (momento de la última transición) y `durationMinutes` en el resumen.

**Idempotencia por `requestId`** (último ajuste): se eliminó `assignmentId` y la creación se maneja
como en el Grupo 12.
- `POST /trips` es idempotente por `requestId`: si ya existe un viaje con esos mismos datos, devuelve
  ese viaje en su estado actual con `200` y sin publicar otro evento. Si el `requestId` existe con
  datos distintos, responde `409 REQUEST_ID_CONFLICT` (reemplaza a `ACTIVE_TRIP_EXISTS`).
- Una solicitud tiene un único viaje. Antes, tras cancelar, M5 podía crear uno nuevo con otra
  asignación; ahora tiene que usar un `requestId` nuevo al re-despachar. Hay que confirmarlo con M5
  (quedó como pregunta en `docs/acuerdos-con-otros-grupos.md`).
- Base de datos: la migración `004_idempotencia_por_solicitud.sql` borra `asignacion_id` y el índice
  parcial de viaje activo, y hace único `solicitud_id`. Se detiene a propósito si ya hay solicitudes
  con más de un viaje, porque la restricción no se podría crear.
- Código: el repositorio busca `buscarPorSolicitud`, y `Viaje.coincideCon` decide entre `200` y `409`
  comparando los datos de creación (también si dos pedidos llegan a la vez y gana el primero).

**Diferencias que siguen con el Grupo 12:**
- Los errores llevan además los campos de RFC 9457 (`type`, `title`, `instance`) que ellos no tienen.
- Una sola cancelación (`CANCELLED` con `cancelledBy`) en vez de dos estados y dos eventos.
- La duración la calcula M6 (en segundos, y la expone también en minutos); ellos la reciben del
  conductor.
- Se mantienen `ETag`, `Idempotency-Key` y los límites de pedidos, que ellos no definen.

**Cómo se comprobó:**
- `npm run typecheck` sin errores.
- `npm test`: 56 tests unitarios y 55 de integración en verde (los ajustes de compatibilidad y de
  idempotencia sumaron 4 tests respecto de los 54 y 53 que había antes del cambio).
- `npm run contratos:validar`: ambos contratos válidos.
- No se pudieron probar las migraciones 003 y 004 ni los 16 tests que necesitan PostgreSQL, Redis y RabbitMQ
  (`npm run test:infra`): faltó correrlos con `npm run docker:levantar`.

---

## Paso 18 – Integrar la validación del QR con los dos M8 (Grupos 7 y 10)

Trabajado en la rama `integracion-m8-qr` para no interferir con `main`.

**Qué se hizo:** se revisaron los repositorios de los dos grupos de M8 y se comparó su contrato
con el nuestro (detalle y mensajes en `acuerdos-con-otros-grupos.md`, sección M8). Ninguno usaba
el endpoint que habíamos propuesto, y cada uno define el suyo con nombres y códigos distintos.
Como la app final tiene que funcionar con los dos, M6 se adaptó a ambos:

- `validador-codigo.m8.ts` consulta en paralelo a los M8 configurados en `M8_PROVEEDORES`. Cada
  QR existe en un solo M8, así que a lo sumo uno lo reconoce y lo consume.
- Se manda a cada uno su formato (`viajeId` para G7, `tripId` para G10), con JWT de servicio,
  `Idempotency-Key` estable (un reintento recibe la respuesta original) y `X-Request-Id`.
- Variables nuevas: `M8_PROVEEDORES`, `M8_G7_URL`, `M8_G7_RUTA_QR`, `M8_G7_TOKEN` y las
  equivalentes de G10. Reemplazan a `M8_URL`.
- Tests unitarios nuevos en `validador-codigo.m8.spec.ts`.

**Problemas encontrados en el cliente anterior:**
1. Con el contrato del G7 (`200` sin campo `valido`) nunca se habría podido iniciar un viaje.
2. No se mandaba `Authorization`: los dos M8 lo exigen en su contrato.
3. Un `401`/`403` se tomaba como "QR inválido" y se le echaba la culpa al conductor. Ahora es 503
   con un log de error.
4. El código actual del G7 no verifica que el QR sea del viaje. M6 ahora compara el id del viaje
   de la respuesta y rechaza si no coincide (se les avisó para que lo corrijan del lado de ellos).

## Paso 19 – Prueba real de M6 con los dos M8

**Qué se hizo:** se armó `demo/integracion-m8/`, un laboratorio con Docker que levanta M6 y los
M8 de los grupos 7 y 10 desde sus repos, y un script (`node demo.mjs`) que recorre el inicio de
viaje con un QR real y muestra cada pedido y respuesta.

**Resultado:** M6, 5 de 5 verificaciones correctas: inicio con QR del G7 y del G10, rechazo de un
código falso, de un QR reusado y de un QR de otro viaje.

**Problemas encontrados en los otros grupos** (detalle y mensajes en `acuerdos-con-otros-grupos.md`):
1. G7: generar el QR responde siempre `500` (atributo de validación mal ubicado en un `record`).
   Para probar igual su validación, la demo guarda el QR en su Redis con el mismo formato que usa
   su código.
2. G7: el QR dura minutos en lugar de segundos.
3. G7: su validación aceptó un QR de otro viaje. El control propio de M6 lo frenó, como se
   esperaba.
4. G10: su imagen Docker no arranca tal como está (OpenSSL, permisos y migraciones de Prisma). El
   laboratorio lo corrige al iniciar.

**Problemas propios al armar el laboratorio:** los tres sistemas usan los mismos puertos (5432,
5672, 6379), así que el laboratorio expone sólo las APIs. La imagen `rabbitmq:3-management-alpine`
que usa el G10 no arrancó en Docker Desktop (error al leer la cookie de Erlang); con la
`3.13-management-alpine` funciona.

## Paso 20 – Contrato coordinado de los dos M8 y paso a `main`

**Qué se encontró (11/11):** el Grupo 10 adoptó en su rama `develop` el mismo contrato que el
Grupo 7: su `openapi.yml` es idéntico al del G7. Ya implementa `POST /api/v1/qr/validaciones` con
`{ token, viajeId }` y arregló su Dockerfile. El G7 no tuvo cambios.

**Qué se hizo:** el validador de M6 manda a los dos M8 la misma ruta y el mismo cuerpo. Se quitó
el formato propio del G10 (`/documents/qr/verify` con `tripId`). La demo genera el QR del G10 por la
ruta del contrato, y el laboratorio usa el repo del G10 en `develop`.

**Cómo se probó:** tests del validador (18) y demo con los dos M8, M6 5 de 5.

**Observaciones para el G10** (en los acuerdos): exige el rol `SERVICIO` y rechaza `SYSTEM` con
`403`, y no verifica la firma del JWT.
## Paso 21 – Adoptar los cambios del Grupo 12 al contrato compartido (AUTO/MOTO y alias de roles)

Trabajado en la rama `contrato-g12-auto-moto`, creada a partir de `integracion-m8-qr` porque esa
rama tiene el arreglo del CI.

**Qué cambió el Grupo 12** (revisado en su repo, rama `m6/base-de-datos`, 9/11):
1. `vehicleType` pasa de `CAR`/`MOTORCYCLE` a `AUTO`/`MOTO`, para coincidir con M2, M3, M4, M8 y M9.
2. El token puede traer el rol en `role` o en la lista `roles`, con los nombres canónicos o sus
   alias en castellano (`CLIENTE`, `CONDUCTOR`, `OPERADOR`, `SERVICIO` / `SERVICE`), y el id en
   `sub` o en `identidad_id`.

Los estados del viaje **no** cambiaron en ninguna de sus ramas.

**Qué se hizo en M6:**
- `contratos/openapi.yaml` quedó idéntico al del Grupo 12. El AsyncAPI y los ejemplos pasaron a
  `AUTO`/`MOTO`.
- Migración `005_tipo_vehiculo_auto_moto.sql`: renombra los valores guardados sin perder datos.
  Igual que la 003, no corre si quedan eventos sin publicar.
- `autenticacion.guard.ts` acepta los alias y la lista `roles`, con el mismo criterio que el
  Grupo 12: primero `role` y, si no sirve, el primer rol válido de `roles`.
- Tests: 8 nuevos de roles en `seguridad.e2e-spec.ts`; los demás pasan a usar `AUTO`/`MOTO`.
- Docs: acuerdos (M5, M1 y la guía de unificación) actualizados. A M5 le simplifica: el Grupo 13
  ya usaba `AUTO`/`MOTO` y el Grupo 4 ya no tiene que convertirlos.

**Cómo se probó:** tipos OK; 74 tests unitarios; 79 de integración en memoria y 79 contra
PostgreSQL, RabbitMQ y Redis reales. La migración convirtió los 5 viajes `MOTORCYCLE` que había
en la base de tests a `MOTO`. La demo con los dos M8 sigue dando 5 de 5 para M6. Los contratos
validan (redocly y AsyncAPI).

**Problema al probar:** en el laboratorio, `docker compose up --wait` daba por caído al M8 del G10
porque su healthcheck espera sólo 10 s y el arranque (OpenSSL + Prisma) tarda más. Se le dio más
margen en `demo/integracion-m8/docker-compose.yml`.

## Paso 22 – Conectar M6 con M7: tarifa final, pago y cargo de cancelación (Grupos 6 y 11)

Trabajado en la rama `integracion-m7-tarifa-final`.

**Qué se encontró:** los dos grupos de M7 publicaron un contrato común en el repo de la cátedra
(`contratos/m7_tarifas/openapi.yml`; el Grupo 6 lo usa como submódulo). Según ese contrato, M7 no
escucha nuestros eventos para cobrar: M6 tiene que llamarlo por REST al completar el viaje
(tarifa final y pago) y al cancelar con cargo. Del Grupo 6 ya funcionan las rutas de tarifas; las
de pagos y cargos todavía no. El código del Grupo 11 usa otras rutas.

**Qué se hizo (lo mínimo para quedar conectados):**
- Puerto `RegistradorCobro` con dos implementaciones, elegidas con `REGISTRO_TARIFA`: `ninguno`
  (por defecto, no hace nada) y `m7` (`registrador-cobro.m7.ts`).
- **Al completar el viaje**, después de guardarlo:
  1. `POST /api/v1/tarifas/viajes/{viaje_id}/tarifa-final` con `tipo_vehiculo` en minúsculas,
     `distancia_real_km` y `duracion_real_min` (los segundos pasados a minutos; nunca 0, porque M7
     exige más de 0). Si responde `409` (ya estaba), se lee el total con `GET`.
  2. `POST /api/v1/pagos` por `desglose.total`, con `Idempotency-Key: m6-pago-<viaje_id>`.
- **Al cancelar**, si corresponde cargo según la regla R6-05 (`dominio/cargo-cancelacion.ts`): el
  cliente cancela con el conductor ya en el lugar, o el conductor cancela con `CLIENT_NO_SHOW`. Se
  llama a `POST /api/v1/cargos-cancelacion` con `Idempotency-Key: m6-cargo-<viaje_id>`.
- **No se manda `metodo`** (medio de pago): ningún contrato se lo pasa a M6. Le proponemos al
  Grupo 6 que lo resuelva M7 con el medio que eligió el cliente (RF-7.2). Esta decisión, la regla
  del cargo y el orden tarifa → pago están en `docs/para-grupo-6-integracion-m7.md` para que las
  confirmen.
- Si M7 falla o no responde en `M7_TIMEOUT_MS`, el viaje igual queda completado o cancelado y el
  error va al log. `200` y `409` no se tratan como error.
- Se configura un solo M7 (`M7_URL`): a diferencia del QR de M8, llamar a los dos duplicaría el cobro.

**Qué no se tocó:** la API de M6 (`contratos/openapi.yaml`, igual al del Grupo 12), los eventos
(AsyncAPI), la validación del QR con M8 ni la base de datos. Con el valor por defecto todo
funciona como antes.

**Limitaciones de hacerlo simple** (sin reintentos ni cola):
- Si M7 falla, esa tarifa, pago o cargo no se vuelve a mandar solo: hay que registrarlo a mano en
  M7 (repetir la acción en M6 no vuelve a llamar).
- `complete` puede tardar hasta tres veces `M7_TIMEOUT_MS` (2 s por defecto) más si M7 no
  responde; `cancel`, hasta una vez.
- Hasta que M7 acepte el pago y el cargo sin `metodo`, esas dos llamadas van a fallar y dejar un
  error en el log por cada viaje.

**Cómo se probó:**
- `npm run typecheck` sin errores. `npm test`: 91 unitarios y 67 de integración en memoria, en
  verde. Nuevos: `registrador-cobro.m7.spec.ts` (cuerpos, orden tarifa → pago, `409`, fallos),
  `cargo-cancelacion.spec.ts` (la regla) y `test/cobro-m7.e2e-spec.ts` (cuándo avisa el servicio).
- Prueba real contra el M7 del Grupo 6 (corrido con Python, SQLite y `AUTH_DISABLED=true`): se
  crearon reglas para auto y moto y se recorrió un viaje en M6 hasta `complete`. M7 respondió
  `201` a la tarifa final con la regla de moto: base 500 + 4,2 km × 300 + 0,01 min × 50 = 1760,5
  (el viaje de prueba duró menos de un segundo). M6 mandó el pago por 1760,5 y M7 respondió `404`,
  porque todavía no tiene esa ruta; el viaje quedó completado igual.
- Con M7 apagado, `complete` respondió `200` igual y quedó el error en el log.
- El pago y el cargo sólo se probaron con respuestas simuladas.

## Paso 23 – Telemetría con OpenTelemetry (trazas, métricas y logs)

Trabajado en la rama `telemetria` y unido a `main` con el PR #3 (18/11). Lo hizo el estudiante de
5.º año que arma el dashboard de telemetría (opsboard), que necesita leer los datos de M6. El grupo
revisó el código y lo aceptó.

**Qué se hizo:**
- **Arranque de OpenTelemetry** en `src/telemetria/instrumentacion.ts`, importado en la primera
  línea de `main.ts` (tiene que cargarse antes que `http`, `pg`, etc. para poder engancharlos).
- **Apagado por defecto:** sólo se activa si está `OTEL_EXPORTER_OTLP_ENDPOINT`. Sin esa variable
  (tests, desarrollo) todo funciona igual que antes. La configuración sale de las variables
  estándar `OTEL_*` (RNF-06), documentadas en `.env.example`.
- **Trazas automáticas** de pedidos HTTP, Express, NestJS, PostgreSQL, Redis, RabbitMQ y las
  llamadas por `fetch` (la validación del QR con M8). Para no llenar de ruido se ignoran los
  `/health`, los middlewares de Express y las consultas del relevador de eventos que no nacen de un
  pedido.
- **Spans propios** para cada operación del ciclo de vida (`trip.create`, `trip.start`, etc.) y
  uno aparte para la validación del QR (`m8.validarCodigo`).
- **Tres métricas propias** (`src/telemetria/metricas.ts`, prefijo `m6_` según la convención de
  opsboard):
  1. `m6_trip_transitions`: transiciones, por estado de origen, de destino y rol del actor.
  2. `m6_trip_cancellations`: cancelaciones, por rol y motivo.
  3. `m6_transition_duration`: duración de cada operación, en segundos, con el resultado.

  Las etiquetas son siempre categorías cerradas, nunca un id de viaje o de usuario, para no crear
  una serie nueva en Prometheus por cada valor.
- **Métricas técnicas:** CPU y memoria del proceso, event loop, GC y heap.
- **Logs:** cada línea JSON lleva `trace_id` y `span_id` si hay una traza activa (en Grafana se
  salta del log a la traza) y también se manda por OTLP hacia Loki. Se mantiene RNF-19: no se
  envían tokens, cuerpos de pedidos ni coordenadas.

**Cómo usarlo:** levantar el stack de `opsboard-tpi-devops/observabilidad` (`docker compose up -d`)
y en el `.env` de M6 poner `OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318`,
`OTEL_SERVICE_NAME=m6-grupo5` y `OTEL_RESOURCE_ATTRIBUTES=grupo=5`.

**Cómo se probó:** CI del PR en verde (tipos, tests, contratos e imagen Docker). Ya en `main`,
local: `npm run typecheck` sin errores; `npm test` con 74 unitarios y 63 de integración en memoria
en verde (los 16 contra PostgreSQL, Redis y RabbitMQ reales quedan para `npm run test:infra`). No se
probó todavía el envío real a un stack de observabilidad.

**Observaciones de la revisión** (no bloqueaban el PR):
- No hay tests propios para las métricas.
- Las etiquetas de la métrica de duración mezclan idiomas (`action` y `resultado`).
- Si además se recolectan los logs de la salida de Docker, en Loki podrían aparecer duplicados.

## Paso 24 – Unir M7 con la telemetría y pasar todo a `main`

La rama de M7 (paso 22) se había creado antes de la telemetría (paso 23) y las dos cambiaban
`viajes.service.ts` y `.env.example`. Se unió `main` en `integracion-m7-tarifa-final` y se
resolvieron los conflictos:
- `.env.example`: quedan las variables de M7 y las de OpenTelemetry.
- `viajes.service.ts`: `finalizar` y `cancelar` se miden con la telemetría (`AccionViaje.COMPLETE` y
  `CANCEL`) y además avisan a M7. Las llamadas a M7 quedan en su propio span
  (`m7.viajeCompletado`, `m7.cargoCancelacion`), así en Jaeger se ve cuánto tarda M7.

**Cómo se probó:** `npm run typecheck` sin errores; `npm test` con 91 unitarios y 67 de integración
en memoria, en verde. Se unió a `main` con el PR #4 (18/11).

## Paso 25 – Eventos con el contrato del Grupo 12 y tokens del Keycloak compartido

Trabajado en la rama `contrato-g12-eventos-keycloak` (1/12).

**Qué se encontró:**
- El Grupo 12 implementó RabbitMQ (27-28/11) y nos avisó que nuestros eventos no coincidían con
  el contrato. Tenían razón: el `openapi.yaml` compartido, que copiamos el 11/11, ya decía exchange
  `m6.events`, routing keys `trip.*` y otra forma de mensaje, pero nuestro código y el AsyncAPI
  seguían con lo que habíamos propuesto en octubre (`movilidad.eventos`, `trips.trip.*`, sobre con
  `producer` y `tripId` dentro del `payload`). Un consumidor enlazado a `trip.completed` en
  `m6.events` recibía los eventos del G12 y nunca los nuestros.
- M1 ya es un Keycloak compartido entre todos los grupos (repo `lucasbarbagallo/2026-TPI-M1`, imagen
  `ghcr.io/lucasbarbagallo/2026-tpi-m1/keycloak`). Su realm ya tiene lo de M6: el cliente
  `grupo-05` con rol `SERVICIO`, los usuarios `cliente1`, `conductor1` y `operador1`, y el cliente
  `m6-desarrollo`. Pero M6 sólo aceptaba tokens HS256 con nuestro secreto: cualquier token real de
  Keycloak (RS256) daba `401`.

**Qué se hizo:**
- **Eventos** (`aplicacion/eventos.ts`, `publicador-eventos.rabbitmq.ts`): exchange `m6.events`
  (configurable con `RABBITMQ_EXCHANGE`); routing keys `trip.created`, `trip.arrived`,
  `trip.started`, `trip.completed` y `trip.cancelled`; sobre `EventEnvelope` con `tripId` en el
  sobre; payloads del contrato (`TripStatusPayload` para arribo e inicio, `closure` anidado y
  `durationMinutes` en `TripCompleted`, `secondsSinceCreation` en `TripCancelled`). Por privacidad
  (RNF-19) seguimos sin mandar las coordenadas de `TripCreated` ni el `detail` de `TripCancelled`,
  que el contrato marca como opcionales. AsyncAPI, catálogo, ADR-003, README y mensajes a otros
  grupos actualizados.
- **Tokens de Keycloak** (`comun/autenticacion.guard.ts`, `comun/claves-jwks.ts`): nuevo modo
  `AUTENTICACION=keycloak`. Verifica RS256 con las claves públicas del JWKS de M1 y exige el emisor
  (`JWT_EMISOR`). Sólo acepta RS256, para evitar que alguien firme un HS256 con la clave pública.
  - Las claves se guardan en memoria 10 minutos. Si llega un `kid` desconocido se vuelven a bajar,
    pero como mucho una vez cada 10 s, para que un token inventado no fuerce descargas.
  - Si Keycloak no responde y ya hay claves guardadas, se siguen usando (RNF-13). Si no hay con qué
    verificar, se responde `503 DEPENDENCY_UNAVAILABLE`, no `401`, igual que el G12.
  - Roles como el G12: de `role`, `roles` o `realm_access.roles`; los de persona tienen prioridad;
    `SERVICIO` y los roles de módulo (`solicitud-be`, `clientes-be`, ...) valen `SYSTEM`. En los
    tokens de servicio el id es `azp` (por ejemplo `grupo-04`), no el `sub` interno de Keycloak.
  - El modo `secreto` (HS256) queda como estaba, para los tests y el desarrollo sin Keycloak.
- `docker-compose.yml` pasa las variables nuevas y define `host.docker.internal`, para que M6 en
  Docker llegue a un Keycloak que corre en la máquina.

**Cómo se probó:** `npm run typecheck` sin errores; `npm test` con 116 unitarios y 67 de integración
en memoria, en verde; contratos válidos. Nuevos: `eventos.spec.ts` (la forma de cada evento) y
`autenticacion.guard.spec.ts`, que genera un par de claves RSA como Keycloak, publica un JWKS falso
y firma tokens reales (usuario, servicio, otro emisor, vencido, otra clave, HS256, Keycloak caído,
rotación de claves).

**Prueba con todo real** (Docker: imagen `ghcr.io/lucasbarbagallo/2026-tpi-m1/keycloak`, PostgreSQL,
Redis y RabbitMQ; M6 con `AUTENTICACION=keycloak`):
- `npm run test:infra`: 83 de 83 en verde.
- Viaje de punta a punta con tokens pedidos a Keycloak: M5 (`grupo-04`, client credentials) crea
  el viaje → `201`; `cliente1` intenta el arribo → `403`; `conductor1` arribo, inicio con QR y
  finalización → `200`; `cliente1` consulta y `operador1` ve el historial → `200`; sin token o con
  la firma alterada → `401`. Una cola enlazada a `trip.#` en `m6.events` recibió `trip.created`,
  `trip.arrived`, `trip.started` y `trip.completed`, en orden y con el formato del contrato.
- **Lo que encontró la prueba real** (los tests con un JWKS simulado no lo veían): todos los tokens
  de Keycloak daban `401`. `@nestjs/jwt` usa primero el `secret` del módulo (`JWT_SECRETO`, que el
  `.env` de ejemplo trae) e ignoraba la clave pública. Se pasa la clave en `secret` y hay un test de
  regresión con el secreto configurado. También se fijó `AUTENTICACION=secreto` en el entorno de los
  tests, que se rompían si el `.env` local estaba en modo keycloak.

## Problemas que aparecieron al probar y cómo se resolvieron

| Síntoma | Causa | Solución |
|---|---|---|
| `{"message":"Cannot GET /","statusCode":404}` al abrir el Codespace | Se abrió la raíz `/`, que todavía no tenía nada | Abrir `/salud`. Después la raíz pasó a redirigir a `/docs`. |
| `npm error ENOENT ... /workspaces/grupo-5-dds/package.json` | Cada terminal nueva arranca en la raíz del repo, y el proyecto está en `m6-viajes/` | Hacer siempre `cd m6-viajes` primero. |
| La respuesta mostraba `FINALIZADO` y fechas redondas apenas creado el viaje | Se estaba mirando el **ejemplo** de la sección *Responses* de Swagger, no la respuesta real | Mirar debajo de **Server response**, justo después de *Execute*. |
| **401** `NO_AUTENTICADO` | No se había tocado **Authorize** (el Curl no tenía `Authorization`) | Authorize con el token, sin la palabra `Bearer`. |
| **403** `PROHIBIDO` al crear el viaje | Se usó el token de CLIENTE y después el de CONDUCTOR; crear viajes sólo lo puede hacer SERVICIO | Logout y Authorize con el token de **SERVICIO**. |
| **200** en lugar de 201 al crear | El viaje ya se había creado en un Execute anterior con el mismo `asignacionId` | Es el comportamiento esperado (idempotencia). Para otro viaje, cambiar `solicitudId` y `asignacionId`. |
| Las consultas SQL "no hacían nada" | Se escribieron en la terminal donde corría el servidor | Abrir otra terminal con **+** y correr `npm run db:consola` ahí. |
| Un cuerpo de 200 KB respondía `500 ERROR_INTERNO` | El error del lector de JSON (`entity.too.large`) no era una `HttpException` y el filtro no lo reconocía | Límite explícito de 16 KB y el filtro responde `413 CUERPO_DEMASIADO_GRANDE` |
| El servicio se caía entero al apagar PostgreSQL | El pool de `pg` emitía un evento `error` sin manejador | `pool.on('error', ...)` en `conexion.ts`; ahora se recupera solo |
| Los primeros pedidos con `Idempotency-Key` fallaban con "Stream isn't writeable" | El cliente de Redis rechazaba comandos antes de terminar de conectarse | Esperar la conexión hasta 1 s antes de cada comando |
| RabbitMQ rechazaba al usuario `guest` desde el contenedor del servicio | `guest` sólo puede conectarse desde la misma máquina | En docker compose se crea el usuario `m6` / `m6` |
| `docker stop` tardaba 10 s y mataba el proceso | Node no cerraba la app al recibir SIGTERM | `app.enableShutdownHooks()` en `main.ts` |
| GitHub rechazó un push ("Push cannot contain secrets") | Falso positivo: tomó un UUID de ejemplo escrito después de la palabra "token" como si fuera un token de npm | Se reemplazó el ejemplo por `<conductorId>`. |
| Con `AUTENTICACION=keycloak`, todo token real de Keycloak daba `401` | `@nestjs/jwt` prioriza el `secret` del módulo (`JWT_SECRETO`) sobre la `publicKey` que se le pasa al verificar | La clave pública se pasa en `secret`; test de regresión con el secreto configurado (paso 25). |
| Con el `.env` en modo keycloak, 52 tests de integración daban `401` | Los tests leen el `.env` local y firman sus tokens con el secreto | `test/entorno.ts` fija `AUTENTICACION=secreto` y vacía `JWT_EMISOR`. |

---

## Cómo está organizado el repositorio hoy

```
grupo-5-dds/
├── .github/workflows/m6-viajes.yml   # CI: tests, contratos e imagen en cada push
├── .vscode/                          # F5 levanta el servicio y abre la interfaz del cliente
├── README.md                         # cómo levantar y probar todo
├── contratos/
│   ├── openapi.yaml                   # API de M6
│   └── eventos/m6-viajes.asyncapi.yaml
├── docs/
│   ├── bitacora-del-trabajo.md       # este documento
│   ├── acuerdos-con-otros-grupos.md  # propuestas y mensajes para cada grupo
│   ├── catalogo-eventos.md
│   ├── m6/maquina-de-estados.md
│   └── decisiones/                   # ADR-001 stack, 002 persistencia, 003 eventos, 004 idempotencia, 005 seguridad
└── m6-viajes/                        # servicio NestJS
    ├── src/                          # código (dominio, aplicación, infraestructura, http, común)
    ├── test/                         # tests de integración
    ├── interfaz-cliente/             # interfaz del cliente que se sirve en /cliente
    ├── migraciones/                  # esquema de la base
    ├── Dockerfile                    # imagen del servicio
    ├── docker-compose.yml            # PostgreSQL + RabbitMQ + Redis + servicio
    └── .env.example                  # plantilla de configuración
```

## Estado frente al TP1

| Requisito | Estado | Dónde |
|---|---|---|
| RNF-01 Stack justificado | Cumplido | ADR-001 |
| RNF-02 Módulo con límites claros | Cumplido | `m6-viajes/` |
| RNF-03 Contratos OpenAPI y eventos | Cumplido | `contratos/` |
| RNF-04 Imagen de contenedor del servicio | Cumplido | `m6-viajes/Dockerfile`, imagen `grupo5/m6-viajes:0.1.0` |
| RNF-05 Persistencia propia | Cumplido | PostgreSQL, ADR-002 |
| RNF-06 Configuración externa | Cumplido | `.env` / `.env.example` |
| RNF-07 Tests unitarios y de integración | Cumplido | `npm test`, `npm run test:infra` |
| RNF-08 Concurrencia | Cumplido | Versión + `UPDATE` condicional |
| RNF-09 Idempotencia (TP2) | Cumplido en M6 | `Idempotency-Key` en Redis, creación por `assignmentId`, eventos con `eventId` |
| RNF-10 Mensajería (TP2) | Cumplido | RabbitMQ + outbox, ADR-003 |
| RNF-11 Caché y vencimiento (TP2) | Cumplido | Redis para `Idempotency-Key`, ADR-004 |
| RNF-14 Salud y diagnóstico (TP2) | Cumplido | `/health`, `/health/details`, logs JSON con `correlationId`/`tripId`; trazas, métricas y logs por OpenTelemetry (paso 23) |
| RNF-17 Automatización (TP2) | Cumplido | `.github/workflows/m6-viajes.yml`, corridas en verde en GitHub |
| RNF-12 Seguridad (TP2-TP3) | Cumplido (falta el token real de M1) | JWT con `exp`, roles, límite de pedidos, helmet, cuerpos acotados, `npm audit` en CI, ADR-005 |
| RNF-13 Resiliencia (TP2) | Cumplido | Timeouts con M8, RabbitMQ y Redis; eventos que esperan si el broker se cae; sin Redis se sigue operando; sobrevive a la caída de PostgreSQL |
| RNF-20 Documentación | Cumplido | README, docs/, ADRs |
| RF-6.1 a RF-6.8 | Cumplido | Dominio + API |
| RNF-15 Usabilidad (TP3) | Avanzado | Interfaz del cliente en `/cliente` con estados de espera, cancelación, error y recuperación (pasos 29 a 31) |

## Paso 26 – Token de servicio que se renueva solo (para integrarse con M8 y M7)

**Por qué:** para la presentación hay que integrarse con al menos otro módulo. Para validar el QR,
M6 llama a M8 con un token de servicio, pero ese token era un texto fijo copiado en el `.env`
(`M8_G10_TOKEN`). Los tokens del Keycloak compartido vencen a los 5 minutos: a mitad de la demo, M8
lo rechazaría y el inicio del viaje daría `503`.

**Qué se hizo:**
- `src/comun/token-servicio.ts`: `TokenServicioKeycloak` pide el token con *client credentials*
  (`client_id=grupo-05`), lo guarda y pide otro cuando faltan menos de 30 segundos para que venza.
  Si llegan varias llamadas juntas, hace un solo pedido. Con `invalidar()` se descarta.
- El validador del QR (M8) y el registrador del cobro (M7) aceptan ese token o, como antes, un texto
  fijo. Si el otro módulo responde `401`, el token se descarta y la próxima llamada pide uno nuevo.
  Si Keycloak no da el token: el inicio responde `503` y no se llama a M8; el cobro a M7 queda en el
  log y el viaje sigue.
- Variables nuevas: `M1_CLIENTE_ID`, `M1_CLIENTE_SECRETO` (sólo en el `.env`, nunca en git),
  `M1_TOKEN_URL` y `M1_TOKEN_TIMEOUT_MS`. Tienen prioridad sobre `M8_*_TOKEN` y `M7_TOKEN`.
- 11 tests nuevos (128 unitarios en total).

**Prueba real (2/12):** M6 con `VALIDADOR_QR=m8` contra un M8 de prueba que **verifica la firma**
del token con el JWKS del Keycloak, su vencimiento y el rol `SERVICIO`. El token de `grupo-05` trae
los roles `SERVICIO` y `viajes-be` (lo que exige el M8 del Grupo 10). Se hicieron dos viajes
separados por 5 minutos y medio: el QR real de M8 inició los dos viajes, y el segundo usó un token
nuevo, pedido solo después de que venciera el primero.

**Lo que surgió al coordinar con M8:** M8 escuchaba en el exchange `movilidad.eventos` (lo que
propusimos en octubre), pero publicamos en `m6.events` (contrato con el Grupo 12). Se les pidió que
se enlacen a `m6.events` con `trip.#`, y se les aclaró que `TripCancelled` no trae `detail`. El plan
para la presentación está en `docs/plan-integracion.md`.

## Paso 27 – Contrato 4.1.0 del Grupo 12 (pedido para M3)

**Por qué:** el Grupo 12 subió el contrato compartido a la versión 4.1.0 y lo necesitaban
alineado para M3. Nuestro `contratos/openapi.yaml` seguía en 1.0.0. Los eventos no cambiaron.

**Qué cambió y qué se hizo en M6:**
- **Se copió su `openapi.yaml`** (4.1.0) a `contratos/`. Swagger lo toma de ahí, con `/api/v1`
  como servidor por defecto.
- **Prefijo `/api/v1`** con alias sin prefijo (`src/comun/rutas.ts`): las dos formas llegan al
  mismo endpoint. El `Location` de `POST /trips` conserva la forma con la que llegó el pedido.
- **Permisos por módulo** (iguales a los del Grupo 12): el guard guarda los roles `*-be` del token
  (`modulosDelToken`). Sólo `solicitud-be` (M5) crea viajes; como servicio, sólo `clientes-be` (M2,
  con `clientId`) y `ubicacion-be` (M4, con `driverId`) listan, y sólo `clientes-be` consulta un
  viaje por id. Lo demás, `403`. Con Keycloak un servicio sin rol de módulo no tiene permisos (se
  rechaza por defecto); los tokens HS256 de desarrollo sin rol de módulo no se controlan, igual que
  el modo demo del Grupo 12.
- **`distanceKm` opcional al finalizar** (`dominio/distancia.ts`): si no viene, se estima la línea
  recta (Haversine) desde el origen hasta el punto final (o el destino) × 1,3, redondeada a un
  decimal y con mínimo 0,1 km. Misma fórmula que el Grupo 12. `finalLatitude` y `finalLongitude`
  van juntas o ninguna (`400`).
- Tests: 133 unitarios y 91 de integración (con PostgreSQL, Redis y RabbitMQ), todos en verde.

**Prueba real (2/12)** con tokens del Keycloak compartido: la demo completa dio todo lo esperado.
Además, `grupo-04` (M5, `solicitud-be`) crea por `/api/v1/trips` (`201`, `Location` con
`/api/v1`); `grupo-02` (M3, `conductores-be`) recibe `403` al crear y al listar; `grupo-05` recibe
`403` al consultar un viaje; finalizar sin `distanceKm` estimó 20,2 km entre Resistencia y
Corrientes.

**Para avisar a M3:** con la 4.1.0, `conductores-be` sólo recibe los eventos (por ejemplo
`TripCompleted` para liberar al conductor). Si necesita consultar viajes por REST, hay que agregarlo
al contrato con el Grupo 12.

## Paso 28 – Laboratorio de integración real con M7 (Grupo 6) y M8 (Grupo 10)

**Por qué:** la consigna pide integrarse con otros módulos, y para el jueves todavía no hay
infraestructura compartida confirmada. Los repos de M7 (Grupo 6) y M8 (Grupo 10, rama `develop`)
ya escuchan nuestros eventos en `m6.events`, validan tokens de Keycloak, y M7 ya tiene las rutas de
pago y cargo de cancelación.

**Qué se hizo** (`demo/integracion-m7-m8/`):
- `docker-compose.yml`: construye M7 (API y consumidor de eventos) y M8 desde sus repos, cada uno
  con su base de datos, conectados a **nuestro RabbitMQ** y al **Keycloak de M1** (`m1-keycloak`).
- `arrancar-m6.mjs`: arranca M6 con `VALIDADOR_QR=m8`, `REGISTRO_TARIFA=m7` y su token de
  `grupo-05` (paso 26). La clave del cliente se lee del realm público de M1 y no se guarda.
- `demo.mjs`: recorre un viaje entero y una cancelación con cargo, y verifica cada efecto en los
  otros módulos (tarifa, pago, cargo, colas de RabbitMQ y emails de M8).

**Resultado (3/12):** *Integración completa: todo dio lo esperado.* M8 generó el QR del viaje y M6
lo validó contra M8 (un QR inventado dio `422`). Al finalizar, M7 calculó la tarifa final (2361) y
registró el pago; al cancelar después del arribo, registró el cargo (500). M7 y M8 consumieron
todos los eventos `trip.*`, y M8 mandó los emails de arribo, inicio, fin y cancelación.

**Lo que surgió:**
- M8 no consulta los datos de contacto a otros módulos: los aprende de los eventos que los traen
  (M5 con `VIAJE_ASIGNADO`). Nuestros eventos sólo llevan ids (RNF-19). En el laboratorio, la demo
  manda ese aviso de M5.
- El consumidor de M7 rechaza un `TripCompleted` con duración 0 (nuestro contrato admite 0). Sólo
  pasa con viajes de menos de un segundo en pruebas automáticas, y no afecta al cobro, que M6 hace
  por REST.

## Próximos pasos

1. **Mandar los mensajes** de `docs/acuerdos-con-otros-grupos.md`, empezando por M5, M8 (ya hay uno para cada grupo), la
   cátedra y el Grupo 12. Ir completando la tabla de seguimiento y ajustar contratos y código
   según lo que se acuerde.
2. **TP2 – lo que queda:**
   - **Seguridad con M1:** ~~validar los tokens reales de M1~~ hecho en el paso 25
     (`AUTENTICACION=keycloak`). Falta probarlo contra el Keycloak compartido real.
   - ~~**Contrato 4.0.0 del Grupo 12**~~ hecho en el paso 27 (4.1.0). Lo que decía: prefijo `/api/v1` (con alias sin prefijo), `503` declarado en
     todas las operaciones y permisos por módulo: `POST /trips` sólo con `solicitud-be` (M5),
     `GET /trips` como servicio sólo `clientes-be` (M2) y `ubicacion-be` (M4), y `GET /trips/{id}`
     como servicio sólo `clientes-be`. Después, copiar su `openapi.yaml`.
   - **Integración distribuida (RNF-07):** probar M6 junto con los módulos de los otros grupos.
3. **M7 (Grupos 6 y 11)**, después del paso 22:
   - **Enviar `docs/para-grupo-6-integracion-m7.md`** al Grupo 6 (y al Grupo 11, que comparte el
     contrato) y esperar que confirmen las decisiones A (M6 no manda `metodo`), B (regla del cargo,
     R6-05) y C (tarifa final → pago).
   - **Según lo que respondan:** si rechazan A, agregar `metodo` al pago y al cargo y definir de
     dónde sale; si cambian B, ajustar `dominio/cargo-cancelacion.ts` y sus tests.
   - **Cuando el Grupo 6 tenga `/api/v1/pagos` y `/api/v1/cargos-cancelacion`:** repetir la prueba
     real (hasta ahora el pago y el cargo sólo se probaron con respuestas simuladas).
   - **Correr lo que faltó probar del paso 22:** `npm run test:infra` (16 tests con PostgreSQL,
     Redis y RabbitMQ) y M6 en Docker con `REGISTRO_TARIFA=m7`
     (`M7_URL=http://host.docker.internal:8000`).
4. ~~**Token de servicio que se renueve solo**~~ hecho en el paso 26 (`M1_CLIENTE_ID`). Lo que sigue era el plan original:
   - **Problema:** hoy M6 manda a M7 y a M8 un token fijo, copiado a mano en el `.env`
     (`M7_TOKEN`, `M8_G7_TOKEN`, `M8_G10_TOKEN`). Los tokens de Keycloak vencen (5 minutos por
     defecto, y el realm `ds-2026-realm` no cambia ese valor). Cuando M7 y M8 validen tokens, un
     token fijo deja de servir a los pocos minutos y las llamadas reciben `401`.
   - **Qué hacer:** que M6 le pida su propio token a Keycloak con *client credentials*
     (`POST /realms/ds-2026-realm/protocol/openid-connect/token` con `grant_type=client_credentials`,
     `client_id=grupo-05` y la clave del cliente), lo guarde y pida otro antes de que venza.
     Reemplaza a las variables `*_TOKEN` por la URL de Keycloak y la clave del cliente.
   - **Cuándo:** cuando M7 (o M8) empiece a validar tokens y el realm tenga los scopes
     `tarifas:*` y `pagos:*` para `grupo-05`. Antes no se puede probar.
   - **Cuidado:** la clave del cliente `grupo-05` está en el archivo del realm del repo de la
     cátedra. No copiarla en este repo: va sólo en el `.env`, que no se sube.
5. **Telemetría**, después del paso 23:
   - **Probar con el stack de opsboard:** levantar M6 con `OTEL_EXPORTER_OTLP_ENDPOINT` y verificar
     que las trazas, las métricas `m6_*` y los logs lleguen al dashboard.
   - **Tests de las métricas:** agregar alguno que verifique `registrarTransicion` y
     `medirOperacion`.

## Paso 29 – Interfaz del cliente conectada a M6

**Por qué:** la cátedra pidió una interfaz simple que muestre los estados del viaje y sus cambios
desde el punto de vista del cliente. El boceto del 28/10 usaba datos fijos y no estaba en este
repositorio. Para la defensa se necesitaba que mostrara viajes reales de M6 y que desde la misma
página se pudieran hacer las pruebas.

**Qué se hizo:**
- **Página en `/cliente`** (`m6-viajes/interfaz-cliente/`: `index.html`, `estilos.css`, `app.js`, sin
  bibliotecas). La sirve el propio servicio (`src/interfaz/`), así no necesita CORS ni otro servidor.
  Es pública como `/health`; los datos del viaje siguen exigiendo token.
- **Datos reales:** el celular consulta `GET /api/v1/trips/{id}` cada 2 segundos con el token del
  cliente y, si cambió la versión, trae `/history`. Muestra estado, etapas, historial con horas y
  motivos, distancia y duración al finalizar, quién canceló y si hay redespacho. El cargo de
  cancelación se decide con la misma regla R6-05 del dominio.
- **Casos que se agregaron al boceto:** código QR al llegar el conductor (RF-6.4), aviso del cargo
  antes de confirmar la cancelación, cancelación del conductor con búsqueda de otro conductor y con
  "el cliente no se presentó" (RF-6.7), cancelación del operador, y los estados de error y
  recuperación de RNF-15: cancelación rechazada y sin conexión con reintento.
- **Cancelación del cliente:** se envía con `If-Match` (la versión que el cliente veía al abrir la
  hoja) e `Idempotency-Key`. Si el viaje cambió en el medio, M6 responde `412` y la pantalla lo explica.
- **Panel de pruebas:** crea el viaje como M5 y hace las acciones del conductor y del operador.
  Registra cada pedido con su respuesta real. Los tokens salen de `POST /cliente/tokens`, que sólo
  existe con `INTERFAZ_PRUEBAS=true`: en modo `secreto` firma tokens como `npm run token` y en modo
  `keycloak` los pide al Keycloak compartido como `npm run token:keycloak`.
- **VS Code:** `.vscode/launch.json` tiene dos configuraciones (con Docker y sin Docker). Con F5
  se levanta el servicio y, al aparecer `Interfaz del cliente lista en ...`, se abre la página en el
  navegador.
- `Dockerfile` copia `interfaz-cliente/`; `docker-compose.yml` y `.env.example` incluyen
  `INTERFAZ_PRUEBAS`.

**Cómo se comprobó:**
- 7 tests de integración nuevos (`test/interfaz.e2e-spec.ts`): la página y sus archivos se sirven,
  no se puede pedir otro archivo de la carpeta, el panel está apagado por defecto (`404`), y con el
  panel encendido se recorre un viaje con sus tokens y la cancelación con versión vieja da `412`.
- Prueba en el navegador con el servicio en memoria: viaje completo, cancelación rechazada,
  cancelación del conductor con redespacho, cancelación del cliente con cargo y sin conexión.
- `npm run typecheck`, `npm test` y `npm run contratos:validar` en verde.

**Pendiente:** ~~probar el panel en modo `keycloak` contra el Keycloak compartido~~ (hecho en el
paso 30), y reemplazar el nombre y el vehículo de ejemplo por los datos de M3 cuando esté integrado.

## Paso 30 – Interfaz del cliente con Keycloak desde VS Code

**Por qué:** para la defensa la interfaz tiene que mostrarse con el entorno completo: tokens reales
del Keycloak de M1, PostgreSQL, RabbitMQ y Redis. Hasta el paso 29 sólo se había probado con tokens
de desarrollo y datos en memoria, y para usar Keycloak había que levantarlo a mano y editar el `.env`.

**Qué se hizo:**
- **`npm run keycloak:levantar`** (`scripts/keycloak-levantar.js`): crea el contenedor
  `m1-keycloak` con la imagen de M1 (el mismo nombre y puerto que `docs/guia-demo.md`), o lo arranca si
  ya existe, y espera hasta que responde el realm `ds-2026-realm`. Si Docker no está abierto, lo dice.
  `npm run keycloak:detener` lo detiene. Funciona igual en PowerShell, Codespaces y Linux.
- **Nueva opción de VS Code "M6: servicio e interfaz del cliente (con Docker y Keycloak)":** antes de
  arrancar ejecuta la tarea que levanta PostgreSQL, RabbitMQ, Redis y Keycloak, y arranca el servicio
  con `AUTENTICACION=keycloak`, `JWT_EMISOR=http://localhost:8080/realms/ds-2026-realm` e
  `INTERFAZ_PRUEBAS=true`, sin modificar el `.env`.
- README (tabla de comandos y de opciones de VS Code) y `docs/guia-demo.md` (paso 3) actualizados.

**Cómo se comprobó** (Keycloak 23.0.6 con el realm del repositorio de M1, la misma base que la
imagen de M1, y los mismos comandos que ejecuta la opción de VS Code):
- `keycloak:levantar` en sus tres casos: contenedor nuevo (listo en unos 25 segundos), ya corriendo
  y detenido. Con Docker apagado termina con el mensaje de error.
- Desde la interfaz, con tokens de Keycloak (`grupo-04` como M5, `cliente1`, `conductor1`,
  `operador1`): viaje completo hasta `COMPLETED`; cancelación rechazada con `412`; cancelación del
  cliente con cargo; cancelación del operador con el viaje en curso; cancelación del conductor con
  búsqueda de otro conductor.
- Los viajes quedaron en la tabla `viajes` y los cuatro eventos del viaje completo
  (`TripCreated`, `DriverArrived`, `TripStarted`, `TripCompleted`) figuran publicados en
  `eventos_salientes`.
- Con la página abierta más de 5 minutos (los tokens del realm vencen a los 5), las acciones siguen
  funcionando: la página pide un token nuevo antes de que venza.
- `npm run typecheck`, `npm test`, `npm run test:infra` y `npm run contratos:validar` en verde.

## Paso 31 – La interfaz del cliente muestra el QR real de M8

**Por qué:** al probar la interfaz junto con el laboratorio de M7 (Grupo 6) y M8 (Grupo 10), el
viaje no podía empezar: con `VALIDADOR_QR=m8` el código lo genera M8, y la página mostraba un QR
ilustrativo y mandaba `QR-<id>`, que M8 rechaza con `422`.

**Qué se hizo:**
- `POST /cliente/qr/{viajeId}` (`src/interfaz/qr-m8.ts`), sólo con `VALIDADOR_QR=m8`: reenvía el
  pedido del cliente al primer M8 de `M8_PROVEEDORES` (`POST /api/v1/viajes/{viajeId}/qr`, ruta del
  contrato coordinado) con el token del propio cliente y devuelve la respuesta de M8 tal cual. M6 no
  agrega credenciales: M8 controla que el viaje sea del cliente. Pasa por M6 porque la página sólo
  puede llamar a su mismo origen; en la plataforma, la app del cliente llama a M8 directamente.
- `app.js`: cuando el conductor llega, el celular pide el QR, muestra la imagen de M8 y completa el
  código del panel del conductor. Si M8 no lo entrega, lo explica y reintenta a los 10 segundos.
- Panel del conductor: el campo de kilómetros dice que es opcional y que lo manda la app del
  conductor (`distanceKm` de `POST /trips/{id}/complete`); si se deja vacío, M6 estima la distancia.

**Cómo se comprobó:**
- 5 tests unitarios (`qr-m8.spec.ts`) y 5 de integración nuevos en `test/interfaz.e2e-spec.ts`
  (reenvío con el token del cliente, rechazo de M8 tal cual, `503` si M8 no responde, `401` sin
  token, `400` con datos inválidos y `404` con el QR simulado).
- Con el laboratorio de `demo/integracion-m7-m8` (M7 y M8 construidos desde sus repos, Keycloak de
  M1): `node demo.mjs` da "Integración completa". Desde la interfaz, M8 generó el QR, M8 lo validó al
  iniciar, M7 registró el pago del viaje (tabla `pagos` de M7) y M8 marcó el QR como usado. También
  la cancelación rechazada con `412` y las cancelaciones del cliente, el conductor y el operador.
- `npm run typecheck`, `npm test`, `npm run test:infra` y `npm run contratos:validar` en verde.

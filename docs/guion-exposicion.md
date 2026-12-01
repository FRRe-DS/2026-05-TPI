# Guion de la exposición de M6 (7 integrantes)

Qué dice y muestra cada uno, en orden, y cómo prepararse para el coloquio individual. La consigna
pide que **los 7 participen** y que cada uno explique **cómo está implementada** al menos una
funcionalidad, recorriendo API → negocio → persistencia → infraestructura → integración.

> Cómo preparar el entorno: [`guia-demo.md`](guia-demo.md). Este documento es el guion de la
> exposición; la guía es el "manual técnico" de cada paso.

---

## Antes de entrar (15 minutos antes)

Lo hace el **Integrante 1**, con alguien más de respaldo:

1. Docker Desktop abierto (**Engine running**).
2. En una terminal, dentro de `m6-viajes`:
   ```
   npm run infra:levantar
   docker start m1-keycloak
   npm run start:dev
   ```
   (Si `m1-keycloak` no existe, el `docker run` del paso 3 de la guía.)
3. En **otra** terminal, ensayo rápido. Tiene que terminar en **"Todo dio lo esperado ✔"**:
   ```
   npm run demo
   ```
4. Pestañas abiertas en el navegador:
   - http://localhost:3000/docs (Swagger)
   - http://localhost:3000/health/details
   - http://localhost:15672 (RabbitMQ, usuario `m6`, clave `m6`)
5. En VS Code, abiertos los archivos que cada uno va a mostrar (ver la tabla de cada integrante).
6. Agrandar la letra de la terminal (Ctrl + rueda del mouse) para que se lea desde lejos.

> **Si algo falla en vivo:** no improvisar arreglos. Volver a correr `npm run demo`, que pide
> tokens nuevos y arranca de cero. Si un pedido en Swagger da `401`, el token venció (dura 5
> minutos): `npm run token:keycloak -- <usuario>`.

---

## Reparto y tiempos (≈ 25 minutos)

| # | Quién | Tema | RF / RNF | Tiempo |
|---|---|---|---|---|
| 1 | Integrante 1 | Qué es M6, alcance, máquina de estados y arquitectura | RF-6.1 | 4 min |
| 2 | Integrante 2 | Crear el viaje: contrato, validación e idempotencia | RF-6.1, RNF-09 | 3 min |
| 3 | Integrante 3 | Seguridad y reglas: Keycloak, roles y transiciones | RNF-12 | 3 min |
| 4 | Integrante 4 | Arribo e inicio con QR: integración con M8 y concurrencia | RF-6.3, RF-6.4, RNF-08 | 3 min |
| 5 | Integrante 5 | Finalización: Redis, duración y cobro con M7 | RF-6.5, RNF-09, RNF-11 | 3 min |
| 6 | Integrante 6 | Consultas, historial y cancelación | RF-6.2, RF-6.6 a RF-6.8 | 3 min |
| 7 | Integrante 7 | Eventos, RabbitMQ, outbox y resiliencia (demo del "truco") | RNF-10, RNF-13, RNF-14 | 5 min |
| — | Todos | Cierre y preguntas | — | 1 min |

La demo se corre con **`npm run demo -- --pausa`**: se detiene antes de cada paso y sigue con
**Enter**. Así quien expone explica primero y después ejecuta. Cada integrante maneja su parte (o
uno solo maneja la computadora y los demás hablan).

---

## Integrante 1 — Introducción (4 min)

**Qué decir:**
- La materia arma una plataforma de movilidad dividida en 9 módulos. **M6 administra el ciclo de
  vida del viaje**, desde que M5 asigna un conductor hasta que el viaje se completa o se cancela.
- Hay dos M6: el nuestro y el del **Grupo 12**. Compartimos **el mismo contrato** (`openapi.yaml`),
  así cualquier módulo puede usar cualquiera de los dos.
- **Máquina de estados** (mostrar `docs/m6/maquina-de-estados.md` o dibujarla):
  `PENDING_ARRIVAL → DRIVER_ARRIVED → IN_PROGRESS → COMPLETED`, y `CANCELLED` desde los tres
  primeros (el cliente y el conductor antes de empezar; un viaje en curso sólo lo cancela el operador).
- **Con quién se conecta:** M5 nos crea el viaje (REST); M8 valida el QR (REST); M7 cobra (REST);
  M1 (Keycloak) emite los tokens; y avisamos todo a los demás por **RabbitMQ**.
- **Stack** (ADR-001): TypeScript sobre Node.js 22 y NestJS 11; PostgreSQL, RabbitMQ y Redis en
  Docker. Las decisiones están justificadas en `docs/decisiones/ADR-001` a `005`.

**Qué mostrar:** el diagrama de estados y la estructura de carpetas (`m6-viajes/src`): `http`
(API), `aplicacion` (casos de uso), `dominio` (reglas, sin framework) e `infraestructura` (base,
RabbitMQ, M7, M8).

**Ejecutar:** paso **0** de la demo (salud y tokens de Keycloak).

---

## Integrante 2 — Crear el viaje (3 min)

**Qué decir:** M5, cuando asigna un conductor, llama a `POST /trips` con **su token de servicio**.
M6 valida el cuerpo contra el contrato, guarda el viaje y publica `TripCreated`. Si M5 reintenta
(por un timeout, por ejemplo), **no se crea un viaje duplicado**: se busca por `requestId`.

**Qué mostrar:**
1. En **Swagger**, a mano, `POST /trips` (cuerpo en la guía, paso 1): el contrato en vivo, los
   campos y el `201`. Esto muestra que la demo no es trampa.
2. Paso **1** de la demo: `201` y, al repetir, `200` con el mismo id.

**Archivos:** `viajes.controller.ts` → `dtos.ts` (validaciones) → `viajes.service.ts`
(`crearViaje`) → `viaje.ts` (`Viaje.crear`) → `repositorio-viajes.postgres.ts` (`insertar`).

---

## Integrante 3 — Seguridad y reglas (3 min)

**Qué decir:**
- Cada pedido trae un **JWT de Keycloak (M1)**, firmado con RS256. M6 baja las **claves públicas**
  de Keycloak (JWKS), verifica la firma, el emisor y el vencimiento, y lee el rol.
- Todos los módulos usan **el mismo Keycloak**: si cada uno tuviera el suyo, las firmas no
  coincidirían y un token de M5 no valdría en M6.
- Las reglas no dependen de la pantalla: aunque alguien llame a la API directo, **la entidad
  `Viaje` y la máquina de estados** deciden qué se puede hacer.

**Ejecutar:** paso **2** de la demo: `403` (el conductor no crea viajes), `409` (no se puede
iniciar sin llegar), `403` (el cliente no registra el arribo) y `401` (sin token).

**Archivos:** `comun/autenticacion.guard.ts`, `comun/claves-jwks.ts`, `dominio/maquina-estados.ts`.

---

## Integrante 4 — Arribo e inicio con QR (3 min)

**Qué decir:**
- El conductor registra que llegó y, para iniciar, el cliente le muestra un **QR de un solo uso**
  que genera **M8**. M6 le pregunta a M8 si es válido, con **timeout de 2 s**. Si M8 no responde,
  M6 devuelve `503` y el viaje no cambia (RNF-13). En esta demo el QR es simulado (`QR-<id>`).
- **Concurrencia:** cada viaje tiene una `version`. El cliente puede mandar `If-Match` con la
  versión que vio; si cambió, `412`. Y al guardar, `UPDATE ... WHERE version = ?` asegura que de dos
  pedidos simultáneos sólo gane uno.

**Ejecutar:** pasos **3** y **4**: arribo `200`, QR falso `422`, `If-Match` viejo `412`, QR bueno
`200` y QR reusado `409`.

**Archivos:** `viajes.service.ts` (`iniciar`), `infraestructura/validador-codigo.m8.ts`,
`repositorio-viajes.postgres.ts` (`actualizar`, el `WHERE version`).

---

## Integrante 5 — Finalización (3 min)

**Qué decir:**
- El conductor finaliza con los km. M6 calcula la duración, guarda el cierre y publica
  `TripCompleted`. Con `REGISTRO_TARIFA=m7`, le pide a **M7** la tarifa final y registra el pago.
- **Idempotencia con Redis:** si la app del conductor reintenta con la misma `Idempotency-Key`, M6
  devuelve la respuesta guardada en Redis (24 horas) sin volver a ejecutar. Se ve en el header
  `Idempotent-Replayed: true`. Redis permite que funcione con varias instancias de M6 y que sobreviva
  a un reinicio.

**Ejecutar:** paso **5**.

**Archivos:** `viaje.ts` (`finalizar`), `comun/idempotencia/idempotencia.interceptor.ts`,
`almacen.redis.ts`, `infraestructura/registrador-cobro.m7.ts`.

---

## Integrante 6 — Consultas, historial y cancelación (3 min)

**Qué decir:**
- El cliente y el conductor ven **sólo sus viajes**; el operador ve todos.
- El **historial** guarda cada transición con quién y cuándo. Es **inmutable**: no se modifica ni
  se borra.
- **Cancelación:** cada rol tiene sus motivos (el cliente no puede decir `VEHICLE_PROBLEM`). Si
  cancela el conductor, `requiresRedispatch: true`: la solicitud vuelve a M5 para buscar otro
  conductor. Si corresponde un cargo (regla R6-05: el cliente cancela con el conductor ya en el
  lugar, o el conductor cancela porque el cliente no vino), se le avisa a M7.

**Ejecutar:** pasos **6** y **7**.

**Archivos:** `viajes.service.ts` (consultas y `cancelar`), `viaje.ts` (`cancelar`,
`validarMotivo`), `dominio/cargo-cancelacion.ts`.

---

## Integrante 7 — Eventos, RabbitMQ y resiliencia (5 min)

**Qué decir:**
- M6 **avisa** cada cambio con un evento (`trip.created`, `trip.arrived`, `trip.started`,
  `trip.completed`, `trip.cancelled`) en el exchange `m6.events` de RabbitMQ. Cada módulo
  interesado tiene su cola. M6 no espera a nadie ni sabe quién escucha.
- **Patrón outbox:** el evento se guarda en la tabla `eventos_salientes` **en la misma
  transacción** que el cambio del viaje. Un proceso aparte (el relevador) lo publica. Así nunca se
  publica algo que no se guardó, ni se pierde un evento si RabbitMQ está caído.
- El formato es **el del contrato con el Grupo 12**: un consumidor recibe lo mismo de los dos M6.

**Ejecutar:**
1. Pasos **8**, **9** y **10** de la demo: los eventos en orden, las tablas de la base y la clave en
   Redis.
2. En RabbitMQ (http://localhost:15672): **Exchanges → `m6.events`**, el gráfico de mensajes.
3. **El truco de la resiliencia**, en otra terminal:
   ```
   npm run demo:resiliencia
   ```
   - **R1:** todo `OK`.
   - **R2:** apaga RabbitMQ → `/health/details` pasa a `DEGRADED`.
   - **R3:** M6 **sigue atendiendo** (crea un viaje y registra el arribo), y los eventos quedan en
     la base con `publicado = f`.
   - **R4:** prende RabbitMQ → el relevador publica lo pendiente, el estado vuelve a `OK` y los
     eventos llegan. **No se perdió nada.**

   Mientras corre, mostrar http://localhost:3000/health/details recargando la página.

**Archivos:** `aplicacion/eventos.ts`, `aplicacion/relevador-de-eventos.ts`,
`infraestructura/postgres/bandeja-de-salida.postgres.ts` (`FOR UPDATE SKIP LOCKED`),
`infraestructura/publicador-eventos.rabbitmq.ts`, `salud/salud.service.ts`.

---

## Cierre (todos, 1 min)

- Cumplimos RF-6.1 a RF-6.8 y los RNF de TP2: persistencia, mensajería con outbox, idempotencia con
  Redis, seguridad con Keycloak, salud y resiliencia.
- Hay **117 tests unitarios y 84 de integración**, que el CI corre en cada cambio (también con
  PostgreSQL, Redis y RabbitMQ reales) junto con un análisis de seguridad (Semgrep).
- Mismo contrato que el Grupo 12, y tokens del Keycloak compartido por todos los módulos.

---

## Coloquio individual: preguntas probables

Cada uno tiene que poder recorrer **su** funcionalidad por las 5 capas, abriendo los archivos. Estas
son las preguntas que más probablemente aparezcan, con la respuesta corta.

### Generales (para todos)

| Pregunta | Respuesta |
|---|---|
| ¿Por qué NestJS? | Da estructura (módulos, controladores, servicios, inyección de dependencias) y el grupo ya sabía TypeScript. ADR-001. |
| ¿Por qué separar `dominio` del resto? | Las reglas del viaje no dependen de NestJS ni de la base: se prueban solas y no cambian si cambia la infraestructura. |
| ¿Qué es un "puerto"? | Una interfaz (`aplicacion/puertos.ts`) que el caso de uso necesita, por ejemplo `RepositorioViajes`. Hay dos implementaciones: PostgreSQL y memoria (para tests). `viajes.module.ts` elige cuál según el `.env`. |
| ¿Qué pasa si se cae PostgreSQL? | `/health/details` da `ERROR` (503) y M6 no atiende; cuando vuelve, se recupera solo. |
| ¿Cómo se prueba? | Tests unitarios del dominio y de cada pieza, y tests de integración que levantan la app y llaman por HTTP, también contra PostgreSQL, Redis y RabbitMQ reales. Todo corre en el CI. |

### Por tema

| Integrante | Pregunta | Respuesta |
|---|---|---|
| 2 | ¿Qué pasa si M5 manda dos veces el mismo viaje? | Se busca por `requestId`: si existe con los mismos datos, `200` con ese viaje; con datos distintos, `409`. |
| 2 | ¿Dónde se valida el cuerpo? | En los DTOs (`dtos.ts`, con class-validator); un campo inválido da `400` con el detalle de cada error. |
| 3 | ¿Cómo sabe M6 que el token es válido sin preguntarle a Keycloak cada vez? | Verifica la firma con la clave pública, que baja una vez y guarda 10 minutos. |
| 3 | ¿Qué pasa si Keycloak se cae? | Si ya tiene las claves, sigue funcionando. Si no, responde `503`, no `401`, porque el token puede ser válido. |
| 3 | ¿Diferencia entre 401 y 403? | `401`: no sé quién sos (sin token o token inválido). `403`: sé quién sos, pero tu rol no puede hacer eso. |
| 4 | ¿Por qué el QR lo valida M8 y no M6? | Lo genera M8 y es de un solo uso: sólo M8 sabe si ya se usó. |
| 4 | ¿Qué es el control optimista de concurrencia? | No se bloquea el viaje: se guarda con `WHERE version = ?` y, si otro lo cambió antes, falla y se avisa. |
| 5 | ¿Por qué Redis y no la memoria del proceso? | Funciona con varias instancias de M6 y sobrevive a reinicios. Las claves vencen solas (TTL). ADR-004. |
| 5 | ¿Qué pasa si M7 está caído al finalizar? | El viaje queda completado igual y el error va al log (no se reintenta solo). |
| 6 | ¿Por qué el historial es una tabla aparte? | Para no perder información: cada transición se agrega y nunca se modifica. |
| 6 | ¿Qué es `requiresRedispatch`? | Indica si la solicitud tiene que volver a M5 para buscar otro conductor (cuando cancela el conductor). |
| 7 | ¿Por qué no publicar directo en RabbitMQ al guardar? | Si se guarda el viaje y RabbitMQ falla, el evento se pierde; si se publica y la base falla, se avisa algo que no pasó. El outbox lo resuelve con una sola transacción. |
| 7 | ¿Puede llegar un evento repetido? | Sí: la entrega es "al menos una vez". Los consumidores descartan duplicados por `eventId`. |
| 7 | ¿Qué es un exchange de tipo topic? | Reparte cada mensaje según la routing key: una cola enlazada a `trip.#` recibe todos; una a `trip.completed`, sólo ese. |

---

## Ensayo

Correr al menos una vez el guion completo, cronometrado, con `npm run demo -- --pausa`. Cada
integrante, además, tiene que abrir sus archivos y explicar el recorrido en voz alta sin leer.

# Laboratorio: integración real M6 + M7 + M8

Levanta **M7** (Tarifas y Pagos, Grupo 6) y **M8** (Notificaciones y Documentos, Grupo 10) desde
sus propios repositorios, y los conecta con **nuestro M6** usando la misma infraestructura que en
la plataforma real: **un solo RabbitMQ** (exchange `m6.events`) y **el Keycloak de M1**. Cada
módulo tiene su propia base de datos. No hay nada simulado entre los tres módulos.

```
              Keycloak de M1 (:8080) — firma todos los tokens
                         │
  M6 (Node, :3000) ──REST──► M8 (:3010)  genera y valida el QR del viaje
        │          ──REST──► M7 (:8000)  tarifa final, pago y cargo de cancelación
        │ eventos trip.*
        ▼
  RabbitMQ de M6 (:5672) ──► cola m7.trips (M7) y cola m8_notifications_queue (M8)
                                                     └─► emails en Mailpit (:8025)
```

## Qué se prueba

| Paso | Qué pasa | Módulos |
|---|---|---|
| 1 | M5 (token real de `grupo-04`) crea el viaje en M6; M5 le avisa la asignación a M8 con los emails | M6, M8 |
| 2 | El conductor llega → M8 le avisa al cliente | M6 → RabbitMQ → M8 |
| 3 | El cliente pide su QR a M8 (se guarda la imagen `qr-<viaje>.png`) | M8 |
| 4 | El conductor inicia con un QR inventado (`422`) y con el real (`200`): **M6 le pregunta a M8** | M6 → M8 |
| 5 | El conductor finaliza → **M6 le pide a M7 la tarifa final y registra el pago** | M6 → M7 |
| 6 | El cliente cancela después del arribo → **M7 registra el cargo de cancelación** (regla R6-05) | M6 → M7 |
| 7 | M7 y M8 consumieron todos los eventos `trip.*` | RabbitMQ |
| 8 | M8 mandó los emails de cada hito (arribo, inicio, fin, cancelación) | M8 → Mailpit |

## Requisitos

- Docker Desktop encendido. La compu necesita unos 4 GB libres: cerrar lo que no se use.
- Node.js 22 y `npm ci` hecho en `m6-viajes`.
- Internet (para pedir tokens: las claves de prueba están en el realm público de M1).
- Los repos de los otros grupos, al lado de este repo, en `../otros grupos/`:
  ```powershell
  cd "C:\ruta\a\otros grupos"
  git clone https://github.com/FRRe-DS/2026-06-TPI.git
  git clone https://github.com/FRRe-DS/2026-10-TPI.git
  cd 2026-10-TPI; git switch develop
  ```
  Si están en otro lugar, crear un `.env` en esta carpeta con `G6_REPO=...` y `G10_REPO=...`.

## Cómo correrlo

1. **Infraestructura de M6** (PostgreSQL, Redis, RabbitMQ), desde `m6-viajes`:
   ```powershell
   npm run infra:levantar
   ```
2. **Keycloak de M1** (si no está corriendo):
   ```powershell
   docker start m1-keycloak
   ```
   (La primera vez: `docker run -d --name m1-keycloak -p 8080:8080 -e KEYCLOAK_ADMIN=admin -e KEYCLOAK_ADMIN_PASSWORD=admin ghcr.io/lucasbarbagallo/2026-tpi-m1/keycloak:latest`.)
3. **M7 y M8**, desde esta carpeta (`demo/integracion-m7-m8`). La primera vez compila los dos
   servicios y tarda unos 10-15 minutos:
   ```powershell
   docker compose up -d --build --wait
   ```
4. **M6 conectado a M7 y M8**, en otra terminal, desde esta carpeta (dejarla abierta):
   ```powershell
   node arrancar-m6.mjs
   ```
   Arranca M6 con `VALIDADOR_QR=m8`, `REGISTRO_TARIFA=m7` y su propio token de `grupo-05`.
   Está listo cuando aparece `Nest application successfully started`.
5. **La demo**, en otra terminal, desde esta carpeta:
   ```powershell
   node demo.mjs --pausa
   ```
   Termina con *Integración completa: todo dio lo esperado ✔*.

## Qué abrir para mostrarlo

| Qué | Dónde |
|---|---|
| Swagger de M6 | http://localhost:3000/docs |
| Swagger de M7 | http://localhost:8000/docs |
| Swagger de M8 | http://localhost:3010/api/docs |
| Emails que mandó M8 | http://localhost:8025 |
| RabbitMQ: colas `m7.trips` y `m8_notifications_queue` | http://localhost:15672 (m6 / m6) |

## Ver los datos de cada módulo

Cada módulo guarda lo suyo en **su propia base** (RNF-05): ninguno lee la base de otro.

**M6** (desde `m6-viajes`): `npm run db:consola`
```sql
SELECT id, estado, version FROM viajes ORDER BY creado_en DESC LIMIT 3;
SELECT tipo, routing_key, publicado_en FROM eventos_salientes ORDER BY secuencia DESC LIMIT 6;
```

**M7** (desde esta carpeta): `docker compose exec m7-db psql -U m7 -d m7`
```sql
SELECT viaje_id, concepto, monto, estado FROM pagos ORDER BY creado_en DESC LIMIT 4;
SELECT viaje_id, total FROM tarifas_finales LIMIT 4;
SELECT viaje_id, tipo_vehiculo FROM viajes_de_m6 LIMIT 4;   -- lo que M7 guardó de trip.created
```

**M8** (desde esta carpeta): `docker compose exec m8-postgres psql -U postgres -d m8_db`
```sql
SELECT "eventType", channel, status, "createdAt" FROM "NotificationLog" ORDER BY "createdAt" DESC LIMIT 6;
SELECT "tripId", "isUsed", "usedAt" FROM "QrVerificationToken" ORDER BY "createdAt" DESC LIMIT 3;
```
(`\q` para salir de cada consola.)

**RabbitMQ** (http://localhost:15672, m6/m6 → *Queues and Streams*): `m7.trips` y
`m8_notifications_queue` quedan en **0 mensajes** porque M7 y M8 procesan y confirman cada evento
(la columna *Ack* de *Message rates* / *Overview* muestra cuántos procesaron). `demo-profe` acumula
una copia de todo, porque nadie la consume: sirve para mirar los eventos con *Get messages*.
`m7.trips.fallidos` guarda los eventos que M7 no pudo procesar.

## Apagar

```powershell
docker compose down -v
```
(en esta carpeta; borra las bases de M7 y M8). Y **Ctrl+C** en la terminal de `arrancar-m6.mjs`.
Para volver a la demo local de M6 (QR simulado): `npm run start:dev` en `m6-viajes`.

## Lo que encontramos al integrarnos (2-3/12)

- **M8 no consulta a otros módulos los datos de contacto:** los aprende cuando alguien se los informa
  en un evento (M5 con `VIAJE_ASIGNADO`, o M2). Nuestros eventos sólo llevan ids (privacidad,
  RNF-19). En el laboratorio, la demo manda ese aviso de M5. Sin eso, M8 registra los avisos como
  fallidos porque no sabe a qué email escribir.
- **M8 exige que el cliente que pide el QR (`azp`) esté autorizado:** en el laboratorio se habilitan
  `grupo-05`, `grupo-04`, `grupo-06` y `m6-desarrollo` (`AUTH_JWT_AUTHORIZED_PARTIES`).
- **El consumidor de M7 rechaza un `TripCompleted` con duración 0** (un viaje de menos de un
  segundo, sólo posible en una prueba automática). El cobro igual queda registrado, porque M6 se lo
  pide a M7 por REST; el evento no lo repite. La demo espera unos segundos antes de finalizar.
- M7 hace el cobro una sola vez aunque le llegue por REST y por evento ("el viaje ya tenía su pago").

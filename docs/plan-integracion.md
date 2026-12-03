# Plan de integración para la presentación (jueves 3/12)

**Objetivo:** mostrar M6 funcionando **junto con otro módulo de verdad**, no simulado. El candidato
más cercano es **M8** (Grupos 7 y 10): M8 valida el QR de inicio del viaje (RF-6.4, RF-8.3) y
escucha nuestros eventos para notificar al cliente y al conductor.

## Qué hay que mostrar

```
 M5 (o nosotros con el token de grupo-04)
   │ POST /trips
   ▼
  M6 ──── eventos trip.* ────► RabbitMQ compartido (exchange m6.events) ────► M8: notifica
   │                                                                          (arribo, inicio, fin,
   │ POST /api/v1/qr/validaciones { token, viajeId }                            cancelación)
   └──────────────────────────────────────────────────────────────────────► M8: valida el QR
   ▲
   └── todos los tokens los firma el Keycloak compartido (M1)
```

1. Se crea un viaje y el conductor registra el arribo → **M8 avisa** al cliente (`VIAJE_ARRIBO_CONDUCTOR`).
2. M8 genera el QR del viaje y el conductor lo usa para iniciar → **M6 le pregunta a M8** y el viaje
   pasa a `IN_PROGRESS` → M8 avisa `VIAJE_INICIADO`.
3. Se finaliza → M8 avisa `VIAJE_FINALIZADO`.
4. Un QR falso o reusado → M8 lo rechaza y M6 responde `422` / `409`.

## Qué tiene que estar compartido

Todos los módulos tienen que usar **el mismo RabbitMQ y el mismo Keycloak**. Si cada uno usa el
suyo, nada llega. Opciones, de mejor a peor:

| Opción | Cómo | Riesgo |
|---|---|---|
| A. Lo que defina la cátedra o el grupo de M1 | Usar las direcciones que publiquen | Ninguno, si existe |
| B. Una compu hace de servidor | Esa compu levanta RabbitMQ y Keycloak; los demás usan su IP | Wifi de la facultad (puede aislar compus): llevar un celular para compartir datos |
| C. Todo en una sola compu | M6 y M8 corren en la misma compu (como en `demo/integracion-m8/`) | Es integración real, pero hay que tener el M8 del otro grupo andando acá |

### Si somos la compu servidor (opción B)

1. Averiguar la IP: `ipconfig` → *Dirección IPv4* (por ejemplo `192.168.0.15`).
2. Abrir los puertos en el firewall de Windows (PowerShell **como administrador**):
   ```powershell
   New-NetFirewallRule -DisplayName "TPI M6" -Direction Inbound -Protocol TCP -LocalPort 3000,5672,8080,15672 -Action Allow
   ```
3. Pasarle a los otros grupos:
   - RabbitMQ: `amqp://m6:m6@<IP>:5672`, exchange `m6.events`, routing keys `trip.#`.
   - Keycloak: `http://<IP>:8080/realms/ds-2026-realm`.
   - M6: `http://<IP>:3000` (Swagger en `/docs`).

> ⚠️ **El emisor del token depende de la dirección.** Keycloak pone en el token (`iss`) la URL con
> la que se lo pidió. Si M6 tiene `JWT_EMISOR=http://<IP>:8080/...`, todos los tokens se tienen que
> pedir a esa misma dirección, no a `localhost`. Por eso, en la compu servidor, M6 también usa la IP.

## Configuración de M6 para la demo integrada (`.env`)

```
AUTENTICACION=keycloak
JWT_EMISOR=http://<IP del Keycloak>:8080/realms/ds-2026-realm
RABBITMQ_URL=amqp://m6:m6@<IP del RabbitMQ>:5672

# Token propio de M6: se pide y se renueva solo (paso 26)
M1_CLIENTE_ID=grupo-05
M1_CLIENTE_SECRETO=<secreto del cliente grupo-05 en el realm de M1>

# QR validado por M8
VALIDADOR_QR=m8
M8_PROVEEDORES=g10              # o g7, o g7,g10 según quién participe
M8_G10_URL=http://<IP del M8 del Grupo 10>:<puerto>
```

El secreto de `grupo-05` está en `keycloak/realm-config/ds-2026-realm.json` del repo de M1. **No se
sube a git.**

## Qué le falta a cada uno

**Nosotros (Grupo 5):**
- [x] Token de servicio que se renueva solo (paso 26): sin esto, M8 rechazaría el token a los 5 minutos.
- [x] Validación del QR con `{ token, viajeId }` contra la ruta del contrato de M8.
- [x] Eventos con el contrato compartido con el Grupo 12 (`m6.events`, `trip.*`).
- [ ] Acordar con los otros grupos qué RabbitMQ y qué Keycloak se usan (opción A, B o C).
- [ ] Ensayar con M8 el miércoles: un viaje entero con un QR generado por M8.

**M8:**
- [ ] Enlazarse al exchange **`m6.events`** con `trip.#` (no `movilidad.eventos`).
- [ ] No esperar `detail` en `TripCancelled`: no se manda, por privacidad (RNF-19). Usar `reason`.
- [ ] Aceptar tokens del cliente `grupo-05` (roles `SERVICIO`, `viajes-be`).
- [ ] Decirnos cómo generar el QR de un viaje para la demo (qué endpoint o qué evento) y su URL.

## Ensayo (miércoles)

1. Los dos grupos apuntan al mismo RabbitMQ y Keycloak.
2. `http://localhost:3000/health/details` → `OK`. En RabbitMQ (`:15672` → *Exchanges* → `m6.events`
   → *Bindings*) tiene que aparecer la cola de M8.
3. Crear un viaje (token de `grupo-04`) y registrar el arribo (`conductor1`) → M8 tiene que mostrar el aviso.
4. M8 genera el QR del viaje → `POST /trips/{id}/start` con ese QR → `200 IN_PROGRESS`.
5. El mismo QR otra vez → `409`. Un QR inventado → `422`.
6. Finalizar → M8 muestra el aviso de fin.

## Laboratorio en una sola compu (ya probado)

`demo/integracion-m7-m8/` levanta M7 (Grupo 6) y M8 (Grupo 10) desde sus repos, conectados a
nuestro RabbitMQ y al Keycloak de M1, y `node demo.mjs` recorre el viaje completo con QR real de M8
y cobro real en M7. Es la opción C de arriba, y el plan B si el jueves no hay red compartida.

## Si el jueves algo falla

- **M8 no está o no responde:** M6 responde `503` al iniciar, sin romper el viaje (RNF-13). Se
  muestra eso, se cambia a `VALIDADOR_QR=simulado` (reiniciar M6) y se sigue con la demo local.
- **No hay red compartida:** se muestra la demo local (`npm run demo`) y la prueba real con los dos
  M8 del 5/11 (`demo/integracion-m8/`, ver `docs/acuerdos-con-otros-grupos.md`).

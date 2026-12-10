# Arquitectura

Monorepo pnpm con dos aplicaciones:

- `apps/api` — servidor (Node 22 + Express 5 + SQLite). Clean Architecture con fronteras que ESLint hace cumplir.
- `apps/device` — agente que corre junto a cada máquina. Sin dependencias de runtime.

## Capas de la API

```
main ──▶ presentation (HTTP, SSE) ──▶ application (casos de uso, puertos) ──▶ domain
   └───▶ infrastructure (SQLite, Pey, catálogo, sistema) ──┘
```

| Capa           | Contenido                                                                                                      |
| -------------- | -------------------------------------------------------------------------------------------------------------- |
| domain         | `Money`, `Station`/`Offer`/`Grant`, `Purchase`, `Activation`, `DeviceCommand`, eventos                         |
| application    | `CreatePurchase`, `HandlePaymentNotification`, `PaymentApplier`, `ReconcilePayments`, `DeviceProtocol`, vistas |
| infrastructure | repositorios SQLite, `PeyHttpGateway`, `PeySimulator`, `StandardWebhooks`, catálogo, `HmacDeviceAuth`          |
| presentation   | rutas Express, SSE, mapeo de errores a HTTP                                                                    |
| main           | configuración (zod) y raíz de composición                                                                      |

## Flujo principal

```mermaid
sequenceDiagram
  autonumber
  participant K as Kiosco / persona
  participant A as API Prende
  participant P as Pey
  participant B as Banco (app)
  participant M as Máquina (agente)
  M->>A: GET /api/devices/:estación/stream (token de estación)
  K->>A: POST /api/purchases {estación, oferta, qr|push}
  A->>A: ¿máquina conectada? si no → 409, no se cobra
  A->>P: POST /codi/qr (o /codi/pn) con metadata {purchaseId, stationId}
  P-->>K: QR en pantalla / notificación al celular
  B->>P: paga
  P->>A: webhook codi.*.payment_received (Standard Webhooks)
  A->>A: verifica firma · dedupe webhook-id
  A->>P: GET /transaction/{id} → PAID
  A->>A: UNA transacción: libro de cargos + activación + orden en bandeja de salida
  A-->>M: event: command (activate)
  M->>M: enciende (ACTIVATE_CMD) · guarda id cumplido
  M->>A: POST .../commands/:id/ack {ok}  → RUNNING (el tiempo empieza aquí)
  M->>A: POST .../activations/:id/report {done} → DONE
  A-->>K: recibo en vivo (SSE)
```

## Las barreras contra «cumplir dos veces»

| Capa       | Mecanismo                                                | Frena                               |
| ---------- | -------------------------------------------------------- | ----------------------------------- |
| Webhook    | `webhook_inbox` (PK `webhook-id`)                        | reintentos de Pey                   |
| Pago       | `payment_ledger` (PK `transactionId`)                    | webhook + conciliación a la vez     |
| Compra     | `Purchase.applyPayment` solo desde `AWAITING_PAYMENT`    | segundo cargo distinto (se reporta) |
| Activación | `activations.purchase_id UNIQUE`                         | cualquier carrera restante          |
| Máquina    | ids cumplidos persistidos en el agente + ack idempotente | reentrega de órdenes al reconectar  |

Todo lo anterior ocurre dentro de una transacción `BEGIN IMMEDIATE`; los eventos se publican después del commit.

## Protocolo de máquina

- Autenticación: `Authorization: Bearer <HMAC-SHA256(DEVICE_SECRET, "prende-device:" + estación)>`.
- `GET /api/devices/:estación/stream` (SSE): `hello`, luego todas las órdenes `PENDING` y las nuevas.
- `POST /api/devices/:estación/commands/:id/ack` `{result: ok|failed, detail?}` (idempotente).
- `POST /api/devices/:estación/activations/:id/report` `{outcome: done|failed, detail?}`.
- `POST /api/devices/:estación/redeem` `{code}` — solo pases.
- `POST /api/devices/:estación/activations/:id/photo` (JPEG crudo ≤ 4 MB) — solo cabinas, mientras la
  activación está `RUNNING`. Quien pagó la ve en `GET /api/purchases/:id/photo` (24 h, ADR 0009).
- Latido `: latido` cada 25 s. El agente reconecta si pasan 60 s sin bytes (`IDLE_TIMEOUT_MS`), con espera
  exponencial de hasta 30 s. Al reconectar recibe de nuevo lo pendiente y deduplica por id.

## Operación (iteración 5)

- `POST /api/admin/stations`, `PUT /api/admin/stations/:id`, `POST /api/admin/stations/:id/pause`
  `{paused}`: catálogo en SQLite. El id y el tipo no cambian; no se borra, se pausa.
- `GET /api/admin/sales?from=ISO&to=ISO`: ventas, ingresos, fallas y pagos incompletos por máquina.
- Pantallas: `/operador/maquinas/nueva`, `/operador/maquinas/:id`, `/cartel/:id` (pública, imprimible).

## Atender fallas (iteración 6)

- `GET /api/admin/attention`: activaciones `FAILED` sin atender, con lo pagado, motivo e intentos.
- `POST /api/admin/activations/:id/retry`: vuelve a `QUEUED` y agrega una orden nueva (`issueCommand`).
- `POST /api/admin/activations/:id/resolve` `{note}`: la nota llega al recibo.

## Una persona a la vez (iteración 7)

- Tiempo de uso (`isExclusive`): si la máquina está ocupada, la activación pagada queda en `WAITING`
  **sin orden**; `StationLine.advance` la libera (orden nueva por `issueCommand`) cuando termina el uso
  anterior. Barrido cada 30 s por si la máquina nunca avisa (margen de 2 min tras la hora de fin).
- `GET /api/stations/:id` → `line { busy, freeAt, waiting, full }`; el recibo → `activation.line
{ position, startsAt }`. Fila llena (5) → `LINE_FULL`, sin cobrar. ADR 0012.

## Anti-abuso (iteración 8)

- Por celular: `CreatePurchase` cuenta los cobros por notificación con la misma huella
  (`PhoneFingerprint`, HMAC `prende-phone:`) en `PHONE_WINDOW_MINUTES`; índice
  `purchases_phone` sobre `json_extract(snapshot, '$.phoneKey')`.
- Por cliente: `FixedWindowLimiter` en memoria (presentación) sobre `POST /api/purchases` y sobre los
  fallos del token del operador. Clave: `CF-Connecting-IP` (la pone Cloudflare), si no, la IP de la
  conexión. 429 con `Retry-After`. ADR 0013.

## Rayos X (iteración 9)

- Tabla `purchase_trace` (solo se agrega). La llenan tres fuentes:
  - `CreatePurchase` (`charge_created`);
  - `HandlePaymentNotification` (`webhook_received`, `webhook_duplicate`, `webhook_unconfirmed`,
    `ledger_duplicate`) y la conciliación (`reconciled`);
  - un suscriptor del bus que copia cada `DomainEvent` a su compra, después del commit.
- `GetPaymentTrace` lo convierte en líneas con título, detalle, tono y barrera.
  `GET /api/admin/trace/:idOReferencia`; pantalla `/operador/rayos-x/:ref`. ADR 0014.

## Prueba de $1 guiada (iteración 10)

- `RunPreflight` (`GET /api/admin/preflight`) recibe de `main/` solo la **forma** de la configuración
  (si hay API key, si el secreto empieza con `whsec_`, la URL pública). Comprueba la API key con
  `getTransaction` de un id inexistente: un 404 significa que Pey la aceptó; 401/403, que la rechazó.
- La ruta del webhook registra los `InvalidSignatureError` en `GetPaymentDiagnostics.recordRejected`
  (en memoria, últimos 20).
- Web: `lib/test-charge.ts#diagnose` (pura, con pruebas) decide la causa a partir del recibo, los rayos
  X y los rechazos desde el cobro. Pantalla `/operador/prueba`. ADR 0015.

## Nada se queda atorado (iteración 11)

- `listStuck`: activaciones `QUEUED` con una orden `activate` `PENDING` más vieja que
  `STUCK_AFTER_SECONDS`. Aparecen primero en `GET /api/admin/attention` (`reason: 'stuck'`) y el recibo
  recibe `activation.stuck`.
- `POST /api/admin/activations/:id/give-up`: `Activation.giveUp` (solo desde `QUEUED`) +
  `outbox.cancelPendingFor` (orden `CANCELLED`, que `pendingFor` ya no entrega y cuyo ack tardío no
  enciende nada) + `line.advance`. ADR 0016.

## Cierre (iteración 12)

- `bearerOf` lee solo el encabezado `Authorization`. Los streams SSE del operador y de la máquina en el
  navegador piden un boleto (`POST /api/admin/stream-ticket`, `POST /api/devices/:id/stream-ticket`,
  con el token en el encabezado) y abren `?ticket=`. El boleto es de un solo uso, dura 60 s y tiene
  alcance (`admin` o `device:<id>`). `useEventSource` pide uno nuevo en cada reconexión. El agente
  sigue usando el encabezado.
- `TRACE_RETENTION_DAYS` (30): el barrido horario de fotos también purga `purchase_trace`. ADR 0017.

## Despliegue

```
Pey / personas ─https─▶ Cloudflare ─túnel nitro-lab─▶ 127.0.0.1:7260 (contenedor prende, volumen prende_data)
Agente (systemd prende-device@<estación>) ─SSE saliente─▶ mismo origen
```

Detalle en [DESPLIEGUE.md](DESPLIEGUE.md) y [ADR 0008](adr/0008-despliegue-homelab-y-agente-como-servicio.md).

## Puertos

| Puerto | Uso                    |
| ------ | ---------------------- |
| 7260   | API + web              |
| 7261   | Vite dev (iteración 2) |
| 7268   | `pnpm container:smoke` |
| 7269   | servidor de E2E        |

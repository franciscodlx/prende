# ADR 0003 — Protocolo de máquina: bandeja de salida, SSE y ack

- Estado: aceptada · 2026-12-07

## Contexto

Las máquinas viven en redes ajenas (detrás de NAT, Wi-Fi inestable). El servidor no puede llamarlas;
ellas deben conectarse. Un corte entre «pago confirmado» y «máquina encendida» no puede perder ni
duplicar la activación.

## Decisión

- **Bandeja de salida:** la orden (`device_commands`) se escribe en la misma transacción que el pago.
- **Entrega al menos una vez:** la máquina abre `GET /api/devices/:estación/stream` (SSE, solo
  conexión saliente); al conectar recibe todas las órdenes `PENDING` y luego las nuevas.
- **Exactamente una vez en la práctica:** el agente guarda en disco los ids cumplidos y confirma con
  `ack` (idempotente) **después** de encender. Si se cae antes del ack, la orden se reentrega y el
  agente solo repite el ack.
- **Autenticación por estación:** token = HMAC-SHA256(`DEVICE_SECRET`, estación). Sin tabla de
  credenciales; rotar el secreto invalida todos. Un token solo habla por su estación.
- **No cobrar lo que no se puede cumplir:** con `REQUIRE_ONLINE_DEVICE=true`, una estación push sin
  máquina conectada no emite cobros (409 `STATION_OFFLINE`).

## Alternativas descartadas

- MQTT: robusto, pero agrega un broker y otra superficie de seguridad para la hackatón.
- WebSockets: bidireccional innecesario; SSE pasa por el túnel de Cloudflare y se reconecta fácil.
- Polling: más latencia y carga para el mismo resultado.

## Consecuencias

- La presencia es en memoria (una instancia). Escalar a varias instancias requeriría un bus compartido.

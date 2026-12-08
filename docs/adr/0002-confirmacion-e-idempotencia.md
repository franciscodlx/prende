# ADR 0002 — Confirmar en el servidor y cumplir una sola vez

- Estado: aceptada · 2026-12-07

## Contexto

«Confirma el pago en el servidor y evita cumplir dos veces el mismo cargo.» Pey notifica por webhook
(Standard Webhooks) y reintenta; además la conciliación puede encontrar el mismo pago. Encender una
impresora dos veces cuesta papel; abrir un casillero dos veces cuesta un paquete.

## Decisión

1. Verificar la firma HMAC sobre el **cuerpo crudo**, con tolerancia de 5 min.
2. Deduplicar por `webhook-id` (`webhook_inbox`).
3. Re-consultar `GET /transaction/{id}` en Pey y exigir `PAID` (`PEY_CONFIRM_TRANSACTIONS=true`);
   si no, responder 503 con `Retry-After` sin encender nada. El monto confiable es el de Pey.
4. En **una** transacción `IMMEDIATE`: libro de cargos (PK `transactionId`), transición de la compra,
   activación (UNIQUE por compra) y orden a la máquina.
5. Publicar eventos solo después del commit.

Casos especiales: pago menor → `UNDERPAID`, no se enciende; segundo cargo distinto sobre una compra
cerrada → `ExtraPaymentReceived` para el operador (no se cumple dos veces ni se pierde el registro).

## Consecuencias

- Webhook y conciliación comparten `PaymentApplier`: las garantías valen para los dos caminos.
- Cualquier efecto nuevo de un pago debe ir en `PaymentApplier`, dentro de la `UnitOfWork`.

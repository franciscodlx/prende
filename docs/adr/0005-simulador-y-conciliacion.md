# ADR 0005 — Simulador de Pey y conciliación

- Estado: aceptada · 2026-12-07

## Contexto

Pey no tiene sandbox. «Prueba las notificaciones del banco antes de la demo.»

## Decisión

- `PeySimulator` implementa el mismo puerto que la API real y, al «pagar», **firma el webhook con
  Standard Webhooks y lo entrega al endpoint real**: la verificación, deduplicación y cumplimiento son
  los de producción. Permite repetir entregas (`deliveries: 3`) o perderlas (`deliveries: 0`).
- `ReconcilePayments` pregunta a Pey cada `RECONCILE_INTERVAL_SECONDS` por las compras pendientes
  (`GET /transaction/codi/qr/{id}` o `GET /transaction/{id}`) y aplica lo `PAID` por el mismo
  `PaymentApplier`. `GET /api/ops/payments` muestra las últimas entregas y la última conciliación.

## Consecuencias

- Toda la suite corre sin red ni dinero. En live se prueba con ofertas de $1.

# ADR 0014 — Rayos X de un pago: un diario por compra

- Estado: aceptada · 2026-12-08

## Contexto

Las garantías de Prende contra «cumplir dos veces» (ADR 0002/0003) estaban probadas, pero eran
invisibles. El operador solo veía el estado final, y en la demo había que mostrarlas con `pnpm demo` en
la terminal. Cuando una persona reclama («pagué y no salió»), el operador necesita reconstruir qué pasó
con SU pago: ¿llegó el aviso del banco?, ¿se confirmó con Pey?, ¿salió la orden?, ¿qué respondió la
máquina?

## Decisión

- **Diario por compra** (`purchase_trace`, solo se agrega). Lo llenan tres fuentes:
  - `CreatePurchase`: el cobro generado (QR o notificación, monto, referencia; solo el celular
    enmascarado).
  - `HandlePaymentNotification`, con cada entrega del webhook:
    - aceptada: `webhook_received`, con la confirmación de Pey;
    - descartada por la bandeja de entrada: `webhook_duplicate`;
    - sin confirmar por Pey: `webhook_unconfirmed`;
    - detenida por el libro de cargos: `ledger_duplicate`.

    Para anotar una entrega repetida se casa con su compra (solo lectura), aunque ya no se procese. La
    conciliación anota `reconciled`.

  - **Un suscriptor del bus de eventos** copia cada `DomainEvent` a su compra después del commit: pago
    aplicado, activación, fila, orden, encendido, recarga, falla, reintento, nota.
- **`GetPaymentTrace`** convierte el diario en líneas con hora, título, detalle, tono (avanzó /
  detenido / problema / aviso) y **qué barrera actuó**: firma, bandeja de entrada, confirmación con Pey,
  libro de cargos, una activación por compra, bandeja de salida, confirmación de la máquina. Arriba
  muestra un resumen: avisos del banco, repeticiones detenidas, órdenes y encendidos.
- **Búsqueda por la referencia del recibo** (`findByNumRef`, índice de expresión), o por id de compra.
  Solo para el operador: `GET /api/admin/trace/:ref`.
- **Pantalla `/operador/rayos-x/:ref`**, enlazada desde «Activaciones recientes», «Requieren atención»
  y el buscador del operador. Se actualiza con el stream del operador y, como las entregas repetidas no
  son hechos del dominio, también cada 5 s.

## Consecuencias

- Las compras anteriores a esta iteración no tienen diario: su pantalla de rayos X sale casi vacía.
- El suscriptor escribe después del commit. Si el proceso cae justo entre el commit y la escritura, se
  pierde una línea del diario, no el pago. El diario es explicación, no fuente de verdad: la verdad
  sigue en el libro, las activaciones y la bandeja de salida.
- El diario crece con cada compra (unas 10 líneas). Para un homelab no importa; si importara, se
  purgaría junto con las tiras de fotos.
- Accesibilidad: la pantalla carga sus datos después de navegar, así que enfoca su encabezado cuando
  llegan (si el foco quedó en `<body>`). La E2E lo exige.

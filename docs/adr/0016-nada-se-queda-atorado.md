# ADR 0016 — Nada se queda atorado: órdenes sin confirmar y avisos al operador

- Estado: aceptada · 2026-12-08

## Contexto

Prende no cobra si la máquina está desconectada (ADR 0003). Pero la máquina puede caerse **entre** la
creación del cobro y el pago: el wifi del celular, la batería, un reinicio. Entonces la orden queda en
la bandeja de salida sin confirmar:

- la persona ve «Avisando a la máquina…» indefinidamente;
- «Requieren atención» solo listaba fallas reportadas, así que el operador no se enteraba;
- si el operador devolvía el dinero por su cuenta y la máquina volvía después, la orden vieja se
  ejecutaba igual: se entregaba algo ya devuelto.

Además, el operador tenía que estar mirando la pantalla para notar cualquier caso nuevo.

## Decisión

- **Atorada** = activación `QUEUED` con una orden `activate` pendiente más vieja que
  `STUCK_AFTER_SECONDS` (60 s por defecto). Aparece **primero** en «Requieren atención»
  (`reason: 'stuck'`), con la hora y si la máquina está conectada. El recibo recibe `stuck: true` y dice
  «La máquina no ha respondido. Ya le avisamos al encargado…». Recibo y panel consultan periódicamente,
  porque una orden se vuelve «atorada» con el paso del tiempo, sin que ocurra ningún evento.
- **Dar por fallida** (`POST /api/admin/activations/:id/give-up`), en una sola `UnitOfWork`:
  - `Activation.giveUp`: solo desde `QUEUED`; queda `FAILED` con el motivo «la máquina no confirmó la
    orden a tiempo»;
  - `outbox.cancelPendingFor`: las órdenes pendientes pasan a `CANCELLED`. `pendingFor` ya no las
    entrega, y un ack tardío de una orden cancelada no enciende nada;
  - `line.advance`: si era la lavadora, la fila sigue.

  Desde ahí aplica el camino de ADR 0011: reintentar con una orden **nueva** o atender con nota.

- **Avisos al operador** (`useOperatorAlerts`): cuando sube la cuenta de «Requieren atención»:
  - se anuncia y suena;
  - el título de la pestaña lleva la cuenta: «(2) Operador · Prende»;
  - con permiso, llega un aviso del sistema (`Notification`). Si el navegador no lo permite fuera de un
    service worker, como Android Chrome, bastan el sonido y el título.

## Consecuencias

- Toda persona que pagó termina en uno de tres estados visibles: recibió lo suyo, sigue en camino
  dentro del umbral, o está en «Requieren atención».
- Cancelar es una decisión del operador, no automática: una máquina lenta pero viva no pierde órdenes
  por un umbral.
- Si la máquina sí ejecutó la orden pero su ack se perdió, y el operador la canceló, la activación queda
  `FAILED` aunque la persona recibió lo suyo. El operador lo resuelve con una nota. Se prefirió eso a
  entregar dos veces.

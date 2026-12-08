# ADR 0012 — Una persona a la vez: la fila vive en el servidor

- Estado: aceptada · 2026-12-08

## Contexto

En tiempo de uso (lavadora), quien pagaba mientras la máquina estaba en marcha recibía su orden de
encender **de inmediato**:

- **Máquina virtual (celular):** la orden nueva reemplazaba la que corría. La primera persona perdía sus
  minutos y su uso nunca se reportaba como terminado.
- **Agente (`apps/device`):** corrían dos relojes a la vez sobre el mismo relé, y el primero que
  terminaba apagaba los dos.

Además, nadie sabía antes de pagar que la máquina estaba ocupada.

## Decisión

- Las máquinas de **una persona a la vez** (`isExclusive(kind)`, hoy solo `time`) forman una **fila en
  el servidor**:
  - Al aplicarse el pago, `StationLine.admit` decide. Si la máquina está libre, emite la orden de
    encender (como siempre). Si está ocupada o ya hay fila, la activación pasa a `WAITING`, **sin
    orden** en la bandeja de salida.
  - Cuando el uso en marcha termina (reporte `done`/`failed` o ack fallido), `StationLine.advance`
    libera a la siguiente persona, en orden de llegada (`createdAt`): pasa a `QUEUED` y sale una orden
    nueva por `issueCommand`. Todo dentro de la misma `UnitOfWork`.
  - La máquina nunca recibe dos usos encimados. No hubo que cambiar el protocolo de máquina, el agente
    ni la máquina virtual.
- **Ocupada** significa:
  - una orden ya enviada (`QUEUED`), hasta que la máquina responda;
  - o un uso en marcha, hasta su hora de fin más **2 minutos de margen**.

  Si una máquina nunca avisa que terminó, un barrido cada 30 s (`StationLine.sweep`) destraba la fila
  pasado el margen.

- **Los minutos no se gastan esperando** (consistente con ADR 0006): el reloj empieza cuando la
  máquina confirma que encendió para esa persona.
- **Recarga en fila:** suma minutos a la activación sin mandar nada a la máquina. La orden de encender
  lleva el total.
- **Reintentos** del operador (ADR 0011) pasan por `admit`: si la máquina está ocupada, el reintento
  espera su turno.
- **Antes de pagar**, `GET /api/stations/:id` incluye `line { busy, freeAt, waiting, full }`, sin datos
  de nadie. El kiosco dice «Ocupada ahora. Si pagas ahora, quedas en el lugar N: te toca cerca de las
  HH:MM y tus minutos empiezan a contar cuando se encienda para ti». El botón cambia a «Pagar y apartar
  mi turno».
- **Fila llena** (5 esperando): `LINE_FULL` (409), sin cobrar. Así nadie paga para esperar horas.
- **El recibo** en `WAITING` muestra «Estás en la fila», el lugar y la hora estimada. Consulta cada
  15 s, porque el lugar cambia por compras de otras personas que no llegan por su stream. Al salir de
  la fila dice «¡Te toca!» con voz y vibración.

## Consecuencias

- Un estado nuevo `WAITING` y un evento `ActivationWaiting`. La salida de la fila reutiliza
  `ActivationQueued`. Las activaciones anteriores no cambian.
- La hora estimada asume que cada persona usa todos sus minutos. Si alguien termina antes (reporte
  temprano), la siguiente enciende antes: la estimación nunca promete tarde.
- Las otras máquinas no hacen fila en el servidor:
  - la impresora, el casillero y la cabina procesan sus órdenes en serie en la propia máquina, porque
    cada orden termina sola;
  - el acceso por sesión no ocupa la máquina.
- En E2E, cada prueba de tiempo de uso crea su propia lavadora (`freshWasher`): compartir
  `lavadora-3` hacía que la segunda prueba cayera en la fila de la primera, que es justo la regla nueva.

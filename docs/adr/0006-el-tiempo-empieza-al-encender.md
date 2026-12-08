# ADR 0006 — El tiempo de uso empieza cuando la máquina enciende

- Estado: aceptada · 2026-12-07

## Contexto

Si los minutos cuentan desde el pago, cualquier retraso (máquina reconectando, banco lento) se le cobra
a la persona.

## Decisión

`Activation.start()` fija `endsAt = ack de la máquina + minutos`. Las recargas (`extendsActivationId`):
antes de encender suman al total; en marcha recorren `endsAt`; si el tiempo ya se agotó cuentan desde
ahora; si la activación terminó, el pago enciende un uso nuevo (el dinero nunca se pierde). La máquina
recibe una orden `extend` con la nueva hora de fin.

## Consecuencias

- El servidor es la fuente de verdad de `endsAt`; el agente lleva su propio reloj para apagar sin red.

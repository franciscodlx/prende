# ADR 0001 — Un motor para los cinco servicios que se activan solos

- Estado: aceptada · 2026-12-07

## Contexto

El reto ofrece cinco casos (imprime al pagar, cabina de retratos, tiempo de uso, casillero de recogida,
acceso por sesión). Elegir uno deja fuera a los demás; hacer cinco apps duplica la parte difícil
(confirmar el pago y no cumplir dos veces).

## Decisión

Modelar los cinco como **estaciones** de un mismo dominio: una `Offer` vende un `Grant`
(cantidad + unidad: hoja, foto, minuto, apertura, entrada). El pago crea una `Activation`, que se
entrega de una de dos formas:

- **push** (imprime, retratos, tiempo, casillero): el servidor ordena a la máquina que encienda.
- **pass** (acceso por sesión): la persona recibe un código de 6 dígitos y la entrada lo valida.

Solo el tiempo de uso es extensible (recargas mientras corre). El catálogo es configuración (JSON),
no código.

## Consecuencias

- Agregar una máquina nueva = una entrada en el catálogo y un agente con su `ACTIVATE_CMD`.
- La lógica crítica (confirmación, idempotencia, entrega) se escribe y prueba una vez.
- Las diferencias por tipo quedan acotadas a `deliveryModeOf`, `isExtendable` y el ciclo de `Activation`.

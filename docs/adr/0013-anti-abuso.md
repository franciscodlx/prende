# ADR 0013 — Anti-abuso: topes por celular, por cliente y para el operador

- Estado: aceptada · 2026-12-08

## Contexto

El kiosco es público y el cobro por notificación llega a la app del banco de un celular **real**.
Antes de esta iteración el único tope era por máquina (12 cobros por minuto). Cualquiera podía:

- escribir el número de otra persona y mandarle cobros CoDi seguidos, alternando máquinas para
  saltarse el tope (acoso con notificaciones del banco);
- generar cobros sin fin desde un script;
- probar tokens del operador sin límite (el token es largo y aleatorio, pero no había freno).

Esto debía quedar resuelto antes de activar `PEY_MODE=live`.

## Decisión

- **Tope por celular** (dominio y aplicación): `CreatePurchase` cuenta los cobros por notificación al
  mismo número en los últimos `PHONE_WINDOW_MINUTES` (10), **en todas las máquinas**. Al llegar a
  `MAX_PUSH_PER_PHONE` (3) responde 429 «Ya enviamos varios cobros a ese celular. Espera unos
  minutos o paga con el código QR». El QR nunca se bloquea por esto: no molesta a nadie.
- **Sin guardar el número**: la compra guarda `phoneMasked` (últimos 4) y `phoneKey`, un HMAC-SHA256
  del número con el secreto del servidor y el dominio `prende-phone:`. Es irreversible sin el
  secreto. Un índice de expresión sobre `json_extract(snapshot, '$.phoneKey')` hace la cuenta barata.
- **Tope por cliente** (presentación): `FixedWindowLimiter` en memoria.
  - `POST /api/purchases`: 10 por minuto por cliente.
  - Token del operador: tras 10 fallos en 15 min, el cliente recibe 429 **aunque luego mande el token
    correcto**, hasta que pase la ventana. Los aciertos no cuentan.
  - Respuestas 429 con `Retry-After`.
- **Quién es el cliente**: `CF-Connecting-IP`. El contenedor publica el puerto solo en `127.0.0.1` y
  lo único que llega es el túnel de Cloudflare, que pone ese encabezado en su borde (sobrescribe el
  del cliente). Sin él (desarrollo) se usa la IP de la conexión. Sin esto, todos los visitantes
  compartirían la IP del túnel y un solo tope: diez cobros por minuto para toda la demo.
- **Kiosco**: ante el 429 con notificación, muestra el mensaje y cambia solo a «Escanear QR»,
  conservando lo que la persona eligió.

## Consecuencias

- El tope por cliente vive en memoria: reiniciar regala una ventana limpia y no se comparte entre
  procesos. Basta para un proceso único en el homelab. Con varias réplicas habría que moverlo a
  SQLite o Redis.
- Si Prende se publicara sin el túnel, `CF-Connecting-IP` dejaría de ser confiable: habría que leerlo
  solo cuando la conexión viene del túnel.
- Las pruebas suben los topes por entorno, porque todas compran desde la misma IP y con el mismo
  celular. Los topes reales los prueban las pruebas de integración (`anti-abuse.test.ts`).

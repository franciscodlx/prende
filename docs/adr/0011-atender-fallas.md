# ADR 0011 — Atender fallas: reintentar sin cobrar otra vez o resolver con nota

- Estado: aceptada · 2026-12-08

## Contexto

Prende ya garantizaba no cumplir dos veces y no cobrar lo que no puede cumplir. Pero cuando la máquina
falla después de cobrar (sin papel, atasco, cámara apagada), la persona quedaba con un recibo que decía
«muestra esto al encargado», y el encargado no tenía nada que hacer en el sistema. La iteración 5 ya
contaba esas fallas en el reporte de ventas; faltaba cerrar el ciclo.

## Decisión

- **Reintentar** (`POST /api/admin/activations/:id/retry`): la activación fallida vuelve a `QUEUED` y se
  agrega una orden **nueva** a la bandeja de salida, en la misma transacción.
  - Se usa `issueCommand`, el mismo camino que el pago.
  - La máquina deduplica por id de orden: ejecuta el reintento, y la orden fallida (ya confirmada) nunca
    se repite.
  - No hay cobro nuevo.
  - En tiempo de uso, el reloj cuenta completo desde el nuevo encendido.
  - Máximo 3 intentos en total. Si la máquina falla tres veces, reintentar no lo arregla.
- **Resolver** (`POST /api/admin/activations/:id/resolve` `{note}`): la falla queda atendida fuera de la
  máquina (devolución en efectivo, entrega a mano).
  - La activación sigue `FAILED` (es lo que pasó) con `resolution { note, at }`.
  - La nota la ve la persona en su recibo («Te atendimos»), en vivo por SSE.
  - Una falla resuelta no se puede reintentar.
- **«Requieren atención»** encabeza `/operador` (`GET /api/admin/attention`), ordenadas de la más vieja
  a la más nueva. Cada una muestra:
  - qué pagó la persona y el motivo;
  - la referencia, la misma del recibo, para identificar a quien se acerca a reclamar;
  - los intentos;
  - si la máquina está conectada.

  Hay notas sugeridas de un toque. Si no hay nada pendiente, lo dice en una línea.

- **Ventas** distingue las fallas sin atender de las atendidas (columna nueva en el CSV).
- Eventos nuevos `ActivationRetried` y `ActivationResolved`. Las activaciones anteriores a esta iteración
  no tienen `attempts` ni `resolution`: se leen como 1 y `null`.

## Consecuencias

- Toda persona que pagó termina en uno de dos estados verificables: recibió lo suyo, o hay una nota de
  qué se hizo. Así se puede auditar el «cobrar y no cumplir».
- La devolución del dinero es manual: CoDi no ofrece reembolso por API en Pey. La nota deja constancia.

## Robustez de las pruebas (misma iteración)

- Las pruebas de integración escuchaban en `::` y se conectaban a `127.0.0.1`. En macOS otro proceso
  puede tomar ese mismo puerto en `127.0.0.1`, que es una dirección más específica, y quedarse con las
  conexiones. Eso causaba 404 vacíos y 400 intermitentes desde la iteración 4. Ahora escuchan en
  `127.0.0.1`: 0 fallas en 40 corridas con carga (antes, ~1 de cada 10).
- La auditoría de axe en E2E ahora también exige que ninguna página se desborde de lado. Así encontró
  que la tabla de ventas estiraba toda la pantalla del operador en celular. Se corrigió con
  `.table-scroll` y `min-inline-size: 0` en los elementos de grid de `main`.

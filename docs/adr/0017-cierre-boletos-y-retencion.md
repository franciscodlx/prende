# ADR 0017 — Cierre: boletos de un solo uso para los streams y retención del diario

- Estado: aceptada · 2026-12-08

## Contexto

Revisión de seguridad final antes de dar el proyecto por terminado:

- `EventSource` no puede mandar encabezados. Por eso el stream del operador llevaba `?token=ADMIN_TOKEN`
  y la máquina en el navegador `?token=<token de estación>`. Eran **credenciales de larga vida dentro de
  una URL**, que pueden quedar en registros de proxies, del túnel o de diagnóstico. La app nunca las
  registraba, pero eso no controla lo que pasa en medio.
- El diario de rayos X (ADR 0014) crecía para siempre.

## Decisión

- **`bearerOf` solo lee el encabezado `Authorization`.** Ya ninguna ruta acepta el token en la URL.
- **Boletos para los streams** (`StreamTickets`, en memoria):
  - `POST /api/admin/stream-ticket` (token del operador en el encabezado) y
    `POST /api/devices/:id/stream-ticket` (token de la estación) devuelven un boleto aleatorio;
  - el boleto dura **60 s**, abre **una sola conexión** y tiene alcance: `admin` o `device:<id>`. Un
    boleto de la impresora no abre el stream de la cabina;
  - el stream acepta `?ticket=` o el encabezado. El agente sigue usando el encabezado.
- **`useEventSource`** acepta una URL fija (el recibo público) o una función que pide un boleto nuevo.
  Con boletos, la reconexión es propia, con espera creciente hasta 15 s, porque la nativa repetiría un
  boleto ya usado. Si pedir el boleto da 401, deja de intentar y avisa a la página: la máquina vuelve a
  pedir su token.
- **Retención**: `TRACE_RETENTION_DAYS` (30). El barrido horario que ya borraba las tiras de fotos
  también purga el diario.
- **«Para el jurado»** en el README: cada criterio del reto, con la pantalla, el comando o la prueba
  donde se comprueba.

## Consecuencias

- Lo que se filtre de una URL de stream sirve como máximo 60 s y para una conexión.
- Los boletos viven en memoria: un reinicio los invalida y los clientes piden otros al reconectar.
- Web y API se despliegan juntas (misma imagen), así que quitar `?token=` no rompe ningún cliente. El
  agente nunca lo usó.

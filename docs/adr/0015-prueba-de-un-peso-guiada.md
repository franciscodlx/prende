# ADR 0015 — Prueba de $1 guiada, con diagnóstico

- Estado: aceptada · 2026-12-08

## Contexto

El reto pide «Prueba las notificaciones del banco antes de la demo». Hasta ahora esa prueba era una
lista en `docs/DEMO.md`. Si el aviso del banco no llegaba, nada decía por qué, aunque las causas
habituales son pocas y conocidas:

- la URL del webhook mal escrita en portal.pey.mx;
- el secreto `whsec_` de otra API key (Arranca y Prende usan llaves distintas);
- la API key equivocada o inactiva;
- el reloj del servidor desfasado (Standard Webhooks rechaza avisos fuera de la ventana de tiempo);
- o el pago que de verdad no se hizo.

Además, un aviso con firma inválida solo quedaba en el log: desde el operador era invisible.

## Decisión

- **Revisión previa** (`RunPreflight`, `GET /api/admin/preflight`):
  - recibe de `main/` solo la forma de la configuración, **nunca valores**;
  - revisa el modo, la API key, el secreto, la URL pública, la confirmación con Pey, los rechazos
    recientes y las máquinas;
  - cada punto dice qué hacer;
  - `ready` es falso si algo impediría verificar el cobro;
  - en simulador, lo que no aplica sale como aviso, no como error.
- **API key comprobada sin cargo**: `GET /transaction/{id inexistente}`. Un 404 (o 400/422) significa que
  Pey aceptó la llave; 401/403, que la rechazó; otra cosa, que no se pudo comprobar.
- **Avisos rechazados visibles**: la ruta del webhook registra cada `InvalidSignatureError` (hora y
  motivo) en el diagnóstico, en memoria. La revisión distingue «el secreto no coincide» de «el reloj está
  desfasado».
- **Pantalla `/operador/prueba`**:
  - muestra la revisión y la URL exacta del webhook, con botón para copiarla;
  - genera el cobro de prueba con la opción más barata de una máquina que pueda cumplir;
  - cronometra la espera y, cuando llega el aviso, evalúa sola: «Todo funciona», con la latencia aproximada
    del aviso (`bankToServerMs` en los rayos X, de `paidAt` de Pey a la llegada del webhook).
- **«Ya pagué y no pasa nada»**: concilia (Prende le pregunta a Pey) y `diagnose()` decide la causa con
  el recibo, los rayos X y los rechazos ocurridos desde el cobro:
  - pagado solo por conciliación, sin rechazos → el webhook no llega: revisa la URL;
  - pagado por conciliación con rechazos → secreto o reloj;
  - sin pagar → revisa tu app.

## Consecuencias

- La prueba con dinero real se hace en dos minutos y, si falla, dice dónde mirar.
- La comprobación de la API key hace una llamada a Pey cada vez que se abre la pantalla. Es una
  consulta, sin cargo.
- Los rechazos viven en memoria: se pierden al reiniciar. Basta para el día de la demo.
- La latencia es aproximada porque compara dos relojes (el de Pey y el del servidor).

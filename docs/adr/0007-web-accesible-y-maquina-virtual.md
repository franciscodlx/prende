# ADR 0007 — Web accesible servida por la API y máquina virtual en el navegador

- Estado: aceptada · 2026-12-07

## Contexto

La demo necesita pantallas para cuatro actores: la persona que compra (kiosco y recibo), la máquina, el
operador y el jurado. No hay hardware para cada uno de los cinco casos, y la experiencia debe poder usarse
con lector de pantalla, solo con teclado, con el pulgar y en modo oscuro.

## Decisión

- **Una SPA React** (`apps/web`, Vite) que la API sirve como estáticos (`WEB_DIST`): un solo origen, sin
  CORS, CSP estricta (`script-src 'self'`). Enrutador propio de ~40 líneas: `/`, `/k/:estación` (kiosco),
  `/r/:compra` (recibo), `/m/:estación` (máquina), `/operador`.
- **Máquina virtual** (`/m/:estación`): cualquier celular o tablet vieja se convierte en la pantalla de la
  máquina. Habla el mismo protocolo que `apps/device` (dedupe por id en `localStorage`, ack después de
  encender, apagado por reloj, recargas) y tiene un interruptor para simular fallas en la demo.
  Las estaciones de acceso por sesión muestran un teclado de código en lugar de la pantalla de trabajo.
- **Token de máquina en el fragmento** (`#token=…`): el fragmento no viaja al servidor ni queda en
  historiales de proxies; la página lo guarda en `sessionStorage` y lo borra de la URL. El stream SSE
  sí lo manda como `?token=` porque `EventSource` no admite encabezados (solo por HTTPS en producción).
- **Accesibilidad verificable**: axe (WCAG 2.2 AA + buenas prácticas) en E2E, en claro y oscuro, escritorio
  y celular. Un único anunciador `aria-live` para cambios que llegan por SSE; la cuenta regresiva se
  expone en palabras redondeadas al minuto (no cada segundo); el código de acceso se dicta dígito por
  dígito; botón «Leer en voz alta» (Web Speech API, es-MX); objetivos táctiles ≥ 48 px; sin animaciones
  de opacidad sobre texto y con `prefers-reduced-motion`.

## Consecuencias

- E2E corre con un solo worker: dos pantallas de la misma estación recibirían las mismas órdenes (igual
  que en la vida real).
- La lógica de la máquina virtual es pura (`lib/machine.ts`) y tiene pruebas unitarias.

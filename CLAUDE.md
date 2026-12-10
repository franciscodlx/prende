# CLAUDE.md — Prende

Hackatón México 2026, reto «Servicios que se activan solos»: pagas con CoDi (API de Pey) y la máquina
se enciende sola. Un motor para imprime al pagar, cabina de retratos, tiempo de uso, casillero y acceso
por sesión. Guía: `README.md`. Arquitectura: `docs/ARCHITECTURE.md`. Decisiones: `docs/adr/`.

## Reglas

- **Nunca `git commit` ni `git push`**: el usuario hace los commits. Al cerrar cada iteración, entrega el mensaje (Conventional Commits, en español) y cómo probar.
- **Secretos:** `.env` en la raíz (`PEY_API_KEY`, `PEY_WEBHOOK_SECRET`, `ADMIN_TOKEN`, `DEVICE_SECRET`). No lo leas ni imprimas valores; para comprobarlo revisa solo que exista o su longitud. Los tokens de máquina también son credenciales.
- **Dinero real:** `PEY_MODE=live` cobra de verdad (Pey no tiene sandbox). No ejecutes cobros live sin que el usuario lo pida.
- **Capas:** domain ← application ← (infrastructure | presentation) ← main. ESLint lo hace cumplir; no lo desactives.
- **Dinero en centavos** (`Money`) dentro del dominio; pesos solo en los bordes.
- **Idempotencia** (ADR 0002/0003): todo efecto de un pago va en `PaymentApplier`, dentro de la `UnitOfWork`; las órdenes a máquinas van a la bandeja de salida, nunca se mandan directo.
- Pey permite un webhook por API key: Prende usa una API key distinta a la de Arranca.

## Comandos (desde la raíz)

- `pnpm dev` (API, 7260) · `pnpm dev:web` (Vite, 7261) · `pnpm e2e` (Playwright en 7269, levanta su propio servidor) · `pnpm demo [estación]` · `pnpm device <estación>` · `pnpm device:token <estación>` · `pnpm check`.
- `pnpm --filter @prende/api test:coverage` · `pnpm container:smoke` (Docker, puerto 7268) · `pnpm smoke:live`.
- **Despliegue** (`docs/DESPLIEGUE.md`): no corras `deploy/deploy.sh` ni `deploy/install-device.sh` sin que el usuario lo pida (tocan el homelab y equipos reales). Con `NODE_ENV=production` la app exige `ADMIN_TOKEN`/`DEVICE_SECRET` propios: no lo relajes. `shellcheck deploy/*.sh` debe pasar (lo corre el CI).
- Web (`apps/web`): axe en E2E debe seguir limpio. Un solo anunciador `aria-live` (`lib/announcer.ts`); no agregues regiones vivas por componente ni animaciones de opacidad sobre texto. Las páginas no usan `fetch` directo: todo por `src/api.ts`. En E2E busca texto dentro de `main` (el anunciador duplica los mensajes).
- Celular como máquina (ADR 0009): todo actuador (`lib/phone.ts`) se detecta y es opcional; la máquina debe seguir funcionando sin linterna, cámara ni vibración. La cabina comprueba la cámara ANTES del ack. Las E2E usan la cámara falsa de Chromium (flags en `playwright.config.ts`).
- Catálogo (ADR 0010): las máquinas viven en la tabla `stations` (se siembra una vez con el catálogo demo o `STATIONS_FILE`). El id y el tipo de una estación nunca cambian, y no se borran: se pausan. Precios y opciones se editan sin tocar lo vendido.
- Fallas (ADR 0011): reintentar = orden NUEVA vía `issueCommand` (nunca reabrir la vieja); resolver deja `FAILED` + `resolution`. Máximo 3 intentos.
- Fila (ADR 0012): en máquinas exclusivas (`isExclusive`, hoy tiempo de uso) la orden de encender sale SOLO por `StationLine.admit`/`advance`; no emitas `activate` directo para ellas. `WAITING` = pagada, sin orden. En E2E usa `freshWasher()`; no compartas `lavadora-3` entre pruebas.
- Anti-abuso (ADR 0013): nunca guardes el celular completo (solo `phoneMasked` + `phoneKey` HMAC). La clave de cliente es `CF-Connecting-IP` porque el contenedor solo escucha en 127.0.0.1 tras el túnel; si algún día se expone directo, ese encabezado deja de ser confiable. Las pruebas suben los topes por entorno (helpers de integración y `playwright.config.ts`).
- Rayos X (ADR 0014): todo paso nuevo del flujo de pago que no sea `DomainEvent` se anota con `PaymentTrace.record` y se describe en `GetPaymentTrace` (con su barrera). El diario explica; nunca decidas nada leyéndolo.
- Prueba de $1 (ADR 0015): `RunPreflight` recibe solo la forma de la configuración (booleans/URL), nunca valores de secretos; mantenlo así. La comprobación de la API key es una consulta sin cargo (`getTransaction` de un id inexistente). La causa de una falla la decide `diagnose()` en `apps/web/src/lib/test-charge.ts`.
- Atoradas (ADR 0016): dar por fallida SIEMPRE cancela las órdenes pendientes (`cancelPendingFor`) en la misma UoW; un ack de una orden `CANCELLED` no enciende nada. En E2E `STUCK_AFTER_SECONDS=10` y las pruebas con máquina que se cae usan `freshPrinter()`.
- Streams (ADR 0017): ningún token en URLs. Streams autenticados = boleto de un solo uso (`StreamTickets`) o encabezado; en la web usa `useEventSource(api.operatorStream | api.machineStream(...))`.
- Pruebas: los servidores de integración escuchan en `127.0.0.1` (en `::` macOS dejaba que otro proceso robara el puerto: 404/400 intermitentes). `audit()` en E2E también falla si la página se desborda de lado.
- better-sqlite3 fijado en 12.4.1 (13.x truena con Node 22.12 en macOS).

# ADR 0008 — Despliegue en el homelab nitro-lab y agente de máquina como servicio

- Estado: aceptada · 2026-12-08

## Contexto

Pey necesita una URL HTTPS pública y estable para su webhook (uno por API key), y las máquinas
necesitan llegar al servidor desde cualquier red (la biblioteca, una lavandería) sin abrir puertos.
El homelab `nitro-lab` ya publica Arranca y match3 con su Cloudflare Tunnel, administrado desde el
panel de Cloudflare. A diferencia de Arranca, Prende tiene un segundo artefacto que se despliega
lejos del servidor: el agente que corre junto a cada máquina.

## Decisión

**Servidor**

- Imagen Docker multi-etapa (`node:22-bookworm-slim`). better-sqlite3 se compila en etapas con
  toolchain; la final no lleva compiladores, corre como `node` con `HEALTHCHECK`.
- Compose `prende` en `~/prende`, publicado solo en `127.0.0.1:7260`, con el volumen `prende_data`.
  Endurecido: sistema de archivos de solo lectura (SQLite vive en el volumen), `cap_drop: ALL`,
  `no-new-privileges` y logs rotados.
- La imagen pone `NODE_ENV=production`, y con eso la app **se niega a arrancar** sin `ADMIN_TOKEN` y
  `DEVICE_SECRET` propios (≥ 16), aunque esté en simulador. Así no queda una demo pública en la que
  cualquiera sea operador o máquina usando los secretos de desarrollo que están en el repo. El error
  nombra las variables y nunca muestra valores (exit 78).
- `deploy/deploy.sh` (patrón de Arranca): tar por SSH, build en el servidor y espera de `/healthz`.
  La primera vez genera `~/prende/.env` en simulador con secretos aleatorios; `--sync-env` copia el
  `.env` local (permisos 600).
- Ruta del túnel `prende.franciscodlx.dev → http://localhost:7260`, creada en el panel.

**Agente de máquina**

- Se compila a JavaScript (sin dependencias de ejecución) y corre con `node` como unidad systemd
  plantilla `prende-device@<estación>`, para tener varias estaciones en un mismo equipo. Usuario de
  sistema `prende`, `ProtectSystem=strict`, estado en `/var/lib/prende-device`.
- `deploy/install-device.sh` pide el token de la estación al servidor con el `ADMIN_TOKEN` (no hace
  falta conocer `DEVICE_SECRET` fuera del servidor). El token viaja por SSH directo a
  `/etc/prende-device/<estación>.env` (600, root) y nunca aparece en la línea de comandos.
- `ACTIVATE_CMD`/`STOP_CMD` se instalan como scripts aparte, porque `EnvironmentFile` de systemd no
  entiende comillas de shell.
- El agente tiene un **vigilante de latido**: el servidor manda un latido cada 25 s, y tras 60 s sin
  bytes el agente corta y reconecta. Sin esto, una conexión medio abierta (wifi caído, NAT que
  olvidó la sesión) dejaría la máquina «conectada» para siempre sin recibir órdenes.

**Verificación**

- `pnpm container:smoke` construye la imagen y comprueba que se niega a arrancar sin secretos. Luego
  la levanta endurecida con secretos desechables y corre el smoke completo (`pnpm smoke:live`): CSP,
  webhook con 401 propio, SSE sin buffer, canal de máquina con token y desfase de reloj. Lo corre el
  CI en el job `imagen`.
- CI desde el hub `franciscodlx/ci-projects` (`callers/prende`): calidad + cobertura + shellcheck, E2E
  con axe e imagen.

## Consecuencias

- No se abre ningún puerto a la red de la casa ni a la de la máquina; TLS y DNS los pone Cloudflare.
- El túnel sigue fuera de `infra/franciscodlx` (deuda compartida con Arranca y match3).
- Desplegar una versión nueva corta los SSE: los recibos y las máquinas reconectan solos, y las órdenes
  pendientes se reenvían al reconectar (bandeja de salida, ADR 0003).
- Cambiar `DEVICE_SECRET` invalida todos los tokens de máquina: hay que reinstalar cada agente.

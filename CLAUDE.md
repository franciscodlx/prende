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

- `pnpm dev` (API, 7260) · `pnpm demo [estación]` · `pnpm device <estación>` · `pnpm device:token <estación>` · `pnpm check`.
- `pnpm --filter @prende/api test:coverage`.
- better-sqlite3 fijado en 12.4.1 (13.x truena con Node 22.12 en macOS).

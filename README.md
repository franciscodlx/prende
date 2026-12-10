# Prende ⚡ — pagas con CoDi y la máquina se enciende sola

Hackatón México 2026 · reto **«Servicios que se activan solos»** con la API de [Pey](https://docs.pey.mx).

Un solo motor cubre los cinco casos del reto, porque son la misma idea con otra unidad:
**el pago compra una cantidad de algo que una máquina entrega sola.**

| Caso del reto            | Estación demo | Lo que compra el pago | Cómo se entrega                           |
| ------------------------ | ------------- | --------------------- | ----------------------------------------- |
| 06 Imprime al pagar      | `imprime`     | hojas                 | orden a la impresora                      |
| 07 Cabina de retratos    | `retratos`    | fotos                 | orden a la cabina                         |
| 08 Tiempo de uso         | `lavadora-3`  | minutos (recargables) | orden + reloj que corre al encender       |
| 09 Casillero de recogida | `casillero-a` | una apertura          | orden al relé de la puerta                |
| 10 Acceso por sesión     | `cowork`      | entradas              | código de 6 dígitos que valida la entrada |

## Para el jurado: dónde se ve cada criterio

En vivo: **https://prende.franciscodlx.dev** (kiosco: `/k/imprime`; operador: `/operador`). Guion de 3
minutos con dos celulares: [docs/DEMO.md](docs/DEMO.md).

| Lo que pide el reto                                  | Dónde se comprueba                                                                                                                                      |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Una pantalla, un cobro y una acción comprobable      | Kiosco `/k/:máquina` → recibo en vivo `/r/:id` → la máquina (`/m/:máquina` o el agente) enciende                                                        |
| Confirmar el pago en el servidor                     | Firma Standard Webhooks + `GET /transaction` antes de encender; se ve como «Pey confirmó el cargo» en **Rayos X** (`/operador/rayos-x/:referencia`)     |
| No cumplir dos veces el mismo cargo                  | `pnpm demo`: 3 avisos del banco → 1 orden. En Rayos X: «2 repeticiones detenidas» y qué barrera las detuvo. Pruebas: `activation-flow`, `payment-trace` |
| Probar las notificaciones del banco antes de la demo | **Prueba de $1 guiada** (`/operador/prueba`): revisa la configuración, cobra $1, cronometra el aviso y diagnostica si falla                             |
| El pago enciende una máquina, un acceso o un tiempo  | Los cinco casos en un motor (tabla de arriba); celulares como máquinas (cámara, linterna, lector de QR)                                                 |
| Accesible y fácil                                    | WCAG 2.2 AA con axe en cada E2E (claro/oscuro, escritorio/celular), voz, teclado, avisos en vivo                                                        |

Calidad: pruebas unitarias y de integración (Vitest), E2E con Playwright + axe, husky + commitlint, 17
ADRs, arquitectura limpia verificada por ESLint, imagen Docker endurecida y CI.

## Lo que lo hace distinto

- **Confirmado en el servidor, cumplido una sola vez.** Firma Standard Webhooks sobre el cuerpo crudo,
  re-consulta `GET /transaction/{id}` en Pey, libro de cargos por `transactionId`, una activación por
  compra y deduplicación por `webhook-id`. Tres entregas del mismo webhook = una impresión (lo prueba `pnpm demo`).
- **No te cobra si la máquina no puede cumplir.** Si la máquina está desconectada, el kiosco no emite el cobro.
- **Ni un corte de red pierde una activación.** La orden se guarda en la misma transacción que el pago
  (bandeja de salida) y se entrega «al menos una vez»; la máquina deduplica y confirma.
- **Tu tiempo empieza cuando la máquina enciende**, no cuando pagas. Y puedes **recargar minutos mientras corre**.
- **Si el webhook se pierde, la conciliación lo encuentra** preguntándole a Pey cada 20 s.
- **Cualquier aparato se vuelve máquina Prende**: el agente (`apps/device`) ejecuta un comando real
  (`lp`, un relé en una Raspberry Pi, un enchufe inteligente) y funciona detrás de NAT (solo conexiones salientes).
- **Accesible y verificado**: WCAG 2.2 AA con axe en claro y oscuro, escritorio y celular; compra solo con
  teclado; anuncios para lector de pantalla; «Leer en voz alta»; código de acceso dictado dígito por dígito;
  pago por QR o por notificación al celular para quien no puede escanear.
- **Cualquier celular viejo es la pantalla de una máquina**: `/m/:estación` habla el mismo protocolo que el agente.

## Empezar en 1 minuto (simulador, sin dinero real)

```bash
pnpm install
cp .env.example .env        # PEY_MODE=simulator por defecto
pnpm dev                    # API en http://localhost:7260
pnpm demo                   # en otra terminal: compra, paga 3 veces, enciende 1 vez
pnpm demo lavadora-3        # tiempo de uso
```

Con la web (iteración 2):

```bash
pnpm build && WEB_DIST=../web/dist pnpm dev   # todo en http://localhost:7260
# o en desarrollo: pnpm dev  +  pnpm dev:web  (Vite en http://localhost:7261)
```

| Pantalla        | Ruta            | Para quién                                               |
| --------------- | --------------- | -------------------------------------------------------- |
| Máquinas        | `/`             | escaparate de las cinco estaciones                       |
| Kiosco          | `/k/<estación>` | la persona elige, elige cómo pagar y paga                |
| Recibo en vivo  | `/r/<compra>`   | QR → «¡Se prendió!» → «¡Listo!», recargas, código        |
| Máquina virtual | `/m/<estación>` | celular/tablet junto a la máquina (o la demo)            |
| Operador        | `/operador`     | máquinas, activaciones en vivo, notificaciones del banco |

Para la demo: entra a `/operador` (token de desarrollo `dev-admin-token-prende`), abre «Pantalla de la
máquina» de una estación y su kiosco en otra pestaña o en tu celular.

Conecta una máquina «de verdad» (el agente):

```bash
pnpm device:token casillero-a                       # imprime DEVICE_TOKEN=...
DEVICE_TOKEN=... ACTIVATE_CMD='say "casillero abierto"' pnpm device casillero-a
```

## Modo live (dinero real) — dónde va tu API key de Pey

Todo vive en **`.env` en la raíz del repo** (está en `.gitignore`; nunca se commitea):

```bash
PEY_MODE=live
PEY_API_KEY=...             # portal.pey.mx → Desarrollador → API Keys
PEY_WEBHOOK_SECRET=whsec_...# se muestra UNA vez al crear el webhook
ADMIN_TOKEN=$(openssl rand -base64 24)
DEVICE_SECRET=$(openssl rand -base64 24)
PUBLIC_BASE_URL=https://prende.franciscodlx.dev
```

- Pey permite **un webhook por API key**: crea una API key propia para Prende y apunta su webhook a
  `https://prende.franciscodlx.dev/webhooks/pey`.
- Pey **no tiene sandbox**: prueba con las ofertas de $1 del catálogo demo.
- En el homelab el `.env` se copia al servidor con `deploy/deploy.sh --sync-env`, nunca por git.

## Despliegue (homelab nitro-lab)

```bash
pnpm container:smoke                                  # prueba la imagen tal como se despliega
deploy/deploy.sh                                      # servidor → https://prende.franciscodlx.dev
ACTIVATE_CMD='lp -n "$PRENDE_QUANTITY" /srv/prende/hoja.pdf' \
  deploy/install-device.sh pi@impresora.local imprime # agente como servicio junto a la máquina
pnpm smoke:live                                       # antes de la demo: webhook, SSE, máquinas, reloj
```

Imagen endurecida (solo lectura, sin capacidades) que **se niega a arrancar** con los secretos de
desarrollo. El agente corre como servicio systemd y reconecta solo, también tras una conexión medio
abierta. Guía paso a paso en [docs/DESPLIEGUE.md](docs/DESPLIEGUE.md).

## Comandos

| Comando                                   | Qué hace                                                       |
| ----------------------------------------- | -------------------------------------------------------------- |
| `pnpm dev`                                | API en modo watch (puerto 7260)                                |
| `pnpm demo [estación]`                    | recorrido completo contra el servidor                          |
| `pnpm device <estación>`                  | agente de máquina (`DEVICE_TOKEN`, `ACTIVATE_CMD`, `STOP_CMD`) |
| `pnpm device:token <estación>`            | token de la máquina de una estación                            |
| `pnpm check`                              | tipos + lint + formato + pruebas (lo corre husky en pre-push)  |
| `pnpm e2e`                                | Playwright + axe (levanta su propio servidor en 7269)          |
| `pnpm container:smoke`                    | construye la imagen, la levanta endurecida y corre el smoke    |
| `pnpm smoke:live`                         | comprueba producción sin mover dinero (`SMOKE_URL` opcional)   |
| `deploy/deploy.sh [--sync-env]`           | despliega en nitro-lab                                         |
| `deploy/install-device.sh <ssh> <est.>`   | instala el agente como servicio systemd                        |
| `pnpm --filter @prende/api test:coverage` | cobertura (umbral 85 % líneas)                                 |

## Roadmap por iteraciones

1. ✅ **Núcleo** — dominio de las 5 máquinas, cobro CoDi (QR y notificación), webhook verificado,
   idempotencia en capas, protocolo de máquina (SSE + ack + token por estación), recargas de tiempo,
   pases con código, conciliación, simulador de Pey, agente de máquina, pruebas, ADR 0001–0006.
2. ✅ **Web accesible** — kiosco por estación (`/k/:estación`), recibo en vivo (`/r/:id`), máquina virtual en
   el navegador (`/m/:estación`, para usar un celular o tablet viejo como pantalla de la máquina) y tablero del
   operador con diagnóstico de notificaciones; Playwright + axe (34 E2E), ADR 0007.
3. ✅ **Homelab** — imagen Docker endurecida que no arranca con secretos de desarrollo, compose y
   `deploy/deploy.sh` para nitro-lab tras el túnel de Cloudflare, agente como servicio systemd
   (`deploy/install-device.sh`) con vigilante de latido, `pnpm smoke:live` y `pnpm container:smoke`,
   CI desde el hub `franciscodlx/ci-projects`. ADR 0008.
4. ✅ **Celulares como máquinas** — sin hardware, el teléfono es la máquina:
   - la cámara frontal es la cabina de retratos (la tira llega al recibo y se borra en 24 h);
   - la linterna es el relé de la lavadora;
   - la vibración y el parpadeo abren el casillero;
   - la cámara trasera lee el QR del pase.

   Además: pantalla siempre encendida, cada máquina instalable como app, «Llévate este recibo» y el
   guion de la demo con el Motorola y el Huawei ([docs/DEMO.md](docs/DEMO.md)). ADR 0009.

5. ✅ **Operación sin código:**
   - el operador da de alta, edita y pausa máquinas desde `/operador`, sin JSON ni redespliegue;
   - **cartel imprimible** con QR (`/cartel/:id`): la máquina ya no necesita pantalla, porque quien
     pasa paga desde su celular;
   - ventas del día por máquina, con fallas y pagos incompletos, y exportación a CSV.

   ADR 0010.

6. ✅ **Atender fallas** — «Requieren atención» encabeza el operador: quien pagó y la máquina no
   cumplió se **reintenta** (orden nueva, sin cobrar otra vez, máximo 3 intentos) o se **atiende** con una
   nota que la persona ve en su recibo. Ventas separa fallas pendientes de atendidas. Pruebas más
   robustas: servidores de prueba en 127.0.0.1 y E2E que detectan desbordes en celular. ADR 0011.
7. ✅ **Una persona a la vez** — la lavadora ya no enciende dos usos encimados (antes, quien pagaba con la
   máquina en marcha le quitaba los minutos a quien la usaba). La fila vive en el servidor:
   - el kiosco avisa **antes de pagar** que está ocupada, qué lugar tendrías y a qué hora te toca;
   - el recibo dice «Estás en la fila» y luego **«¡Te toca!»** con voz y vibración;
   - los minutos empiezan a contar al encender, nunca mientras esperas;
   - con 5 personas esperando no se vende (sin cobrar).

   ADR 0012.

8. ✅ **Anti-abuso** — nadie usa Prende para molestar a otros antes de cobrar en vivo:
   - **tope por celular**: 3 cobros por notificación al mismo número en 10 min, aunque cambie de
     máquina (así nadie bombardea la app del banco de otra persona). Se guarda una huella HMAC, nunca el
     número;
   - **tope por cliente** (la IP real tras Cloudflare): 10 cobros por minuto;
   - **token del operador**: tras 10 intentos fallidos en 15 min, se bloquea un rato.

   Al llegar al tope, el kiosco lo explica y cambia solo a pagar con QR. ADR 0013.

9. ✅ **Rayos X de un pago** — el operador escribe la referencia del recibo y ve, en vivo, qué hizo
   Prende por dentro: el cobro, cada aviso del banco (también los repetidos que se descartaron), la
   confirmación con Pey, el pago aplicado una vez, la orden a la máquina y lo que respondió. Cada paso
   dice qué barrera contra «cumplir dos veces» actuó. `pnpm demo` imprime el enlace. ADR 0014.

10. ✅ **Prueba de $1 guiada** (`/operador/prueba`) — «prueba las notificaciones del banco antes de la
    demo» en una pantalla:
    - revisa la configuración sin mostrar secretos (incluida la API key, con una consulta sin cargo a
      Pey);
    - cobra $1 y cronometra el aviso del banco;
    - si el aviso no llega, pregunta a Pey y dice la causa: URL del webhook, secreto `whsec_` que no
      coincide, reloj desfasado o pago aún no hecho.

    Los avisos con firma inválida ahora quedan en el diagnóstico. ADR 0015.

11. ✅ **Nada se queda atorado** — si la máquina se cae justo después del pago, la orden queda sin
    confirmar:
    - tras 60 s aparece **primero** en «Requieren atención», y el recibo de la persona lo dice;
    - **Dar por fallida** cancela la orden: si la máquina vuelve, ya no la ejecuta. Así no se entrega
      dos veces lo que el operador ya devolvió. Luego se reintenta (orden nueva) o se atiende con nota;
    - **avisos al operador**: suena, se anuncia, la pestaña muestra la cuenta y, con permiso, llega un
      aviso del sistema.

    ADR 0016.

12. ✅ **Cierre**:
    - los streams ya no llevan el token del operador ni el de la máquina en la URL, sino un **boleto de
      un solo uso** (60 s);
    - el diario de rayos X se borra solo a los 30 días;
    - la sección «Para el jurado» une cada criterio del reto con dónde se comprueba.

    ADR 0017.

## Documentación

- [Arquitectura](docs/ARCHITECTURE.md)
- [Despliegue en el homelab](docs/DESPLIEGUE.md)
- [Demo con dos celulares](docs/DEMO.md)
- [Pitch para el jurado](docs/PITCH.md): guion cronometrado de 3 min y 1 min, presentaciones y preguntas probables
- [Decisiones (ADR)](docs/adr/)

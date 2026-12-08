# Despliegue en el homelab (nitro-lab)

```
Persona / Pey ──https──▶ Cloudflare (TLS, DNS) ──túnel nitro-lab──▶ cloudflared (host)
                                                        └──▶ 127.0.0.1:7260 → contenedor prende → /data/prende.db
Máquina (Pi, mini PC) ──https (SSE saliente)──▶ Cloudflare ──▶ mismo contenedor
```

Las máquinas solo hacen conexiones **salientes**: funcionan detrás del router de cualquier red, sin
abrir puertos. Decisión completa en [ADR 0008](adr/0008-despliegue-homelab-y-agente-como-servicio.md).

## 1. Publicar la ruta en el túnel (una vez, en el panel)

Cloudflare → **Networks → Tunnels → nitro-lab → Routes → Add route → Published application**:

| Campo     | Valor                     |
| --------- | ------------------------- |
| Subdomain | `prende`                  |
| Domain    | `franciscodlx.dev`        |
| Service   | `HTTP` · `localhost:7260` |

Queda junto a `arranca.franciscodlx.dev → localhost:7250`. Cloudflare crea solo el CNAME y el certificado.

## 2. Desplegar en modo simulador (sin dinero real)

```bash
cd ~/Dev/hackathon/prende
pnpm container:smoke        # opcional: prueba la imagen en tu Mac tal como se despliega
deploy/deploy.sh            # o deploy/deploy.sh franciscodlx@<ip-de-nitro-lab>
```

1. Copia las fuentes a `~/prende/src`.
2. La primera vez crea `~/prende/.env` en simulador, con `ADMIN_TOKEN` y `DEVICE_SECRET` aleatorios.
   La imagen **no arranca** con los secretos de desarrollo.
3. Construye la imagen allá, levanta el contenedor y espera `/healthz`.

El token del operador está en el servidor: `ssh franciscodlx@nitro-lab 'grep ADMIN_TOKEN ~/prende/.env'`.
Abre `https://prende.franciscodlx.dev/operador` y, desde ahí, «Pantalla de la máquina» de cada estación
(un celular o tablet viejos sirven de máquina).

## 3. Conectar una máquina real (agente como servicio)

En el equipo junto a la máquina (Raspberry Pi OS, Debian/Ubuntu, con Node 22+ y sudo):

```bash
# impresora: imprime N copias de la hoja de la demo
ACTIVATE_CMD='lp -n "$PRENDE_QUANTITY" /srv/prende/hoja.pdf' \
  deploy/install-device.sh pi@impresora.local imprime

# lavadora por tiempo: relé en el GPIO 17 (encender al pagar, apagar al terminar)
ACTIVATE_CMD='pinctrl set 17 op dh' STOP_CMD='pinctrl set 17 op dl' \
  deploy/install-device.sh pi@lavadora.local lavadora-3
```

El script pide tu `ADMIN_TOKEN` sin mostrarlo (o tómalo de la variable de entorno), obtiene del servidor
el token de la estación y deja corriendo `prende-device@<estación>`, que arranca con el equipo y reconecta
solo. Los comandos reciben `PRENDE_KIND`, `PRENDE_LABEL`, `PRENDE_QUANTITY` y `PRENDE_ACTIVATION`.

```bash
ssh pi@impresora.local 'journalctl -fu prende-device@imprime'
```

## 4. Registrar el webhook en Pey

Usa una **API key propia de Prende** (Pey permite un webhook por API key y el de Arranca ya está tomado).
portal.pey.mx → **Desarrollador** → engrane de la API key → **URL del Webhook**:

```
https://prende.franciscodlx.dev/webhooks/pey
```

**Crear Secreto de Webhook** → copia el `whsec_…` en ese momento (se muestra una sola vez) y pégalo en tu
`.env` local como `PEY_WEBHOOK_SECRET`.

## 5. Pasar a dinero real

En tu `.env` local:

```dotenv
PEY_MODE=live
PEY_API_KEY=...                  # la de Prende
PEY_WEBHOOK_SECRET=whsec_...     # la del paso 4
ADMIN_TOKEN=...                  # openssl rand -base64 24
DEVICE_SECRET=...                # copia el del servidor si ya instalaste agentes (si cambia, se reinstalan)
PEY_CONFIRM_TRANSACTIONS=true
```

```bash
deploy/deploy.sh --sync-env      # copia tu .env al servidor (permisos 600) y redepliega
```

En `live` la app no arranca si falta la API key, si el secreto no empieza con `whsec_` o si algún token
tiene menos de 16 caracteres. Revisa con
`ssh franciscodlx@nitro-lab 'cd ~/prende && docker compose -f src/deploy/compose.yaml logs --tail 30 app'`.

## 6. Probar las notificaciones del banco antes de la demo

0. `pnpm smoke:live` desde tu Mac. Usa el `ADMIN_TOKEN` del `.env` local, que solo coincide con el del
   servidor si desplegaste con `--sync-env`. Si no, pásale el del servidor sin mostrarlo:
   `ADMIN_TOKEN="$(ssh franciscodlx@nitro-lab 'sed -n "s/^ADMIN_TOKEN=//p" ~/prende/.env')" pnpm smoke:live`. Comprueba sin mover dinero que el
   webhook llega a la app a través de Cloudflare, que los SSE de pantallas y máquinas no se quedan en un
   buffer, qué máquinas están en línea y el desfase de reloj.
1. Conecta la máquina (agente o pantalla `/m/imprime`) y abre `/operador`.
2. En `/k/imprime` compra **1 hoja ($1)** y paga con el QR desde tu app bancaria.
3. El recibo debe pasar a «¡Se prendió!» y la máquina imprimir **una** vez. En el operador:
   «Pago por QR → ✓ aplicado».
4. En portal.pey.mx → **Webhook Logs**: respuesta `200 {"outcome":"applied"}`; si Pey reintenta, las
   siguientes deben responder `duplicate`.
5. Si el banco cobró pero el panel no muestra la entrega, pulsa **Conciliar ahora** (también corre sola
   cada 20 s). Si así se enciende, el problema está en la entrega del webhook:

| Síntoma en Webhook Logs      | Causa probable                                                                                        |
| ---------------------------- | ----------------------------------------------------------------------------------------------------- |
| `401 INVALID_SIGNATURE`      | `PEY_WEBHOOK_SECRET` no corresponde al webhook actual (se rotó o se copió mal).                       |
| `503 unconfirmed`            | `GET /transaction/{id}` aún no da `PAID`. Pey reintenta y debería aplicarse.                          |
| `403` / página de Cloudflare | Bot Fight Mode o el WAF bloquea el POST de Pey. Agrega una regla _Skip_ para la ruta `/webhooks/pey`. |
| `200 unmatched`              | El pago no corresponde a ninguna compra de Prende (por ejemplo, un QR creado en otro sistema).        |

Si al cobrar responde **409 `STATION_OFFLINE`**, la máquina no está conectada: Prende no cobra lo que no
puede cumplir.

## Operación

```bash
ssh franciscodlx@nitro-lab
cd ~/prende
docker compose -f src/deploy/compose.yaml ps
docker compose -f src/deploy/compose.yaml logs -f app
docker compose -f src/deploy/compose.yaml down       # apagar (los datos quedan en el volumen prende_data)
```

Respaldo de la base (con WAL, usa la API de respaldo de SQLite, no `cp`):

```bash
docker compose -f src/deploy/compose.yaml exec -w /app/apps/api app node -e \
  "new (require('better-sqlite3'))('/data/prende.db').backup('/data/respaldo.db').then(()=>console.log('ok'))"
docker run --rm -v prende_data:/data -v "$PWD":/out alpine cp /data/respaldo.db /out/
```

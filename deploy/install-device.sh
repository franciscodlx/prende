#!/usr/bin/env bash
# Instala el agente de máquina en el equipo que está junto a la máquina (Raspberry Pi, mini PC, la
# laptop de la impresora…), como servicio systemd que arranca solo y reconecta solo.
#   deploy/install-device.sh <destino-ssh> <estación> [url-de-prende]
#   ej.: ACTIVATE_CMD='lp -n "$PRENDE_QUANTITY" /srv/hoja.pdf' deploy/install-device.sh pi@impresora.local imprime
#
# Requisitos en el equipo: Linux con systemd, Node 22+ y sudo.
# El token de la estación se pide al servidor con tu ADMIN_TOKEN (variable de entorno o se pregunta
# sin eco); viaja por SSH directo al archivo /etc/prende-device/<estación>.env (600) y no se imprime.
# ACTIVATE_CMD / STOP_CMD (opcionales) son comandos de shell; sin ellos el agente solo simula.
set -euo pipefail
TARGET="${1:?destino-ssh, ej. pi@impresora.local}"
STATION="${2:?estación, ej. imprime}"
URL="${3:-https://prende.franciscodlx.dev}"
URL="${URL%/}"
[[ "$STATION" =~ ^[a-z0-9-]+$ ]] || { echo "Estación inválida: $STATION"; exit 2; }
cd "$(dirname "$0")/.."

if [ -z "${ADMIN_TOKEN:-}" ]; then
  read -rsp "ADMIN_TOKEN del operador de $URL: " ADMIN_TOKEN
  echo
fi
echo "→ pidiendo el token de «$STATION» a $URL"
TOKEN=$(curl -sf -H "Authorization: Bearer $ADMIN_TOKEN" "$URL/api/admin/stations/$STATION/device" |
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).token))') ||
  { echo "No se pudo obtener el token (¿ADMIN_TOKEN o estación incorrectos?)"; exit 1; }

echo "→ compilando el agente"
pnpm --filter @prende/device build >/dev/null

echo "→ copiando a $TARGET"
COPYFILE_DISABLE=1 tar czf - -C apps/device package.json dist |
  ssh "$TARGET" 'rm -rf /tmp/prende-device && mkdir -p /tmp/prende-device && tar xzf - -C /tmp/prende-device'
scp -q deploy/prende-device@.service "$TARGET:/tmp/prende-device/"

# El .env viaja por stdin (nunca en la línea de comandos ni en logs).
{
  echo "PRENDE_URL=$URL"
  echo "DEVICE_TOKEN=$TOKEN"
  if [ -n "${ACTIVATE_CMD:-}" ]; then echo "ACTIVATE_CMD=/etc/prende-device/$STATION.activate"; fi
  if [ -n "${STOP_CMD:-}" ]; then echo "STOP_CMD=/etc/prende-device/$STATION.stop"; fi
} | ssh "$TARGET" "umask 077; cat > /tmp/prende-device/agent.env"
# Los comandos van a scripts aparte: EnvironmentFile de systemd no entiende comillas de shell.
for hook in ACTIVATE_CMD:activate STOP_CMD:stop; do
  var=${hook%%:*}; ext=${hook##*:}
  if [ -n "${!var:-}" ]; then
    # shellcheck disable=SC2029 # $ext se expande aquí a propósito
    printf '#!/bin/sh\n# Variables: PRENDE_KIND PRENDE_LABEL PRENDE_QUANTITY PRENDE_ACTIVATION\n%s\n' "${!var}" |
      ssh "$TARGET" "cat > /tmp/prende-device/$ext.sh"
  fi
done

ssh -t "$TARGET" STATION="$STATION" bash -s <<'REMOTE'
set -euo pipefail
command -v node >/dev/null || { echo "Falta Node 22+ en el equipo"; exit 1; }
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' || { echo "Se necesita Node 22+"; exit 1; }
S=/tmp/prende-device
id prende >/dev/null 2>&1 || sudo useradd --system --no-create-home --shell /usr/sbin/nologin prende
sudo rm -rf /opt/prende-device && sudo mkdir -p /opt/prende-device /etc/prende-device
sudo cp -r "$S/package.json" "$S/dist" /opt/prende-device/
sudo install -m 600 -o root -g root "$S/agent.env" "/etc/prende-device/$STATION.env"
for ext in activate stop; do
  [ -f "$S/$ext.sh" ] && sudo install -m 755 -o root -g root "$S/$ext.sh" "/etc/prende-device/$STATION.$ext"
done
sudo install -m 644 "$S/prende-device@.service" /etc/systemd/system/
rm -rf "$S"
sudo systemctl daemon-reload
sudo systemctl enable --now "prende-device@$STATION"
sudo systemctl restart "prende-device@$STATION"
sleep 3
sudo journalctl -u "prende-device@$STATION" -n 5 --no-pager
REMOTE
echo "→ listo. Logs: ssh $TARGET 'journalctl -fu prende-device@$STATION'"

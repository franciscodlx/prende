#!/usr/bin/env bash
# Prueba de la imagen tal como se despliega: construye, la levanta endurecida (solo lectura, sin
# capacidades) con secretos desechables, espera el HEALTHCHECK y corre el smoke completo contra ella.
#   deploy/container-smoke.sh            # local o en CI (pnpm container:smoke)
set -euo pipefail
cd "$(dirname "$0")/.."
NAME=prende-smoke
PORT=${SMOKE_PORT:-7268}
ADMIN_TOKEN=$(openssl rand -hex 24)
DEVICE_SECRET=$(openssl rand -hex 32)
export ADMIN_TOKEN

cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT
cleanup

echo "→ construyendo la imagen"
docker build -q -t prende:smoke . >/dev/null

echo "→ sin secretos debe negarse a arrancar"
if docker run --rm prende:smoke >/dev/null 2>&1; then
  echo "✗ arrancó con los secretos públicos de desarrollo"; exit 1
fi
echo "✓ se negó"

echo "→ levantando endurecida en 127.0.0.1:$PORT"
docker run -d --name "$NAME" --read-only --tmpfs /tmp --cap-drop ALL \
  --security-opt no-new-privileges:true -p "127.0.0.1:$PORT:7260" \
  -e ADMIN_TOKEN -e DEVICE_SECRET="$DEVICE_SECRET" prende:smoke >/dev/null
for _ in $(seq 1 30); do
  [ "$(docker inspect -f '{{.State.Health.Status}}' "$NAME")" = healthy ] && break
  sleep 2
done
[ "$(docker inspect -f '{{.State.Health.Status}}' "$NAME")" = healthy ] ||
  { echo "✗ no quedó healthy"; docker logs --tail 40 "$NAME"; exit 1; }
echo "✓ healthy"

SMOKE_URL="http://127.0.0.1:$PORT" pnpm --filter @prende/api exec tsx scripts/smoke-live.ts

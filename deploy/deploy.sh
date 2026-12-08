#!/usr/bin/env bash
# Despliega Prende en el homelab: copia las fuentes, construye la imagen allá y reinicia.
#   deploy/deploy.sh [destino-ssh] [--sync-env]
#     destino-ssh  por defecto franciscodlx@nitro-lab
#     --sync-env   copia TU .env local al servidor (~/prende/.env, permisos 600). Úsalo al pasar a
#                  modo live; nunca se imprime su contenido.
# La primera vez, si no hay .env en el servidor, se crea uno en modo simulador con ADMIN_TOKEN y
# DEVICE_SECRET aleatorios (la imagen no arranca con los secretos públicos de desarrollo).
set -euo pipefail
TARGET="franciscodlx@nitro-lab"
SYNC_ENV=false
for arg in "$@"; do
  case "$arg" in
    --sync-env) SYNC_ENV=true ;;
    *) TARGET="$arg" ;;
  esac
done
cd "$(dirname "$0")/.."

echo "→ copiando fuentes a $TARGET:~/prende/src"
COPYFILE_DISABLE=1 tar czf - --exclude=node_modules --exclude=dist --exclude='.data' --exclude='*.test.ts' \
  package.json pnpm-lock.yaml pnpm-workspace.yaml Dockerfile .dockerignore \
  apps/api/package.json apps/api/tsconfig.json apps/api/tsconfig.build.json apps/api/src \
  apps/web/package.json apps/web/tsconfig.json apps/web/vite.config.ts apps/web/index.html apps/web/public apps/web/src \
  apps/device/package.json \
  deploy/compose.yaml |
  ssh "$TARGET" 'rm -rf ~/prende/src && mkdir -p ~/prende/src && tar xzf - -C ~/prende/src'

if $SYNC_ENV; then
  [ -f .env ] || { echo "No hay .env local"; exit 1; }
  echo "→ copiando .env local al servidor (permisos 600)"
  ssh "$TARGET" 'umask 077; cat > ~/prende/.env' < .env
fi

echo "→ construyendo y levantando"
ssh "$TARGET" bash -s <<'REMOTE'
set -euo pipefail
cd ~/prende
if [ ! -f .env ]; then
  umask 077
  {
    echo "PEY_MODE=simulator"
    echo "ADMIN_TOKEN=$(openssl rand -hex 24)"
    echo "DEVICE_SECRET=$(openssl rand -hex 32)"
  } > .env
  echo "  .env creado en modo simulador. Tu ADMIN_TOKEN: ssh al servidor y 'grep ADMIN_TOKEN ~/prende/.env'"
fi
docker compose -f src/deploy/compose.yaml up -d --build
for i in $(seq 1 40); do
  if curl -sf http://127.0.0.1:7260/healthz >/dev/null; then
    echo "  arriba: $(curl -s http://127.0.0.1:7260/healthz)"; exit 0
  fi
  sleep 2
done
echo "  no respondió; últimos logs:"; docker compose -f src/deploy/compose.yaml logs --tail 50 app; exit 1
REMOTE

echo "→ público: $(curl -s -o /dev/null -w '%{http_code}' https://prende.franciscodlx.dev/healthz) en https://prende.franciscodlx.dev/healthz"

# Imagen única: API + web compilada. Contexto = raíz del repo.
#   docker build -t prende .
# better-sqlite3 es nativo: se compila (o baja su prebuild) en etapas con toolchain y solo se copia
# el resultado a la imagen final, que no lleva compiladores. El agente de máquina (apps/device)
# NO va aquí: corre junto al hardware (deploy/install-device.sh).

FROM node:22-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/* && npm install -g pnpm@12.4.2 && npm cache clean --force
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/device/package.json apps/device/

# Dependencias de producción de la API (incluye el binario de better-sqlite3).
FROM base AS deps
RUN pnpm install --frozen-lockfile --prod --filter "@prende/api..."

# Compilación de web y API.
FROM base AS build
RUN pnpm install --frozen-lockfile --filter "@prende/api..." --filter "@prende/web..."
COPY apps/api apps/api
COPY apps/web apps/web
RUN pnpm --filter @prende/web build && pnpm --filter @prende/api build

FROM node:22-bookworm-slim
ENV NODE_ENV=production PORT=7260 DATABASE_PATH=/data/prende.db WEB_DIST=/app/apps/web/dist
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY --from=deps /app/apps/api/node_modules apps/api/node_modules
COPY apps/api/package.json apps/api/
COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/apps/web/dist apps/web/dist
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 7260
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:7260/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--enable-source-maps", "apps/api/dist/src/main/server.js"]

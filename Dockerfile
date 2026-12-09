# Production image for the game process and the optional gateway.
#
# The server runs TypeScript directly on Node 24 (type stripping), so the runtime
# stage keeps `server/`, `shared/` and `migrations/` instead of a compiled copy.
# The client is built once in the build stage.
#
#   docker build -t age-of-the-multiverse .
#   docker run --env-file .env -p 8787:8787 -v aotm-data:/data age-of-the-multiverse
#
# This file is reviewed configuration; it was not built in the development
# environment (no Docker daemon was available).

FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787 \
    MULTIVERSE_DB=/data/multiverse.db \
    MULTIVERSE_DIST=/app/dist \
    LOG_LEVEL=info
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY --from=build /app/server ./server
COPY --from=build /app/shared ./shared
COPY --from=build /app/migrations ./migrations
COPY --from=build /app/scripts ./scripts
RUN mkdir -p /data && chown -R node:node /data /app
USER node
VOLUME ["/data"]
EXPOSE 8787
# The probe is the same check a load balancer uses; it also verifies identity.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node --no-warnings scripts/probe.mjs "http://127.0.0.1:${PORT}" || exit 1
CMD ["node", "--no-warnings", "server/index.ts"]

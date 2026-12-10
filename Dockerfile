# Production image for Cloud Run (linux/amd64).
# Service: node dist/server.js (default). Migration job: node dist/migrate.js. Sweep job: node dist/sweep.js.

FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS build
WORKDIR /src
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile
ARG VITE_DATA_REGION=europe-west1
RUN pnpm build
# Production dependencies of the API only; the engine is bundled into dist.
RUN pnpm --filter @skillcheck/api deploy --prod /out

FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070
ENV NODE_ENV=production WEB_DIST=/app/web PORT=8080
WORKDIR /app
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /src/apps/api/dist ./dist
COPY --from=build /src/apps/web/dist ./web
USER node
EXPOSE 8080
CMD ["node", "dist/server.js"]

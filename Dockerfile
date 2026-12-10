# Production image for Cloud Run (linux/amd64).
# Service: node dist/server.js (default). Migration job: node dist/migrate.js. Sweep job: node dist/sweep.js.

FROM node:25-bookworm-slim@sha256:81db02c4b671288a03915da9534dbd54f96d0e7c24d80ccc54f5b36b2e684370 AS build
WORKDIR /src
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile
ARG VITE_DATA_REGION=europe-west1
RUN pnpm build
# Production dependencies of the API only; the engine is bundled into dist.
RUN pnpm --filter @skillcheck/api deploy --prod /out

FROM node:25-bookworm-slim@sha256:81db02c4b671288a03915da9534dbd54f96d0e7c24d80ccc54f5b36b2e684370
ENV NODE_ENV=production WEB_DIST=/app/web PORT=8080
WORKDIR /app
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /src/apps/api/dist ./dist
COPY --from=build /src/apps/web/dist ./web
USER node
EXPOSE 8080
CMD ["node", "dist/server.js"]

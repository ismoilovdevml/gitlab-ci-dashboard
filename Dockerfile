FROM node:24-alpine AS base

# ---------------------------------------------------------------------------
# Dependencies (full install, needed to build)
# ---------------------------------------------------------------------------
FROM base AS deps
# openssl lets the Prisma engines postinstall pick the right schema engine binary.
RUN apk add --no-cache libc6-compat openssl
WORKDIR /app

COPY package.json package-lock.json .npmrc ./
RUN npm ci --no-audit --no-fund

# ---------------------------------------------------------------------------
# Build
# ---------------------------------------------------------------------------
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .

ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production

# `npm run build` runs `prisma generate` and `next build` (standalone output).
RUN npm run build

# The migrate and seed scripts are bundled to plain JavaScript (no tsx at runtime), and only
# the packages they need (Prisma CLI and client, the pg adapter, bcryptjs) plus their own
# dependencies are collected, instead of shipping the whole dev install.
RUN npm run build:db-scripts \
 && node scripts/collect-runtime-deps.mjs build/db-runtime \
      prisma @prisma/client @prisma/adapter-pg pg bcryptjs .prisma/client

# ---------------------------------------------------------------------------
# Runtime
# ---------------------------------------------------------------------------
FROM base AS runner
WORKDIR /app

# The Prisma schema engine (migrations) links against OpenSSL.
RUN apk add --no-cache openssl

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
# No Prisma update checks or telemetry from the container.
ENV CHECKPOINT_DISABLE=1
ENV PRISMA_HIDE_UPDATE_MESSAGE=1
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

RUN addgroup --system --gid 1001 nodejs \
 && adduser --system --uid 1001 --ingroup nodejs nextjs

# Application code stays owned by root and read-only for the runtime user.
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
# Merged into the traced node_modules of the standalone server.
COPY --from=builder /app/build/db-runtime/node_modules ./node_modules

# Bundled migrate/seed scripts sit next to the schema: migrate.js resolves schema.prisma,
# legacy/ and prisma.config.ts relative to its own directory.
COPY --from=builder /app/build/prisma/ ./prisma/
COPY --from=builder /app/prisma/schema.prisma ./prisma/schema.prisma
COPY --from=builder /app/prisma/migrations ./prisma/migrations
COPY --from=builder /app/prisma/legacy ./prisma/legacy
COPY --from=builder /app/prisma.config.ts ./prisma.config.ts
COPY --from=builder --chmod=0755 /app/scripts/docker-entrypoint.sh ./scripts/docker-entrypoint.sh

# The only place the server writes to: the fetch/image cache.
RUN mkdir -p .next/cache && chown nextjs:nodejs .next/cache

USER nextjs

EXPOSE 3000

# Healthy once the server answers and the database is reachable. The start period covers
# migrations on first start. Uses node because the image has no curl.
HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

# Migrates the database and seeds the admin user before any command, including a
# `command:` override from older compose files.
ENTRYPOINT ["/app/scripts/docker-entrypoint.sh"]
CMD ["node", "server.js"]

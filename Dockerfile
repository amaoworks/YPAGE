FROM node:24-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

COPY package.json pnpm-lock.yaml ./
RUN corepack enable && pnpm install --frozen-lockfile

COPY next.config.ts tsconfig.json ./
COPY src ./src
RUN pnpm build

FROM node:24-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000 YPAGE_DB_PATH=/app/data/ypage.db

COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build /app/src/app/fonts/OFL.txt ./licenses/geist/OFL.txt
COPY --chmod=755 scripts/docker-entrypoint.sh /usr/local/bin/ypage-entrypoint
RUN command -v setpriv && mkdir -p /app/data && chown node:node /app/data

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
ENTRYPOINT ["ypage-entrypoint"]
CMD ["node", "server.js"]

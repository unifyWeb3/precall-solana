# Worker loop container (the always-on tick process; see docs in README "How to run").
# Build:  docker build -t precall-worker .
# Run:    docker compose up -d        (secrets are mounted at runtime, never baked in)
#
# Runtime mounts expected by the loop (see docker-compose.yml):
#   .env      -> PREC..._ENV_FILE (default /run/secrets/precall.env)
#   keys/     -> /app/keys          (devnet keypairs; gitignored, never in the image)
#   run/      -> /app/run           (lease lockfile; must persist across restarts of one instance)
#   apps/worker/cache -> writable   (ESPN summary + LLM caches)
FROM node:22-slim

ENV PNPM_HOME=/pnpm
ENV PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /app

# Manifests first for layer caching; workspace-filtered install of the worker graph only.
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/worker/package.json apps/worker/package.json
COPY packages/sdk/package.json packages/sdk/package.json
RUN pnpm install --frozen-lockfile --filter @precall/worker...

# Sources the loop imports (layout matters: relative imports walk apps/worker <-> packages <-> scripts).
COPY tsconfig.json tsconfig.base.json ./
COPY apps/worker apps/worker
COPY packages/sdk packages/sdk
COPY scripts scripts
RUN mkdir -p run apps/worker/cache

ENTRYPOINT ["pnpm", "exec", "tsx", "apps/worker/src/bin/loop.ts"]

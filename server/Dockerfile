# server/Dockerfile
# -----------------------------------------------------------------------------
# WHY THIS FILE EXISTS
#   Until now the only way to run this service was to install Node and
#   PostgreSQL by hand and hope the versions matched. That is fine on a laptop
#   and unreproducible on a server: the box that works and the box that does
#   not differ in ways nobody wrote down.
#
#   This pins the runtime, so the image that passed CI is the image that runs.
#
# WHY MULTI-STAGE
#   The build needs devDependencies (prisma's CLI generates the client). The
#   runtime does not. Keeping them apart means the shipped image carries no
#   build toolchain and no test framework — a smaller image and a smaller
#   attack surface. The generated Prisma client is copied forward because it
#   is a build OUTPUT, not a dependency.
#
# WHY NOT ALPINE
#   Prisma's query engine needs OpenSSL and glibc. It can be made to work on
#   Alpine with musl-specific binaries, and it is a recurring source of
#   "works locally, dies in production" engine-not-found errors. Debian slim
#   costs about 40MB more and removes the whole class of problem.

# ---------------------------------------------------------------- build stage
FROM node:22-bookworm-slim AS build

WORKDIR /app

# Copied on their own first, so this layer is cached and `npm ci` only re-runs
# when the dependencies actually change — not on every source edit.
COPY package.json package-lock.json ./

# `npm ci` rather than `npm install`: it installs exactly the lockfile and
# fails if the lockfile and package.json disagree, which is a bug worth
# failing the build on rather than silently resolving.
RUN npm ci

# The schema is needed before `prisma generate`, and separately from the rest
# of the source so a change to a controller does not invalidate this layer.
COPY prisma ./prisma
RUN npx prisma generate

COPY . .

# Strip devDependencies from node_modules in place. The generated client under
# node_modules/.prisma survives, which is why generate runs before this.
RUN npm prune --omit=dev

# -------------------------------------------------------------- runtime stage
FROM node:22-bookworm-slim AS runtime

# tini reaps zombies and forwards signals. Without an init, SIGTERM reaches
# npm rather than node, the server never runs its shutdown handler, and every
# deploy ends in a 10-second kill instead of a clean close.
# curl is for the healthcheck below.
RUN apt-get update \
 && apt-get install -y --no-install-recommends tini curl openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
WORKDIR /app

# The image already provides an unprivileged `node` user. A process that does
# not need root should not have it: a container escape from a root process is
# a root escape.
COPY --from=build --chown=node:node /app /app

# Attachments land here when STORAGE_DRIVER=local. It must exist and be
# writable by the runtime user BEFORE a volume is mounted over it, or the
# first upload fails with EACCES on a host-mounted directory owned by root.
RUN mkdir -p /app/uploads && chown -R node:node /app/uploads

USER node

EXPOSE 5000

# Hits the real endpoint, which checks database connectivity rather than just
# whether the process is alive. A container that is up but cannot reach
# PostgreSQL is not healthy, and compose should not send it traffic.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS http://localhost:5000/health || exit 1

ENTRYPOINT ["/usr/bin/tini", "--"]

# Migrations run here rather than in the image build, because a build has no
# database to migrate. Running them at start means a deploy can never serve
# an old schema against new code — the container refuses to start instead.
CMD ["sh", "-c", "npx prisma migrate deploy && node src/server.js"]

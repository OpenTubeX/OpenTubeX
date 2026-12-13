# The web bundle is the same on every architecture, so build it once on the
# build host and copy it into each platform's Caddy image.
FROM --platform=$BUILDPLATFORM node:24.23.0-alpine@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54 AS build

# Embedded as the build commit, since the build context has no .git directory
ARG GITHUB_SHA=""
ENV GITHUB_SHA=$GITHUB_SHA \
    OPENTUBEX_SELF_HOSTED=true

WORKDIR /app
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches patches
# Install scripts only fetch Electron and Git hooks, which the web build doesn't use
RUN pnpm install --frozen-lockfile --ignore-scripts

COPY _icons _icons
COPY _scripts _scripts
COPY src src
COPY static static
RUN pnpm run pack:web

FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0

COPY docker/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/dist/web /srv

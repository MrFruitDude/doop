# ---- build the client ----
FROM oven/bun:1.4.5 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun scripts/register-addons.mjs

# Vite inlines these at build time, so they must be present *here*, not at
# runtime — without them the bundle ships with analytics silently disabled.
# Railway matches these ARG names against the service variables and passes
# them in; Docker exposes them to RUN, which is where vite reads them.
# The project key is a public, write-only token that ships to every visitor
# in the JS bundle regardless; it is not a secret.
# VITE_POSTHOG_HOST is deliberately left unset: the client then defaults to
# the same-origin /relay proxy, which is what defeats ad blockers. Setting
# it to a posthog.com host would bypass the relay and resurrect blocking.
ARG VITE_POSTHOG_KEY
ARG VITE_POSTHOG_HOST
# comma-separated email domains whose sessions skip replay (operator accounts)
ARG VITE_POSTHOG_INTERNAL_DOMAINS

RUN bun run build

# ---- runtime dependencies ----
# Installed by bun, but into a plain node_modules the Node runtime below reads
# directly — bun is the package manager here, not the runtime.
FROM oven/bun:1.4.5 AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

# ---- runtime ----
# Node, not bun: the server runs on Node, and puppeteer-core, PGlite and ws
# are exercised on Node in CI and in every dev session.
FROM node:26.15.1-slim
WORKDIR /app

# Chromium for get_frame_screenshot (puppeteer-core drives the system browser).
# Its fonts are what screenshots, thumbnails and PDF exports fall back to when a
# frame's own font lacks a glyph: Liberation for the metric-compatible basics,
# DejaVu for symbols (arrows, geometric shapes, dingbats; without it ✕ □ ⟶ draw
# as empty boxes and ↗ as an emoji), Noto Color Emoji for emoji.
RUN apt-get update \
  && apt-get install -y --no-install-recommends chromium \
    fonts-liberation fonts-dejavu-core fonts-noto-color-emoji ghostscript \
  && rm -rf /var/lib/apt/lists/*

# cloudflared, for a launched team server's address (server/ops/tunnel.ts starts it when TUNNEL_TOKEN is set):
# the server dials out to Cloudflare, so a laptop or a VM needs no open port. Pinned and checked by digest.
ARG TARGETARCH
ARG CLOUDFLARED_VERSION=2025.11.1
RUN set -eu; \
  case "${TARGETARCH:-amd64}" in \
    amd64) digest=991dffd8889ee9f0147b6b48933da9e4407e68ea8c6d984f55fa2d3db4bb431d ;; \
    arm64) digest=9979dc152097a29b6de4d1ef13e2f1821c67a6f096f88cc18f0fd25106305d3a ;; \
    *) echo "no cloudflared for ${TARGETARCH}"; exit 1 ;; \
  esac; \
  node -e "fetch(process.argv[1]).then(async(r)=>{if(!r.ok)throw new Error(r.status);require('fs').writeFileSync('/usr/local/bin/cloudflared',Buffer.from(await r.arrayBuffer()))})" \
    "https://github.com/cloudflare/cloudflared/releases/download/${CLOUDFLARED_VERSION}/cloudflared-linux-${TARGETARCH:-amd64}"; \
  echo "${digest}  /usr/local/bin/cloudflared" | sha256sum -c -; \
  chmod 755 /usr/local/bin/cloudflared

ENV NODE_ENV=production \
    CHROME_PATH=/usr/bin/chromium \
    CHROME_NO_SANDBOX=1 \
    PORT=4400

COPY package.json ./
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/server ./server
COPY --from=build /app/shared ./shared
COPY generated ./generated

EXPOSE 4400
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://localhost:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Node runs the TypeScript source itself (type stripping); no loader, no wrapper process,
# so `docker stop` signals the server directly and it flushes its writes before exiting
CMD ["node", "server/index.ts"]

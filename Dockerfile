FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production \
    PORT=8300 \
    HOST=0.0.0.0 \
    TVPROXY_DATA_DIR=/app/data \
    TVPROXY_DISABLE_LAN_AUTODETECT=1 \
    TVPROXY_PYTHON=python3 \
    PYTHONDONTWRITEBYTECODE=1
WORKDIR /app
LABEL org.opencontainers.image.source="https://github.com/gottschalkfelix4-source/zattoo-bridge" \
      org.opencontainers.image.description="Zattoo HDHomeRun Bridge mit XMLTV-EPG, Widevine/FairPlay-DRM und Unraid-Template" \
      org.opencontainers.image.licenses="MIT"
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates tzdata python3 python3-pip \
    && pip3 install --no-cache-dir --break-system-packages pywidevine \
    && rm -rf /var/lib/apt/lists/*
# Statisches FFmpeg 9.x (mehrere CENC/cbcs-Schlüssel pro Stream); Debian-FFmpeg 5.1 unterstützt das nicht.
COPY --from=mwader/static-ffmpeg:latest /ffmpeg /usr/local/bin/ffmpeg
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./
COPY --chown=node:node public ./public
COPY --chown=node:node scripts/widevine-keys.py ./scripts/widevine-keys.py
RUN mkdir -p /app/data && chown -R node:node /app/data
USER node
EXPOSE 8300
VOLUME ["/app/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8300)+'/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "dist/index.js"]

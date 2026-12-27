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
ARG TARGETARCH
LABEL org.opencontainers.image.source="https://github.com/gottschalkfelix4-source/zattoo-bridge" \
      org.opencontainers.image.description="Zattoo HDHomeRun Bridge mit XMLTV-EPG, Widevine/FairPlay-DRM und Unraid-Template" \
      org.opencontainers.image.licenses="MIT"
# Jellyfin-FFmpeg 8.1.x: unterstützt mehrere CENC/cbcs-Schlüssel, VAAPI/QSV (Intel Arc) und bringt den iHD-Treiber mit.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates tzdata python3 python3-pip curl \
    && pip3 install --no-cache-dir --break-system-packages pywidevine \
    && curl -fsSL -o /tmp/jellyfin-ffmpeg.deb "https://github.com/jellyfin/jellyfin-ffmpeg/releases/download/v8.1.3-2/jellyfin-ffmpeg8_8.1.3-2-bookworm_${TARGETARCH}.deb" \
    && apt-get install -y --no-install-recommends /tmp/jellyfin-ffmpeg.deb \
    && rm -f /tmp/jellyfin-ffmpeg.deb \
    && rm -rf /var/lib/apt/lists/* \
    && ln -sf /usr/lib/jellyfin-ffmpeg/ffmpeg /usr/local/bin/ffmpeg \
    && ln -sf /usr/lib/jellyfin-ffmpeg/ffprobe /usr/local/bin/ffprobe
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

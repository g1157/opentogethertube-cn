FROM node:24-bookworm-slim

RUN apt-get update \
	&& apt-get install -y --no-install-recommends ca-certificates curl ffmpeg \
	&& rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY server.mjs /app/server.mjs

RUN mkdir -p /var/cache/ott-transcoder && chown -R node:node /app /var/cache/ott-transcoder
USER node

ENV PORT=8095
ENV CACHE_DIR=/var/cache/ott-transcoder
EXPOSE 8095

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
	CMD curl -fsS http://127.0.0.1:8095/api/health || exit 1

CMD ["node", "/app/server.mjs"]

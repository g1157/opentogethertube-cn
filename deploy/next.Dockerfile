ARG NODE_IMAGE=node:24-bookworm-slim@sha256:dc26ae92c9fb15cf6b1d63e20f0944b2efe0f115b20e00be48fb23fceb061c54
ARG RUST_IMAGE=rust:1.88-bookworm

FROM ${RUST_IMAGE} AS rust-builder

WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY .cargo ./.cargo
COPY crates ./crates
ARG TARGETARCH
RUN --mount=type=cache,id=ott-cargo-registry-${TARGETARCH},target=/usr/local/cargo/registry \
    --mount=type=cache,id=ott-cargo-target-${TARGETARCH},target=/src/target \
    cargo build --release --locked -p ott-native -p ott-balancer-bin \
    && mkdir -p /out \
    && cp /src/target/release/libott_native.so /out/ott-native.node \
    && cp /src/target/release/ott-balancer-bin /out/ott-balancer-bin \
    && strip /out/ott-native.node /out/ott-balancer-bin

FROM ${NODE_IMAGE} AS dependencies

WORKDIR /app
# All native code (Argon2, direct probe, share-card resvg, HLS/DASH/danmaku) ships in ott-native.node.
COPY package.json yarn.lock .yarnrc.yml ./
COPY .yarn/releases/yarn-4.1.0.cjs .yarn/releases/yarn-4.1.0.cjs
COPY .yarn/patches .yarn/patches
COPY server/package.json server/
COPY common/package.json common/
ARG TARGETARCH
ENV YARN_ENABLE_IMMUTABLE_INSTALLS=true
RUN --mount=type=cache,id=ott-yarn-cache-${TARGETARCH},target=/tmp/yarn-cache \
    YARN_CACHE_FOLDER=/tmp/yarn-cache node .yarn/releases/yarn-4.1.0.cjs workspaces focus ott-server --production \
    && mkdir -p server/node_modules common/node_modules
COPY scripts/check-runtime-dependencies.mjs scripts/check-runtime-dependencies.mjs
RUN node scripts/check-runtime-dependencies.mjs

FROM dependencies AS application

COPY server/ts-out server/ts-out
COPY common/ts-out common/ts-out
COPY server/config server/config
COPY server/migrations server/migrations
COPY server/.sequelizerc server/.sequelizerc
COPY deploy/import-room-state.mjs server/import-room-state.mjs
COPY client/dist client/dist
COPY LICENSE ./
COPY --from=rust-builder /out/ott-native.node server/native/ott-native.node
COPY --from=rust-builder /out/ott-balancer-bin bin/ott-balancer-bin
COPY deploy/docker-entrypoint.sh bin/docker-entrypoint.sh
# tsc also emits unit tests. Copy this cleaned tree into a fresh runtime layer.
RUN test -f server/ts-out/server/app.js \
    && test -f server/native/ott-native.node \
    && chmod 755 bin/ott-balancer-bin bin/docker-entrypoint.sh \
    && bash -n bin/docker-entrypoint.sh \
    && rm -rf server/ts-out/tests server/ts-out/server/tests common/ts-out/tests .yarn .yarnrc.yml

FROM ${NODE_IMAGE} AS runtime

WORKDIR /app
ARG DEBIAN_MIRROR=http://deb.debian.org
# Pure-Rust direct probing + resvg share-card rasterization eliminate both `ffmpeg` and
# `fontconfig` from the main runtime image; only CA certs, curl, and the CJK+Latin font file remain.
RUN sed -i "s|http://deb.debian.org|${DEBIAN_MIRROR}|g" /etc/apt/sources.list.d/debian.sources \
    && apt-get -o APT::Update::Error-Mode=any update \
    && apt-get install -y --no-install-recommends ca-certificates curl fonts-wqy-microhei \
    && rm -rf /var/lib/apt/lists/*
COPY --from=application --chown=node:node /app /app
USER node
WORKDIR /app/server
ARG SOURCE_COMMIT=unknown
ARG OTT_VERSION=dev
LABEL org.opencontainers.image.version=$OTT_VERSION
LABEL org.opencontainers.image.source="https://github.com/g1157/opentogethertube-cn"
LABEL org.opencontainers.image.revision=$SOURCE_COMMIT
ENV NODE_ENV=production
ENV OTT_CLIENT_REVISION=$SOURCE_COMMIT
HEALTHCHECK --interval=30s --timeout=3s --start-period=30s CMD curl -fsS http://localhost:8080/api/status || exit 1
CMD ["/app/bin/docker-entrypoint.sh"]

# Multi-stage Rust build for ott-transcoder (build context: repository root)
# Example: docker build -f deploy/transcoder/Dockerfile -t ott-transcoder .
FROM rust:1.88-bookworm AS builder
ARG TARGETARCH

WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY .cargo ./.cargo
COPY crates ./crates

RUN --mount=type=cache,id=ott-transcoder-registry-${TARGETARCH},target=/usr/local/cargo/registry \
	--mount=type=cache,id=ott-transcoder-target-${TARGETARCH},target=/src/target \
	cargo build --release --locked -p ott-transcoder \
	&& cp /src/target/release/ott-transcoder /usr/local/bin/ott-transcoder \
	&& strip /usr/local/bin/ott-transcoder

FROM debian:bookworm-slim

RUN apt-get update \
	&& apt-get install -y --no-install-recommends ca-certificates curl ffmpeg \
	&& rm -rf /var/lib/apt/lists/* \
	&& useradd --system --uid 1000 --create-home ott \
	&& mkdir -p /var/cache/ott-transcoder \
	&& chown -R ott:ott /var/cache/ott-transcoder

COPY --from=builder /usr/local/bin/ott-transcoder /usr/local/bin/ott-transcoder

USER ott
ENV PORT=8095
ENV CACHE_DIR=/var/cache/ott-transcoder
EXPOSE 8095

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
	CMD curl -fsS http://127.0.0.1:8095/api/health || exit 1

CMD ["/usr/local/bin/ott-transcoder"]

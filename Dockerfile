# Build only the host. The Rust workspace still resolves every member's manifest.
FROM rust:1.100.1-bookworm@sha256:06c6f058ead65e977c85a8efe6896e543d0785db44c185831733b58ec74084cd AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY apps/desktop-rs/Cargo.toml apps/desktop-rs/
COPY apps/engine-rs/Cargo.toml apps/engine-rs/
COPY crates/lanka-releases crates/lanka-releases
COPY crates/lanka-password crates/lanka-password
COPY crates/lanka-sync crates/lanka-sync
COPY apps/host-rs apps/host-rs
RUN cargo build --locked --release -p lanka-host

FROM debian:bookworm-slim@sha256:8fc23199a66929a35c183c2592c022cd5a99f07fd512fc0e1b9cee4b7329fe2c
LABEL org.opencontainers.image.title="Lanka Host" \
      org.opencontainers.image.source="https://github.com/YlitaloJuha/lanka" \
      org.opencontainers.image.licenses="MIT"
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o 10001 -g 10001 -m 0700 /var/lib/lanka/data /var/lib/lanka/backups
COPY LICENSE apps/host-rs/third-party-notices.txt /usr/share/doc/lanka-host/
COPY --from=build /src/target/release/lanka-host /usr/local/bin/lanka-host
ENV LANKA_HOST_BIND=0.0.0.0 LANKA_HOST_DATA=/var/lib/lanka/data LANKA_HOST_BACKUPS=/var/lib/lanka/backups
USER 10001:10001
EXPOSE 3400
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD curl -fsS --noproxy '*' "http://127.0.0.1:${LANKA_HOST_PORT:-3400}/health" || exit 1
ENTRYPOINT ["lanka-host"]
CMD ["serve"]

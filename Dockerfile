FROM rust:1.83-bookworm AS builder
WORKDIR /app
COPY Cargo.toml ./
COPY src ./src
RUN cargo build --release

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=builder /app/target/release/neurodrop /usr/local/bin/neurodrop
COPY web ./web
ENV BIND_ADDR=0.0.0.0:3000
EXPOSE 3000
CMD ["neurodrop"]

# Stage 1: Build React + TypeScript + Tailwind frontend
FROM node:22-alpine AS frontend-builder
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# Stage 2: Build static release Rust Axum binary
FROM rust:1-alpine AS backend-builder
RUN apk add --no-cache musl-dev
WORKDIR /app/backend
COPY backend/Cargo.toml ./
RUN mkdir src && echo "fn main() {}" > src/main.rs && cargo build --release && rm -rf src
COPY backend/src ./src
RUN touch src/main.rs && cargo build --release

# Stage 3: Minimal ~20 MB production runtime image
FROM alpine:3.21
RUN apk add --no-cache ca-certificates
WORKDIR /app
COPY --from=backend-builder /app/backend/target/release/mi-watch-backend /app/mi-watch
COPY --from=frontend-builder /app/frontend/dist /app/static
ENV PORT=3001
ENV MI_WATCH_STATIC_DIR=/app/static
EXPOSE 3001
CMD ["/app/mi-watch"]

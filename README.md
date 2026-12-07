# mi-watch

[![Live Demo](https://img.shields.io/badge/Live%20Demo-mi--watch.onrender.com-ff7e79?style=for-the-badge)](https://mi-watch.onrender.com/)

**Ultra-low-latency, zero-cost, open-source watch party platform powered by Rust (`Axum` + `Tokio`), WebRTC P2P, and React + TypeScript.**

- **< 50 ms NTP-style Sync Engine:** Periodic `ping`/`pong` clock-offset + RTT calibration with smooth `playbackRate` drift correction (`0.95x–1.05x`) — eliminates jarring seeks.
- **Zero-Bandwidth Server Architecture:** Videos never transit the server. YouTube & direct URLs play natively at 1080p/4K; local films play directly from disk or stream P2P via WebRTC; screen/tab shares stream **1080p 60 FPS + system audio** directly peer-to-peer (no Discord Nitro required).
- **Tiny Rust Footprint:** Single-binary Axum + Tokio server uses ~10–15 MB RAM, supports thousands of concurrent WebSocket rooms, and auto-reaps idle rooms.
- **Full Room Experience:** Live chat, floating emoji reactions, shared playlist queue, host-only control lock with automatic host handoff on disconnect, and one-click invite links.

## Architecture

```text
Browser A (React + TS)  <=== WebRTC P2P (1080p60 Screen / Local File Stream) ===>  Browser B (React + TS)
          \                                                                              /
           \==== WebSocket (NTP Sync, Chat, Playlist, WebRTC Signaling, <1KB) =========/
                                               |
                                  Rust Axum + Tokio Server
                                  (~10 MB RAM, Single Binary)
```

## Quick Start

### 1. Rust Backend
```bash
cd backend
cargo run
# Listening on http://127.0.0.1:3001
```

### 2. React Frontend (Dev)
```bash
cd frontend
npm install
npm run dev
# Open http://localhost:5173
```

### 3. Production (Single Binary or Docker)
```bash
docker compose up --build
# Open http://localhost:3001
```

## Tests
```bash
cd backend && cargo test
cd frontend && npm run build
```

## License
MIT

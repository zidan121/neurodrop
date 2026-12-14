# NEURO DROP

Fast, private, cross-platform peer-to-peer file sharing built with Rust + WebRTC.

## Features in this starter
- Rust/Axum WebSocket signaling server
- Device discovery in a shared room
- WebRTC DataChannel for direct file transfer
- Drag-and-drop and multi-file selection
- Text transfer
- Transfer progress
- QR-friendly room codes (room creation API)
- PWA install shell
- Docker deployment

## Run locally
Install Rust (stable) and then:

```bash
cargo run
```

Open http://localhost:3000 in two browser windows/devices.

## Docker
```bash
docker compose up --build -d
```

## Networking notes
The app uses public STUN servers for NAT discovery. For reliable transfers across restrictive networks, configure a TURN service (for example coturn) and add its credentials to the ICE server configuration in `web/app.js`. Deploy behind HTTPS; browsers require a secure context for WebRTC on public hosts.

## Important implementation status
This is the initial runnable foundation, not yet a complete PairDrop replacement. Cross-network reliability requires TURN configuration. Large-file reliability, multiple simultaneous incoming files, robust room authentication/rate limiting, QR UI, and automated integration tests are follow-up work.

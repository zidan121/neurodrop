# NEURO DROP

Cross-platform peer-to-peer file sharing with a Rust/Axum signaling backend and WebRTC DataChannels.

## Deployment architecture
- Frontend: GitHub Pages (static files in `web/`)
- Backend: Render Web Service (Docker/Rust, declared in `render.yaml`)
- File bytes: sent directly between browsers over WebRTC; the backend relays signaling only.

## 1. Deploy backend to Render
1. Sign in to Render and connect the GitHub account that can access this repository.
2. Choose **New → Blueprint** and select `zidan121/neurodrop`.
3. Render detects `render.yaml`. Review the `neurodrop-api` web service and deploy it.
4. Wait until the service is live. Copy its URL, for example `https://neurodrop-api.onrender.com`.
5. Open `web/config.js` and set `window.NEURODROP_BACKEND` to that URL (no trailing slash), then commit the change.

The Render service exposes `/health`, `/ws`, and `/api/room`. It reads Render's `PORT` environment variable.

## 2. Enable GitHub Pages
1. Open repository **Settings → Pages**.
2. Under **Build and deployment**, choose **GitHub Actions** as the source.
3. The workflow in `.github/workflows/pages.yml` deploys the `web/` directory on pushes.
4. Open the Pages URL shown in Settings → Pages (normally `https://zidan121.github.io/neurodrop/`).

## 3. Test
Open the Pages URL on two devices. Keep both in the same room (GLOBAL or a shared room code), connect from one device to the other, then send a small test file and a text message.

## Notes and current limitations
- Render Free web services spin down after 15 minutes without inbound traffic; the next connection may take about a minute to wake. Free instances are for testing/hobby projects, not production.
- Public STUN servers are configured. For reliable connections on restrictive networks, add a TURN server and credentials to `iceServers` in `web/app.js`.
- This is an early implementation. Test file transfer and browser compatibility before relying on it for important files.
- GitHub Pages hosts only the frontend; it cannot run the Rust WebSocket server.

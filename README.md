# NEURO DROP

Cross-platform peer-to-peer file sharing. File bytes are sent directly between browsers using WebRTC DataChannels. The signaling service runs on Cloudflare Workers + Durable Objects; files are not uploaded to Cloudflare or stored by the signaling service.

## Architecture

- Frontend: GitHub Pages, served at https://drop.neurocloud.my.id
- Signaling and room presence: Cloudflare Worker + Durable Objects
- File bytes: direct browser-to-browser WebRTC DataChannel
- Supabase is no longer used by the frontend.

## Deploy the Cloudflare signaling Worker

The Worker source is in `worker/src/index.js`; its configuration is `worker/wrangler.toml`.

1. In Cloudflare Dashboard, open **Workers & Pages**.
2. Create a Worker from the GitHub repository `zidan121/neurodrop` (connect GitHub if prompted).
3. Set the project/root directory to `worker`.
4. Use `npx wrangler deploy` as the deploy command. The Wrangler config in `worker/wrangler.toml` defines the Durable Object binding and initial migration.
5. After deployment, open the Worker **Settings → Domains & Routes** and add the custom domain `signal.neurocloud.my.id`. Cloudflare should create/manage the required DNS record.
6. Test `https://signal.neurocloud.my.id/health`. It should return JSON with `ok: true`.

Do not create a separate DNS record for `signal` before attaching the Worker custom domain unless Cloudflare specifically instructs you to. Keep the existing `drop` and `cloud` records unchanged.

## Frontend configuration

The frontend uses `web/config.js`:

```js
window.NEURODROP_CONFIG = {
  signalUrl: "wss://signal.neurocloud.my.id"
};
```

The Worker custom domain must be active before the frontend can connect.

## Test

1. Open https://drop.neurocloud.my.id on two devices.
2. Put both devices in the same room (or use a private room code).
3. Confirm that each device appears in the radar.
4. Click a receiving device, select a small test file, and accept the incoming request on the receiver.
5. Test a text message and larger files after the small-file test succeeds.

## Security and limitations

- WebRTC DataChannels encrypt peer-to-peer data in transit. The signaling Worker relays connection metadata and WebRTC signaling messages, not file bytes.
- Room codes are not authentication. Anyone who knows a room name can join it. Use non-guessable room codes and only accept transfers from devices you recognize.
- This initial Worker implementation does not provide user accounts, PIN-protected rooms, malware scanning, or abuse-resistant authentication. Do not use it for sensitive files until these protections are added.
- Public STUN servers are configured. Some restrictive networks may require a TURN service, which can add cost.
- Cloudflare Workers and Durable Objects have plan limits; check usage and pricing before scaling.

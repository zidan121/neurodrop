# NEURO DROP

Cross-platform peer-to-peer file sharing. File bytes are sent directly between browsers using WebRTC DataChannels. Supabase Realtime is used only for room presence and WebRTC signaling; files are not uploaded to Supabase.

## Deployment architecture
- Frontend: GitHub Pages (static files in web/)
- Signaling: Supabase Realtime (Free plan for initial testing)
- File bytes: direct browser-to-browser WebRTC DataChannel

## 1. Create the free Supabase project
1. Create an account at https://supabase.com and create a project using the Free plan.
2. In the Supabase dashboard, open Project Settings → API (or API Keys).
3. Copy the Project URL and the anon / publishable public key. Do not use the service_role or secret key.
4. Open web/config.js in this repository and fill in url and anonKey.
5. Commit the change to GitHub.

NEURO DROP uses public Realtime channels named by room code. Anyone who knows a room code can see devices in that room and exchange WebRTC signaling data. Use a private room code when transferring with someone you trust. Never expose a service-role secret.

## 2. Enable GitHub Pages
1. Open repository Settings → Pages.
2. Under Build and deployment, choose GitHub Actions as the source.
3. The workflow in .github/workflows/pages.yml deploys the web/ directory on pushes.
4. Open the Pages URL shown in Settings → Pages (normally https://zidan121.github.io/neurodrop/).

## 3. Test
Open the Pages URL on two devices. Put both devices in the same room (GLOBAL or a shared room code), select Hubungkan on one device, then send a small test file and a text message.

## Notes
- Supabase Realtime is used for presence/signaling only; file contents travel over WebRTC, not through the Supabase database.
- Supabase Free has usage limits and may pause projects after inactivity. Check the current Supabase dashboard usage and pricing before scaling.
- Public STUN servers are configured. Some restrictive networks may require a TURN server, which can add cost.
- This is an early implementation. Test transfer sizes and browser compatibility before relying on it for important files.
- Legacy Rust/Render files may remain in the repository, but this frontend no longer requires the Render backend.

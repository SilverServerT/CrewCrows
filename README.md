# Crew Crow's

Happy to communicate!

Private Discord-like voice and camera rooms for a small group, powered by [VDO.Ninja](https://vdo.ninja) under a custom UI.

Invite-only access: share an unguessable link. No accounts. Room passwords stay out of the UI.

## Quick start

```bash
cp .env.example .env.local
npm install
npm run invite -- --origin http://localhost:5173
# Paste the printed hash into VITE_INVITE_HASHES in .env.local
# Set VITE_VDO_ROOM and VITE_VDO_PASSWORD to long random values
npm run dev
```

Open the printed invite URL (or paste the token on the gate screen).

## How it works

- Your React shell handles invites, channels, and controls.
- Media runs in a hidden-style VDO.Ninja iframe (`cleanoutput` + `groupmode`).
- Each channel is a VDO **group** inside one shared private room, so people only hear/see others in the same channel.
- Invite tokens are checked as **SHA-256 hashes** (`VITE_INVITE_HASHES`). Raw tokens are never stored in config.

Invite link format:

```text
https://your-app.example/#/i/<token>
```

A valid invite creates a local session (default 14 days). Revoke by removing the hash from `VITE_INVITE_HASHES` and redeploying; existing sessions re-check the allowlist on load.

## Crews (multi-server)

A **Crew** is one private server: its own VDO.Ninja room + password and
channel list, stored only on the device (localStorage). Builds can
either bake in one legacy server (the env vars above, shown as the
built-in crew) or ship generic with nothing baked in:

- **Generic build** (room/password/invite hashes left empty): first run
  opens the start screen — pick a display name, **create your own
  crew** (generates a fresh private room + password), or **join a
  crew** by pasting an invite code/link. Your crews list lives in the
  sidebar; switch between them like Discord servers, and leave any
  crew with its × button.
- **Sharing a crew:** *Copy crew invite* in the sidebar copies a
  `crew1.…` code carrying the crew name, room, and password. Friends
  paste it under *Join a crew* (a direct vdo.ninja link with
  `room`+`password` params, or an app `#/join/…` link, also works).
  Treat invite codes like passwords — DM only.
- **Compromised room/password?** The crew owner (whoever created it on
  that device) can *Rotate room key & pass* under the collapsed Crew settings section in the sidebar. It needs an
  explicit confirmation warning that everyone in the crew will need new
  invites, generates a fresh room + password, and disconnects you;
  share the new invite afterwards. Joined (non-owned) crews can't be
  rotated from a member's device.
- **Legacy invite-gated builds** still work exactly as before; the
  baked-in server appears as the first crew and invites gate entry.

## Generate invites

```bash
npm run invite
npm run invite -- --origin https://crew.example.com
npm run invite -- --count 5 --origin https://crew.example.com
```

Treat invite URLs like passwords. DM them; do not post publicly.

When signed in, the sidebar's single **Copy link** button copies a
direct `vdo.ninja` URL for the current channel (General when idle) with
the Crew theme encoded — no Crew app or web deployment needed on the
recipient's side. It bypasses the invite gate and contains the room
password, so DM it privately only. The recipient appears as “Guest”
and uses their own default mic/camera.

Crew invite links (`https://your-domain/#/i/<token>`, minted with
`npm run invite`) still work for hosted web deployments — set
`VITE_APP_ORIGIN` to the public deployed URL at build time.

**Waiting room + room code:** optionally set a shared guest password
(`VITE_GUEST_PASSWORD_HASH`, generated with
`CREW_GUEST_PASSWORD='…' npm run passwordhash`), or set one later in the
app under **Room code** in the sidebar (stored as a hash on that device
and carried in copied invite links). With a code set, guests joining a
video/voice channel land in a lobby — no group, no chat, no media —
until they enter the code; then chat unlocks and they enable mic/camera
themselves. The first person in a room (and idle rooms) skip the lobby.
Password login at the gate is the alternative to an invite token. Treat
the code like a password; note the hash ships in the bundle, so only
long passphrases are meaningful protection.

## Channels

Configure with `VITE_CHANNELS`:

```env
VITE_CHANNELS=general:General:video,hangout:Hangout:video,voice:Voice:voice,afk:AFK:idle
```

Format: `id:Label:video|voice|idle` (comma-separated). Voice channels force camera off; idle channels publish no mic/camera at all (presence + chat only). Video/voice joins start chat-first: nothing is sent until you enable mic/camera with the toggles (enabling reloads the publish; muting after that is live). On the gate screen you can paste either a bare token or a full invite link, or use the password tab when configured.

## Deploy (HTTPS required)

Camera and microphone need HTTPS (localhost is fine for development).

1. Set production env vars (`VITE_*`) for your host (Cloudflare Pages, Netlify, Vercel, nginx static, etc.).
2. Build: `npm run build`
3. Publish the `dist/` folder.
4. Generate production invites with `--origin https://your-domain`.

### Honest security notes

- Invite hashes in the client bundle cannot be reversed into tokens (32-byte entropy).
- `VITE_VDO_ROOM` / `VITE_VDO_PASSWORD` are still embedded in the static build (required for a pure static embed). Obscure room names + strong passwords help; for stricter secrecy, put credential issuance behind a tiny backend later.
- WebRTC mesh can expose peer IPs to other participants — normal for small trusted groups.
- Always use HTTPS in production.

## Desktop app (Linux + Windows)

Crew also ships as an Electron desktop app with the same UI, plus two
window tricks borrowed from [ElectronCapture](https://electroncapture.app):

- **Pin** — the Pin/Pinned button in the control bar toggles *always on
  top* for the main window (remembered across launches). CLI flags work
  too: `--pin`, `--no-pin`, `--width`, `--height`, `--x`, `--y`, e.g.
  `crew --pin --width 960 --height 600`.
- **Pop out** — while in a channel, "Pop out" moves the stage into a
  separate small frameless, always-on-top window (drag it anywhere; its
  own Pin/Dock buttons appear on hover). Mic/cam controls and the member
  list keep working from the main window. "Dock stage" (or closing the
  pop-out) rejoins inline.

```bash
npm run dev:electron        # Vite + Electron together for development
npm run dist:linux          # release/: AppImage + .deb
npm run dist:win            # release/: NSIS installer (needs Wine on Linux)
npm run dist                # both, per host OS defaults
```

Notes:

- Config (`VITE_*`, including invite hashes and the VDO room) is baked
  into the build exactly like the web version — set `.env.local` before
  `dist:*`. The desktop app is single-instance; launching it again
  focuses the running window (and applies `--pin` if passed).
- Linux runs on the native platform by default (Wayland on Wayland
  sessions). Forcing X11 was tried first: under some XWayland/KWin
  setups the window fails to map at all, and the GPU process can
  segfault-loop on Mesa ("failed to open dri … Permission denied" +
  repeated `exit_code=139`). If always-on-top doesn't stick on your
  Wayland compositor (e.g. GNOME/mutter ignores it for native Wayland
  windows), opt into X11 with `CREW_OZONE=x11` — GPU acceleration is
  then disabled by default (software rendering; set
  `CREW_ENABLE_GPU=1` to re-enable). If the window ever gets lost, the
  tray icon (click) restores/focuses it.
- Camera/mic/screen-share permissions are auto-granted only to
  `vdo.ninja` (and the app itself), matching the web iframe's `allow=`.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Local Vite server |
| `npm run build` | Typecheck + production build |
| `npm run preview` | Preview production build |
| `npm run invite` | Generate invite token + hash |
| `npm run lint` | Oxlint |
| `npm test` | Vitest unit tests (invite parsing/hashing, channel config, VDO URL building, peer tracking) |
| `npm run dev:electron` | Desktop app against the Vite dev server |
| `npm run dist:linux` | Linux AppImage + .deb into `release/` |
| `npm run dist:win` | Windows NSIS installer into `release/` |

## Stack

Vite · React · TypeScript · VDO.Ninja iframe API · Electron (desktop)

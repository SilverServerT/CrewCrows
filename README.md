<div align="center">

<img src="build-resources/icon.png" alt="CrewCrows logo" width="170">

# CrewCrows

**Happy to communicate!**

Private Discord-like voice, camera and chat rooms for a small group of friends —
no accounts, no server to run, no data leaving your devices except the calls themselves.

[![Latest release](https://img.shields.io/github/v/release/SilverServerT/crew-crows?label=latest%20release)](https://github.com/SilverServerT/crew-crows/releases/latest)
![Platforms](https://img.shields.io/badge/platform-Linux%20%7C%20Windows-blue)
![Built with Electron](https://img.shields.io/badge/built%20with-Electron%20%2B%20React%20%2B%20VDO.Ninja-47848f)

</div>

<img src="docs/images/app-main.png" alt="CrewCrows desktop app: crew and channel sidebar, chat, and video stage" width="100%">

## 👋 What is this?

CrewCrows is a desktop app (Linux + Windows) for **small private groups** who want to hang out over voice/camera and chat — think a tiny Discord server that lives entirely under your control:

- **Crews = servers.** Each crew is its own private room with its own channels. Create one in seconds, or join with an invite code a friend sends you. Switch between crews from the sidebar.
- **Video stays small by design** (a handful of cameras, stacked tiles), while **voice scales higher** — Discord-style channels with a stage that fits a second monitor.
- **Chat-first joins.** Entering a channel starts with mic and camera *off* — chat works immediately, and you enable media yourself when you’re ready.
- **Nothing is baked in.** Downloaded builds contain no rooms, passwords or invite codes. Your crews, channels and history live only in your device’s local storage.

Under the hood, media runs through [VDO.Ninja](https://vdo.ninja) (WebRTC) inside a custom Electron shell — CrewCrows adds the crew/channel management, themed stage, chat, presence counts, and desktop window tricks (pin-on-top, pop-out stage, tray).

## ⬇️ Download

Grab the latest build from [**GitHub Releases**](https://github.com/SilverServerT/crew-crows/releases/latest):

- **Windows:** NSIS installer (`Crew-Crows-Setup-<version>-x64.exe`) — unsigned, so SmartScreen may warn (*More info → Run anyway*)
- **Linux:** AppImage (`Crew-Crows-<version>.AppImage`) or `.deb`

Installed builds check GitHub Releases for updates and prompt you in-app when a new version is ready.

## 🚀 Getting started

1. Launch CrewCrows and pick a display name.
2. **Create your own crew** — a fresh private room + password are generated on your device — or **join a crew** by pasting an invite code a friend sent you.
3. Click a channel to join. You start muted and camera-off; toggle mic/cam from the control bar when you want in.
4. Share your crew with *Copy invite* in the sidebar. Treat invite codes like passwords — DM them, don’t post them publicly.

No account is ever created. Leaving a crew (the × on its row) removes it from your device only.

## ✨ Features

- **Crews & channels** — multiple private servers per device; video, voice, and chat-only (idle) channels; custom rooms; owner can rotate a crew’s room key & password if one leaks
- **Chat that keeps up** — history per crew/channel, images (paste, drag, or attach), links, emoji picker (the 🙂 button in the message field), `@mention` autocomplete with suggestions, typing indicators, smart scroll
- **Stage & controls** — stacked camera tiles (Stack / Grid 2×2 / Single-row / featured Tiles layouts), per-tile placeholder crows when a camera is off, pop-out floating stage, always-on-top pin, system tray, tray notifications for joins/mentions
- **Screenshare + OBS fallback** — native VDO screenshare via a separate screen guest (your camera stays live), compact screen preview above chat with a dedicated larger pop-out window, or `Share via OBS` using OBS Virtual Camera as a separate stream
- **Agents & models** — bring-your-own connections (Ollama/LM Studio/vLLM, OpenAI-compatible, Anthropic, OpenCode, MCP servers); agents are room members with `@handle` + AI badge, owner-aware routing (`@handle@Owner`), share with crew (execution stays on the owner’s device/key), free-only/favorites model picking, and chat model switching (`@ollama models`, `@ollama use <model>`, etc.)
- **AI images** — owner-only image generation in chat with Gemini, Cloudflare Workers AI (flux-1-schnell), or local ComfyUI; styled AI image panel (multi-line prompt, provider selector, busy/error states), AI image cards with prompt/provider attribution and a full-size viewer/download
- **AI speech** — owner-only ElevenLabs text-to-speech: add a TTS connection in Settings → Connections (API key sealed locally), then click the speaker on any chat message to hear it
- **Crew sounds** — soft ElevenLabs-generated crow-themed sounds: a whisper/agent-reply chime and an app-startup jingle, with master toggle, volume, per-sound switches, and Test previews in Settings → Audio
- **Agent whispers** — Crew-native agent replies are spoken to their owner automatically via the owner's ElevenLabs connection; enable “Speak replies publicly in the voice room” on an agent connection to publish its voice into the channel's VDO room so everyone hears it live
- **Whisper intake** — optional token-gated LAN endpoint (Settings → Whisper) lets external agents like Home Assistant's OpenCode CLI POST short text whispers or generated images; Crew speaks text with ElevenLabs on your device (or into the voice room when `public: true`) and posts images to Crew chat
- **Cloud whisper (Cloudflare Worker)** — per-crew outbound WSS connection with per-user, crew-scoped tokens (send/receive/public permissions); Home Assistant/OpenCode agents can POST to `/whisper` or connect as a remote MCP server at `/mcp` (tools `whisper` and `send_image`) — no LAN binding or agent-side VDO software; private whispers play only on the owner device, public ones into the VDO room, and generated images can be posted straight to Crew chat
- **Code channels & git** — LivePanel preview, hotload build cards, project bind + git sync/landing safety rails
- **Privacy-first joins** — every join is media-off until you enable mic/cam; device selection and audio filters (echo cancellation, noise suppression, gain, gate/compressor/limiter) live in Settings
- **Your look** — 15 accent colors (light→deep in five hues) that retint backgrounds; Auto follows your OS light/dark setting; Fraunces headings + Nunito UI; deterministic crow profile pictures per display name
- **Connections panel** — device-local endpoints for LLM/agent/MCP/image/TTS providers with separate local secrets sealed at rest with the OS keychain (`safeStorage`) in the desktop app when available (legacy plaintext migrates on read; plaintext fallback on systems without OS encryption) and never exported/logged; manual Test/Fetch models/probe, and JSON export for your own tooling; never contacted automatically
- **Deep links** — packaged builds register `crew://join/<code>` so an invite link opens the app and imports the crew

## 🔒 How privacy works (honestly)

- **Invite codes are the credential.** A `crew1.…` code carries the crew’s room + password — anyone with the code can join. Send them privately, and rotate the room key if one leaks.
- **Your data stays on your device.** Crews, history and settings are in local storage. There is no CrewCrows server, no analytics, no accounts.
- **Connection secrets stay on-device.** API keys/passwords live under their own local key, sealed with Electron `safeStorage` when an OS keyring is available (Basic usernames remain plaintext; plaintext fallback where OS encryption is unavailable or sealing fails); they never appear in Connections exports, invites, or logs.
- **WebRTC mesh:** calls are peer-to-peer via VDO.Ninja’s signalling — participants in a small trusted group can see each other’s IP addresses, as with any WebRTC call. Keep groups small and trusted.
- **No-shows:** people who never enable mic/cam don’t appear as tiles (that’s VDO.Ninja behaviour); the empty-room stage shows the four placeholder crows instead.

## 🛠️ Build from source

Requires Node.js (22+ recommended).

```bash
npm install
cp .env.example .env.local   # only needed for legacy baked-in builds (see below)
npm run dev:electron         # Vite + Electron together (generic builds start empty)
# — or —
npm run dev                  # browser dev server at http://localhost:5173
```

The generic build is the normal path: first run opens the start screen (display name → create/join crew). Nothing needs configuring.

Production builds:

```bash
npm run build                # typecheck + renderer build into dist/
npm run dist:win             # Windows NSIS + portable (Wine needed on Linux)
npm run dist:linux           # Linux AppImage + .deb into release/
npm run dist:generic         # friend-ready Windows build, secrets cleared + verified absent
```

Releases are published by tagging (`vX.Y.Z`) — the GitHub Actions workflow builds generic installers and publishes them with the update feeds the in-app updater reads.

### Legacy baked-in builds

For a single-server deployment you can bake a room into the build via
`.env.local` (`VITE_VDO_ROOM`, `VITE_VDO_PASSWORD`, `VITE_CHANNELS=id:Label:video|voice|idle,...`,
plus optional invite-hash gating with `npm run invite`). That built-in server appears as a “builtin” crew.
**Never commit `.env.local`** — it’s gitignored, and generic/release builds clear these values.

## 🧱 Stack & structure

- **Electron** shell (windows, tray, pin/pop-out stage, protocol handler, auto-update) — `electron/`
- **React + TypeScript + Vite** UI — `src/components/`, domain hooks in `src/hooks/` (`useScreenShare`, `useAgentChat`, `useChatImageGen`), logic in `src/lib/` (`crews`, `vdo`, `accent`, `theme`, `connections`)
- **VDO.Ninja** iframe for media (each channel = a VDO group inside the crew room); presence counts via a hidden director observer
- **electron-builder** packaging; **electron-updater** + GitHub Releases for updates

Deeper docs: [`PROJECT.md`](PROJECT.md) (goal, current status, roadmap, handoff) ·
[`docs/TECHNICAL.md`](docs/TECHNICAL.md) (architecture, storage, flows, build recipes, hard-won lessons) ·
[`docs/passkey-lobby-plan.md`](docs/passkey-lobby-plan.md) (planned passkey admission design) ·
[`docs/design/`](docs/design/) (connections, hotload, git landing/merge-master, camera report, view-links spike).

## 📜 Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev:electron` | Desktop app against the Vite dev server |
| `npm run dev` | Browser dev server |
| `npm run build` | Typecheck + production build |
| `npm test` | Vitest unit tests |
| `npm run test:electron` | Electron helper checks (`node:test`: git runner, hotload server, MCP stdio, whisper intake, cloud whisper config, chat image store) |
| `npm run smoke:ui -- --port <cdp-port>` | Read-only CDP UI smoke check (required port; URL-redacted) |
| `npm run lint` | Oxlint |
| `npm run dist:win` / `dist:linux` | Package installers into `release/` |
| `npm run dist:generic` | Generic Windows build (secrets cleared + scanned) |

---

<div align="center">

**CrewCrows** — Happy to communicate! 🐦‍⬛

</div>

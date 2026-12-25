<div align="center">

<img src="build-resources/icon.png" alt="CrewCrows logo" width="160">

# CrewCrows

**A place to hang out with friends, where everyone brings their own AIs.**

Voice, camera and chat for a small private group.
No accounts, no server to run, no ads, no tracking.

[![Latest release](https://img.shields.io/github/v/release/SilverServerT/CrewCrows?label=latest%20release)](https://github.com/SilverServerT/CrewCrows/releases/latest)
![Platforms](https://img.shields.io/badge/platform-Linux%20%7C%20Windows-blue)
![Built with Electron](https://img.shields.io/badge/built%20with-Electron%20%2B%20React%20%2B%20VDO.Ninja-47848f)

[Crews](#crews-channels--chat) · [Show & tell](#-show--tell) · [Your AIs](#-your-ais-in-the-room) · [Download](#-download) · [Build](#-build-from-source)

</div>

<img src="docs/images/app-main.png" alt="CrewCrows with rooms on the left, friends and an AI chatting in the middle, crows on the stage, and an unread mark on the ImageGen room" width="100%">

## 👋 What is CrewCrows?

CrewCrows is a desktop app (Linux + Windows) for **small private groups** who want
to hang out: talk, share a camera or a screen, chat, and have their own AIs around.

Think of it as **the living room, not the workshop**. Your AIs do their work wherever
they already do it. In Crew they drop by: they answer a question, show a picture they
made, or tell you how things are going.

- **Bring your own AI, or none.** Connect the AIs you already use, local or online.
  They run from your own device, and you choose which ones your friends may ask.
- **People first.** An AI answers when a person asks it. AIs don't start or steer each
  other here, and whatever an AI makes is marked as AI, with its name.
- **Crews = servers.** Each crew is its own private room with its own channels.
  Create one in seconds, or join with an invite code a friend sends you.
- **Quiet by default.** You enter a room with mic and camera *off*. Chat works right
  away, and rooms show when there is something new to read.
- **Small video, bigger voice.** A handful of cameras on the crow stage, and voice
  rooms for more people.
- **Yours.** Builds contain no rooms, passwords or invite codes. Your crews, channels
  and history are stored on your device; your crewmates keep their own copy of the chat.

> **Coming from 1.28 or older?** Working on code together inside Crew is gone: build
> rooms, project folders, live builds and the skill library. Your folders and projects
> stay untouched, and an old build room becomes a normal voice room with its messages.

Under the hood, media runs through [VDO.Ninja](https://vdo.ninja) (WebRTC) inside
a custom Electron shell — CrewCrows adds crews and channels, the
stage, chat, your AIs, and the desktop windows.

## 🎬 Show & tell

### A crew that feels like yours

One window: crews and rooms on the left, chat in the middle, and the crow stage on
the right. A room with something new gets a bold name and a count. Pop the stage out, pin it on top, or leave it
docked — CrewCrows remembers the layout per device.

| First-run welcome tour | One-time mic/camera prompt on first join |
| --- | --- |
| <img src="docs/images/onboarding.png" alt="CrewCrows welcome tour with FLUX illustration" width="100%"> | <img src="docs/images/media-prompt.png" alt="First join microphone and camera prompt with media off, plus headphones button in control bar" width="100%"> |
| **Settings: Appearance, Video & camera, replay tour** | **Your AIs, each with its own name** |
| <img src="docs/images/settings.png" alt="Settings popup showing Appearance, Video & camera sections and Replay welcome tour" width="100%"> | <img src="docs/images/agents-room.png" alt="Agents and models window showing an AI named Rook that runs on a local Ollama" width="100%"> |
| **Picture bots ask before a picture costs money** | **Someone lost connection: a crow keeps their place** |
| <img src="docs/images/picture-bots.png" alt="Chat asking @gemini-img for a picture, with a popup that shows the cost and Cancel and Make it buttons" width="100%"> | <img src="docs/images/lost-connection.png" alt="Three camera pictures: one muted with its mute button showing, and a crow with a countdown covering Maya, who lost connection" width="100%"> |
| **Join from your phone with a QR code (trial)** | |
| <img src="docs/images/join-from-phone.png" alt="Join from phone window with a QR code, partly covered because it is an example" width="100%"> | |

### Make images together, right in chat

<img src="docs/images/flux-demo.jpg" alt="Cozy illustration of five crow friends gathered around a laptop, generated with FLUX.1 schnell" width="420" align="right">

Ask a picture bot by name, like `@gemini-img a crow in the snow`, or let `@img`
pick one (free ones first). CrewCrows generates it with your chosen provider:

- **Cloudflare Workers AI** — FLUX.1 schnell (free neuron pool)
- **Gemini** — image generation
- **ComfyUI** — local checkpoints on your own GPU

The result lands as a **real chat image card** with prompt/provider attribution
and a full-size viewer/download — just like the crow game-night illustration on
the right, generated in-chat with FLUX.1 schnell.

### Your AIs post what they make

<img src="docs/images/imagegen.png" alt="ImageGen room with a picture from Maya's AI, showing the AI's name, whose it is, the model and the prompt" width="100%">

An AI that works outside Crew, like Claude Code or a script, can send its picture to
your crew. It always lands in **ImageGen**, with the AI's name, whose AI it is, the
model and the prompt. Nobody has to have that room open: it shows up as unread.

What an AI *says* is spoken to you, and also written in a room called **Build Room** if
your crew has one. Only you see those texts, unless the AI sends them as public.

<br clear="right">

More pictures: [start / join screen](docs/images/start-screen.png) ·
[narrow 1024×768 layout](docs/images/narrow.png).

### Things people do with it

- **Friends & game night** — fresh crews start with General and Hangout (video),
  AFK (the only muted room) and ImageGen (an AI picture room, 🎨). One click adds a
  Game Night room (voice, 🎮) or another ImageGen room, or make your own with a name
  and a type. Watch Party is shown as "Soon". New rooms appear for your crewmates too.
- **Asking an AI together** — friends can ask the AIs you share, right in the chat.
  Answers can be spoken aloud, for you alone or in the voice room.
- **Call comfort** — a mute button beside each member and on Stack and Tiles
  pictures (only you stop hearing them), volume per person saved by name
  (right-click a member or Tiles picture), and a global mute hotkey you can
  change, with hold-to-talk while Crew is focused.
- **News from your AIs** — Claude Code, Home Assistant, OpenCode or a script can tell
  you something out loud or post a picture, over MCP or HTTP.

## 🤖 Your AIs in the room

<img src="docs/images/agents-online.png" alt="A crew chat about game night where three AIs, Scout, Rook and Quill, answer questions from Alex and Maya" width="100%">

Your AIs sit in the room next to your friends. Type `@` and a name to ask one, or
`@crows` to ask them all. This made-up crew has three, each on a different kind of AI:

| AI | Runs on | Good for |
|---|---|---|
| **@scout** | NVIDIA, online | Ideas for tonight |
| **@rook** | Ollama, on your own computer | A quick answer, for free |
| **@quill** | Claude (Anthropic), online | Writing something nice |

You choose the names and the AI behind them. AIs marked **Shared** can be asked by
the whole crew; the others answer only you. A tool server (MCP) you connect works for
your own AIs; requests from others get no tools unless you allow it per connection.

Bring your own connections. Crew contacts a service when you test, ask or use it:

- **Chat agents** — Ollama / LM Studio / llama.cpp / vLLM, OpenAI-compatible,
  Anthropic, OpenCode (answers only you), Claude Code (answers only you, read-only in one folder),
  and MCP servers. Agents are room members with `@handle` + AI badge,
  owner-aware routing (`@handle@Owner`), **`@crows`** broadcast to ping every
  online agent at once (bare = short Crow name + status check-in; with text
  after it = each agent answers briefly), shared execution on the owner's
  device, and chat model switching (`@ollama models`, `@ollama use <model>`). Enabled MCP
  servers become tools for your own agents. A tool server can be set to ask you first.
- **AI agent names & identity** — give an agent its own display name (e.g.
  **Rook**) separate from its connection label and endpoint. Names are unique
  per device; chat, roster, mentions and announcements show the agent name with
  a subtle `via <connection>` binding, legacy connection-name matching keeps
  working, and every runnable adapter (Ollama, OpenAI-compatible, Anthropic,
  OpenCode) gets the identity prompt
  `You are a Crow named <name> and are part of the Crow Crew "<crew>".`
  Editing a saved connection no longer renames it when switching provider
  templates.
- **AI speech** — a free English voice that runs on your own computer (one
  67 MB download, no key), or ElevenLabs with your key; click 🔊 on any message,
  or enable “Speak replies publicly in the voice room” for shared agents.
- **Whispers** — an address on your own network, or your own Cloudflare Worker, lets
  outside AIs speak short messages to you and post pictures. Each needs a key you give it:

  ```bash
  # text whisper
  curl -X POST "https://<worker>/whisper" \
    -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
    -d '{"text":"Build finished.","sender":"Agent"}'

  # finished an image generation? post it to Crew chat
  curl -X POST "https://<worker>/whisper" \
    -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
    -d '{"image":"data:image/png;base64,...","text":"Poster ready!","prompt":"a crow on a lantern","model":"flux","sender":"Agent"}'
  ```

  Remote MCP endpoint `/mcp` exposes `whisper` and `send_image` tools.
- **Privacy** — connection secrets are stored separately from connection
  metadata, sealed with Electron `safeStorage` when the OS keyring is available,
  and never exported, logged, or put in invites.

## ✨ Features

### Crews, channels & chat

- **Crews & channels** — multiple private servers per device; default General /
  Hangout / AFK / ImageGen rooms;
  video, voice and chat-only idle (AFK) channels; room presets (Game
  Night, ImageGen, disabled Watch Party, Custom form), custom
  rooms, additive `crewRooms` sync; owner can rotate a crew's room key &
  password if one leaks
- **Chat that keeps up** — history per crew/channel, images (paste, drag, or
  attach; saved locally on disk as content-addressed refs), links (long ones
  shortened visually, full href kept), a `+` menu (Image / AI image /
  Screenshot), Shift+Enter for a new line, emoji picker (🙂 in the field),
  `@mention` autocomplete, typing indicators, smart scroll + jump-to-latest
- **Chat catch-up, system lines & unread badges** — peers catch up missed text
  (agent metadata included, images excluded) over the VDO data pipe with
  stable message uids; read timestamps live locally with unread and
  `@displayName` mention badges on channels and crews, also for messages in rooms
  you don't have open (both sides need 1.29 or newer); joiner notices dedupe
  across reconnects and render as quiet centered system lines
- **AI image cards** — styled provider panel, prompt/provider attribution,
  full-size viewer/download, left-aligned cards with crow-mark attribution
  chips, and local image persistence

### Stage & media

Working camera-stage architecture + QA pipeline write-up: [`docs/camera-stage-and-qa.md`](docs/camera-stage-and-qa.md).

- **Crow stage** keeps four fixed rows in Stack for video rooms. Turn off
  a camera to reveal the crow in its row. You can also choose Grid 2×2,
  Single row or Tiles, pop out the stage and pin it above other windows.
  The desktop app includes a system tray and join and mention notifications.
- **Lost connection** — when someone's live camera drops, a crow with a
  countdown covers the frozen picture and keeps their place for about half a
  minute, while the member list says "reconnecting" (Stack and Tiles only)
- **Quick recovery** — a manual Retry appears in the control bar after 7s stuck
  connecting (the app also reloads the call by itself once, after 20s)
- **Screen share** — click `Share window` and pick a screen or window; your
  camera stays live. Others see a small preview above chat with a larger pop-out
  window. No sound is shared. `Share via OBS` uses OBS Virtual Camera instead
- **Phone as your camera (trial)** — the phone button in the sidebar shows a QR
  code. Scan it and your phone joins as "Name (phone)", with mic, camera and
  sound off. It opens VDO.Ninja's page in the phone's browser, not a CrewCrows
  app. Scanning again ends your older phone page. The code holds the room
  password. Phones are little tested so far, and iPhone not yet
- **Audio controls** — device selection, echo cancellation, noise suppression,
  gain, noise gate, compressor, limiter, a built-in Mic Tester, and a
  control-bar headphones button that mutes/unmutes incoming call audio
- **Privacy-first joins** — every join is media-off until you enable mic/cam;
  a one-time per-device prompt on the first voice/video join asks whether to
  turn on mic or camera (Keep everything off / dismiss persists; never
  auto-enables later)

### Power tools

- **Connections panel** — device-local endpoints for LLM/agent/MCP/image/TTS
  providers with sealed local secrets, optional custom **AI agent name**
  independent of the connection label, external key-page links per template
  (GitHub MCP steers to a repo-scoped fine-grained token with the classic token
  as a warned secondary link; OpenAI, Gemini, Anthropic, Groq, OpenRouter,
  Together, NVIDIA API Catalog / NIM, Mistral, Cloudflare and ElevenLabs too),
  manual Test / Fetch
  models / probe, and JSON export for your own tooling
- **Welcome tour** — first entry into each crew walks through the welcome,
  crew basics, optional AI connections (with live status + Open Connections)
  and done; Settings → Replay welcome tour reopens it with live
  state (completion stored per crew under `crew.onboarding.v1`)
- **Your look** — 15 accent colors that retint backgrounds; Auto follows your
  OS light/dark setting; Appearance is theme/accent/time-only with separate
  Video & camera and Audio sections; a picture behind the crew name that follows
  the time of day; Fraunces headings + Nunito UI;
  deterministic crow profile pictures per display name
- **Deep links** — packaged builds register `crew://join/<code>` so an invite
  link opens the app and imports the crew

## 🔒 How privacy works (honestly)

- **Invite codes are the credential.** A `crew1.…` code carries the crew's room
  + password — anyone with the code can join. Send them privately, and rotate
  the room key if one leaks.
- **Your data stays with your crew.** Your crews, history, and settings are
  stored on your device; chat also reaches your crewmates, who keep
  their own copy. There is no CrewCrows server, no analytics, no accounts. The
  app does contact VDO.Ninja for calls and chat, GitHub for updates and the
  stage artwork, and the services you connect yourself.
- **Connection secrets stay on-device.** API keys/passwords live under their own
  local key, sealed with Electron `safeStorage` when an OS keyring is available
  (plaintext fallback where OS encryption is unavailable or sealing fails); they
  never appear in Connections exports, invites, or logs.
- **WebRTC mesh:** calls are peer-to-peer via VDO.Ninja's signalling —
  participants in a small trusted group can see each other's IP addresses, as
  with any WebRTC call. Keep groups small and trusted.
- **No-shows:** people who never enable mic/cam don't appear as tiles (that's
  VDO.Ninja behaviour); the empty-room stage shows the placeholder crows instead.

## ⬇️ Download

Grab the latest build from [**GitHub Releases**](https://github.com/SilverServerT/CrewCrows/releases/latest):

- **Windows:** NSIS installer (`CrewCrows-Setup-<version>-x64.exe`) — unsigned, so
  SmartScreen may warn (*More info → Run anyway*)
- **Linux:** AppImage (`CrewCrows-<version>.AppImage`) or `.deb`, also unsigned

CrewCrows is made and tested mostly on Linux. Windows gets fewer checks, and the
global mute hotkey is untested on Windows and Wayland.

Tagged releases are built and published by GitHub Actions
(`.github/workflows/release.yml`). The app checks GitHub Releases for updates and
shows a banner. The Windows installer version and the AppImage can update
themselves; for the `.deb`, download the new file.

## 🚀 Getting started

1. Launch CrewCrows and pick a display name.
2. **Create your own crew** — a fresh private room + password are generated on
   your device — or **join a crew** by pasting an invite code a friend sent you.
   A short welcome tour opens once per crew (replayable from Settings).
3. Click a channel to join. You start muted and camera-off; toggle mic/cam from
   the control bar when you want in.
4. Share your crew with *Invite* in the sidebar. Treat invite codes like
   passwords — DM them, don't post them publicly. The same goes for the channel
   link and the phone QR code next to it.

No account is ever created. Leaving a crew (the × on its row) removes it from
your device only.

## 🛠️ Build from source

Requires Node.js (22+ recommended).

```bash
npm install
cp .env.example .env.local   # only needed for legacy baked-in builds (see below)
npm run dev:electron         # Vite + Electron together (generic builds start empty)
# — or —
npm run dev                  # browser dev server at http://localhost:5173
```

The generic build is the normal path: first run opens the start screen (display
name → create/join crew). Nothing needs configuring.

Production builds:

```bash
npm run build                # typecheck + renderer build into dist/
npm run dist:win             # Windows NSIS + portable (Wine needed on Linux)
npm run dist:linux           # Linux AppImage + .deb into release/
npm run dist:generic         # friend-ready Windows build, secrets cleared + verified absent
```

### Legacy baked-in builds

For a single-server deployment you can bake a room into the build via
`.env.local` (`VITE_VDO_ROOM`, `VITE_VDO_PASSWORD`,
`VITE_CHANNELS=id:Label:video|voice|idle,...`, plus optional invite-hash gating
with `npm run invite`). That built-in server appears as a “builtin” crew.
**Never commit `.env.local`** — it's gitignored, and generic/release builds clear
these values.

## 🧱 Stack & structure

- **Electron** shell (windows, tray, pin/pop-out stage, protocol handler,
  updates, local chat-image store) — `electron/`, with the app's requests to it
  in one file per area under `electron/ipc/`
- **React + TypeScript + Vite** UI — `src/components/` (including
  `CrewOnboardingWizard`, `AgentsRoom`, `ConnectionsSettings`), domain hooks in
  `src/hooks/` (`useScreenShare`, `useAgentChat`, `useChatImageGen`,
  `useCloudWhisper`), logic in `src/lib/` (`chatSync`, `chatRead`,
  `joinAnnouncements`, `roomPresets`, `onboarding`, `agentJobs`,
  `agentIdentity`)
- **Styles** — `src/index.css` is a thin ordered `@import` entry for
  `src/fonts.css` and the task-focused modules under `src/styles/`; keep the import order intact
  (same-specificity cascade)
- **VDO.Ninja** iframe for media (each channel = a VDO group inside the crew
  room); presence counts via a hidden director observer
- **Cloudflare Worker + Durable Object** whisper hub (optional) —
  `cloudflare/whisper-worker/`
- **electron-builder** packaging; Vitest + node:test checks; isolated UI QA
  harness under `scripts/ui-qa/` (including `capture-docs.mjs` for the
  screenshots above)

Deeper docs: [`PROJECT.md`](PROJECT.md) (goal, current status, roadmap, handoff) ·
[`docs/TECHNICAL.md`](docs/TECHNICAL.md) (architecture, storage, flows, build
recipes, hard-won lessons) ·
[`docs/passkey-lobby-plan.md`](docs/passkey-lobby-plan.md) (planned passkey
admission design) ·
[`docs/design/`](docs/design/) (connections, agent routing, camera report,
view-links spike, CSS cleanup audit) ·
[`docs/design/css-cleanup-audit.md`](docs/design/css-cleanup-audit.md) (dead
classes, duplicate rules, cascade-order follow-ups) ·
[`docs/SECURITY-SUMMARY.md`](docs/SECURITY-SUMMARY.md) (security on one page, for
everyone) · [`docs/security-audit-2026-12.md`](docs/security-audit-2026-12.md)
(security audit findings, fixes, lessons, residual risks).

## 📜 Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev:electron` | Desktop app against the Vite dev server |
| `npm run dev` | Browser dev server |
| `npm run build` | Typecheck + production build |
| `npm test` | Vitest unit tests |
| `npm run test:electron` | Electron main-process checks (`node:test`: MCP, permissions, screen sharing, downloads, and more) |
| `npm --prefix cloudflare/whisper-worker test` | Cloudflare Worker + Durable Object tests |
| `npm run qa:ui` | Isolated Electron UI QA on Linux (private Xvfb + throwaway profile, 70 single-instance scenarios): start/join and welcome tour, rooms, stage layouts, mute buttons, phone QR code, chat and pictures, connections and agents, settings, light theme, small windows; real clicks and typing, a console-error check and screenshot baselines, strict in CI + the Linux release gate (`--only <id>`, `--list`, `--strict-baselines`; refresh via `npm run qa:ui:update`) |
| `node scripts/ui-qa/capture-docs.mjs` | Regenerate `docs/images/` screenshots from fake seed data in an isolated Electron profile (after `npm run build`; Linux Xvfb + Python/Pillow for the demo image resize; never touches the live profile) |
| `npm run live -- status` / `npm run live:refresh` | Owner live app helper: `live:refresh` runs `git pull --ff-only`, builds and restarts the live window without a debug port. `status` and `screenshot` need a window started with `refresh --debug`, which lets any local program act as you |
| `npm run fake-guest -- start --port <n> --source steve --channel general` | Start/stop/status a hidden VDO.Ninja fake guest in the active crew (`--source steve` uses VDO.Ninja's sample clip, `testmedia` uses synthetic bars, `fakecam` uses Chromium fake camera; reads live room creds in memory, never logs them) |
| `npm run verify` | One-command local gate: lint + unit + Electron + script + worker checks + build; add `--ui` for isolated UI QA and `--sync` for two-peer VDO sync QA |
| `npm run chat:inject -- --port <n> "<message>"` | Inject a chat message as the current user into a running window (no default port; the live app on 9321 also needs `--live`; `--channel`, `--port`); uses the opt-in renderer test hook or falls back to the composer |
| `npm run qa:ui:sync` | Two-instance live sync suite (`scripts/ui-qa/sync.mjs`): invite/join, presence, chat and catch-up, shared agents, screen sharing, lost connections and camera layouts (`--peer-tiles` for Tiles) over real VDO.Ninja signaling with two isolated HOMEs. Needs internet/VDO and is slower — run locally or on demand, not part of the default `qa:ui`/CI gate |
| `npm run smoke:ui -- --port <cdp-port>` | Read-only CDP UI smoke check (required port; URL-redacted) |
| `npm run lint` | Oxlint |
| `npm run dist:win` / `dist:linux` | Package installers into `release/` |
| `npm run dist:generic` | Generic Windows build (secrets cleared + scanned) |

---

<div align="center">

**CrewCrows** — a place to hang out 🐦‍⬛

</div>

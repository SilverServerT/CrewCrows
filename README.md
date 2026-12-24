<div align="center">

<img src="build-resources/icon.png" alt="CrewCrows logo" width="160">

# CrewCrows

**Happy to communicate!**

Private voice, camera, chat, and AI-agent rooms for a small group of friends —
no accounts, no server to run, no ads, no tracking.

[![Latest release](https://img.shields.io/github/v/release/SilverServerT/CrewCrows?label=latest%20release)](https://github.com/SilverServerT/CrewCrows/releases/latest)
![Platforms](https://img.shields.io/badge/platform-Linux%20%7C%20Windows-blue)
![Built with Electron](https://img.shields.io/badge/built%20with-Electron%20%2B%20React%20%2B%20VDO.Ninja-47848f)
![Tests](https://img.shields.io/badge/tests-1382%20unit%20%2B%20388%20Electron%20%2B%2032%20worker-brightgreen)

[Crews](#crews--channels) · [Show & tell](#-show--tell) · [AI agents](#-ai-agents-in-the-room) · [Download](#-download) · [Build](#-build-from-source)

</div>

<img src="docs/images/app-main.png" alt="CrewCrows desktop app showing a crew sidebar, chat with an AI-generated image card, and the crow stage" width="100%">

## 👋 What is CrewCrows?

CrewCrows is a desktop app (Linux + Windows) for **small private groups** who want
to hang out over voice/camera and chat — think a tiny Discord server that lives
entirely under your control:

- **Crews = servers.** Each crew is its own private room with its own channels.
  Create one in seconds, or join with an invite code a friend sends you.
- **Chat-first joins.** Entering a channel starts with mic and camera *off* —
  chat works immediately, and you enable media when you are ready.
- **Video stays small by design** (a handful of cameras, stacked crow tiles),
  while **voice scales higher** — Discord-style channels with a stage that fits
  a second monitor.
- **Nothing is baked in.** Builds contain no rooms, passwords, or invite codes.
  Your crews, channels, and history live only in your device's local storage.

Under the hood, media runs through [VDO.Ninja](https://vdo.ninja) (WebRTC) inside
a custom Electron shell — CrewCrows adds the crew/channel management, themed
stage, chat, presence counts, AI agents, and desktop window tricks.

## 🎬 Show & tell

### A crew that feels like yours

One window: crews and rooms on the left, chat with rich AI cards in the middle,
and the crow stage on the right. Pop the stage out, pin it on top, or leave it
docked — CrewCrows remembers the layout per device.

| First-run welcome tour | Build Room: Join project + saved config |
| --- | --- |
| <img src="docs/images/onboarding.png" alt="CrewCrows 5-step welcome tour with FLUX illustration" width="100%"> | <img src="docs/images/build-room.png" alt="Build Room with Project/Build/Agent/Preview tabs, Join this project card, and saved project config" width="100%"> |
| **Settings: Appearance, Video & camera, replay tour** | **Agents & models: AI agent name + connection binding** |
| <img src="docs/images/settings.png" alt="Settings popup showing Appearance, Video & camera sections and Replay welcome tour" width="100%"> | <img src="docs/images/agents-room.png" alt="Agents & models modal showing custom AI agent name Builder bound to a local Ollama connection" width="100%"> |
| **Skills: built-in demo + 3-step setup** | **One-time mic/camera prompt on first join** |
| <img src="docs/images/skills.png" alt="Settings Skills section with Try demo skills active, three sample skills, and setup guide" width="100%"> | <img src="docs/images/media-prompt.png" alt="First join microphone and camera prompt with media off, plus headphones button in control bar" width="100%"> |
| **Picture bots ask before a picture costs money** | **New project: a folder with git, ready to build in** |
| <img src="docs/images/picture-bots.png" alt="Chat asking @gemini-img for a picture, with a popup that shows the cost and Cancel and Make it buttons" width="100%"> | <img src="docs/images/new-project.png" alt="New project popup with a project name, the folder to be made and the base folder" width="100%"> |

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

The dedicated **ImageGen** room is video/audio-capable and opens the AI image
composer right in chat:

<img src="docs/images/imagegen.png" alt="ImageGen room with AI image composer and generated crow image card" width="100%">

Save an image to the channel, let a shared agent caption it, or let an external
AI send its own generation to the crew with the `send_image` whisper/MCP tool.

<br clear="right">

More screenshots: [start / join screen](docs/images/start-screen.png) ·
[narrow 1024×768 layout](docs/images/narrow.png).

### Things people do with it

- **Friends & game night** — fresh crews start with General (video),
  Hangout (video/voice + cam), AFK (the only idle/muted room), Build Room
  (code, `</>` preset), and ImageGen (video/audio-capable AI image room, 🎨
  preset); one-click room presets add Game Night (voice, 🎮), extra Build
  Rooms / ImageGen rooms, and a disabled/Soon Watch Party (screen-share audio
  is video-only today), while Custom keeps the existing name/type form.
  Preset cards number duplicate names automatically (`Game Night 2`,
  `Build Room 2`, `ImageGen 2`). Existing crews without a code room or
  ImageGen room gain the missing defaults on load (old idle ImageGen rooms
  upgrade to video; custom/renamed rooms are preserved); the legacy default
  Voice room is removed. Room lists and project configs sync additively
  between crewmates over `crewRooms`.
- **A tiny dev team** — every `code` room can be its own **build room** bound
  to any GitHub/Git repo (one repo per room, its own branch/build/verify
  settings). The Project tab walks joiners through opening GitHub, managing
  collaborators, cloning the repo (system git/SSH) or using an existing
  folder; members without a clone can still join for chat, audio, and shared
  agents. Shared AI agents can read the owner's clone — and, if the owner
  opts in, local owner-started jobs can write files and run the room's build
  command while remote room jobs stay read-only unless the owner enables a
  separate explicit remote-write opt-in — then **Build & publish** runs the
  build and drops a live, hot-swapping build card into chat. A status line
  shows repo/branch/last build above **Project | Agents | Build | Preview**;
  new rooms open on a compact repo/commands setup, and remote-write sits under
  its own warning. Participants work on their own clones and land through the
  verify/conflict-check gate.
- **AI-assisted brainstorming** — shared agents answer in chat, speak replies
  aloud (owner-only or into the voice room), and generate images.
- **Call comfort** — rebindable global mute hotkey with hold-to-talk when
  Crew is focused, per-person volume/mute saved by name (right-click a member
  or tile), and a one-row `+ / Message / Send` composer with Shift+Enter
  newlines.
- **An AI hub** — external agents (Home Assistant, OpenCode, scripts) can send
  text whispers or generated images straight into CrewCrows over MCP/HTTP.
  MCP servers connected on your device are available to your own agent jobs by
  default; remote room jobs get none unless you explicitly mark a connection
  “The room can use this”.

## 🤖 AI agents in the room

<img src="docs/images/agents-online.png" alt="A crew chat where three online AI agents, Scout, Builder and Reviewer, answer questions about a sign-up page" width="100%">

Your agents sit in the room next to your friends. Type `@` and a name to ask one.
This made-up crew has three online, each on a different kind of AI:

| Agent | Runs on | Asked here to |
|---|---|---|
| **@scout** | NVIDIA, online | Think along about what the page needs |
| **@builder** | Ollama, on your own computer | Work out how to build it |
| **@reviewer** | Claude (Anthropic), online | Spot what's missing |

You choose the names and the AI behind them. Agents marked **Shared** can be asked by
the whole crew; the others answer only you.

Bring your own connections — nothing is contacted until you click Test/Ask:

- **Chat agents** — Ollama / LM Studio / vLLM, OpenAI-compatible, Anthropic,
  OpenCode, and MCP servers. Agents are room members with `@handle` + AI badge,
  owner-aware routing (`@handle@Owner`), **`@crows`** broadcast to ping every
  online agent at once (bare = short Crow name + status check-in; with text
  after it = each agent answers briefly), shared execution on the owner's
  device, and chat model switching (`@ollama models`, `@ollama use <model>`). Enabled MCP
  servers become LLM tools for every runnable adapter (including Ollama), and
  in build rooms the owner can opt in to built-in repo tools (`repo_status`,
  `repo_list`, `repo_read`, `repo_log`, plus `repo_write`, `repo_build`,
  `repo_commit`, `repo_push`, `repo_pull`, `repo_branch` when write is
  enabled, `knowledge_read`/`knowledge_write` for git-backed shared workspace
  knowledge, and `crew_chat` so agents can message the room and @mention
  another agent with a bounded relay). Two devices can therefore collaborate
  on a project from their own local git clones using only Crew chat and git.
  Shared knowledge files in the repo (`.crewcrows/KNOWLEDGE.md` primary,
  `AGENTS.md` fallback) are auto-injected (bounded) into every agent prompt in
  that build room, and agents can update them with `knowledge_write` +
  commit/push so teammates receive them via `repo_pull`.
- **Skill library (optional, read-only)** — Settings → **Skills** can connect
  an **AnySkill-compatible** GitHub repo or a **self-hosted Gitea** repo
  (`index.json` + `skills/.../SKILL.md`) with an optional read-only token sealed
  on your device. Agents get a compact catalog and load one skill on demand
  with `skill_list` / `skill_read`; CrewCrows never uploads or executes skill
  scripts. Use **Try demo skills** to explore 3 built-in sample skills with no
  GitHub/Gitea setup, then connect your own repo when ready.
- **AI agent names & identity** — give an agent its own display name (e.g.
  **Builder**) separate from its connection label and endpoint. Names are unique
  per device; chat, roster, mentions and announcements show the agent name with
  a subtle `via <connection>` binding, legacy connection-name matching keeps
  working, and every runnable adapter (Ollama, OpenAI-compatible, Anthropic,
  OpenCode) gets the identity prompt
  `You are a Crow named <name> and are part of the Crow Crew "<crew>".`
  Editing a saved connection no longer renames it when switching provider
  templates.
- **AI speech** — owner-only ElevenLabs text-to-speech; click 🔊 on any message,
  or enable “Speak replies publicly in the voice room” for shared agents.
- **Whisper intake** — a token-gated LAN endpoint or cloud Cloudflare Worker
  lets external agents speak short messages and post generated images:

  ```bash
  # text whisper
  curl -X POST "https://<worker>/whisper" \
    -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
    -d '{"text":"Build finished.","sender":"Agent"}'

  # finished an image generation? post it to Crew chat
  curl -X POST "https://<worker>/whisper" \
    -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
    -d '{"image":"data:image/png;base64,...","caption":"Poster ready!","name":"poster.png","sender":"Agent"}'
  ```

  Remote MCP endpoint `/mcp` exposes `whisper` and `send_image` tools.
- **Privacy** — connection secrets are stored separately from connection
  metadata, sealed with Electron `safeStorage` when the OS keyring is available,
  and never exported, logged, or put in invites.

## ✨ Features

### Crews, channels & chat

- **Crews & channels** — multiple private servers per device; default General /
  Hangout / AFK / Build Room (code) / ImageGen (video/audio AI image) rooms;
  video, voice, chat-only idle (AFK) and code channels; room presets (Game
  Night, Build Room, ImageGen, disabled Watch Party, Custom form), custom
  rooms, additive `crewRooms` sync; owner can rotate a crew's room key &
  password if one leaks
- **Chat that keeps up** — history per crew/channel, images (paste, drag, or
  attach; saved locally on disk as content-addressed refs), links (long ones
  shortened visually, full href kept), compact composer icons (Image / Screen /
  AI image beside the field), emoji picker (🙂 button in the field),
  `@mention` autocomplete, typing indicators, smart scroll + jump-to-latest
- **Chat catch-up, system lines & unread badges** — peers catch up missed text
  (agent metadata included, images excluded) over the VDO data pipe with
  stable message uids; read timestamps live locally with unread and
  `@displayName` mention badges on channels and crews; joiner notices dedupe
  across reconnects and render as quiet centered system lines
- **AI image cards** — styled provider panel, prompt/provider attribution,
  full-size viewer/download, left-aligned cards with crow-mark attribution
  chips, and local image persistence

Build Rooms work with **GitHub, self-hosted Gitea, and generic Git hosts** (clone/bind/push/pull via your system git; provider-aware links and copy in the project UI). Build Room chat images have a **⇧ push-to-git** icon: pushes the image into the room repo's `crew-images` branch (auto-created off `main`), shows the path/branch on the card, and includes it automatically in agent prompts so you can tag any agent to fetch and use it.

### Stage & media

Working camera-stage architecture + QA pipeline write-up: [`docs/camera-stage-and-qa.md`](docs/camera-stage-and-qa.md).

- **Crow stage** keeps four fixed rows in Stack for video rooms. Turn off
  a camera to reveal the crow in its row. You can also choose Grid 2×2,
  Single row or Tiles, pop out the stage and pin it above other windows.
  The desktop app includes a system tray and join and mention notifications.
- **Quick recovery** — a manual Retry appears in the control bar after 7s stuck
  connecting (remounts the guest; the 20s auto-watchdog remains)
- **Screenshare + OBS fallback** — native VDO screenshare via a separate screen
  guest (your camera stays live), compact screen preview above chat with a
  larger pop-out window, or `Share via OBS` using OBS Virtual Camera
- **Audio controls** — device selection, echo cancellation, noise suppression,
  gain, noise gate, compressor, limiter, a built-in Mic Tester, and a
  control-bar headphones button that mutes/unmutes incoming call audio
- **Privacy-first joins** — every join is media-off until you enable mic/cam;
  a one-time per-device prompt on the first voice/video join asks whether to
  turn on mic or camera (Keep everything off / dismiss persists; never
  auto-enables later)

### Power tools

- **Build rooms & git** — per-room Project / Build / Agent / Preview tabs
  (saved summary + Edit project, Build & publish + hotload controls, shared
  agent ask + AI repo-read/write toggles, preview iframe + URL/Topic/Head),
  join-project onboarding (Open on GitHub, Manage collaborators on GitHub,
  Clone repo… via fixed-argv system git/SSH with auto-bind, Use existing
  folder…, Skip — just here for chat & audio persisted per device under
  `crew.projectJoinSkip.v1`, Copy crew invite, New on GitHub), repo-less
  members still get chat, audio and shared agents (camera video isn't shown in
  code rooms), per-room local clone bind, git sync/landing safety rails, and
  actionable top-right toasts
- **Connections panel** — device-local endpoints for LLM/agent/MCP/image/TTS
  providers with sealed local secrets, optional custom **AI agent name**
  independent of the connection label, external key-page links per template
  (GitHub MCP steers to a repo-scoped fine-grained token with the classic token
  as a warned secondary link; OpenAI, Gemini, Anthropic, Groq, OpenRouter,
  Together, NVIDIA API Catalog / NIM, Mistral, Cloudflare and ElevenLabs too),
  manual Test / Fetch
  models / probe, and JSON export for your own tooling
- **Welcome tour** — first entry into each crew walks through the welcome,
  crew basics, optional AI connections (with live status + Open Connections),
  build rooms, and done; Settings → Replay welcome tour reopens it with live
  state (completion stored per crew under `crew.onboarding.v1`)
- **Your look** — 15 accent colors that retint backgrounds; Auto follows your
  OS light/dark setting; Appearance is theme/accent/time-only with separate
  Video & camera and Audio sections; Fraunces headings + Nunito UI;
  deterministic crow profile pictures per display name
- **Deep links** — packaged builds register `crew://join/<code>` so an invite
  link opens the app and imports the crew

## 🔒 How privacy works (honestly)

- **Invite codes are the credential.** A `crew1.…` code carries the crew's room
  + password — anyone with the code can join. Send them privately, and rotate
  the room key if one leaks.
- **Your data stays on your device.** Crews, history, and settings are in local
  storage. There is no CrewCrows server, no analytics, no accounts.
- **Connection secrets stay on-device.** API keys/passwords live under their own
  local key, sealed with Electron `safeStorage` when an OS keyring is available
  (plaintext fallback where OS encryption is unavailable or sealing fails); they
  never appear in Connections exports, invites, or logs.
- **Repos and commands stay under your control.** Room project configs (repo URL,
  build/verify commands) sync as room metadata, but the clone path lives only in
  the main process and commands only ever run on the device whose owner
  explicitly enabled agent access / approved the build. Peer announcements can
  never execute anything on your machine.
- **WebRTC mesh:** calls are peer-to-peer via VDO.Ninja's signalling —
  participants in a small trusted group can see each other's IP addresses, as
  with any WebRTC call. Keep groups small and trusted.
- **No-shows:** people who never enable mic/cam don't appear as tiles (that's
  VDO.Ninja behaviour); the empty-room stage shows the placeholder crows instead.

## ⬇️ Download

Grab the latest build from [**GitHub Releases**](https://github.com/SilverServerT/CrewCrows/releases/latest):

- **Windows:** NSIS installer (`CrewCrows-Setup-<version>-x64.exe`) — unsigned, so
  SmartScreen may warn (*More info → Run anyway*)
- **Linux:** AppImage (`CrewCrows-<version>.AppImage`) or `.deb`

Tagged releases are built and published by GitHub Actions
(`.github/workflows/release.yml`). Packaged Windows/Linux builds check GitHub
Releases for updates and show an in-app banner; portable/deb builds offer the
releases page instead.

## 🚀 Getting started

1. Launch CrewCrows and pick a display name.
2. **Create your own crew** — a fresh private room + password are generated on
   your device — or **join a crew** by pasting an invite code a friend sent you.
   A short welcome tour opens once per crew (replayable from Settings).
3. Click a channel to join. You start muted and camera-off; toggle mic/cam from
   the control bar when you want in.
4. Share your crew with *Invite* in the sidebar. Treat invite codes like
   passwords — DM them, don't post them publicly.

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
  updater no-op, local chat-image store) — `electron/`
- **React + TypeScript + Vite** UI — `src/components/` (including
  `CrewOnboardingWizard`, `AgentsRoom`, `ConnectionsSettings`), domain hooks in
  `src/hooks/` (`useScreenShare`, `useAgentChat`, `useChatImageGen`,
  `useCloudWhisper`), logic in `src/lib/` (`chatSync`, `chatRead`,
  `joinAnnouncements`, `roomPresets`, `onboarding`, `agentJobs`,
  `agentIdentity`)
- **Electron** shell — also `electron/projectSetup.cjs` for fixed-argv
  `git clone` safety and `electron/projectSetup.check.cjs` checks
- **Styles** — `src/index.css` is a thin ordered `@import` entry for
  `src/fonts.css` and 14 task-focused modules under `src/styles/` (tokens,
  base, layout, settings, stage, chat, connections, chat-media, code, agents,
  landing, screenshare, badges, onboarding); keep the import order intact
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
[`docs/design/`](docs/design/) (connections, hotload, git landing/merge-master,
camera report, view-links spike, CSS cleanup audit) ·
[`docs/design/css-cleanup-audit.md`](docs/design/css-cleanup-audit.md) (dead
classes, duplicate rules, cascade-order follow-ups) ·
[`docs/security-audit-2026-12.md`](docs/security-audit-2026-12.md)
(security audit findings, fixes, lessons, residual risks).

## 📜 Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev:electron` | Desktop app against the Vite dev server |
| `npm run dev` | Browser dev server |
| `npm run build` | Typecheck + production build |
| `npm test` | Vitest unit tests (772 at last count) |
| `npm run test:electron` | Electron helper checks (`node:test`: git runner, build room, project setup/clone, hotload server, MCP stdio, whisper intake, cloud whisper config, chat image store, mute shortcut; 178 checks) |
| `npm --prefix cloudflare/whisper-worker test` | Cloudflare Worker + Durable Object tests (28 checks) |
| `npm run qa:ui` | Isolated Electron UI QA (private Xvfb + throwaway profile, 45 single-instance scenarios): start/join + invite join + 5-step welcome wizard (complete/skip/replay with live state), default 5 rooms + presets + legacy migration, stage/4-crow + adaptive single-camera/tiles geometry, build-room tabs + join-project + end-to-end build & publish, chat images/lightbox/composer/badges/system lines, provider key links + AI agent names/binding, settings/agents modals, light theme, narrow viewport, visual baselines; DOM geometry + real-click/type interactions with an app-origin console-error budget (remote/VDO/GitHub noise filtered); screenshot baselines with strict mode in CI + the Linux release gate (`--only <id>`, `--list`, `--strict-baselines`; refresh via `npm run qa:ui:update`) |
| `node scripts/ui-qa/capture-docs.mjs` | Regenerate `docs/images/` screenshots from fake seed data in an isolated Electron profile (after `npm run build`; Linux Xvfb + Python/Pillow for the demo image resize; never touches the live profile) |
| `npm run live -- status` / `npm run live:refresh` | Owner live app helper: `live:refresh` runs `git pull --ff-only`, builds and restarts the live window without a debug port. `status` and `screenshot` need a window started with `refresh --debug`, which lets any local program act as you |
| `npm run fake-guest -- start --port <n> --source steve --channel general` | Start/stop/status a hidden VDO.Ninja fake guest in the active crew (`--source steve` uses VDO.Ninja's sample clip, `testmedia` uses synthetic bars, `fakecam` uses Chromium fake camera; reads live room creds in memory, never logs them) |
| `npm run verify` | One-command local gate: lint + unit + Electron + worker + build; add `--ui` for isolated UI QA and `--sync` for two-peer VDO sync QA |
| `npm run chat:inject -- --port <n> "<message>"` | Inject a chat message as the current user into a running window (no default port; the live app on 9321 also needs `--live`; `--channel`, `--port`); uses the opt-in renderer test hook or falls back to the composer |
| `npm run qa:ui:sync` | Two-instance live sync suite (`scripts/ui-qa/sync.mjs`): invite/join + rooms, presence/chat, chat catch-up (`sync-chat-catchup`), optional `--peer-tiles` peer-tiles + adaptive single-camera layout over real VDO.Ninja signaling with two isolated HOMEs. Needs internet/VDO and is slower — run locally or on demand, not part of the default `qa:ui`/CI gate |
| `npm run smoke:ui -- --port <cdp-port>` | Read-only CDP UI smoke check (required port; URL-redacted) |
| `npm run lint` | Oxlint |
| `npm run dist:win` / `dist:linux` | Package installers into `release/` |
| `npm run dist:generic` | Generic Windows build (secrets cleared + scanned) |

---

<div align="center">

**CrewCrows** — Happy to communicate! 🐦‍⬛

</div>

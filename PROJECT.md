# CrewCrows / Crew — Project Handoff

_Last updated: 2026-12-25, preparing v1.28.0. Read this first if you are a new model/session picking this project up cold._

## 1. The goal (owner-stated, do not lose this)

A **Discord-like small-group app to communicate and work on/with AI**, for a
tight-knit crew (~4 people) on desktop Linux first:

1. **Communicate** — channels, voice, video, chat, presence. This is the
   foundation; everything else hangs off it.
2. **Work with AI, easily** — adding agents / MCP servers / LLMs must be a
   first-class, easy flow ("easy adding of agents/mcp/llm" is the whole
   point). Prefilled per-provider forms, honest probes, secrets handled
   properly, agents executable from Crew (group-shared Ask, local owner
   device execution).
3. **Hotload builds by AI** — an AI (or member) builds something runnable and
   it loads live in-app for the whole crew to see/use (Ship-inspired
   browser fan-out), hot-swapping on rebuild. **Built (v1):** each device serves
   its own copy, files travel through git.
4. **Code together** — per-member changes (own topics/branches) that can be
   merged if wanted, through a **verified gate**. **Built:** bind, sync, build
   rooms, and landing with a main-process proof plus native confirmation.
5. **Community fun** — presence, the crow aesthetic, playfulness (card-pack
   pulls in chat already happen via bots).

Reference point: **Ship** (ship-lang.dev) — evaluated Sept/Dec spikes; its
pinned nightly lacked follow/sync/browser fan-out/editor live-edit, so we
borrowed its semantics (topics, paused states, verified gate) on top of
git/jj-style stacked topics instead of depending on Ship itself.

## 2. Repos

| Repo | Path | Remote | Branch | Role |
|---|---|---|---|---|
| **CrewCrows** (product) | `~/Projects/CrewCrows` | `SilverServerT/CrewCrows` | `main` | The shipping app and update feed. Everything lands here first. Canonical tech doc: `docs/TECHNICAL.md`. |
| **Crew** (upstream) | `~/Projects/crew` | owner-managed | `crew-whisper-playback` | Original app; receives features separately, per feature. |

The two apps keep separate identities (`app.crewcrows.desktop`, userData
`crewcrows`) so both can be installed — **never merge identity hunks either way**.
Flow: build and rig-verify here → commit locally → **push, tag or publish only on
the owner's explicit word** (see §8).
Local git backup bundles for both repos live under `~/Projects/crew-backups/`.

Design docs worth reading: `docs/TECHNICAL.md` (Crew §8 URL budget, §9
cook/secrets, §16 lessons, §17 contracts, §18 AI rooms),
`~/Projects/CrewCrows/docs/git-sync-design.md`,
`~/Projects/CrewCrows/docs/agent-contract.md`,
`~/Projects/CrewCrows/docs/view-tiles-design.md`,
`~/Projects/CrewCrows/docs/spikes-2026-12-22.md`,
`docs/camera-stage-and-qa.md`, `docs/security-audit-2026-12.md`. Spike evidence lives in
`/tmp/opencode/*REPORT.md` — **/tmp is ephemeral**, so load-bearing design
docs are copied into `docs/design/` in the repo:
`connections-design.md` (provider catalog + phased plan),
`hotload-design.md`, `merge-master-design.md`, `git-landing-ux.md`,
`cam-crash-report.md`, `viewlinks-spike-REPORT.md`. Retrospective:
`docs/LESSONS.md` (visual, QA, failures, good patterns).

## 3. Stack & architecture (one screen)

- **Electron + React + Vite + TypeScript.** Renderer does almost everything;
  main process (`electron/main.cjs`) owns windows, permissions, IPC.
- **Media is VDO.Ninja guests in iframes** (stage mixer guest + hidden
  director/presence guest). Crew controls them via URL params, legacy
  `{action:"sendChat"}`-style commands, a **base64css theme** in the URL, and
  iframe-API `postMessage({style})` / `postMessage({layout})`. Video Stack uses the
  last two for the crow artwork and for camera rows keyed by VDO stream ID.
- **URL budget is a hard constraint:** nginx returns 414 if the stage URL
  grows past ~8 KB. Guard test asserts the test URL < 7500 chars; live rig
  URLs measured 7729–7845 OK, 8205 failed. Every theme byte counts.
- **Presence/director** (`PresenceObserver`) polls VDO `getDetails`:
  per-group stream counts, per-stream `videoVisible`, stream→group map.
  Director/presence events are room-wide — always filter by group map.
- **Agents:** group-shared Ask jobs (`agentJobs.ts` envelopes over the room
  data pipe) execute **only on the owner's device** (`useAgentExecutor.ts` →
  `agentRunner.ts`: Ollama, OpenAI-compatible, Anthropic, OpenCode). Friends bring their own LLM/agent/MCP on
  their own devices — endpoints are registered in Connections (see §5).
- **Git sync:** stacked topics per member, fetch→rebase/ff-only, refusal
  matrix, landing only through the verified gate. Design+code in fork
  (`docs/git-sync-design.md`), mirrored to Crew.
- **Layout:** sidebar | chat | stage rail (~340px, tall). Stage presets:
  `stack` (default; 4 fixed crow-slot rows), `grid`, `row`. Premade crow
  backdrop (`cam-slots.webp`, 1020×2040) served from GitHub `assets`
  branch with bundled fallback; per-tile crow placeholders are tiny
  embedded WebPs (URL budget).

## 4. Feature inventory (what exists today)

Done and committed (verify via `git log` in each repo; recent first):

- **Connections (full):** provider templates with prefilled forms + redesigned
  setup UI (provider cards, numbered steps, result banner, MCP tools list),
  per-connection secrets in `crew.connections.secrets.v1` (sealed at rest with
  Electron `safeStorage` via `sealSecret`/`unsealSecret` sync IPC; legacy
  plaintext migrates on read; plaintext fallback if unavailable; fail-closed
  and preserved when undecryptable; never exported/logged), template-aware
  probe, fetch-models, main-process fetch proxy (CORS-proof).
  Shared-agent exec adapters: Ollama, OpenAI-compatible (LM Studio, llama.cpp,
  vLLM, OpenAI, Groq, OpenRouter, Together, Gemini-compat, GitHub Models),
  Anthropic, OpenCode (v2; answers only its owner, never shared; jobs reuse a session; permission prompts not yet
  interactive). MCP client: streamable HTTP + stdio (`stdio://…`), handshake +
  tools/list (+ callMcpTool helper); GitHub MCP + GitHub Models templates.
  **AI image generation** (owner-only, local key; `useChatImageGen` hook):
  `image` connection kind + templates (Gemini, Cloudflare flux-1-schnell, local
  ComfyUI with GPU preload), chat composer “AI image” panel (multi-line prompt,
  provider selector, busy/error states) → bounded JPEG card with visible
  prompt/provider attribution + full-size viewer/download; MCP tools driven by
  the shared-agent loop (OpenAI-compatible/Anthropic).
  **AI speech** (owner-only, local key; `useChatTts` hook): `tts` connection
  kind + ElevenLabs template (key sealed locally, explicit-click probe/fetch
  voices), speaker button on chat messages → ElevenLabs
  `/v1/text-to-speech/{voice_id}` MP3 played in-app; no auto-speak, never shared.
  **Agent whispers** (`useChatTts` + `useAgentVoice`/`vdoVoice`): successful
  Crew-native agent results auto-speak on the owner device only; per-connection
  `publicSpeech` (Connections → Optional details) adds `public:true` to
  `crewAgentResult` and publishes an audio-only VDO publisher into the channel's
  group (`<agent> (voice)`, hidden from people counts) so everyone hears it live.
  **External whisper intake** (`electron/whisperIntake.cjs` + Settings →
  Whisper): optional token-gated LAN `POST /whisper` endpoint for external
  agents (e.g. Home Assistant OpenCode CLI) — text or a small image, owner-private playback
  via ElevenLabs by default, `public: true` publishes to the active VDO channel.
  **Crew sounds** (`src/lib/uiSounds.ts` + `public/sounds/{whisper,startup}.mp3`):
  soft crow/woodland-themed ElevenLabs Sound Effects (whisper/agent-reply chime
  + app-startup jingle) with Settings → Audio master toggle, volume, per-sound
  toggles and Test previews; other events stay silent.

  **Cloud whisper** (`cloudflare/whisper-worker/` + `useCloudWhisper` /
  `cloudWhisperConfig`): Cloudflare Worker + Durable Object, per-crew outbound
  WSS from Crew with per-user tokens (`send`/`receive`/`public`, `targetOwner`
  for agent send-only tokens, crewId group scope), pending queue/ack, admin
  user API, and a remote MCP endpoint (`/mcp`, tool `whisper`) for OpenCode/
  Claude; no LAN binding and no agent-side VDO client.
- **Camera cap done right:** counts *actual cameras* via director
  `videoVisible` (not raw streams), 4-cam cap per video channel; at cap,
  cam is denied with a notice — on toggle and on join (incl. deferred when
  counts land late). The mic never goes live by itself. Code: `src/lib/mediaCaps.ts`, `parsePresenceVideoCounts`.
- **Stage/backdrop:** 4 fixed crow-slot rows (unconditional `repeat(4,1fr)`);
  backdrop covers until a *remote* camera is live (incl. while connecting);
  bundled-first paint → GitHub swap (no load flash); per-tile holders
  full-width cover-fit.
- **Video:** capture tiers 1080p/720p(default)/360p with bitrate caps
  (`trb`), full-res receiver (no `&scale=`), screenshare as a second hidden
  VDO guest (`&screenshare`, sibling `<channel>:screen` group; `useScreenShare`
  lifecycle + `ScreenShareGuest`, compact chat preview `ScreenSharePreview`)
  with OBS Virtual Camera fallback, stills via renderer `getDisplayMedia`
  (source choice: `electron/screenShare.cjs`).
- **Audio:** mic tester (Settings→Audio), loudness normalization (labels vs
  streamIDs, percent scale), speaking badges, 24h timestamps on by default
  (toggle in Appearance).
- **Chat/presence:** code channels + LivePanel, presence chips, agent-status
  envelopes, join watchdog (creator “Connecting…” cured by remount); chat
  agent/model routing in `useAgentChat`.
- **Git bind/sync P1–P3** (fork-first, mirrored): bind, stacked topics,
  ff/rebase sync, refusal matrix, verified-gate landing.
- **Invite/crew:** invite codes w/ project descriptor, connections kinds
  (`web|api|ws|bot|llm|agent|mcp|image|tts`) + template-aware probe/fetch-models
  (see above).

Tests: current counts and status are in §11. Lint allows 2 baseline warnings only
(AppShell refs and set-state-in-effect). CI gates every
push/PR on lint, tests, Electron and worker checks, build and isolated UI QA;
`release.yml` runs the same gate before publishing a tag.

## 5. Publishing state (read carefully)

- **v1.27.0** is the latest release (tag `v1.27.0`). A `v*` tag triggers GitHub
  Actions, which builds and publishes the Windows and Linux installers; packaged
  apps update from that feed. Owner releases only on explicit word.
- **`assets` branch on origin** (orphan, one commit `9a55018`): contains
  ONLY `src/assets/brand/cam-slots.webp`, served via
  `https://raw.githubusercontent.com/SilverServerT/CrewCrows/assets/src/assets/brand/cam-slots.webp`.
  App falls back to bundled copy offline/on error. To update artwork:
  push a new commit on `assets` only (raw branch URL revalidates ~5 min).
- **Ready for v1.28.0 (not released yet):** a security review of every way in; Crew asks
  before an invite link, a teammate's project change or a tool server call takes effect;
  agent notes wait for the owner; agent commits name the agent; a choice what stays when
  leaving a server; OpenCode answers only its owner; lighter sound meters and live builds.
- **New in v1.27.0:** mute buttons beside members and on camera
  pictures, a crow with a countdown for a lost connection, a header picture that follows the
  time of day, join from a phone with a QR code (trial), a screen or window picker for sharing,
  saving files works again, and fixes from the security recheck.
- **New in v1.26.0:** picture bots (`@name-img`, `@img`, two bots on one Gemini or
  Cloudflare connection, a question before paid pictures), picture links that load on a
  click, New project, Claude Code and NVIDIA connections, End now / End after queue, and
  chat that stays in its own room (GitHub issues 2 to 8).
- **New in v1.25.0:** guests start muted behind a mute guard, no embedded sites or file
  offers from peers, remote agent jobs read-only with limits and approved project notes,
  peer version check, less upload with three or more people, mute hotkey, per-person
  volume. The improved whisper worker is in the repo but not deployed.

## 6. Hard-won constraints & hazards (the stuff that bites)

- **VDO:** theme only via `&base64css=` (preload/insertCSS/protocol-rewrite
  proven dead). Legacy `{action:"sendChat"}` required (modern API unreliable
  here). `previewWebcam` latches `activatedStream` with no reset —
  `publishScreen` command dies after webcam autostart. Native screenshare
  is a **second hidden VDO guest** (`&screenshare` join in sibling group
  `<channel>:screen`, `buildScreenShareUrl`) so the main camera/mic/chat
  guest never reloads; OBS fallback is a second hidden camera guest
  (`buildObsShareUrl`). Screen guests stay out of the webcam mixer; chat
  stills use renderer `getDisplayMedia`. Main answers both through
  `electron/screenShare.cjs`: one owner click arms one request, then the desktop's own
  chooser (Wayland) or Crew's question picks the source.
  View-link tiles need the **room-included** form (`?room=…&view=…&viewonly…`);
  bare `?view=` never connects for room publishers (spike-proven).
- **Transparency does NOT composite:** `&transparent` guest + always-behind
  backdrop renders **white on the real display** in this Electron build
  (OOPIF opaque canvas — spectacle capture + owner's eyes both confirmed;
  computed styles were all transparent). CDP screenshots flatten alpha to
  white, so never judge transparency from CDP captures. Current model:
  opaque guest (bg matched to backdrop canvas `#101814`) + backdrop as
  **overlay on top** when no remote cam is live.
- **Rigs:** never touch owner's live app (**CDP 9321**, older notes say 9226; profile/camera/mic)
  or ports 5173/5519-adjacent owner stuff with tests. Owner's current
  window (when running): no debug port unless started with `live-app.mjs refresh --debug` (then CDP **9321**), generic dist, real profile,
  `HOME=/home/silverserver ./node_modules/.bin/electron electron/main.cjs`.
  Rigs: isolated HOMEs under /tmp, ports 93xx+, fake media unless testing
  real devices by request, `--disable-gpu` (multi-Electron GPU crashes),
  `CREW_OZONE=x11` only under Xvfb (never on the real desktop — windows
  won't map under KWin/Wayland). Kill rigs by port PID (`ss`), **never**
  `pkill -f electron/main.cjs` in the same command that launches one (the
  pattern matches your own shell → SIGTERM; use the `[.]` trick and separate
  commands).
- **Owner hardware:** C920 webcam is **dying** (spontaneous USB drops,
  `-71 EPROTO` after port power-cycle; full report
  `/tmp/opencode/cam-crash-report.md`). Currently on rear port `usb 3-1`;
  OBS Virtual Camera is the reliable fallback/test input (single-reader
  exclusive — second guest opening it gets `NotReadableError`). Beeps heard
  in-session traced to PipeWire link churn during device drops and to
  Chromium fake-mic tones — not app bugs.
- **Secrets:** connection secrets live in their own localStorage key
  (`crew.connections.secrets.v1`), sealed at rest with Electron `safeStorage`
  when available (legacy plaintext re-encrypted on read; plaintext fallback if
  unavailable; encrypted records fail closed and are preserved if
  undecryptable), never in exports/logs/chat. Invite codes contain room
  passwords — never print them; pass in-page only.
- **Two subagents editing the same repo concurrently** will fight over the
  git index — partition file ownership explicitly and commit only owned
  files; verify SHAs with `git cat-file -t` (one subagent once returned a
  fully fabricated completion report — always re-verify claims).

## 7. Roadmap (2026-12-24)

The owner wants hardening and clean-up before new features. Next, in order:

1. **Real two-computer test** of a room: voice, cameras, chat, shared agents, landing.
   All automated two-peer QA so far runs on one machine.
2. **Safe agent collaboration** (`docs/security-audit-2026-12.md` §5): user asks → agent
   A writes in its own worktree → agent B reviews → sandbox runs tests → human lands.
3. **Agent health checks** (`docs/agent-health-polling-idea.md`): skip unreachable
   local/LAN agents, cooldown after failures.
4. **Join from phone (trial):** test on real phones, iPhone included, then keep or remove it.

The `AppShell.tsx` split is finished. Mic, join/leave and the bridge effect depend on each
other's timing and stay together there.

Parked by the owner: a large high-quality view of one person (three mockups shown, none
chosen), and more work on the mute hotkey.

Designed, not built: passkey lobby + guardian (`docs/passkey-lobby-plan.md`, owner
questions Q1–Q12) and merge-master AI (`docs/design/merge-master-design.md` §8).

Owner decisions open:

- Sandbox for agent builds: container (safer, heavier for friends to install) or
  approve-each-build.
- Default for local/LAN agent polling: on (recommended) or opt-in.
- Who may land, and topic clean-up after landing (merge-master design §8).

## 8. Working conventions (owner preferences)

- Owner communication is **terse fragments** (“go”, “full send”, specific
  asks). Interpret in context, act fast, minimal questions (batch decisions
  when needed). “Subagent?”/“go full ham” = delegate parallel work.
- Nothing pushed/published without explicit go-ahead (assets branch was
  the one requested exception). Local commits are free and expected.
- **Work follows the crew, not the room:** agent jobs keep running while the owner
  switches or leaves rooms. Leaving the crew drops other people's jobs. A live build survives a
  room switch; "Leave channel" asks whether to keep or end it. **End now** and
  **End after queue** are the owner's way to stop work on their device.
- Explain things in plain words; the owner is not reading code.
- Test what a change touches. The full check runs once per batch, and only before a release,
  after changes to the mic, join/leave, the bridge effect or agent rights, or after a large
  code move (commands: workflow skill §4).
- Verify by execution: tests, builds, rigs, screenshots — evidence over
  claims. Two processes max on the real desktop; rigs headless.
- Linux-first. Owner's machine is the dev box (KWin/Wayland, PipeWire).

## 9. Key files

The file overview lives in one place: `docs/TECHNICAL.md` §2. Start points: `AppShell.tsx`
(wiring), `src/hooks/` (chat, live builds, agents, screen share), `src/lib/vdo.ts` (media
URLs and events), `electron/main.cjs` (windows) and `electron/ipc/` (requests, one file per area).

## 10. Recent changes (newest first)

- **2026-12-24, in v1.26.0:** `AppShell.tsx` split in four steps (chat store,
  live builds, agent jobs, then rooms, project status and volume per person), 6,583 to
  about 3,770 lines; Claude Code connection, read-only and for its owner alone; leaving a
  channel asks about your live build; sidebar lined up; popups for new room, delete room and
  leave server; a build tab only shows the build of the person it names; End now / End after
  queue / Open again for agent work; one chat row per agent answer; the older Agent share is
  announced only in its chosen crew.

- **2026-12-24, mute hotkey fixes:** hold-to-talk never worked while the app was focused
  on X11, because the global shortcut swallowed the key; holding the shortcut from
  another app flipped the mic ~25 times a second and could leave it live; the shortcut
  also acted outside a channel. Fixed in `electron/micShortcut.cjs` and `AppShell.tsx`.
  Verified on X11 with real key events. **Unverified: Wayland and Windows.**
- **v1.24.0 + follow-ups:** security audit fixes, Gitea support, remote agent jobs
  read-only by default.
- **v1.21–1.23:** single-iframe video Stack (PR #1 by VDO.Ninja's author), Server
  settings window, Build Room image push.
- **v1.17–1.20:** connections, shared agents, landing, hotload, build rooms, skill
  library, onboarding, UI QA pipeline.

Older detail: `git log` and `docs/LESSONS.md`.

Known loose ends:

- OpenCode permission prompts are not interactive yet; blocked jobs report an error.
- A peer that leaves can show as a stale shared agent for up to 5 minutes.
- Live 3- and 4-camera calls and the packaged pop-out stage are not covered by QA.
- The owner's C920 webcam is failing (§6); OBS Virtual Camera is the fallback.

## 11. Verification status (2026-12-24)

Owner's machine, on the Claude Code connection (`75b350c`):

| Check | Result |
|---|---|
| Unit, Electron, scripts, worker, build (`verify`) | passed |
| Lint | 2 baseline warnings |
| UI QA | 55 of 55 |
| Two-peer sync QA | 10 of 10 |
| Mic check (`mute-check.mjs`) | passed on `dff2acd`, the commit before this connection |

On `dff2acd` one UI run froze at `sidebar-unread-badges` and `sync-agent-one-answer` failed
once. Both passed on every repeat; the cause is unknown. Not run: the Tiles round. Not
covered: two real computers, real AI services through the app, a real OpenCode server,
Windows, Wayland.

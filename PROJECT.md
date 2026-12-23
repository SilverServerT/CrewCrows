# CrewCrows / Crew — Project Handoff

_Last updated: 2026-12-22 (evening). Read this first if you are a new model/session picking this project up cold._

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
   browser fan-out), hot-swapping on rebuild. **Not built yet** — design
   in flight (see §7).
4. **Code together** — per-member changes (own topics/branches) that can be
   merged if wanted, through a **verified gate**. Git bind/sync P1–P3 is
   implemented; landing UX polish is next (see §7).
5. **Community fun** — presence, the crow aesthetic, playfulness (card-pack
   pulls in chat already happen via bots).

Reference point: **Ship** (ship-lang.dev) — evaluated Sept/Dec spikes; its
pinned nightly lacked follow/sync/browser fan-out/editor live-edit, so we
borrowed its semantics (topics, paused states, verified gate) on top of
git/jj-style stacked topics instead of depending on Ship itself.

## 2. Repos

| Repo | Path | Remote | Branch | Role |
|---|---|---|---|---|
| **Crew** (product) | `~/Projects/crew` | `SilverServerT/CrewCrows` | `crew-whisper-playback` | The shipping app. Canonical tech doc: `docs/TECHNICAL.md`. |
| **CrewCrows** (fork) | `~/Projects/CrewCrows` | *none* (removed) | `crew-crows` | Prototype lab. Features land here first, get rig-proven, then mirrored to Crew. Identity deliberately diverged (`app.crewcrows.desktop`, userData `crewcrows`, no updater feed) so both apps coexist — **never merge identity hunks back**. |

Flow: prototype in fork → rig-verify → mirror to Crew (same behavior,
adapted to file shapes) → commits in both repos, **push only on owner's
explicit word** (see §8). Published so far: **v1.16.0** (pushed + tagged,
predates many local commits below) and the **`assets` branch** (see §5).
Local git backup bundles for both repos are created under
`~/Projects/crew-backups/`; the final product remote is `SilverServerT/CrewCrows` (main).

Design docs worth reading: `docs/TECHNICAL.md` (Crew §8 URL budget, §9
cook/secrets, §16 lessons, §17 contracts, §18 AI rooms),
`~/Projects/CrewCrows/docs/git-sync-design.md`,
`~/Projects/CrewCrows/docs/agent-contract.md`,
`~/Projects/CrewCrows/docs/view-tiles-design.md`,
`~/Projects/CrewCrows/docs/spikes-2026-12-22.md`. Spike evidence lives in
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
  `{action:"sendChat"}`-style commands, and a **base64css theme** — the
  *only* reliable styling channel into the cross-origin iframe.
- **URL budget is a hard constraint:** nginx returns 414 if the stage URL
  grows past ~8 KB. Guard test asserts the test URL < 7500 chars; live rig
  URLs measured 7729–7845 OK, 8205 failed. Every theme byte counts.
- **Presence/director** (`PresenceObserver`) polls VDO `getDetails`:
  per-group stream counts, per-stream `videoVisible`, stream→group map.
  Director/presence events are room-wide — always filter by group map.
- **Agents:** group-shared Ask jobs (`agentJobs.ts` envelopes over the room
  data pipe) execute **only on the owner's device** (`agentExec.ts`,
  Ollama `POST /api/chat` today). Friends bring their own LLM/agent/MCP on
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
  Anthropic, OpenCode (v2, reused sessions; permission prompts not yet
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
  agents (e.g. Home Assistant OpenCode CLI) — text only, owner-private playback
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
  cam is denied and the peer gets a **live audio-only seat** (mic on)
  instead of silence — on toggle and on join (incl. deferred when counts
  land late). Code: `src/lib/mediaCaps.ts`, `parsePresenceVideoCounts`.
- **Stage/backdrop:** 4 fixed crow-slot rows (unconditional `repeat(4,1fr)`);
  backdrop covers until a *remote* camera is live (incl. while connecting);
  bundled-first paint → GitHub swap (no load flash); per-tile holders
  full-width cover-fit.
- **Video:** capture tiers 1080p/720p(default)/360p with bitrate caps
  (`trb`), full-res receiver (no `&scale=`), screenshare as a second hidden
  VDO guest (`&screenshare`, sibling `<channel>:screen` group; `useScreenShare`
  lifecycle + `ScreenShareGuest`, compact chat preview `ScreenSharePreview`)
  with OBS Virtual Camera fallback, stills via renderer `getDisplayMedia`
  (no Electron `desktopCapturer`/picker IPC — removed; enumeration hangs on Linux).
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

Tests: **537 Vitest** (fork) / **523** (Crew) + 86 `node:test` checks
(`electron/gitRunner.check.cjs`, `hotloadServer.check.cjs`,
`mcpStdio.check.cjs`; `npm run test:electron`). Lint: 4 baseline warnings
only (AppShell refs/set-state-in-effect, ControlBar/SidebarMembers purity) —
don't add new ones. CI (`.github/workflows/ci.yml`) gates every push/PR
on lint + tests + electron checks + generic build; `release.yml` runs the
same gate before publishing a tag.

## 5. Publishing state (read carefully)

- **v1.16.0** pushed+tagged (GitHub Release verified). It **predates** all
  the local commits since (mic tester, tiers, backdrop, caps, 24h, tiles,
  connections…). Owner pushes only on explicit word — ask, don't assume.
- **`assets` branch on origin** (orphan, one commit `9a55018`): contains
  ONLY `src/assets/brand/cam-slots.webp`, served via
  `https://raw.githubusercontent.com/SilverServerT/CrewCrows/assets/src/assets/brand/cam-slots.webp`.
  App falls back to bundled copy offline/on error. To update artwork:
  push a new commit on `assets` only (raw branch URL revalidates ~5 min).
- Everything else (both branches) is **local-only** until owner says go.
  Next publish presumably bundles the post-1.16.0 work as v1.16.1+/v1.17.0.

## 6. Hard-won constraints & hazards (the stuff that bites)

- **VDO:** theme only via `&base64css=` (preload/insertCSS/protocol-rewrite
  proven dead). Legacy `{action:"sendChat"}` required (modern API unreliable
  here). `previewWebcam` latches `activatedStream` with no reset —
  `publishScreen` command dies after webcam autostart. Native screenshare
  is a **second hidden VDO guest** (`&screenshare` join in sibling group
  `<channel>:screen`, `buildScreenShareUrl`) so the main camera/mic/chat
  guest never reloads; OBS fallback is a second hidden camera guest
  (`buildObsShareUrl`). Screen guests stay out of the webcam mixer; chat
  stills use renderer `getDisplayMedia` (no Electron `desktopCapturer`/picker IPC;
  removed — enumeration hangs on Linux).
  View-link tiles need the **room-included** form (`?room=…&view=…&viewonly…`);
  bare `?view=` never connects for room publishers (spike-proven).
- **Transparency does NOT composite:** `&transparent` guest + always-behind
  backdrop renders **white on the real display** in this Electron build
  (OOPIF opaque canvas — spectacle capture + owner's eyes both confirmed;
  computed styles were all transparent). CDP screenshots flatten alpha to
  white, so never judge transparency from CDP captures. Current model:
  opaque guest (bg matched to backdrop canvas `#101814`) + backdrop as
  **overlay on top** when no remote cam is live.
- **Rigs:** never touch owner's live app (**CDP 9226**, profile/camera/mic)
  or ports 5173/5519-adjacent owner stuff with tests. Owner's current
  window (when running): CDP **9321**, generic dist, real profile,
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

## 7. Roadmap / in flight (2026-12-22 evening)

- **View-link tiles** (building): per-peer `&view=` iframes in a parent grid
  → cam-off keeps slot (crow band), Leave vacates. Fork prototype → rig
  proof → mirror Crew. Default stays `stack` until owner compares.
- **Connections P2–P4** (design: `/tmp/opencode/connections-design.md`):
  P2 OpenAI-compatible exec (+Anthropic), P3 OpenCode exec (reused session
  per connection, **ask-user permission approvals in chat**, HA LAN is the
  first target), P4 MCP streamable-HTTP **and stdio**.
- **Hotload builds by AI** (design subagent running): serve a member/agent
  build dir from Crew main process (loopback + token), shared panel,
  hot-swap on rebuild, Ship-style follow/switch builds.
- **Git landing UX** (audit running): propose→verify→land screens,
  refusal/conflict copy, presence of who's working on what.
- **Five-person cap re-verify** script ready at
  `/tmp/opencode/five-person-reverify.mjs` (relaunches G1–G4 rigs; proves
  owner cam works with G4 audio-only present, G4 cam denied).
- Then: owner compares tiles vs stack, picks default; publish next
  version when owner says go.

## 8. Working conventions (owner preferences)

- Owner communication is **terse fragments** (“go”, “full send”, specific
  asks). Interpret in context, act fast, minimal questions (batch decisions
  when needed). “Subagent?”/“go full ham” = delegate parallel work.
- Nothing pushed/published without explicit go-ahead (assets branch was
  the one requested exception). Local commits are free and expected.
- Verify by execution: tests, builds, rigs, screenshots — evidence over
  claims. Two processes max on the real desktop; rigs headless.
- Linux-first. Owner's machine is the dev box (KWin/Wayland, PipeWire).

## 9. Key files index

- `src/lib/vdo.ts` — URL builder, theme CSS (incl. layout grids), presence
  parsers (`parsePresenceCounts/VideoVisible/VideoCounts/StreamGroups`).
- `src/lib/mediaCaps.ts` — camera/publisher caps + audio-only seat logic.
- `src/lib/connections.ts` (+`connectionTemplates.ts`, `connectionSecrets.ts`)
  — registry, validation, probe, fetch-models, export.
- `src/lib/agentJobs.ts` / `agentExec.ts` — shared-agent envelopes + Ollama exec.
- `src/lib/micLevel.ts`, `src/components/MicTester.tsx`.
- `src/components/Stage.tsx` (backdrop swap logic), `AppShell.tsx` (wiring:
  join watchdog, caps, delegated domains), `PresenceObserver.tsx`.
- `src/hooks/useScreenShare.ts`, `useAgentChat.ts`, `useChatImageGen.ts` —
  extracted screenshare lifecycle/state, chat agent/model commands, and
  owner-only chat image generation; `src/components/ScreenShareGuest.tsx` /
  `ScreenSharePreview.tsx` render the hidden screen guest and chat preview.
- `scripts/ui-smoke.mjs` — read-only CDP UI smoke (`npm run smoke:ui -- --port <cdp-port>`, URL-redacted).
- `electron/main.cjs` (+`preload.cjs`) — windows, permissions, `net:fetch` proxy,
  `secret:seal`/`secret:unseal` safeStorage IPC.
- `src/assets/brand/` — `cam-slots.webp` (remote also on `assets` branch),
  `slot-*.webp` tiny tile holders (URL budget!), banners.
- Docs: `docs/TECHNICAL.md` (Crew, canonical), fork `docs/agent-contract.md`,
  `docs/git-sync-design.md`, `docs/view-tiles-design.md`, `docs/spikes-2026-12-22.md`.

## 10. Status update — 2026-12-22 late (pre-model-switch)

Landed & committed (both repos, local-only unless noted):

- **View-link tiles** (crew `7204ae1`, fork `b30706b`): per-peer `&view=` tiles in
  a parent grid; cam-off keeps the slot (crow band), Leave vacates, rejoin
  appends; self loopback works; transport guest stays sole audio path.
  **Default preset still `stack`** — owner to try `tiles` (Settings →
  Appearance) and decide the default.
- **Connections P1** (crew `3bcb8ff`, fork `3299b32`): 14 provider templates
  with prefilled forms, secrets in a separate localStorage key (never
  exported; later sealed at rest with Electron `safeStorage`), template-aware
  probe + fetch-models, main-process `net:fetch` proxy (CORS-proof;
  smoke-verified against the local Ollama).
- **Camera cap counts cameras** (`602041a`): director `videoVisible` counts
  instead of raw streams; audio-only seat (mic live) on deny at toggle and
  join. Arm-fix (`f028ef7`): deferred seat arms only at join — stale counts
  after a cam toggle can no longer live-mic anyone.
- **Backdrop gate** (`907b540`): overlay keyed on video counts (≤1 incl. own
  disabled preview) + connecting state. Bundled-first paint → GitHub swap.
- **Transparency reverted** (`78ef36a`): native `&transparent` paints WHITE on
  the real display (OOPIF) — opaque guest + overlay stands. Remote backdrop
  serving + `assets` branch push KEPT.
- Tests: see current verification in §11. Owner window (9321) runs the final dist
  (arm-fix build): alone in General, mic muted, cam off, guest rigs killed.

Running at handoff (check these first on pickup):

- **HotloadBuild — LANDED IN BOTH** (fork `6837a38` + post-rig fixes in
  `a81eafa`; Crew mirror `b51906e`): replica-per-device hotload (design:
  `docs/design/hotload-design.md`; owner chose option 1 — bytes via git
  sync, loopback token serving, CodePanel preview, chat cards). Rig-proven
  in fork (publish/open, local hot-swap, sync-needed divergence, follow
  pill; CSP `frame-ancestors 'self'` removed as a doc defect) and smoke
  verified in Crew. Every commit green: 537 Vitest (fork) / 523 (Crew) +
  86 node:test checks, build OK, 4 lint warnings baseline. Evidence:
  `/tmp/opencode/hotload-evidence/` (copy to repo if load-bearing).
  **Note: `main.cjs` hotload IPC needs the owner's window to relaunch
  before hotload works there.**
- **MergeMasterDesign — DONE** (`ses_d6076290dffe3hvRV6VyJ2aphj`): design at
  `docs/design/merge-master-design.md` (655 lines): landing protocol
  (proposed→queued→verifying→ready→landing→landed, plus bounced/escalated),
  10-op gitRunner delta, LLM-reviewer-first brain (OpenCode hands only after
  P3), safety rails (never land unverified, never force-push, dry-run card,
  audit ledger). Owner decisions with recommended defaults in its §8 — fold
  into the git-landing decisions below.

Pending owner decisions:

- Git landing loop (audit: `/tmp/opencode/git-landing-ux.md`): who may land ·
  verify = auto tests vs manual vs both (whose verdict counts) · app pushes
  topic branches or terminal-only · ff-only vs merge vs squash + delete-after ·
  topic GC/stale rules.
- Tiles vs stack as default (owner tries the preset).
- Publishing the post-v1.16.0 work (push branches) — owner word required.

Known loose ends:

- Owner cam-on once produced no track within 8s under heavy parallel load
  (UI allowed it; counting was correct) — recheck when the machine is quiet;
  most likely slow acquire under load, not a cap bug.
- Presence roster duplicates after rejoin cycles (presence envelope v1 gap,
  git-landing audit #4).
- Per-tile placeholder crows are tiny 96px images upscaled (blurry in-tile);
  full-res GitHub placeholders need a guest-CSP check — deferred.
- C920 is dying (§6); OBS Virtual Camera is the reliable fallback input and
  currently works as Guest 1's feed in rigs (single-reader exclusive).

## 11. Next-level batch — 2026-12-22 (post-1.17.0, local-only)

- **MCP tool-use loop**: enabled MCP connections become tools for shared
  agents (OpenAI-compatible + Anthropic; capped iterations/calls/result size,
  failures returned to model; AppShell passes `mcpConnections`). `agentTools.ts`.
- **Cloudflare Workers AI image generation** (`cloudflare-image` template,
  flux-1-schnell, free neuron pool; `generateCloudflareImage`; wired into chat
  AI image selector alongside Gemini).
- **Agent availability avatars**: dimmed avatar + dot + reason for paused /
  not runnable / missing key / no model (OpenCode allows empty); peer shared
  agents offline when announcement older than 5 min (still visible in roster/
  room, excluded from Ask). `agentAvailability.ts`.
- **Git landing loop (L0)**: backend ops + IPC (`listRemoteBranches`,
  `fetchRef`, `pushTopic`, `diffStat`, `commitRange`, `mergeTreeCheck`,
  `runVerify`, `landTopic` ff-only, `deleteRemoteBranch` ancestor-guarded) +
  pure `decideLand` protocol (`gitLanding.ts`), plus `LandingPanel` in code
  channels (trunk/topic, verify command, push/preview/conflicts/verify/land/
  delete with two-click confirms; gate bound to remote shas).
- **Model picker**: persisted Free-only filter, favourites (★ + quick chips),
  24h model list cache.
- **Secrets at rest**: connection secrets sealed with Electron `safeStorage`
  (`secret:seal`/`secret:unseal` sync IPC via narrow preload
  `sealSecret`/`unsealSecret`); legacy plaintext migrates on read when
  available, plaintext fallback otherwise.
- **Tooling**: read-only URL-redacted UI smoke (`npm run smoke:ui -- --port <cdp-port>`);
  local backup bundles in `~/Projects/crew-backups/`.
- Tests: 537 Vitest (fork) / 523 (Crew) + 86 node:test checks, lint 4 baseline
  warnings, generic build green. Still local-only (publish on owner word).

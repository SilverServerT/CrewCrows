# Lessons Learned — 2026-12-22/23 sessions

A running retro for the CrewCrows build-out: what worked
visually, how we QA'd it, what failed (and why), and the patterns worth
keeping. Pair with `PROJECT.md` (status/handoff) and `docs/TECHNICAL.md`
(architecture/contracts).

---

## 1. Visual / UX

### Stage & crow backdrop
- **Stack: 4 crow rows stay for 0–1 cameras; 2+ cameras adapt.**
  Keep grid rows at `repeat(4, 1fr)` for 0–1 live `.container_holder_video`
  children; a single camera sits in row 1 with parent-rendered crow rows
  2–4 (`.stage__row-backdrop`, opaque backing so video can't bleed through
  grid gaps). Only 2+ holders drop the fixed rows via
  `#gridlayout:has(>.container_holder_video ~ .container_holder_video)` and
  split equal rows with the backdrop hidden. Tiles preset keeps 4 rows for
  0–1 tiles (single tile row 1 over backdrop) and equal rows for 2/3/4,
  excluding screen-share layouts (`.stage__tiles--has-screen`). The VDO
  theme URL stayed <7500 chars.
- **Cam-off needs `#container,#videosource`, not just `#videosource`.** The
  disabled self-preview container can still paint a dark box over the holder;
  hide both in the cam-off theme CSS so the crow placeholder is what shows.
- **Provider key pages belong beside the key field.** Template `keyUrl`/
  `keyUrlLabel` (plus secondary `keyLinks` for GitHub) render as external
  links via `setWindowOpenHandler` without touching form state. GitHub MCP must
  steer to the fine-grained repo-scoped token page (“Only select repositories”
  + Metadata/Contents/PR/Issues guidance, no stored git credentials), with the
  broad classic prefilled token as a clearly warned secondary link. The same
  mechanism covers OpenAI, Gemini (AI Studio), Anthropic, Groq, OpenRouter,
  Together, Mistral, Cloudflare and ElevenLabs.
- **Backdrop gating must count *remote* video, not "any video".** The old
  "any video visible" flag counted the user's own cam-off disabled-preview
  stream, so the backdrop hid itself and exposed a blurry placeholder + dark
  cells while joining. Gate on per-stream video counts (`<= 1` including own
  preview, or while connecting) instead.
- **Transparency through an OOPIF does not composite in this Electron.**
  Native VDO `&transparent` cleared every computed background yet painted
  **white** on the real display (CDP screenshots also flatten alpha to white,
  so synthetic captures lied about it). Reverted to opaque guest + overlay
  backdrop. Always verify alpha with a real display capture (`spectacle`),
  never CDP alone.
- **Backdrop image:** bundled copy paints instantly → swapped to the GitHub
  `assets`-branch copy once loaded (identical image, no blank flash; offline
  keeps bundled). Canvas color (`#101814`) is matched in the VDO theme so
  tile gaps blend; light mode keeps the accent token.
- **The 4-crow backdrop must stretch (`object-fit: fill`), not cover.** The
  artwork is a 4-row stack (1020x2040); `cover` in a normal stage aspect
  cropped it to ~2.4 rows, so the "4crows area" looked zoomed/missing rows.
  `scripts/ui-qa.mjs` now asserts full-box coverage + all 4 rows visible and
  pixel-compares the stage crop against a baseline.
- **`&base64css=` URL budget is real** (~8 KB nginx 414 limit). Per-tile
  placeholder images must stay tiny WebPs; remote images don't cost URL
  bytes only when rendered by the parent page, not inside the guest theme.

### Connections & Agents UI
- **Edit must land on the editable thing.** Clicking Edit on a connection
  scrolls to optional details/name, leaving the API-key field off-screen —
  users say "can't edit key". Focus + `scrollIntoView({ block: "center" })`
  the key input itself. (Scrolling the form container with `block: "start"`
  did not move the dialog's own scroll container.)
- **Provider switch prefill is for new connections only; edits keep their
  identity.** New connections follow the template label/model while untouched
  (`nameTouchedRef`/`modelTouchedRef`); editing an existing connection must
  keep its stored label, endpoint and model when the provider template is
  switched (renaming it broke the user's binding). Also scroll to the
  provider's URL/auth fields after picking a provider card.
- **Separate the AI agent's identity from its connection.** `agentName` is an
  optional display name (≤60 chars, unique per device, fallback to connection
  `name`) shown in chat/roster/agents with a subtle `via <connection>` binding;
  `agentDisplayName`/`agentMatchesLabel` keep legacy connection-name matching
  working for routing/mentions, and `agentIdentity.ts` tells the model
  `You are a Crow named <name> and are part of the Crow Crew "<crew>".`
  across Ollama/OpenAI-compatible/Anthropic/OpenCode (Anthropic uses top-level
  `system`, OpenCode prepends the prompt). Don't conflate the agent's name
  with the endpoint label in forms or chat attribution.
- **Setup UI wants provider cards, not a giant form.** Grouped cards
  (On this network / Cloud APIs / Agents / MCP servers / Custom) with a
  one-line summary + **FREE** badge, numbered steps, inline result banner,
  discovered MCP tools list, switch toggles, collapsible optional details.
- **Agents are users.** Roster ("In channel") shows local enabled runnable
  connections + shared peer agents with `@handle`, **AI** badge, owner
  ("via X") and live status; custom agent names appear with a subtle
  `via <connection>` binding. Counts include them.
- **Short handles beat long names.** Auto-derive `@handle` from the AI agent
  display name (custom `agentName`, else connection name: `Gemini Free (text)`
  → `gemini-free`, `OpenRouter` → `openrouter`); allow override; mention
  autocomplete offers handles; full display/legacy names still match. Handles
  travel in `shared:<name> · @<handle> · <model>` announcements.
- **Chat attribution: owner + AI badge, agent details as meta.** AI replies
  render `[AI] OwnerName:` with muted `@handle · model` after the name — one
  bot identity per human, but you can tell which agent spoke. Store the agent
  metadata on the chat entry (persisted, validated) so history replays
  consistently.
- **Agents & models room** (sidebar button → modal panel): edit model live
  (Fetch models list with FREE/PAID tags + ★ favorites), toggle Enabled,
  toggle Share with crew, Test, and Ask an agent. One model per agent;
  duplicate connection for a second model.
- **Model pickers:** native `<datalist>` is awkward for long lists. Show a
  compact picker list + **★ favorites quick-pick chips** + a persisted
  **Free only** filter (hide known paid-only: OpenRouter non-`:free`/priced,
  Cloudflare paid-only list; local = free; unknown providers stay visible).
- **Cache fetched model lists** (per connection, 24 h TTL, keyed by
  URL+template+key-presence). Hydrate on panel open; Fetch models refreshes.
  Never block the UI on a provider round-trip when a cached list exists.

### Async status
- The old bridge/PC2 whisper pipeline is retired; in-app ElevenLabs chat
  speech replaces it for explicit message playback. The old "beep" was
  PipeWire link churn + Chromium fake-mic test tones, not speech audio.

### Public agent voice via VDO (2026-12-23)
- A VDO.Ninja SDK audio publisher only reaches Crew `&groupmode` guests when
  its publisher-info includes `initial_group=<channelId>`; the SDK whitelists
  metadata, so seed `_pendingInfo.initial_group` before `publish()` (live-verified
  with a VDO.Ninja room guest seeing `group: ["general"]` + live audio track).
- Label the hidden audio-only publisher `<agent> (voice)` and classify it as AI
  presence so it never counts as a person/member/camera.

### Chat, onboarding & rooms feedback batch (2026-12-23)
- **Chat catch-up needs stable uids and strict self/request matching.** Live
  `crewChat` carries `uid`; legacy lines without uid dedupe by deterministic
  content key. Over VDO `sendData`, `crewChatSync` is request/reply-scoped to
  the active channel; replies (text + agent metadata only, images/system
  excluded, bounded ≤40 entries/24k chars) are accepted only for an
  unexpired pending `requestId` in the same crew+channel, then merged and
  persisted. Ignore `from === selfName`; local VDO chat echo has no uid, so
  never double-append when the data-pipe copy lands.
- **Dedupe join lines by person, not VDO UUID.** VDO hands reconnecting streams
  a new UUID; key `joinAnnouncements` by channel + normalized label
  (`trim().toLowerCase()`) with a 60s reconnect grace window, collapsing
  duplicate streams for one person. Store joins as `system:true` entries so
  they render as quiet centered `.chat__system` lines with no avatar/speaker.
  Keep mention unread badges (`@displayName`, token-bounded) distinct from the
  people-count loading `…`.
- **Onboarding replay must use live state and never overwrite completion.**
  Store `{version:1, completedAt, skipped?}` per crew under
  `crew.onboarding.v1`; replay reopens the wizard (Settings header **Replay
  welcome tour**) reading current connections (Connected vs Configured (off))
  and settings state, leaves the saved record and settings untouched, and
  never mutates connections. Suspend when opening Connections and resume on
  close; corrupt records fail soft to “show again”. Use
  `public/onboarding/{welcome,ai,build}.webp` with bundled fallback.
- **Room defaults are General/Hangout/AFK/Build Room (code) + ImageGen (video,
  AI image room); presets are additive.** AFK is the only muted/`idle` default
  room; ImageGen supports chat, voice and camera like a normal video room.
  Build Room is where the crew's AI/build work lives and ImageGen is the AI
  image room, so both are defaults for new crews and a load/upsert migration
  adds missing ones to existing crews/invites. Upgrade rooms with
  `preset === "image-gen"` and old `mode:"idle"` to `video`; leave custom
  non-preset idle rooms untouched. Skip Build Room when any `mode:"code"`
  channel or `build-room` preset exists; skip ImageGen when any `image-gen`
  preset or normalized `imagegen`/`image gen` room name exists in
  `channels`+`customChannels`; suffix default ids when an unrelated room owns
  `build-room`/`image-gen`; keep `customChannels` untouched otherwise and
  reuse the legacy Voice strip without re-adding Voice. `Channel.preset` must
  survive storage, invites, and `crewRooms`. Disable Watch Party honestly:
  screen-share audio is video-only right now (`screensharevideoonly`) — show a
  Soon card rather than shipping a broken room. Number duplicate preset names
  (`Game Night 2`, `Build Room 2`, `ImageGen 2`).
- **Project join onboarding offers a clone, not a dead end.** Main-process
  folder picker + fixed-argv `git clone -- <url> <dest>` with
  `GIT_TERMINAL_PROMPT=0` and fixed error copy (never raw stderr), auto-bind on
  success, cleanup partial clones; allow Skip for chat & audio (`crew.projectJoinSkip.v1`)
  and reopen via Connect repo. Repo-less members still get chat/audio/shared
  agents in code rooms; camera video is not shown there.

### Screenshare & stage (2026-12-23)
- **Screen guests need a sibling group, not the channel group.** A hidden
  `&screenshare` guest joined to the same `group=<channel>` gets rendered by
  the main webcam mixer as an extra participant/tile. Join it to
  `<channel>:screen` (`screenGroupFor`) instead; direct `&view=` URLs (chat
  preview, pop-out feed, tiles layout) still resolve the screen stream, and
  `screenGroupFor` peers are treated as in-channel for screen labels only.
- **Notices must overlay the stage, never resize it.** Putting media/status
  notices in normal flow changed the stage box height on show/hide, which
  made VDO redraw and the webcam preview jump; float them absolutely above
  the controls (`.shell__notices`) and keep the backdrop visible during
  screen share instead of forcing `showSlotsBg` off.
- **Electron has no source picker of its own.** `getDisplayMedia` fails with
  `NotSupportedError` unless main sets `setDisplayMediaRequestHandler`; allowing
  the `display-capture` permission is not enough. `electron/screenShare.cjs`
  answers it with `desktopCapturer.getSources` (on Wayland that call opens the
  desktop's own chooser and waits for the owner, which can look like a hang).
  Frames may ask without a user click, so one owner click arms one request.
- **Re-pin chat after images decode.** Image messages grow after the messages
  effect runs, so a text-only `scrollTop = scrollHeight` leaves an image-last
  message below the fold on reopen/channel switch. Re-pin on a double
  `requestAnimationFrame` and on image `onLoad` (only while pinned to bottom).

---

## 2. QA — what actually caught bugs

- **Rig-first proof beats reasoning.** Every risky claim got a live check:
  two/four peer Electron rigs on Xvfb with fake media, isolated `HOME`s,
  CDP-driven UI, mock HTTP servers (OpenAI/Gemini/MCP) on loopback.
  Screenshots + DOM text + request logs were captured before believing it.
- **Test units with mocks, then prove the wiring live.** Pure modules
  (`mediaCaps`, `connections`, `connectionTemplates`, `agentJobs`,
  `agentRunner`, `opencodeExec`, `mcp`, `viewTiles`, `hotload`, `modelPrefs`,
  `sharedAgents`, `mentions`, `timeFormat`) are heavily unit-tested; wiring
  (AppShell/ChatPanel/Sidebar) is verified via rig CDP flows + screenshots.
- **UI QA pipeline (`npm run qa:ui`):** a second safety net for UI regressions — isolated Electron + private Xvfb + seeded fake state, with DOM geometry checks, real-click/type interaction scenarios, screenshots in `qa-out/`, and strict pixel baselines for element crops. It caught the `object-fit: cover` 4-crow crop regression. Keep scenarios modular (`scripts/ui-qa/scenarios/*.mjs`) and never point them at the live profile.
- **UI QA hardening (2026-12-23):** the console-error budget fails runs on app-origin errors while filtering only narrow documented remote/VDO/`raw.githubusercontent.com` noise; strict baselines (`CI=true`) gate CI and the Linux-only UI QA step in `release.yml` before packaging/publishing. The two-instance sync suite (`npm run qa:ui:sync`) uses real VDO signaling + two isolated HOMEs and stays local/on-demand (needs internet, not in default `qa:ui`/CI). Every run stays on throwaway profiles/data — never the live profile.
- **What the expanded QA caught (2026-12-23):**
  - Console-error budget: the hardened CSP `frame-src https://vdo.ninja` blocked CodePanel's own sandboxed preview + hotload iframes; now `frame-src https://vdo.ninja http: https:`. Check `dist/index.html` CSP when touching `vite.config.ts`.
  - Two-instance sync: VDO `sendData` is group-scoped, so a new room created while auto-joining an empty group didn't reach peers in the old channel. Fixed by announcing the catalog before switching rooms, resetting the dedupe sig on every join, and re-announcing periodically while connected; `npm run qa:ui:sync` covers invite/join + live room/config sync + presence/chat + optional fake-media peer tiles.
- **CSS split & cleanup (2026-12-23):**
  - **Zero-change split first.** Split the monolith into `src/index.css` (thin
    ordered `@import`) + `src/styles/*` verbatim, proving source concatenation
    and built CSS byte-identical to pre-split and UI QA 20/20 strict before any
    cleanup. Keep the import order — same-specificity duplicates depend on the
    original cascade; rerun `CI=true node scripts/ui-qa.mjs` if touching it.
  - **Dead-class audits need dynamic/prefix checks.** Match tokens with
    boundaries and extract template prefixes/`classList`/ternaries; exact
    names can look dead while a near-twin is live (`.name-edit-btn` dead vs
    live `.name-edit__btn`; `.crew-list` vs `start-crew-list`), and dynamic
    BEM modifiers must be kept. The second cleanup commit removes only
    confirmed dead classes and safe duplicate rules.
  - **Cascade-ordering bugs found (recorded as follow-ups, not silently
    mixed into the zero-change split):** the `@media (max-height: 720px)`
    `.chat` block sits before base `.chat`, and the `prefers-reduced-motion`
    block sits before later base rules it is meant to override. Fixing either
    is a behavior change — coordinate with visual QA.
- **Evidence hygiene:** check `git cat-file -t <sha>` and actual test counts;
  one earlier agent returned a fabricated completion report (nonexistent
  commits/report). Always verify claims against the tree.
- **Rotating a Worker token must close the live socket:** saving a new token or reduced permissions in `POST /admin/users` must also remove and close that owner's open `/crew` WebSocket (`4003`, `updated`), otherwise a leaked credential keeps receiving whispers until disconnect (`closeOwnerSocket` in `hub.js`, rotation test in `hub.check.mjs`).
- **Full security-audit write-up:** findings, root causes, tests, residual risks, and the collaboration-sandbox roadmap are consolidated in [`security-audit-2026-12.md`](security-audit-2026-12.md).
- **MCP tools/secrets are local-only by default too:** remote shared-agent jobs (and chain follow-ups, inheriting `local=false`) receive no MCP connections unless the owner enables the per-connection `allowRemoteTools` checkbox (“The room can use this”); filter with `mcpConnectionsForJob` before loading secrets (`connections.test.ts`).
- **Approval of a command is not approval of what it will run:** repo-changing operations (agent writes, pull, branch switch) can change package.json/build scripts, so build/verify approvals are keyed by repo realpath and invalidated for that repo after such operations; verify/MCP dialogs show full text. Remote room jobs get read-only tools by default — exposing writes requires a separate explicit `allowRemoteWrite` opt-in (`allowsAgentWriteTools`, `buildRoomAccess.ts`, main approval invalidation).
- **Landing must be gated in main, not only the renderer:** `project:run-verify` issues a single-use replacement proof token bound to repo realpath + exact 40-hex head after a passing scratch verify; `project:land` requires that proof and a native confirmation showing remote/topic/trunk/head before fast-forwarding trunk (`electron/landingGate.cjs`, `LandingPanel.tsx`).
- **MCP and skill replies are untrusted prompt input:** wrap them in explicit untrusted-data markers, neutralize forged closing markers, cap total size, and tell every adapter in the tool system prompt to ignore instructions inside tool/skill output (`src/lib/untrustedContent.ts`, `agentTools.ts`, `crewTools.ts`, `skillPrompt.ts`).
- **Every repo write path needs the realpath `.git` guard:** chat-image push now validates `.crewcrows/images/...` through `resolveSafePath` before/after mkdir so `.crewcrows -> .git` symlinks can't redirect writes.
- **Peer room metadata is not a command channel:** peer `crewRooms` catalogs may update room metadata but build/verify commands are suggestions until the owner accepts them, and `project:run-build` requires a native main-process approval showing the full argv for every distinct command (`roomCatalog.ts`, `electron/commandApproval.cjs`).
- **Symlinks can bypass literal `.git` checks:** reject writes/reads when the realpath resolves inside `.git` too, not just direct `.git/...` segments (`buildRoom.cjs` `assertNotGitPath`, regression test with `meta -> .git`).
- **Agent-job provenance is the call site, never the payload:** `from`/`origin` are attacker-controlled on peer messages; only the local dispatch path passes `local: true`, remote `onAgentJob` jobs only reach explicitly shared connections, and locally started job IDs are remembered so echoes/forgeries cannot impersonate local jobs (`resolveAgentJobConnection`, `agentJobAuth.test.ts`).
- **Redirects must not carry credentials:** main-process `net:fetch` strips Authorization/API-key/token headers on any origin change and never re-adds them on later hops (`electron/netHeaders.cjs`).
- **Agent chat failures are silent:** only successful non-empty agent replies post to chat; HTTP 402/500, timeouts, permission and empty results are dropped (`shouldAppendAgentResult` in `src/lib/agentJobs.ts`), and they don't update the follow-up target, play the whisper sound, or trigger speech.
- **A global shortcut steals the key from your own window:** `globalShortcut` consumed the final keydown, so focused hold-to-talk never fired, and held keys auto-repeated into ~25 mic toggles/second with a random end state. Hold the grab only while unfocused, collapse repeats in main, and test with real OS key events — CDP key events bypass the grab (`electron/micShortcut.cjs`).
- **Gates:** Vitest (772 tests at last count; see `PROJECT.md` §11 for verified counts) + `npm run test:electron` node:test checks (178) + `npm --prefix cloudflare/whisper-worker test` (28 checks) + `npm run lint` (4 known baseline warnings — no new ones allowed) + `CI=true node scripts/ui-qa.mjs` (45 single-instance scenarios incl. `agents.mjs`, `chat-badges.mjs`, `connections.mjs`, `media-prompt.mjs`, `skills.mjs`, `chat.mjs` incl. test-hook injection) + generic `npm run build` + CI workflow on every push/PR + release workflow running the same checks before publish. Interactive/network sync checks: `npm run qa:ui:sync` (`sync-invite-join-rooms`, `sync-presence-chat`, `sync-chat-catchup`, `sync-agent-rename`, `sync-two-camera-layout`, optional `--peer-tiles` peer-tiles + `sync-single-camera-layout`).
- **Docs screenshots should use the QA harness, not the live app.**
  `node scripts/ui-qa/capture-docs.mjs` spawns its own Xvfb + throwaway HOME and seeds fake crews/messages/connections (including a downscaled `docs/images/flux-demo.jpg` chat image) before writing `docs/images/*`. Seed a fake camera device with no active channel for the Settings shot so the host device list never leaks into docs; never capture the live profile/room/invite.
- **Release gotchas:** CI runners lack git identity (`gitRunner.check.cjs`
  failed on rebase tests until the test rig set user.name/email and
  `core.autocrlf=false`); Linux/Windows matrices need CRLF-safe reads.
- **Rig safety rules:** never touch owner's window (`CDP 9321`, real profile)
  or 9226/5173; kill by listening-port PID, never `pkill -f electron/main.cjs`
  in the same command that launches it (matches your own shell → SIGTERM —
  hit this twice); `--disable-gpu` for multiple Electrons; `CREW_OZONE=x11`
  only under Xvfb (never real KWin/Wayland); fake mic plays a loud tone —
  mute rigs; cleanup ports and Xvfb after.
- **Real display screenshots** (`spectacle`) when transparency/compositing
  matters; CDP capture can't show alpha.

---

## 3. Failures & pitfalls (and fixes)

| Symptom | Cause | Fix / lesson |
|---|---|---|
| 4th camera blocked with only 3 cameras | Cap counted **streams** (audio-only seats + own disabled preview) | Count `videoVisible` streams per group; on deny the camera stays off and the mic is left alone |
| Mic went live after cam toggle | Deferred audio-seat effect re-fired from stale counts | Arm effect only at join; disarm after first evaluation |
| Backdrop hidden while joining / own cam off | Overlay keyed on "any video" incl. self preview | Key on video counts (`<=1` + connecting state) |
| Transparent guest painted white | Electron OOPIF alpha doesn't composite over parent iframe | Opaque guest + overlay backdrop; verify on real display |
| `@openrouter` didn't work | No group share enabled for it; mentions only matched shared agents | Local enabled runnable connections are mentionable by owner; share allowlist only for peer jobs |
| Long agent names hard to mention | Full connection names with spaces/parens | Auto `@handle` + override field + mention alias mapping |
| Cloudflare Workers AI 405 | GET `/ai/v1/models` doesn't exist (405) | Probe+Fetch via `/ai/models/search`; chat via `/ai/v1/chat/completions` (`execPath`) |
| GitHub Models template dead | GitHub retired GitHub Models Jul 30 2026 | Removed template; GitHub MCP remains |
| Gemini "free image" assumption | All Gemini image models have **no free API tier** (billing required); `gemini-2.5-flash-image` deprecated (shutdown Mar 2027) | Default to `gemini-3.1-flash-lite-image`; hint says paid only; separate free/billed text connections |
| Can't edit key / old name stuck / no scroll after provider pick | Edit focused details at bottom; provider switch auto-renamed existing connection; field below fold | Focus+center the key input; prefill untouched name/model only for new connections, never rename an existing edit; scroll to URL field on template pick; separate AI display identity via optional `agentName` |
| Two connections fighting over the same agent name | `agentName` is a display identity, not just a label alias | Validate uniqueness per device case-insensitively across display+legacy names; reject duplicate saves clearly; keep `via <connection>` binding |
| LAN probes blocked by CORS | Renderer fetch subject to CORS | Main-process `net:fetch` proxy (GET/POST, header caps, coded errors) |
| Image response truncated | `net:fetch` cap 1 MB | Raised to 12 MB for base64 image replies |
| Model list actually fetched every time | Refetched on every panel open | 24 h per-connection cache with URL/template/key signature; explicit refresh |
| Agent room list annoying for models | Native datalist for long lists | FREE tags + ★ favorites quick-pick chips + Free-only filter |
| Presence roster duplicates after rejoin | Presence envelope v1 gap (one status per peer, stale rows) | Per-agent announcement map keyed owner+agent; still cleanup debt on peer roster |
| Rigs silently dead after "close all crew" | `pkill` killed own shell + rigs | Re-launch rigs explicitly; use port-PID kills with `[.]` patterns |

---

## 4. Good stuff — patterns worth keeping

- **Fork-first, rig-verify, mirror to Crew.** Prototype in `CrewCrows`,
  prove it, mirror identical behavior to `crew`, commit both locally; push
  only on owner go-ahead. `PROJECT.md` is the cold-start handoff; design docs
  live in `docs/design/`.
- **Template-driven connections.** One catalog (`ConnectionTemplate`:
  kind/url/auth/probe/modelsPath/exec/execPath/freeNote/hint) powers setup
  UI, probe, model fetch, execution dispatch, and free badges. Adding a
  provider is mostly data + a tiny adapter.
- **Secrets discipline.** Separate localStorage key for secrets; never in
  exports/invites/logs; connection entries carry only `templateId`, `shared`,
  `agentHandle`, etc.
- **Per-agent sharing + per-connection switch.** `shared`/`enabled` flags +
  per-agent status announcements (`shared:name · @handle · model`) with
  freshness/dedupe; owner-device executes; peers only ask.
- **Short handles everywhere:** roster, chat autocomplete, Agents room,
  announcements, result metadata.
- **Mock-server E2E rigs** (OpenAI/Gemini/MCP) prove request bodies, auth
  headers and UI results without spending real credits or exposing keys.
- **Release automation:** tag → CI checks → Windows NSIS + Linux AppImage/deb
  + update feeds; assets branch keeps the crow backdrop served from GitHub
  with bundled fallback. v1.17.0 published; later work local-only until the
  next tag.
- **Subagent swarm with hard file ownership.** Two/three agents in parallel
  on disjoint files (lib plumbing / UI component / release), then integrator
  wires + verifies. Always verify SHAs, run full tests/lint/build after merge,
  and re-rig the wiring.

---

## 5. Open items / cautions

- Gemini image generation is paid-only; free-tier text keys use the
  OpenAI-compatible Gemini template; image generation is owner-only (local key).
- Cloudflare Workers AI free allocation (10k neurons/day) is account-based;
  paid-only model list encoded as heuristics in `modelPrefs.ts` — update when
  Cloudflare changes it.
- OpenCode permission prompts are not yet interactive approval cards; jobs
  error clearly when a permission prompt blocks.
- Multi-agent sharing discovery relies on periodic status announcements
  (15s) + 5 min freshness; a peer that leaves shows stale until expiry.
- Owner window needs a relaunch after `electron/main.cjs` changes (hotload,
  `net:fetch` caps, MCP stdio IPC).

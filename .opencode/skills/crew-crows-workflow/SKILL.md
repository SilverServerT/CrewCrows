---
name: crew-crows-workflow
description: "Use when working in the CrewCrows repo: VDO.Ninja iframe or director changes, Electron IPC/windows/updater, builds/releases/secret hygiene, rig testing, git bind/sync or shared-agent features"
---

# Crew Crows workflow

Source of truth: `docs/TECHNICAL.md` in this repo. Read the cited section before touching
its area. This skill is a pointer checklist, not a copy of the doc. Check `package.json`
scripts before inventing commands (`test`, `lint`, `build`, `dist*`, `dev:electron`). Bridge
separation is coordination-only (`~/Projects/crew-ai-bridge/COLLAB.md`): Crew works fully
with bridge/PC2/AI off; never depend on that file at runtime.

Read-first pointers by task:

- Storage keys, identity, userData pin → §3
- Startup, join, chat, presence flows → §4
- Invites, `crew://` links, merge rules → §5
- Branding assets, fonts → §6
- Accents, theme modes, avatars, badges → §7
- VDO theme injection, placeholders, 414 → §8
- Builds, generic/baked, updater, secrets scan → §9, §14
- Tests, rig recipe, ports, fake media → §10
- Passkey lobby + guardian (design only) → §11
- Video-quality caps + stats spike → §12
- Lessons hard-won, verification ladder → §16
- Contracts: connections, whisper, media caps → §17
- Code channels, shared agents, git bind → §18
- URL builder / theme CSS → `src/lib/vdo.ts`
- Media caps → `src/lib/mediaCaps.ts`
- Connections → `src/lib/connections.ts`, `src/lib/connectionSecrets.ts`
- Whisper → `src/lib/cloudWhisper.ts`, `electron/whisperIntake.cjs`, `cloudflare/whisper-worker/`
- Mute hotkey / hold-to-talk → `src/lib/muteHotkey.ts`, `electron/micShortcut.cjs`
- Trust boundaries (agents, peers, commands) → `docs/security-audit-2026-12.md`
- Screenshare hook/UI → `src/hooks/useScreenShare.ts`, `src/components/ScreenShareGuest.tsx`, `ScreenSharePreview.tsx`
- Agent chat / image-gen hooks → `src/hooks/useAgentChat.ts`, `src/hooks/useChatImageGen.ts`
- Chat store, live builds, agent jobs → their hooks in `src/hooks/` (file overview: §2)
- Ending agent work → `src/lib/agentWork.ts`, `src/components/AgentWorkLine.tsx`
- Read-only UI smoke → `scripts/ui-smoke.mjs` (`npm run smoke:ui -- --port <cdp-port>`; required port, URL-redacted)
- Git engine → `electron/gitRunner.cjs` (§18 + `docs/git-sync-design.md`)

## 1. Non-negotiables

- Never rename `appId` (`app.crewcrows.desktop`) — §3.
- Never rename package `name` (`crew-crows`) — §3.
- Never rename `desktopName` (`app.crewcrows.desktop`) — §3.
- They pin the fork user-data dir and upgrade identity (§3).
- Never move the explicit `userData` pin in `electron/main.cjs` (`<appData>/crewcrows`, `setDesktopName("app.crewcrows")`).
- Without the pin, dev launched via `electron electron/main.cjs` lands in the wrong
  profile and silently splits crews/session (§3).
- Keep `build.productName` as `CrewCrows` (upstream's is `Crew Crows`, no apostrophe for
  AppImage); in-app branding stays `CrewCrows` (§3; contract §0).
- Treat every `crew1.…` invite code as a password: it contains the room password (§5,
  §14).
- Treat every `crew://join/…` link the same way (§5).
- Never log invite codes or deep-link codes (§5).
- Never put codes in commits, issues, or chat logs (§5).
- Generic builds bake in nothing: clear env (`VITE_VDO_ROOM=` etc.) before building, then
  prove it (§9).
- Prove generic with count-only secret scans of `dist/` and the packed `app.asar` (§9).
- Never print `.env.local` values; scans count occurrences only (§14).
- Generic verification depends on process env overriding `.env.local` at build time (§14).
- No local installer cooks and no release tags until the owner says so (§9). Releases are
  built by GitHub Actions from a `v*` tag.
- No push, tag, or publish in either repo without the owner's explicit word.
- Never rebuild `dist/` while `electron-builder` is packaging it (mixed assets / secret
  leakage) (§9).
- Historical rig-only test credentials must never ship (§14).
- Never modify the untracked brand sources in the repo root; rebuild derivatives with
  `scripts/extract_brand_assets.py` (§6).
- Fonts are self-hosted (no runtime Google Fonts): Nunito + Fraunces in `src/fonts.css`,
  Fredoka 600 only for injected tile labels (§6).

## 2. VDO iframe rules (§8)

Theme channel:

- Two proven theme channels reach the cross-origin (OOPIF) VDO iframe: `&base64css=` in the
  URL, and iframe-API `postMessage({ style })` after join (§8). Video Stack uses both:
  compact CSS in the URL, the crow artwork via `postMessage`.
- Video Stack positions cameras with `postMessage({ layout })` keyed by VDO **stream ID**;
  label keys hide every tile (`docs/camera-stage-and-qa.md`).
- Session preloads do not reach the OOPIF (§8).
- `insertCSS` does not reach the OOPIF (§8).
- Protocol-rewrite (`protocol.handle('https')` + `net.fetch`) broke document loads in rigs
  and was removed — do not reintroduce (§8).
- CDP auto-attach also failed to reach it (§16).
- `buildVdoUrl` always sends `base64css=base64(buildVdoThemeCss(accent, light))` on
  desktop, browser dev, and standalone links (§8).

414 budget:

- Theme is nested base64: CSS embeds data-URIs, then the whole CSS is base64-encoded for
  the URL (§8).
- nginx rejects URIs past ~8k with 414 Request-URI Too Large (reproduced live) (§8).
- Guard test in `vdo.test.ts` asserts the stage URL stays < 7500 chars — keep it green
  (§8).
- Measure the stage URL length before adding any byte to the theme (§8, §16 lesson 2).
- Never embed font files in the URL (Fredoka data-URI alone is ~22k chars) (§8).
- Tile labels use `Fredoka, system-ui…` and fall back gracefully (§8).

Placeholders (`4callers.png` only; Grid / Row / Tiles / voice rooms — video Stack uses the
in-iframe backdrop above):

- Under each camera tile: 96px `slot-1..4.webp` embed as `.holder` backgrounds (~2.3k
  total) (§8).
- Slot 1 uses the base rule; slots 2–4 ride the `4n+2/3/4` variant rules (§8).
- Cam-off self tile also needs `#videosource{display:none!important}` via
  `buildVdoThemeCss(..., hideSelfPreview)` (§8).
- The hide rule is driven by the same `camOff` computation as `videodevice=0` in
  `buildVdoUrl` (§8).
- Empty-room backdrop is an overlay in the parent (`Stage.tsx` `showSlotsBg`);
  behind-iframe placement paints opaque white — rejected (§8).
- Idle (no-channel) stage keeps the dimmed single banner; the full stack does not belong
  there (§8).
- Rejected placements (do not reintroduce): idle/Test-Crew stack, crew-row avatars,
  centered solo overlay, old medallion (§8).
- Publishers with mic+cam off get no tile at all; placeholders live on camera tiles +
  empty-room background only (§8).

Transport + presence:

- Chat: legacy `{action:"sendChat", value}` only. The modern `{sendChat}` form is
  suppressed by `&hidechat` receivers — do not modernize (§4).
- Images ride `sendData {crewChatImage}` as downscaled JPEG data URLs (cap 262144) (§4).
- Typing rides `sendData {crewTyping}` (§4).
- VDO peer events are room-wide: filter bridge peers to the current channel's group via
  the director's stream/label→group map (`parsePresenceStreamGroups`) (§4).
- Filtered-out peers (bots provisioned into other channels) must never appear in member
  lists, join announcements, or @mention suggestions (§4).
- Peers the director hasn't mapped yet fail open (shown) until the next poll (§4).
- Presence director (`PresenceObserver`) polls `getDetails` every 8s + on guest events
  (§4).
- Loudness is label-keyed in places and percent-scale on some VDO builds: normalize values
  > 1 by /100 in `src/lib/vdo.ts` (§17 pointer; probe live).
- `getloudness` is set in `buildVdoUrl`; the bridge sends `{getLoudness:true}` at creation
  and AppShell re-sends it on `joined-room` (§17).
- Audio filters default EC/NS/AGC on, noise-gate/compressor/limiter/pro-audio off; toggles
  persist under `crew.audioFilters.v1` (§17).
- Computed style ≠ pixels: probe track `enabled`/`readyState` + `videoWidth` before
  concluding CSS is broken (§16 lesson 3).
- Undocumented VDO behaviour is a hypothesis, not an API (`&rows=`, `&requireapproval`,
  `&videodevice=0` black preview) (§16 lesson 4).

Screenshare (§18):

- After a webcam-autostart join, VDO latches `activatedStream` in `previewWebcam` with no
  reset; `{function:"publishScreen"}` therefore silently no-ops — never rely on it.
- Native screenshare = second hidden VDO guest (`buildScreenShareUrl`), never a main-guest
  rejoin: the main camera/mic/chat guest never carries `&screenshare` and never reloads
  when sharing. Unmounting the hidden guest ends capture.
- OBS fallback = second hidden camera guest too (`buildObsShareUrl`, 1080p, no audio); the
  main webcam stays untouched.
- Screen guests join sibling group `<channel>:screen` (`screenGroupFor`), so the main
  webcam mixer never renders them as an extra participant/tile; direct view URLs (chat
  preview, pop-out screen feed, tiles layout) still resolve them.
- Dedicated screen streams are excluded from people counts, camera cap, member lists,
  mentions, and join rows via `isScreenShareLabel`; tiles still include them.
- `useScreenShare` owns active-share state/lifecycle; `ScreenShareGuest` renders the hidden
  guest iframe; `ScreenSharePreview` renders the compact chat preview (AppShell only wires).

## 3. Electron security posture (as-built)

- Keep `contextIsolation: true` on all windows.
- Keep `sandbox: true` on all windows.
- Keep `nodeIntegration: false` on all windows.
- Windows live in `electron/main.cjs` (main window + pop-out stage) +
  `electron/stage.html`.
- Expose only narrow named preload methods on `window.crewDesktop`
  (`electron/preload.cjs`).
- Never expose a generic `ipcRenderer` (§5 pattern).
- Every new IPC needs: named preload method + typed wrapper in `src/lib/desktop.ts` +
  validated handler in main (§5, §18).
- Coerce ids to string and bound payloads in main handlers; never trust renderer shapes
  (§18).
- Permission handler (`installPermissionHandlers` in `electron/main.cjs`): `media` for
  a call page only while that device is on in Crew (`useDevicesOn`); `display-capture` once per
  share click; `notifications` for Crew's own page; deny rest.
- Keep the `crew://join/<code>` parse in `electron/joinLink.cjs` strict (§5).
- Accepted shape only: `crew://join/<crew1-code>`, length cap 4096, no
  query/fragment/segments (§5).
- Anything else is ignored silently; codes are never logged (§5).
- Delivery must stay narrow: `crew:join-link` preload IPC (`onJoinLink`) to the main
  window only (§5).
- Connection-secret sealing stays narrow: preload `sealSecret`/`unsealSecret`
  (`ipcRenderer.sendSync` on `secret:seal`/`secret:unseal`) only; main validates types,
  base64, and caps (plaintext ≤2048, ciphertext ≤8192), returns fixed `null` when
  `safeStorage` is unavailable or on failure, and never logs secrets/ciphertext.
  `contextIsolation`/`sandbox`/`nodeIntegration:false` stay unchanged (§17).
- Updates come from `SilverServerT/CrewCrows` GitHub Releases: `build.publish` and
  `UPDATE_RELEASES_URL` must keep pointing at the same repo (§9).
- Never point it at upstream Crew's releases feed and never bake a token (§9, §14).
- Keep the null-URL guard in `setupAutoUpdates` (§9).
- A `globalShortcut` grab swallows the key before the focused page sees it: hold it only
  while the window is unfocused, and collapse key auto-repeat (`electron/micShortcut.cjs`).
- Screenshots are desktop-only renderer `getDisplayMedia` (Chromium picker = consent) →
  one frame grab (`grabStreamFrame`, 5s frame timeout) → bounded JPEG; no Electron
  `desktopCapturer` IPC exists (removed; enumeration hangs on Linux) (§18).
- Stage pop-out commands/events forward over narrow IPC (`stage:command` / `stage:event`)
  (§4); screen shares use a dedicated view-only feed window (`screen-window:open`).

## 4. Verification ladder (§16)

Test what the change touches (owner's decision, 2026-12-24):

- Any code: `npx tsc -b --noEmit`, `npm run lint`, `npx vitest run --dir src`, `npm run build`.
- UI: plus `node scripts/ui-qa.mjs --only <scenario>`.
- Chat, presence, media, agents between peers: plus `node scripts/ui-qa/sync.mjs --only <scenario>`.
- `electron/`: plus `npm run test:electron`.
- Full check (`npm run verify -- --ui`, `node scripts/ui-qa/sync.mjs`,
  `node scripts/ui-qa/mute-check.mjs`; `verify -- --ui --sync` repeats the two-peer round in Tiles
  layout, for releases and video layout changes): once per batch, and only before a release, after changes to the mic, join/leave, the bridge effect or
  agent rights, or after a large code move.

The rungs, from cheap to expensive; go as high as the change needs:

- One command: `npm run verify` (lint, unit, Electron, worker, build); add `--ui` for
  isolated UI QA and `--sync` for two-peer QA.
- Unit: `npm test` (Vitest).
- Lint: `npm run lint` (oxlint).
- Build: `npm run build` (`tsc -b && vite build`).
- DOM / computed probe (CDP attributes, tracks).
- Screenshot in the exact surface (§16 lesson 5).

Rules:

- Lint baseline: 2 warnings, both in AppShell (refs, set-state-in-effect); anything beyond that is
  yours to fix.
- Before debugging UI, prove which bundle is running: loaded asset hash, DOM markers,
  decoded iframe URL (§16 lesson 1).
- `dist/` on disk ≠ window in memory (§16 lesson 1).
- Each rung catches a different failure class: length guard, black track, placement (§16
  lesson 9).
- There are no React/DOM component tests; visual QA is CDP against Electron (§10).
- Read-only smoke: `npm run smoke:ui -- --port <cdp-port>` (`scripts/ui-smoke.mjs`) needs an
  explicit port, never clicks/types/navigates, and prints URL-redacted output (no raw VDO
  or invite URLs).
- Probe the media layer alongside CSS: track `enabled`/`readyState`, `videoWidth`,
  readyState (§16 lesson 3).
- Commit working states immediately; temp screenshots do not survive (§16 lesson 6).
- Git engine: `node --test electron/gitRunner.check.cjs` (temp-repo integration) for sync
  changes (§18).
- Whisper logic: `src/lib/cloudWhisper.test.ts`, `electron/whisperIntake.check.cjs`, worker
  checks (§17).
- OS-level input (global shortcuts) needs real key events (XTEST under Xvfb); CDP key events
  skip the OS grab and will pass on broken code.
- Visual baselines depend on installed fonts: compare on the owner's machine or CI before
  refreshing one.
- Grep-audit for hardcoded endpoints/tokens before any merge-back (contract §6 pattern).

## 5. Rig discipline (§10)

- Isolated `HOME` per peer: crewtest-home (A), crewtest2-home (B), crewtest3-home (C)
  (§10).
- Never the owner's live profile, camera, or mic.
- Vite dev on port 5199 with generic env (`VITE_VDO_ROOM=` etc. + `--bypass-lock`) (§10).
- Electron CDP on 9231+ (9231/9234/9236) (§10).
- Never the owner's live app: CDP **9321** (current, `scripts/live-app.mjs`), or the older
  9226/5173 (§10).
- Never reload/restart the live instance without checking it is idle / not in a
  call (§10).
- Fake media flags on rigs: `--use-fake-device-for-media-stream`, without
  `--use-fake-ui-for-media-stream`: that one skips Crew's own permission rules (§10).
- `--mute-audio` on any instance that might hear a peer — fake mic is a loud test tone
  (§10).
- Check `uptime` first; prefer 1–2 peers, sequential joins (§10, §14).
- Three simultaneous rig Electrons OOM/slow under load and give misleading results (§10).
- `CREW_OZONE=x11` ONLY for Xvfb rigs (lean GPU-off runs on Xvfb `:99`) (§10).
- Omit `CREW_OZONE` on real-desktop rigs: x11-forced windows don't map under KWin.
- Helper CDP scripts may not persist; recreate from git-history patterns (§10).
- Missing/stale evidence is not a pass (§16 lesson 10).
- On rigs too, prove the loaded bundle hash before trusting an empty/missing result (§16
  lesson 1).

## 6. Data / ephemeral rules (§3, §17, §18)

- Every `localStorage` key in §3 is compat surface: never rename/remove without a
  migration (§3).
- Keys include: session, displayName, crews, activeCrew, lastChannel, connections,
  connections secrets, livepreview, agentshare, hotbuild,
  chatHistory, chatWidth, sidebar/audio/mic/cam/aspect/faceCrop, accent, themeMode
  (full contents in §3 table).
- `crew.chatHistory.v1` persists last 100/channel; bare legacy keys migrated to
  `builtin:<ch>` (§3, §4).
- Device selections reconcile by label across sessions (§4) — keep labels stable.
- Text whispers are never written to channel history; image whispers are (§17).
- Agent-status + live-presence envelopes are ephemeral UI state only: invalid shapes
  dropped silently, cleared on join/leave (§18).
- Never persist whisper/agent/presence signals via `saveChatHistory` (§17, §18).
- Whisper tokens live in main-process config files, never in localStorage (§17).
- Tokens never in: Connections exports, invites, VDO URLs, envelopes, or log lines (§3,
  §17).
- `crew.connections.secrets.v1` values: Electron `safeStorage`-sealed record
  `{v:2,enc:"base64",sealed,username?}` (username plaintext); legacy `{secret,username?}`
  and bare strings readable and opportunistically re-encrypted on read; plaintext fallback
  when `safeStorage` unavailable; encrypted records fail closed if bridge unavailable/fails
  and are preserved (undecryptable records kept verbatim). Never log/export them (§3, §17).
- Connections (`crew.connections.v1`): manual export only + explicit user-clicked
  **Test**; never contacted automatically, ever (§17).
- Test probe: plain GET, no credentials, 6s timeout, result per-row, never stored/exported
  (§17).
- Connections export shape is the stable contract: `{label, kind, base_url, scheme,
  crew_version}` (+ `crew_id`/`model`/`note` only when set) (§17).
- LivePanel URL (`crew.livepreview.v1`) is per-device, never announced/shared (§18).
- Bound repo path lives only in main-process `projectbinds.json`; renderer gets display
  status only (basename/branch/head/dirty/ahead/behind) (§18).
- Passkey/guardian is design-only (§11): datamode key presentation broadcasts to all lobby
  guests, so challenge–response is required; do not build admission from memory (§11).

## 7. Feature landmines

URL builder + chat-first guarantee:

- `buildVdoUrl` (`src/lib/vdo.ts`) is the single URL builder: route every join/publish
  change through it + its unit tests (§8, §17).
- Chat-first media-off depends on AppShell passing explicit false states
  (`micEnabled=false`, `camEnabled=false`) (§17).
- `buildVdoUrl` defaults mic ON when callers omit it — omitted options silently publish
  (§17).
- Every join (manual, auto-rejoin, deep-link adjacent) goes through chat-first
  `joinChannel` (§4).
- Mic/cam never auto-publish on reopen, crew switch, or auto-join; only toggles publish
  (§17).
- Deep-link handler only decodes/upserts/activates; it never joins or publishes (§17).
- Idle channels force `audiodevice=0` + `videodevice=0` even if mic/cam requested (§17).
- Idle receive-side audio is UNVERIFIED: needs a two-peer spike; claim neither way (§17).

Invites + crews:

- Dedupe by room+password (`upsertCrew`) (§5).
- Merge is append-only: new channel ids appended; local order/content and `customChannels`
  never reordered/deleted by a merge (§5).
- Local name/`owned`/`builtin` survive merges (§5).
- Importing never auto-joins; only the remembered-channel auto-join may follow
  (chat-first) (§5, §17).
- Rotate room key/pass is owner-only, two-step with ack checkbox; joined crews
  (`owned:false`) cannot rotate (§4).
- Rotating an invite does NOT rotate passkeys (passkey feature not built yet) (§4, §11).

Media caps + quality:

- Caps are per-channel publish-time approximations via `decideMediaPublish`
  (`src/lib/mediaCaps.ts`): video 4 cameras / 6 publishers; voice 12 / 24 (§17).
- Presence counts streams, not cameras: audio-only guests consume budget (conservative by
  design) (§17).
- Self stream always counts: subtract self (`others = presenceCount - 1`) before gating
  (§17).
- Unknown director count fails open (§17).
- Existing publishers are never yanked mid-call when others join past a cap (§17).
- At cap, publish stays off via `videodevice=0`/`audiodevice=0` + dismissible notice
  (§17).
- Quality caps implemented in `buildVdoUrl` (§12): spike `getStats` before any default
  change (§12).
- Never synthesize remote mute/AFK/camera flags from loudness/silence — no such signals
  exist (§7).

Git / agents / code channels (§18):

- Git sync only on owner-clicked bound clone: fixed-argv git in main, no shell (§18; design: `docs/git-sync-design.md`).
- Sequence: introspect → fetch → `decideSync` → ff-merge or rebase with abort-on-conflict
  (§18).
- Refusals (tracked-dirty/detached/no-upstream/in-progress) return fixed safe strings;
  raw stderr never surfaces (§18).
- Bound HEAD wins over manual head in presence (§18).
- Branch switch re-validates membership in main on every call (§18).
- Shared agents execute only on the sharer's client vs their own endpoint; jobs are
  channel-visible with caps + dedupe (§18).
- Agent work follows the crew: switching or leaving rooms ends nothing; leaving the crew ends
  requests of others. Only the owner's buttons end or reopen, never a peer message (§18).
- Agent share re-announces every 15s while in a channel; join-watchdog remounts once if
  `joined-room` hasn't fired in 20s (§18).
- Code channel: VDO guest stays mounted offscreen as transport; panel URL per-device,
  sandboxed iframe without `allow-same-origin` (§18).
- Older clients drop unknown channel modes (§18).

## 8. Fork delta (this repo IS the fork)

- CrewCrows is the shipping product (`SilverServerT/CrewCrows`). Upstream Crew is `~/Projects/crew` on branch `crew-whisper-playback`; this repo is the
  CrewCrows fork (§3 fork identity).
- Fork identity here: `app.crewcrows.desktop` / `crew-crows` / `<appData>/crewcrows`,
  product `CrewCrows`, artifacts `CrewCrows-*`, own releases feed (contract §0).
- Never port identity/package hunks either way: appId, desktopName, package name,
  productName, artifact names, userData pin, and releases feed stay
  divergent (upstream keeps `app.crew.desktop`/`crew`/`<appData>/crew` + feed) (§3).
- Both apps share `crew://` + `crew1.…` formats; whichever the OS opens still imports
  correctly — last installer wins the scheme, cost is UX confusion only (§5; contract §0).
- Do not rename the shared scheme as a drive-by; scheme migration needs its own plan (§0).
- Merge-back upstream is per-feature + revertible, gated by `docs/agent-contract.md` §6:
  inert-by-default tests, parser tests, token-isolation audit, TECHNICAL update, two-client
  rig check for visible changes.
- When an upstream feature lands here, update `docs/TECHNICAL.md` (§3, §4/§17, §18) in the
  same change; full git design lives in `docs/git-sync-design.md`.
- Final product remote is **`SilverServerT/CrewCrows`**; local git backup bundles for both repos are created under
  `~/Projects/crew-backups/`.

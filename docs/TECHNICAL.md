# Crew Crow's — Technical Handoff

Last updated: 2026-12-22 · HEAD: see `git log --oneline -5` · Installers in `release/` are **paused** (see §9)

Read this first when resuming. Companion design doc: `docs/passkey-lobby-plan.md` (per-user passkey lobby + Python guardian spike results + rate limits).

## Where we are now (2026-12-22)

- **Live window is on the current build and verified in place:** General connected solo (cam/mic off), 4callers empty-room background showing, emoji toggle live in the composer. If placeholders ever “disappear”, check the loaded bundle hash first (§16) — that exact false alarm happened today.
- **Done and committed:** app-owned layout presets (Stack/Grid/Row), per-slot `4callers` tile placeholders, empty-room 4callers background + black self-preview hide, in-field emoji toggle. 94 unit tests passing.
- **Installers:** v1.15.0 cooked + published 2026-12-22 via the tag-triggered Actions workflow (GitHub Release with NSIS/AppImage/deb + update feeds, verified). Local `release/` artifacts are older 1.12.0 builds. Further cooks only when the owner says so (§9).
- **Next, in order:** two-peer cam-off placeholder screenshot · cook on owner word · passkey implementation decisions (Q1–Q12) · video-quality stats spike (§12/§13).

---

## 1. What this is

Private Discord-like voice/camera rooms for small groups, powered by VDO.Ninja in an embedded iframe.

- **Desktop app only** (Electron, Linux + Windows). No website is produced or hosted; the Vite dev server is a development convenience only.
- **Crews = servers.** A Crew is a named VDO room + password + channel list, stored entirely on-device. Users create their own crew (fresh room generated in-app) or join one with a `crew1.…` invite code. Switch crews from the sidebar, Discord-style.
- **Generic builds bake in nothing.** Friends get an exe with no codes; their first run opens the start screen (display name → create/join crew). Baked builds (dev `.env.local`) migrate the build-config room into a `builtin` crew and use the legacy invite gate.
- **External provisioning (by design, no coupling):** separate tools may generate standard `crew1.…` invites and `crew://join/<code>` links (packaged Electron builds register the `crew` scheme; the renderer handler mirrors `#/join`) and may place a bot guest in a channel as an ordinary VDO peer. Crew supports that scenario only through the generic invite/channel/chat mechanisms above — it has no knowledge of, or dependencies on, any external tool's internals or credentials, and remains fully functional standalone. Detailed cross-project coordination status is maintained by the owner in a local shared status file outside this repo; this doc records only the contract Crew implements.
- Small-group design center: video channels cap at 6 concurrent in the passkey plan; voice scales much higher (see §11).

## 2. Repo map

| Path | Role |
|---|---|
| `src/App.tsx` | Boot/routing: session validation, crew list + active crew, join-link `#/join/` handling, legacy invite gate vs start screen, accent/theme initial apply |
| `src/components/AppShell.tsx` | Main shell: channel join/leave, VDO bridge wiring, chat state, presence, pop-out stage, crew CRUD handlers, accent/theme state |
| `src/components/StartScreen.tsx` | First-run: display name, your crews, create crew, join crew |
| `src/components/InviteGate.tsx` | Legacy baked-build entry (invite token / guest password). Desktop-only product now, but baked builds still use it |
| `src/components/Sidebar.tsx` | Crews list, channels, members, Settings popup (video crop / mic / audio filters / crew settings incl. rotate) |
| `src/components/Stage.tsx` | Video stage idle state (welcome card + banner backdrop), iframe |
| `src/components/ControlBar.tsx` | Mic/Cam icon-only crow-badge buttons with tooltips, Pop out/Pin/Leave |
| `src/components/ChatPanel.tsx` | Chat (left of stage), linkification, images, emoji picker (in-field 🙂 toggle), typing crow, resizable via drag handle |
| `src/components/PresenceObserver.tsx` | Hidden `&director` iframe polling `getDetails` for per-channel counts |
| `src/components/CrowBadge.tsx` | Status crow badges (voice/afk/typing/muted/online/offline/camOn/camOff/unmuted/silent/active) |
| `src/components/CrowAvatar.tsx` | Random-but-deterministic profile crows (see §7) |
| `src/lib/crews.ts` | Crew model, storage, create/invite encode-decode, credential rotation, legacy migration |
| `src/lib/vdo.ts` | VDO URL builders, theme CSS, bridge (`VdoPeerTracker`), presence parsing |
| `src/lib/invite.ts` | Sessions (invite/password/local), display-name handling |
| `src/lib/accent.ts` | 15 accent presets, background-ramp derivation, apply/load/save |
| `src/lib/theme.ts` | Auto/Dark/Light resolution (follows OS in Auto) |
| `src/lib/avatar.ts` | Name→avatar index hash |
| `src/lib/links.ts` | Chat link tokenizer (URLs, www, emails) |
| `src/lib/chatHistory.ts`, `image.ts`, `insertText.ts`, `desktop.ts` | Chat persistence, image downscale, cursor insert, Electron bridge typing |
| `src/branding.ts` | `APP_NAME` / `APP_TAGLINE` single source |
| `src/assets/brand/` | Extracted artwork (see §6) |
| `src/assets/fonts/` | Self-hosted woff2: Nunito 400/600/700/800, Fraunces 600/700, Fredoka 600 (tile labels only) |
| `src/fonts.css` | Generated `@font-face` for UI fonts |
| `scripts/extract_brand_assets.py` | Reproducible asset extraction (Pillow; asserts source sizes) |
| `electron/main.cjs` | Windows, pin, tray, pop-out stage IPC, downloads, media permissions, external-link handler |
| `electron/preload.cjs` | `window.crewDesktop` bridge (theme injection preload was tried and removed — see §8) |
| `electron/stage.html`, `stage-preload.cjs`, `stage.js` | Pop-out stage window hosting the VDO iframe |
| `docs/passkey-lobby-plan.md` | Passkey lobby design + guardian spike + rate limits (not yet implemented) |
| `docs/TECHNICAL.md` | This file |

## 3. Storage keys (localStorage, per Electron profile)

| Key | Contents |
|---|---|
| `crew.session.v1` | Session JSON (inviteToken / passwordHash / local + displayName + expiry) |
| `crew.displayName.v1` | Last display name (start-screen prefill) |
| `crew.crews.v1` | Crew[]: `{id,name,room,password,builtin?,owned,channels[],customChannels[]}` |
| `crew.activeCrew.v1` | Active crew id |
| `crew.lastChannel.v1` | `{crewId: channelId}` last joined channel per crew (auto-rejoin on mount; cleared on explicit Leave) |
| `crew.connections.v1` | Device-level connections list (`src/lib/connections.ts`): saved service endpoints with optional per-crew link; manual export, contacted only via the explicit Test probe (§17) |
| `crew.whisper.settings.v1` | Whisper playback opt-in + endpoint (`src/lib/whisper.ts`); device-global, default off (§17) |
| `crew.whisper.token.v1` | Whisper device token — separate key, never exported/invites/VDO URLs (§17) |
| `crew.livepreview.v1` | LivePanel settings `{url, topic, head}` for `code` channels (`src/lib/livePreview.ts`, §18); per-device, URL is local-only, never shared |
| `projectbinds.json` (userData file) | Bound local repo path per crew, **main-process only** (`electron/main.cjs` + `gitRunner.cjs`, §18); renderer only ever receives display status (basename/branch/head/dirty/ahead/behind), never the path |
| `crew.customChannels.v1` | LEGACY pre-Crews custom rooms (migrated once into builtin crew) |
| `crew.chatHistory.v1` | `{ "<crewId>:<channelId>": ChatEntry[] }` (bare keys migrated to `builtin:<ch>` on first Crews load) |
| `crew.chatWidth.v1` | Chat column px (180–560, default 460 on ≥1200px windows else 300) |
| `crew.sidebarCollapsed.v1`, `crew.audioFilters.v1`, `crew.micSelection.v1`, `crew.camSelection.v1`, `crew.videoAspect.v1`, `crew.faceCrop.v1`, device caches | Preferences/devices |
| `crew.accent.v1` | Accent preset id (default `green`) |
| `crew.themeMode.v1` | `auto` / `dark` / `light` (default `auto`) |
| `crew.roomCode.plain.v1`, `crew.roomCodeHash.v1` | Legacy lobby-code remnants (feature removed; harmless leftovers) |

**Identity — upstream Crew vs this fork (CrewAiCrows):** in upstream Crew, never rename `appId` (`app.crew.desktop`), package `name` (`crew`), or `desktopName` — they pin the Electron user-data dir and upgrade identity, and upstream keeps `app.crew.desktop` (profile `<appData>/crew`). This fork deliberately diverges so both apps can coexist: `appId`/`desktopName` are `app.crewaicrows.desktop`, package `name` is `crew-ai-crows`, `build.productName` is `CrewAiCrows` (upstream's is `Crew Crows`, no apostrophe — AppImage validation rejects it in `productFilename`; in-app branding keeps the exact `Crew Crow's`), installer artifacts are `CrewAiCrows-*`, there is **no** `build.publish` feed (this fork never auto-updates from upstream releases; `electron/main.cjs` leaves `UPDATE_RELEASES_URL` null and the updater handlers no-op), and `electron/main.cjs` pins `userData` explicitly to `<appData>/crewai-crows` with `setDesktopName("app.crewaicrows")` — separate profile/session/crews storage and a separate single-instance lock, while still sharing upstream's `crew://` scheme and `crew1.…` invite format (see `docs/agent-contract.md` for the shared-scheme caveat). The pin itself is still load-bearing: launching dev via `electron electron/main.cjs` otherwise defaults the app name to **Electron** (`~/.config/Electron`), silently splitting crews/session from the packaged profile — bit upstream on 2026-12-22 when the packaged 1.13.0 launch appeared crew-less; fixed by migrating `Local Storage` + `Preferences` from `~/.config/Electron` to the pinned profile (backups suffixed `.bak-20261222`) plus the pin.

## 4. Core flows

**Startup (`App.tsx`):** load crews (migrate builtin from build config on first run) → parse `#/join/<code>` if present → validate session → route: no session + legacy build (invite hashes/password configured) ⇒ `InviteGate`; otherwise `StartScreen` (or straight into `AppShell` when session + active crew exist). Accent/theme applied on boot. A `crew://join/<code>` deep link delivered over IPC (packaged desktop) runs the same decode/upsert/activate steps outside boot (§5); with no session yet the crew is saved and simply appears on the start screen.

**Session validation (`invite.ts:validateSession`):** expired ⇒ cleared. `local` sessions always pass. Invite-token sessions pass unchecked when the build has no invite hashes configured (generic builds can't verify; the crew password is the credential). Password sessions likewise when no guest hash configured.

**Joining a channel (chat-first):** every join starts with **no mic/camera published** (`audiodevice=0`/`videodevice=0` in the iframe URL); chat works immediately. Mic/Cam toggles reload the iframe with device params. Voice channels: camera only if explicitly enabled (`camEnabled===true`); idle channels never publish media (the create-room select offers video/voice/idle; idle receive-side behaviour is unverified — §17). Speaker/mic/camera device selections persist and are reconciled by label across sessions.

**Last-channel memory:** `joinChannel` saves `crewId -> channelId` under `crew.lastChannel.v1` (`src/lib/crews.ts`: `saveLastChannelId`/`loadLastChannelId`/`clearLastChannelId`); AppShell auto-joins the remembered channel once on mount when it still exists in that crew, through the same chat-first `joinChannel` (mic/camera are **not** auto-published — see §17). Only the explicit Leave button (and deleting the active room) clears the memory; crew switch, rotate, and sign-out keep it, so returning to a crew restores its last channel. Pop-out/re-dock does not re-trigger the auto-join (mount-once ref guard).

**Stage:** inline iframe by default; desktop pop-out is a separate frameless always-on-top window hosting the same VDO iframe on a local page, commands/events forwarded over IPC (`stage:command`/`stage:event`). Closing it re-docks. Pin toggle persists (`window.json` in userData) and uses `setAlwaysOnTop('screen-saver')`.

**Chat transport (verified live, do not "modernize"):** native VDO chat via legacy `{action:"sendChat", value}` — the modern `{sendChat}` form is suppressed by `&hidechat` receivers. Images ride `sendData {crewChatImage}` as downscaled JPEG data URLs (cap 262144 chars). Typing rides `sendData {crewTyping}`. History persists last 100/channel (images ≤60000 chars stored). Composer has `@mention` autocomplete (`src/lib/mentions.ts`): candidates are current peer labels plus non-self senders from channel history; ↑/↓ + Enter/Tab accept, Esc dismisses.

**Presence counts:** hidden director iframe (`&director=<room>`, label `CrewPresence`, `&pauseinvisible`) polls `getDetails` every 8s + on guest events; per-stream `group` arrays → per-channel counts. The director also receives lobby guests' chat (basis of the old lobby flow and the future passkey design). VDO peer-connection events are **room-wide**, so bridge peers are filtered to the current channel’s group via the director’s stream/label→group map (`parsePresenceStreamGroups`): guests provisioned into other channels (e.g. bots in their home channels) must never appear in this channel’s member list, join announcements, or @mention suggestions. Peers the director hasn’t mapped yet fail open (shown) until the next poll.

**Crew settings → Rotate room key & pass:** owner-only (crews created/migrated on this device; joined crews are `owned:false`). Two-step inline confirmation warns everyone needs new invites + disconnect, requires an acknowledgment checkbox, then cycles room id + password (identity/channels/custom rooms preserved), disconnects the active channel and closes a popped-out stage. Rotating an invite code does **not** rotate already-issued passkeys (passkey feature not built yet).

## 5. Invite codes

`crew1.<base64url(JSON{name,room,password,channels})>` — paste into *Join a crew*. Also accepted: app `#/join/<code>` links, raw JSON, and direct `vdo.ninja` URLs carrying `room`+`password`. Treat codes like passwords (they contain the room password). *Copy link* in the footer produces a standalone `vdo.ninja` link (theme included, no device/iframe params) — bypasses the app entirely.

**`crew://` deep links (packaged desktop only):** the only accepted shape is exactly `crew://join/<crew1-code>` (length cap 4096, no query/fragment/extra segments; anything else is ignored silently and codes are never logged — strict parsers in `src/lib/crews.ts:parseCrewDeepLink` and its mirror in `electron/main.cjs`). Packaged builds register the `crew` scheme (`build.protocols` in `package.json` + `app.setAsDefaultProtocolClient` when packaged). Delivery: cold start scans argv and queues the code until the main window finishes loading; a running instance gets it via the `second-instance` argv scan or `open-url`, forwarded over the narrow `crew:join-link` preload IPC (`onJoinLink` in `src/lib/desktop.ts`; no generic `ipcRenderer` exposure) to the main window only. The renderer handler in `src/App.tsx` mirrors `#/join`: decode → `upsertCrew` (with channel merge) → persist + activate. Browsers/no-desktop are a graceful no-op, and `#/join` behaviour is unchanged. Importing a crew never auto-joins a channel by itself; the only possible join is the remembered-channel auto-join on AppShell mount (chat-first/media-off — §17).

Dedupe on join is by room+password (`upsertCrew`). On a match, `upsertCrew` merges append-only: invite channels whose ids are not present locally (in `channels` or `customChannels`) are appended; existing local channels keep their order/content, `customChannels` are never modified, and the local crew keeps its name/`owned`/`builtin`. No channels are ever reordered or deleted by a merge.

## 6. Branding assets

Sources (untracked, gitignored, repo root — never modify):
`watermarked_img_12429627150632511673.jpg` (brand sheet 1344×756), `watermarked_img_8482567215524069512.jpg` (UI mockup — reference only, never ship), `Gemini_Generated_Image_45e304b0c0c32ccd.jpeg` (full logo master 2048²), `Gemini_Generated_Image_c81fcf57a2cddb80.jpeg` (simplified mark 2048²), `Gemini_Generated_Image_cfadd1373d1b2f45.jpeg` (inverse statuses 2688×1512), `Gemini_Generated_Image_8061e882ca5b4975.jpeg` (20 profile crows 2304×1728), `Gemini_Generated_Image_7f0e8dcc8fcd4747.jpeg` (cam-off banner 2688×1512), `4callers.png` (four stacked cam-slot crows 287×618 — per-slot tile placeholders).

Rebuild all derivatives with `python3 scripts/extract_brand_assets.py` (asserts source sizes; idempotent). Outputs: `src/assets/brand/*.webp`, `public/favicon.png`, `public/apple-touch-icon.png`, `build-resources/icon.png` (512, full logo), `build-resources/icon.ico` (16–256, simplified mark), `build-resources/tray.png` (64px, background keyed transparent; dark outline ink is partially keyed — acceptable at tray size).

Fonts are self-hosted (no runtime Google Fonts): Nunito (UI) + Fraunces (headings/wordmark) in `src/fonts.css`; Fredoka 600 exists only as a file for the injected tile-label `@font-face`.

## 7. Accent / theme / avatars

- **15 accent presets** (`src/lib/accent.ts`): Mint/Ocean/Violet/Amber/Rose × Light/Main/Deep. `green` (Mint main) is the default and the :root fallback. Each preset carries accent/strong/light/rgb tokens for CSS (`:root[data-accent]` blocks in `index.css`) and the stage theme.
- **Background ramp follows accent:** `backgroundVarsFor(preset, resolvedTheme)` derives deep/panel/elevated/hover + body-gradient stops from the preset hue at low saturation; `applyAccent` sets them as inline CSS vars. Light theme mirrors the ramp.
- **Theme mode** (`src/lib/theme.ts`): Auto follows `prefers-color-scheme` live via matchMedia listener; Dark/Light force. Stage theme lightens via `buildVdoThemeCss(accent, light)`.
- **Random profile pictures:** `avatarIndexForName(name)` (djb2-ish hash % 20) in `src/lib/avatar.ts` — same name ⇒ same crow on every client, no storage/protocol. `CrowAvatar` maps index→`avatar-<key>.webp` (order must match `PROFILE_NAMES` in the extract script). Shown in signed-in row, member list, and chat rows. Renaming re-rolls.
- **Status badges** (`CrowBadge`): voice/afk (channel rows + rail), typing (chat), muted/silent/unmuted/active (mic button by publish/mute/speaking state), camOn/camOff (cam button), online/offline (meta line). Remote mute/AFK per-user states **do not exist** — never synthesize them from loudness/silence.

## 8. VDO theme injection (current architecture — read before touching)

History: theme used to travel as `&base64css=` URL param. Embedding the cam-off banner data-URI there blew past nginx's URI limit (**414 Request-URI Too Large** — reproduced live). A protocol-rewrite (`protocol.handle('https')` + `net.fetch`) approach then **broke document loads** in rigs (black stage, stuck Connecting) and was removed.

Current design: **theme travels via `&base64css=` again** (all clients — desktop, browser dev, standalone links). `buildVdoUrl` always sends `base64css=base64(buildVdoThemeCss(accent, light))`, where the four per-slot placeholder crows (96px WebPs sliced from `4callers.png`, ~2.3k base64 chars total) are embedded as the `.holder` background layers (slot 1 base, slots 2–4 via the `4n+2/3/4` variant rules) so cam-off tiles show their crow under the video (cam-off joins also hide VDO's black self-preview track via `#videosource`, and the parent stage shows the full 4callers stack as background while no cameras are connected). Total stage URL measured at ~6.9k chars (under nginx's ~8k header limit; a length assertion test in `vdo.test.ts` guards it). In-app injection alternatives were tried and removed after rig probes proved session preloads and `insertCSS` do not reach the cross-origin (OOPIF) VDO iframe, and the protocol rewrite intermittently broke document loads. Do not reintroduce URL-embedded font files (Fredoka data-URI alone is ~22k chars) — tile labels use `Fredoka, system-ui…` and fall back gracefully.

**Camera placeholders (`4callers.png` ONLY — final behaviour, settled 2026-12-22):**

The old single cam-off medallion (sliced from the Gemini banner) is gone from tiles. Every camera-tile placeholder is now `4callers.png` (287×618 source, gitignored alongside the other generated sources; sliced reproducibly in `scripts/extract_brand_assets.py` §3e):

- **Under each camera tile:** `slot-1..4.webp` (96px) embed as `.holder` background layers in the theme (slot 1 base rule `center/cover`, slots 2–4 appended to the existing `4n+2/3/4` variant rules). A live camera covers its crow; a tile with no live picture shows it. Total embed ~2.3k base64 chars — the 414-safe budget that ruled out larger slices (320px ≈ 12.5k).
- **Cam-off self tile:** holder background alone was *not enough* — live CDP probe (cam OFF, tile present) showed VDO's self-preview `<video id="videosource">` still playing 1280×720 with a **disabled-but-live track painting black** over the holder. Cam-off URLs therefore append `#videosource{display:none!important}` (`buildVdoThemeCss(..., hideSelfPreview)`, driven by the same `camOff` computation as `videodevice=0` in `buildVdoUrl`). No CSS-only alternative exists: computed `background-image` was correct all along, the black came from video *content*, and there is no selector for track state.
- **Stage background when no cameras are connected:** the parent app draws the full 4callers stack (`cam-slots.webp`) over the stage iframe (`Stage.tsx` `showSlotsBg` → `.stage__slots-bg`, suppressed while popped out). AppShell condition: channel active, self cam off, and presence count for the channel ≤ 1 (`roomCounts?.[channel.id] ?? 1`). The bridge/presence APIs carry no per-peer camera flag (peer events: view/push + label only; `getDetails` parsing counts streams per group), so the count is the honest signal available — a peer joining (even audio-only) hides the background and tiles take over.
- **Idle (no-channel) stage:** unchanged — dimmed single banner behind the welcome card. The full stack does *not* belong there.

Rejected placements (tried 2026-12-22, each corrected by the owner — do not reintroduce): full stack as the *idle/Test Crew* backdrop; slot crows as crew-row avatars; a centered solo slot tile overlay in-channel; the old medallion anywhere in tiles. The correct look was first captured in the 00:32 rig screenshots (`crew-slots-idle.png`/`crew-slots-solo.png`, uncommitted working tree at the time — since committed as `7f5c286` + this follow-up). Inherent VDO limit: publishers with mic+cam both off get no tile at all (audio-only peers likewise get no tile in `cleanoutput`), so placeholders appear on camera tiles and as the empty-room background, never as pre-join empty slots.

## 9. Builds (PAUSED — do not cook until owner says so)

Artifacts land in `release/` (gitignored). Current on-disk installers (1.12.0) predate: app-owned layout presets, per-slot/empty-room 4callers placeholders, in-field emoji toggle, and the `#videosource` cam-off fix (plus everything listed in older notes: settings popup, avatars, icon-only buttons, inverse badges, accent spectrum, fonts). They **do** include: Crew Crow's branding, clickable links, gradient tiles/counters, cam-off CSS silhouette, online/cam-on badges, video quality caps.

- **Auto-update (GitHub Releases):** source lives at https://github.com/SilverServerT/crew-crows (public — the updater feed is unauthenticated by design; never bake a token). Packaged builds only (`electron/main.cjs` `setupAutoUpdates`, silent on error, checks 8s after launch then hourly): `electron-updater` with `build.publish` (github) prompts in-app via an `update-banner` (Download → Restart to update). NSIS + AppImage self-update; portable/deb fall back to opening the releases page. Release kinds are respected: same-major (minor/patch) updates auto-download quietly and the banner offers restart-to-install, while cross-major jumps stay manual (releases page only, no auto-download). Publishing a release = tag `vX.Y.Z` (`.github/workflows/release.yml` builds generic Windows NSIS + Linux AppImage/deb and publishes with `GH_TOKEN`) or locally `electron-builder --publish always`. Releases published: **v1.13.0**, **v1.14.0**, and **v1.15.0** (2026-12-22, tag + Actions, generic env verified secret-free in `dist/`); feeds verified each time: `latest.yml` → Setup exe, `latest-linux.yml` → AppImage.
- **Windows generic (friend builds):** build with env cleared so nothing is baked in, then `electron-builder --win nsis portable`:
  `VITE_VDO_ROOM= VITE_VDO_PASSWORD= VITE_INVITE_HASHES= VITE_GUEST_PASSWORD_HASH= npm run build`
  Verify with the secrets scan (room/password/hashes must count 0 in `dist/` and in `win-unpacked/resources/app.asar`). Filenames: `Crew-Crows-Setup-<v>-x64.exe`, `Crew-Crows-<v>-x64.exe` (portable). Unsigned — SmartScreen “More info → Run anyway” is expected.
- **Linux baked (owner builds):** plain `npm run build` (uses `.env.local`) then `electron-builder --linux AppImage deb`. Filenames: `Crew-Crows-<v>.AppImage`, `Crew-Crows-<v>.deb` (`linux.artifactName` in package.json; productName is `Crew Crows` without apostrophe because AppImage validates `productFilename`).
- Versioning: minor bump per feature batch (`npm version minor --no-git-tag-version`). Last bump: 1.12.0.
- **Never rebuild `dist/` while an electron-builder run is packaging it** (mixed assets / secret leakage into generic Windows builds is the real risk; the localStorage scan catches leaks after the fact).

## 10. Testing

- `npm test` (Vitest, 111 tests at last run), `npm run lint` (oxlint; one pre-existing react-refs warning in AppShell is expected), `npm run build`.
- No React/DOM component tests; visual QA is via CDP against Electron instances.
- **Rig recipe (isolated, safe):** separate `HOME=/tmp/opencode/crewtest-home` (A), `crewtest2-home` (B), `crewtest3-home` (C); Xvfb `:99` (`CREW_OZONE=x11` for lean GPU-off runs); vite dev on **5199** with generic env (`VITE_VDO_ROOM=` etc. + `--bypass-lock`); Electron with `--remote-debugging-port=9231/9234/9236`, `--mute-audio` on any instance that might hear a peer (**fake mic is a loud test tone — always mute rigs that can hear it**), `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream` for fake cameras. **Never** touch ports 9226/5173 (the owner’s live app), the real camera, or the owner’s profile. Helper CDP scripts live in `/tmp/opencode/cdp-*.mjs` (may not persist — recreate from patterns in git history shell logs if gone). Known hazard: 3 simultaneous rig Electrons OOM/slow under machine load — prefer 1–2 peers, sequential joins, and check `uptime` first.
- The owner’s live instance (CDP 9226) may be in a call — **never reload/restart it without checking**; idle-state reloads for screenshots have been acceptable so far.

## 11. Passkey lobby + guardian (design only, not implemented)

Full plan: `docs/passkey-lobby-plan.md`. Short version:

- Verified by spikes (Python guardian in headless Chromium, isolated rigs): datamode lobby works; guest→director key presentation arrives via legacy `sendChat` (~1s, sender identifiable) **but broadcasts to all lobby guests** (targeted sendData also broadcast; only director→guest targeted legacy is private) ⇒ **challenge–response (pubkey ECDSA preferred) is required**, plaintext passkey presentation leaks to co-lobby occupants. Admitted guest self-releases into the real room (`joinGroup`) ✓. `&requireapproval` approval works only via undocumented `approveJoinRequest(uuid)` eval in the director frame (timing-only correlation, pending guests show no label); guest self-approve does **not** work ✓. `&requireapproval` **fails open when the director/guardian is absent** — a banned user with the real room+password walks straight in; hard bans still need credential rotation.
- Guardian: Python + Playwright headless Chromium (~350 MiB) on an always-on box; keys file hot-reloaded (ban = delete/revoke line); targeted-legacy replies only. Spike code/logs in `/tmp/opencode/passkey-spike/` (may not persist; recipes in the plan).
- Hash-only key store: viable with pubkey verify (store public keys) or HMAC (stored hash becomes pass-the-hash — weaker). Downloads: hashes-only export is portable to a replacement guardian but cannot restore a lost client secret (re-issue via invite + manual approval); optional plaintext export for manual handover (Bitwarden is the security boundary). Guest-side secret storage: localStorage is fine app-only; Electron `safeStorage` is an option.
- **Rate limits (§6.1):** video warn 4 / hard 6 concurrent; voice warn 12 / hard 24; idle uncapped; keys warn 12 / hard 24; lobby occupants 12; admissions 10/min burst 6; verify budget 60/min; fail slow-mode >20/min ⇒ 60s with retry-after ≥15s; per-key cooldown 60s×2 cap 15min; per-label 3-fails/2min ⇒ 5min; outstanding nonces 16 TTL 60s; pending RA approvals ≤2. Enforcement cheap→expensive; no IP identity exists in datamode (streamID/label only, spoofable). The per-channel **media caps** part is implemented Crew-side (publish-time gating via `src/lib/mediaCaps.ts`, §17); the admission/rate-limit machinery above remains plan-only.
- **Broadcast mode (deferred research B1–B6 in plan):** possible scaling path beyond ~6 video users (one broadcaster PC). All specifics unverified.
- Open owner questions Q1–Q12 in plan §7 (owner-offline acceptance, soft-vs-hard ban default, copy-link for passkey crews, builtin crews in v1, label collisions, co-owners, hashes-only vs plaintext backup, expiry, limits surface, slow-mode collateral, cap numbers, alerting).

## 12. Video quality (caps implemented; stats spike pending)

Implemented (`buildVdoUrl`): capture `quality=1` (720p) + `maxframerate=30`, publisher ceilings `ovb=1000`/`mvb=1200`/`rbr=1000`, viewer total `trb=3000`, receiver `scale=60`; the hidden presence director also pins `trb=3000` (`buildPresenceUrl`). Still unverified: the *achieved* bitrate/resolution under these caps, and whether asserting the ladder in the research below holds in practice. Measure via `{getStats:true}` replies (`stats.outbound[viewer].resolution` etc. — dump raw once, key names drift) and assert “Quality limited by ≠ cpu”. Runtime receiver-side `{bitrate}`/`{scale}` commands adjust without reload; capture changes need republish. SPIKE BEFORE ANY FURTHER DEFAULT CHANGE, on a free machine.

## 13. Pending / next steps (in order)

1. **Visual check of cam-off peer tiles** (§8): slot assignment is probe-verified (holders 1–3 carried slots 1–3; live self tile carried slot 1 under black disabled-track frames, now hidden by the `#videosource` rule), and the empty-room stack background is rig-verified (present solo/cam-off, absent cam-on, present again cam-off). A two-peer screenshot of a *peer's* cam-off tile showing its crow has still not been captured — two-peer rig, peer cam on → mic on → cam off, screenshot from the other side. Machine load permitting (rigs OOM under load).
2. **Cook installers** when owner says so (§9): Windows generic + Linux baked, secrets-scan both `dist/` and packed `app.asar`. (Done 2026-12-22 for v1.13.0 via Actions; local `release/` still holds older 1.12.0 artifacts.)
3. **Passkey implementation** per plan: spikes S5 (forward/password-match) + S6 done; remaining design choice is challenge–response crypto (pubkey recommended) before any app code. Owner decisions Q1–Q12.
4. **Video-quality spike** (§12): presence-director `trb` pin check first, then 720p ladder + stats measurement.
5. **Broadcast-mode research** B1–B6 (deferred, §11/plan).
6. Housekeeping: delete or keep old 1.11.0 artifacts in `release/` (owner’s call); `docs/` is tracked except intentionally-ignored source images in repo root.

## 14. Environment & safety notes

- `.env.local` holds live dev secrets (room/password/invite hashes). Never print values; scans count occurrences only. Generic-build verification depends on env being overrideable at build time (process env beats `.env.local` in Vite — verified).
- Historical test-only credentials from earlier development (`hostcode42`, `test-pass-123`) must never ship — they were rig-only.
- The owner machine also runs other AI workloads (load average 6–11 seen) — rigs die/slow under load; check `uptime` before multi-peer tests and prefer x11/no-GPU + muted rigs.
- Windows builds are unsigned (SmartScreen expected). Portable exe needs no install.

## 15. Recent git history (newest first)

```
c15dff9 Emoji toggle as in-field icon button
b08245c Docs: empty-room background rig-verified
c29e88f 4callers stage background when no cameras; hide black self-preview
7f5c286 Per-slot crow placeholders under video tiles
6c08553 App-owned mixer layout presets; drop solo stage overlay
48fd6f1 Hide brand lockup in-channel; tighten solo banner overlay
2c470cc Right-size published/received video for small tiles
75a648d Drop rows param; default mixer stacks in narrow stage
24c7b30 Inject VDO theme in-app instead of base64css URL (later reverted — see §8)
c389896 Icon button tooltips + speaking badge swap; scrollable gate
0082d30 Settings popup menu; hidden scrollbars; wider default chat
4fa5373 Random crow profile pictures, assigned by display name
db0521b Lighter palette; inverse status badges; icon-only mic/cam buttons
bf7f716 Badge the cam button states; larger status crows
a56d807 Use online and cam-on crow status badges
bae954a Fix tile counters/tints for grid layout; prettier cam-off avatar
7789dbb Gradient tiles overlays + numbered pills in stage theme
3286a9e Clickable links in chat
6ee938b Space-free installer filenames
1d774ef Move rotate into Crew settings; bump to 1.12.0
512a1e4 Rotate crew room key/password with new-invite confirmation
60ada69 Crews: generic binary with create/join start screen and server switching
530ab5a Simplify joining: invite is the credential, no lobby code
```

## 16. Lessons learned (hard-won, 2026-12-22 placeholder saga)

Written after the `4callers` placeholder work looped through several wrong placements before settling (§8). Each lesson cost a correction cycle; all are cheap to apply up front:

1. **The running bundle is the product.** “They’re gone again” turned out to be the live window still executing the pre-fix `dist/` JS (verified by loaded `script[src]`, a missing `.stage__slots-bg` in the DOM, and the iframe theme lacking `#videosource`). Before debugging code, prove *which build is running*: loaded asset hash, DOM markers, decoded iframe URL. `dist/` on disk ≠ window in memory.
2. **Cross-origin iframes admit exactly one proven styling channel.** Preload, `insertCSS`, protocol rewrite, and CDP auto-attach all failed to reach VDO's OOPIF; `&base64css=` works. Its budget is nested base64 (CSS containing data-URIs, then base64-encoded again for the URL) under nginx's ~8k header limit (414 otherwise) — measured by a guard test, not vibes.
3. **Computed style ≠ pixels.** The slot background was correctly computed while the tile rendered black: a disabled-but-live video track paints opaque frames over any background. Probe the media layer too (track `enabled`/`readyState`, `videoWidth`, readyState) before concluding CSS is broken. Conversely, CSS *can* win when targeted precisely (`#videosource{display:none}` for the self-preview).
4. **Undocumented VDO behaviour is a hypothesis, not an API.** `&rows=` broke tile creation; `&videodevice=0` still yields a black self-preview; `&requireapproval` needs an undocumented eval path and fails open without a director. Probe live (CDP attributes/tracks/stats) and prefer app-owned mechanisms (CSS grid layout presets over mixer params) where the choice exists.
5. **Placement is semantics.** The same image in the idle stage, crew list, a solo overlay, and under room tiles are four different features; each wrong guess cost a full revert cycle. Name the surface (“in-room background when no cameras connected”) before building, and screenshot-verify in that exact surface.
6. **Commit working states immediately.** The first correct placeholder look existed only as an uncommitted working tree + rig screenshots and had to be reconstructed. Screenshots in `/tmp/opencode` do not survive; commits do.
7. **Design around the signals that actually exist.** Bridge peer events carry view/push + label only; presence `getDetails` gives per-group stream counts. There is no per-peer “camera on” flag, so the empty-room background keys off presence count ≤ 1 — an approximation, documented as such, rather than a synthesized peer state (same rule as remote mute/AFK badges in §7).
8. **Legacy VDO paths often work where modern ones don’t.** `{action:"sendChat"}` reaches `&hidechat` receivers; `{sendChat}` is suppressed. Verify against the receiver’s actual URL config before “modernizing” transport code.
9. **Verification ladder: unit → DOM/computed probe → screenshot.** Each rung caught a different failure class in this saga (length guard, black track, placement). Tests passing while the tile was black is the standing warning against stopping at rung one.
10. **Rig discipline protects the live window and the evidence.** Fake devices only, `--mute-audio` anywhere a fake mic could be heard, separate `HOME`/ports (never 9226/5173, never the real camera/mic/profile), check `uptime` first — under load, rigs OOM and produce misleading empty results (§10).

## 17. Standalone invites: external provisioning contract + audio behaviour

Added with the standalone-project-invites branch (last-channel memory, invite merge, `crew://` deep links, idle create-room option). Everything below is generic: Crew knows nothing about any external provisioning tool's internals, endpoints, or credentials, and works fully standalone without one.

**External provisioning contract.** Crew is the source of truth for the invite format (`crew1.<base64url(JSON{v,name,room,password,channels?})>`, v1 — additive optional changes only). A separate tool may generate standard `crew1.…` invites (paste/`#/join/<code>`) and `crew://join/<code>` links (§5) to provision crews; Crew imports them like any other invite (room+password dedupe, append-only channel merge, local name/ownership/custom rooms preserved). A provisioned bot guest joining a channel is simply an ordinary VDO peer from Crew's perspective — there is no bot/sender-trust concept in the app (explicitly deferred). Provisioners must keep `crew://` links under the 4096-char cap (the cap applies only to deep links, not to pasted invite codes).

**Audio updates — what auto-join does (privacy guarantee).** Auto-joining the remembered channel on mount/reopen goes through the existing `joinChannel`, which always starts media-off: `micEnabled=false`, `camEnabled=false`, `micMuted=true` (AppShell state), so `buildVdoUrl` emits `audiodevice=0` and `videodevice=0`. Mic/camera are **never auto-published** by reopening the app, switching back to a crew, or auto-join; publishing only starts when the user enables mic/cam with the toggles. This is unit-tested at the URL level (`src/lib/vdo.test.ts` "chat-first joins": video and voice with mic/cam off publish no devices). Scope note: the guarantee belongs to AppShell's join semantics — `buildVdoUrl` itself defaults `micEnabled` on when callers omit it, and AppShell always passes its (false) state.

**Audio updates — deep links never publish.** The `crew://join` renderer handler only decodes, upserts, persists, and activates the crew — it does not join a channel or publish audio. The one indirect path: if a session already exists and activating the crew mounts AppShell, the remembered-channel auto-join above may join that crew's previously remembered channel (chat-first/media-off, only if the channel still exists). A newly provisioned crew has no remembered channel, so nothing joins until the user picks a channel; with no session, the crew just appears on the start screen. There is no `defaultChannel` auto-join in invites (deferred).

**Audio updates — idle channels.** `buildVdoUrl`'s idle branch keeps the autostart flags (`webcam`+`push`, group join) but forces `videodevice=0` and `audiodevice=0`, overriding any selected mic; it stays media-off even if mic/cam are requested on (unit-tested). So an idle guest publishes no mic/camera. **Receive-side audio in idle channels is UNVERIFIED**: whether an idle guest can hear (or see) other peers in the same group needs a two-peer spike — do not claim either way. Existing §4/README wording ("idle channels publish no mic/camera") was checked against `buildVdoUrl` and is accurate for the publish side; no contradiction found there.

**Audio updates — voice defaults relevant to a speaking guest.** Audio filter defaults are EC/NS/AGC **on**, noise-gate/compressor/limiter/pro-audio off (`DEFAULT_AUDIO_FILTERS`, `src/lib/vdo.ts`). Filters persist under `crew.audioFilters.v1` (loaded merged over defaults; toggles write back — AppShell) and apply to *our* published mic feed via VDO params (off ⇒ `echocancellation=0`/`denoise=0`/`autogain=0`; otherwise outbound `oab=128`, or `&proaudio` when pro-audio is on). A guest peer's EC/NS/AGC is whatever their publishing client sends; Crew applies no receive-side filtering of its own. Loudness metering: `buildVdoUrl` sets `getloudness`, the bridge sends `{getLoudness:true}` at creation and AppShell re-sends it (plus `getDeviceList`) on `joined-room`, driving speaking/meter UI from `loudness` push events. Auto-join uses this same bridge path as a manual click (channel state → iframe → bridge effect), so peers/levels behave identically; the only difference is the trigger (mount effect vs click). Presence counts are unaffected — the hidden director observer renders independently of channel joins. Pop-out stage: popping hangs up the inline bridge so the stage window is the only guest connection (audio continues via the stage window's iframe; commands/events forward over IPC), and re-dock remounts the inline iframe/bridge with the current mic/cam state. Mic first-enable/camera toggles while popped rebuild the stage window with a fresh URL (brief reconnect). **Live pop-out audio continuity/gap duration is UNVERIFIED in this change** (code-path verified only) — spike TODO with two rig peers.

**Limits / TODOs (honest).** (a) Packaged OS protocol registration is installed via `build.protocols` + packaged-only `setAsDefaultProtocolClient`, but end-to-end OS launch → app delivery is **unverified** until an installer is cooked (§9 paused): Linux scheme handling depends on the installed desktop file. Dev builds can still be exercised by passing the link as argv. (b) Queued cold-start codes flush when the main window finishes loading; a code arriving while the main window is mid-reload may be dropped — re-clicking the link always works (upsert is idempotent). (c) Idle receive-side media: unverified, needs the two-peer spike above. (d) No shared/server chat history, no bridge API, no `defaultChannel` invite field — all deferred by design.

**Connections panel (manual export sync, v1).** Settings → Connections stores a device-level list of service endpoints (`crew.connections.v1`, `src/lib/connections.ts`): `{id,name,kind:web|api|ws|bot,url,note?,crewId?,model?,tags?}`, with an optional link to one of this device's crews. Validation mirrors `crews.ts` discipline (URL parse, http/https/ws/wss only, embedded credentials rejected, length caps, dedupe). Crew never contacts these URLs automatically (no fetch/poll on startup or ever) — the ways out are the user clicking **Open** (existing external-link path), **Copy URL**, **Copy bridge JSON**, or **Test** (manual reachability probe: plain GET, no credentials, 6s timeout, any HTTP status = reachable, result shown per-row and never stored/exported). Kinds now include `llm|agent|mcp` alongside the original four (additive; export shape unchanged). The export is the stable contract external tooling consumes verbatim: `{"label":"<name>","kind":"<kind>","base_url":"<url>","scheme":"<scheme>","crew_version":"<app version>"}` plus `"crew_id"`/`"model"`/`"note"` only when set (key order fixed; consumers normalize a single trailing `/` on `base_url` and tolerate unknown fields). Everything works with all external tools off.

**Per-channel media caps (implemented).** VDO groups are independent meshes, so caps are per channel: video channels cap at **4 cameras** with a **6 total-publisher** hard bound; voice channels keep the larger **12 camera / 24 publisher** bounds (§11). Enforcement is publish-time in AppShell via the pure helper `decideMediaPublish` (`src/lib/mediaCaps.ts`, unit-tested): enabling cam/mic first asks the helper with the director presence count for the channel; at the cap the publish stays off through the existing `videodevice=0`/`audiodevice=0` path and a dismissible in-app notice explains why (“4-camera limit — you joined audio-only” on join, equivalent wording on toggle). **Approximation, honestly:** presence counts are per-group *streams*, not camera publishers — audio-only guests (bots included) occupy a stream and therefore consume budget in the count, so the gate is conservative and can block a camera when some counted seats are audio-only. There is no per-peer camera flag in the bridge/presence APIs (§7/§16 lesson 7), so no fake precision is claimed. Unknown count (director not yet reported) fails open. Existing publishers are never yanked mid-call when others join past a cap; every same-app client gates at publish-enable, which is what bounds totals. Idle channels publish nothing, as before. Caps apply identically with no external tools present.

**Whisper playback (P2, implemented).** Settings → Whisper is opt-in (default OFF): an endpoint URL (default loopback `http://127.0.0.1:8897`, user-entered — Crew hardcodes no LAN addresses/ports beyond that documented default) plus a per-device token stored under its own key (`crew.whisper.token.v1`, settings under `crew.whisper.settings.v1`); the token never appears in Connections entries/exports, invites, or VDO URLs. While enabled (and a crew is loaded), AppShell runs the poller in `src/lib/whisper.ts`: long-poll `GET /whisper/next?wait=20&after=<seq>` with `X-Whisper-Token`, play the returned WAV locally (base64 → Blob → `Audio`), ack via `POST /whisper/<id>/ack` only after playback starts, exponential backoff on errors, abort on unmount/sign-out. Transcripts render as session-only “whisper” rows in chat and are never written to channel history (`saveChatHistory` filters them). The setting is **device-global** (not per-crew): crew switches remount the poller and keep listening, which is the point of a whisper arriving in any channel. Mute/stop is the pill’s Stop button (pauses playback and disables whisper) or toggling the setting off (disconnect). Everything is inert while disabled — Crew works fully standalone. Endpoint contract (routes/headers/response shapes) is the bridge admin API’s; Crew poll/ack logic is unit-tested with fake fetch/audio (`src/lib/whisper.test.ts`).

## 18. CrewAiCrows fork additions (AI code friend-group track)

This fork (`~/Projects/CrewAiCrows`) experiments with AI-assisted group coding rooms on top of Crew. Everything here is **inert by default and generic** (no bridge/PC2/AI endpoints hardcoded); upstream Crew remains the standalone product and the merge-back target per-feature (`docs/agent-contract.md` §6). Identity diverged at Phase 0 (§3): own `appId`/`userData` (`crewai-crows`), no publish feed, same `crew://` scheme + `crew1.` invites (dual-registration caveat in `docs/agent-contract.md` §0).

**Code channels + LivePanel (implemented).** `ChannelMode` gains `"code"` (`src/config.ts`, accepted by invite/channel validation; older clients drop unknown modes per §5's rules). In a code channel the stage slot shows `CodePanel` instead of the VDO stage — the VDO guest stays mounted offscreen (`2px` transport pattern like `PresenceObserver`) so chat/presence keep flowing; the panel embeds **this device's own** dev-server URL (`crew.livepreview.v1` `{url, topic, head}`, sandboxed iframe *without* `allow-same-origin`, `src/lib/livePreview.ts` + `src/components/CodePanel.tsx`) and presence chips. The URL is per-device (localhost on each friend's machine) and is never announced; presence carries only `{from, topic, head, state, sharing?}`. Media caps treat `code` explicitly as voice-grade (12/24). Create-room offers “Code (live preview)”. Two-peer rig proved cross-device presence chips both ways.

**Agent-status + presence envelopes (implemented).** `crewAgentStatus {from, kind, detail, ts}` (kinds thinking/working/tool/done/error; 5-minute freshness; roster badge in `Sidebar`) and `crewLivePresence` ride the `sendData` pipe as `crewTyping` siblings, dispatched by `VdoPeerTracker` (`onAgentStatus`/`onLivePresence`, invalid shapes dropped silently) — ephemeral UI state only, never `saveChatHistory`, cleared on join/leave. Caps/parsers: `src/lib/agentStatus.ts`, `src/lib/livePreview.ts` (contract §3 records as-built deviations).

**Share window / screenshare (publish implemented; viewer rendering open).** The iframe-API `{function:"publishScreen"}` command **silently no-ops** after a webcam autostart join: VDO's live `lib.js` latches `activatedStream=true` in `previewWebcam` with no reset anywhere (the only reset lives inside `publishScreen` itself, unreachable once latched). The working path is joining as a screen publisher: `buildVdoUrl({screenshare:true})` adds `&screenshare=` (empty value = picker flow) and Share window toggles that join (guest reload, like mic/cam toggles; toggling off rejoins normal and ends capture). Publishing is rig-proved (track live, self-tile, director decodes it), and viewer-side rendering is **fixed and rig-proved** (spikes 2–7 in `docs/spikes-2026-12-22.md`): the joined-room `{camera:false}` re-apply (video mode, cam off) was landing on the publisher's screenshare guest and disabling its screen track before peers subscribed — stage guests then never created a remote `<video>` (audio-only connection, correct group, zero errors). Guarded with `!shareJoinRef.current`; peers now render the share tile within seconds in the previously blind configuration. “Watch shared screen” in CodePanel unhides the transport stage for the same guest.

**Screenshot sharing (implemented, desktop only).** Composer **Screen** button → `ScreenSharePicker` (thumbnails via narrow `screen:listSources`/`screen:capture` IPC, `desktopCapturer`) → bounded JPEG re-encode (`dataUrlToChatImage`, `src/lib/image.ts`) → existing `crewChatImage` pipe. Consent is the explicit pick; nothing captures from room messages. Both capture calls are timeout-guarded (8s) in main — on this Linux desktop enumeration can hang forever (Wayland portal failure, verified), and the picker must show its empty state instead of spinning.

**Per-device git bind + sync P1/P2 (implemented; design `docs/git-sync-design.md`).** Main-process folder picker binds a local clone per crew (`projectbinds.json` in userData — the path never enters the renderer, invites, presence, or logs). `electron/gitRunner.cjs` does fixed-argv `execFile` git only (no shell): read-only introspection (`rev-parse`/`symbolic-ref`/`status --porcelain`/`rev-list`, `--no-optional-locks`) for P1, and P2 stacked sync (`fetch` configured remote → pure `decideSync` → `merge --ff-only`, or rebase the stack with abort-on-conflict returning a `conflict` outcome; tracked-dirty/detached/no-upstream/in-progress refused with fixed safe strings, raw stderr never surfaces). Bound HEAD wins over the manual head label in presence (`presenceHeadFor`). Node-side parser/engine checks: `node --test electron/gitRunner.check.cjs` (temp bare-remote rigs, ff/dirty-refusal/rebase/conflict cases). P2 follows the updated **stacked-topics** model (jj-compatible change stacks or git topic branches; land via verified gate/merge queue), not ff-only trunk sync. **P3 (implemented):** CodePanel lists local branches (`project:branches`) with a topic-match suggestion and switches the bound clone on explicit click (`project:switch` — membership re-validated in main, tracked-dirty/in-progress refused, detached→named allowed, hooks not suppressed), presence head follows the new branch.

**Connections kinds + probe (implemented).** Kinds `llm|agent|mcp` added additively to `web|api|ws|bot`; **Test** runs a manual reachability probe (`probeConnection`: plain GET, no credentials, 6s timeout, latency shown, result never stored/exported) — still never automatic (§17 above adjusted accordingly).

**Group-shared agents (implemented).** Settings → Agent share (`crew.agentshare.v1`, default OFF) lets a device share one `llm`/`agent` connection — e.g. a local Ollama on their own GPU — as a crew agent (`AgentShareSettings.tsx`). Jobs arrive as `crewAgentJob` envelopes over the room data pipe and execute **only on the sharer's client** (`src/lib/agentExec.ts`: Ollama `/api/chat`, `think:false`, 120s timeout, fixed safe error strings); results broadcast as `crewAgentResult` and render in chat attributed `Agent via Owner`. Prompts/results are channel-visible by design (caps 8192/16384, job-id dedupe, one-at-a-time queue, exact label match + optional crew restriction on the executor). The CodePanel **Ask a shared agent** form lists agents announced via `shared:<label>` agent-status details (members also show the badge in the roster) and supports one chained follow-up (“Then ask …”) for agent-to-agent handoffs (max 3 hops, previous output embedded — e.g. coder → reviewer). Sharing re-announces every 15s while in a channel (join-instant-only announcement proved lossy for late joiners, rig-verified), and same-owner chained steps execute inline rather than via VDO loopback delivery of the executor's own job envelope (rig-verified drop). A join watchdog (one forced guest remount if `joined-room` hasn't fired within 20s) covers the first-join-into-a-fresh-group `Connecting…` hang, notably for a brand-new code channel's creator. This is the client-relay variant of contract §4; the bridge poll/ack endpoint remains proposed.

**Verification state (2026-12-22):** 186 unit tests + 30 gitRunner node checks pass; lint clean except the one pre-existing `react(refs)` warning; build green. Rig-proved: two-peer presence, sync ff + dirty refusal (scratch clones), screenshare publish/view/stop (spike 7, `enabled:false`→guard). Open: still-screenshot enumeration on Wayland desktops (timeout-guarded), Ship re-test gates (`docs/spikes-2026-12-22.md`). Nothing committed/pushed from this fork yet.

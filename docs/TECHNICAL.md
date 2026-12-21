# Crew Crow's — Technical Handoff

Last updated: 2026-12-21 · HEAD: see `git log --oneline -5` · Installers in `release/` are **paused** (see §9)

Read this first when resuming. Companion design doc: `docs/passkey-lobby-plan.md` (per-user passkey lobby + Python guardian spike results + rate limits).

---

## 1. What this is

Private Discord-like voice/camera rooms for small groups, powered by VDO.Ninja in an embedded iframe.

- **Desktop app only** (Electron, Linux + Windows). No website is produced or hosted; the Vite dev server is a development convenience only.
- **Crews = servers.** A Crew is a named VDO room + password + channel list, stored entirely on-device. Users create their own crew (fresh room generated in-app) or join one with a `crew1.…` invite code. Switch crews from the sidebar, Discord-style.
- **Generic builds bake in nothing.** Friends get an exe with no codes; their first run opens the start screen (display name → create/join crew). Baked builds (dev `.env.local`) migrate the build-config room into a `builtin` crew and use the legacy invite gate.
- Small-group design center: video channels cap at 6 concurrent in the passkey plan; voice scales much higher (see §11).

## 2. Repo map

| Path | Role |
|---|---|
| `src/App.tsx` | Boot/routing: session validation, crew list + active crew, join-link `#/join/` handling, legacy invite gate vs start screen, accent/theme initial apply |
| `src/components/AppShell.tsx` | Main shell: channel join/leave, VDO bridge wiring, chat state, presence, pop-out stage, crew CRUD handlers, accent/theme state |
| `src/components/StartScreen.tsx` | First-run: display name, your crews, create crew, join crew |
| `src/components/InviteGate.tsx` | Legacy baked-build entry (invite token / guest password). Desktop-only product now, but baked builds still use it |
| `src/components/Sidebar.tsx` | Crews list, channels, members, Settings popup (video crop / mic / audio filters / crew settings incl. rotate) |
| `src/components/Stage.tsx` | Video stage idle state (welcome card + banner backdrop), iframe, solo cam-off banner overlay |
| `src/components/ControlBar.tsx` | Mic/Cam icon-only crow-badge buttons with tooltips, Pop out/Pin/Leave |
| `src/components/ChatPanel.tsx` | Chat (left of stage), linkification, images, emoji picker, typing crow, resizable via drag handle |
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
| `electron/main.cjs` | Windows, pin, tray, pop-out stage IPC, downloads, media permissions, theme store + preload registration |
| `electron/preload.cjs` | `window.crewDesktop` bridge |
| `electron/vdoThemePreload.cjs` | Injected into **every frame**; fetches theme CSS via sync IPC and appends `<style id="crew-theme">` (see §8) |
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
| `crew.customChannels.v1` | LEGACY pre-Crews custom rooms (migrated once into builtin crew) |
| `crew.chatHistory.v1` | `{ "<crewId>:<channelId>": ChatEntry[] }` (bare keys migrated to `builtin:<ch>` on first Crews load) |
| `crew.chatWidth.v1` | Chat column px (180–560, default 460 on ≥1200px windows else 300) |
| `crew.sidebarCollapsed.v1`, `crew.audioFilters.v1`, `crew.micSelection.v1`, `crew.camSelection.v1`, `crew.videoAspect.v1`, `crew.faceCrop.v1`, device caches | Preferences/devices |
| `crew.accent.v1` | Accent preset id (default `green`) |
| `crew.themeMode.v1` | `auto` / `dark` / `light` (default `auto`) |
| `crew.roomCode.plain.v1`, `crew.roomCodeHash.v1` | Legacy lobby-code remnants (feature removed; harmless leftovers) |

**Never rename** `appId` (`app.crew.desktop`), package `name` (`crew`), or `desktopName` — they pin the Electron user-data dir and upgrade identity. `build.productName` is `Crew Crows` (no apostrophe — AppImage validation rejects it in `productFilename`; in-app branding keeps the exact `Crew Crow's`).

## 4. Core flows

**Startup (`App.tsx`):** load crews (migrate builtin from build config on first run) → parse `#/join/<code>` if present → validate session → route: no session + legacy build (invite hashes/password configured) ⇒ `InviteGate`; otherwise `StartScreen` (or straight into `AppShell` when session + active crew exist). Accent/theme applied on boot.

**Session validation (`invite.ts:validateSession`):** expired ⇒ cleared. `local` sessions always pass. Invite-token sessions pass unchecked when the build has no invite hashes configured (generic builds can't verify; the crew password is the credential). Password sessions likewise when no guest hash configured.

**Joining a channel (chat-first):** every join starts with **no mic/camera published** (`audiodevice=0`/`videodevice=0` in the iframe URL); chat works immediately. Mic/Cam toggles reload the iframe with device params. Voice channels: camera only if explicitly enabled (`camEnabled===true`); idle channels never publish media. Speaker/mic/camera device selections persist and are reconciled by label across sessions.

**Stage:** inline iframe by default; desktop pop-out is a separate frameless always-on-top window hosting the same VDO iframe on a local page, commands/events forwarded over IPC (`stage:command`/`stage:event`). Closing it re-docks. Pin toggle persists (`window.json` in userData) and uses `setAlwaysOnTop('screen-saver')`.

**Chat transport (verified live, do not "modernize"):** native VDO chat via legacy `{action:"sendChat", value}` — the modern `{sendChat}` form is suppressed by `&hidechat` receivers. Images ride `sendData {crewChatImage}` as downscaled JPEG data URLs (cap 262144 chars). Typing rides `sendData {crewTyping}`. History persists last 100/channel (images ≤60000 chars stored).

**Presence counts:** hidden director iframe (`&director=<room>`, label `CrewPresence`, `&pauseinvisible`) polls `getDetails` every 8s + on guest events; per-stream `group` arrays → per-channel counts. The director also receives lobby guests' chat (basis of the old lobby flow and the future passkey design).

**Crew settings → Rotate room key & pass:** owner-only (crews created/migrated on this device; joined crews are `owned:false`). Two-step inline confirmation warns everyone needs new invites + disconnect, requires an acknowledgment checkbox, then cycles room id + password (identity/channels/custom rooms preserved), disconnects the active channel and closes a popped-out stage. Rotating an invite code does **not** rotate already-issued passkeys (passkey feature not built yet).

## 5. Invite codes

`crew1.<base64url(JSON{name,room,password,channels})>` — paste into *Join a crew*. Also accepted: app `#/join/<code>` links, raw JSON, and direct `vdo.ninja` URLs carrying `room`+`password`. Treat codes like passwords (they contain the room password). *Copy link* in the footer produces a standalone `vdo.ninja` link (theme included, no device/iframe params) — bypasses the app entirely.

Dedupe on join is by room+password (`upsertCrew`).

## 6. Branding assets

Sources (untracked, gitignored, repo root — never modify):
`watermarked_img_12429627150632511673.jpg` (brand sheet 1344×756), `watermarked_img_8482567215524069512.jpg` (UI mockup — reference only, never ship), `Gemini_Generated_Image_45e304b0c0c32ccd.jpeg` (full logo master 2048²), `Gemini_Generated_Image_c81fcf57a2cddb80.jpeg` (simplified mark 2048²), `Gemini_Generated_Image_cfadd1373d1b2f45.jpeg` (inverse statuses 2688×1512), `Gemini_Generated_Image_8061e882ca5b4975.jpeg` (20 profile crows 2304×1728), `Gemini_Generated_Image_7f0e8dcc8fcd4747.jpeg` (cam-off banner 2688×1512).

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

Current design (desktop): **no `base64css` param from the Electron app.** The renderer builds the full theme via `buildVdoThemeCss(accent, light)` (base theme + Fredoka label `@font-face` + cam-off banner holder layer) and sends it once via IPC `setVdoTheme`; main stores it and the **session preload** (`electron/vdoThemePreload.cjs`, registered via `session.defaultSession.setPreloads`) fetches it with `sendSync("vdo:getThemeCss")` in every frame and appends `<style id="crew-theme">`, retrying every 300 ms up to ~30 s if the theme hasn’t arrived yet (boot race). Browser fallback (`themeParam` default in `buildVdoUrl`, and standalone copy-links always) still sends `&base64css=` with the small base theme only.

**Unverified at time of writing:** preload injection reaching the cross-origin VDO iframe (main-frame injection confirmed working; iframe `crew-theme` style presence was false in the last probe before the retry fix). The parent-side banner overlay (Stage, below) guarantees the banner visually regardless. **First verification step when resuming:** single rig, join a channel, cam on, probe the stage iframe target for `#crew-theme`, holder `backgroundImage` containing `data:image`, and label `fontFamily` containing `CrewLabel`. If preloads don’t run in the OOPIF, fallbacks in order: (1) small banner (128px, `cam-off-banner-sm.webp`, ~2.6k base64 chars) inside the base64css theme with total URL kept < ~7.5k chars (add a length assertion test), (2) accept CSS-silhouette placeholder only.

**Cam-off banner surfaces:**
- Tile placeholder: `.holder` background layer (banner medallion, `center/46% auto`) — visible when a peer publishes audio-only (cam off after having cam on, or self) because their video track is absent/transparent. Peers publishing *nothing* (mic+cam off) get **no tile at all** in VDO — inherent, cannot be fixed in-app.
- Parent overlay (`Stage.tsx`): banner medallion centered over the stage when solo in a channel with cam off (`showBanner` from AppShell: `channel && !camEnabled && peers.length===0`, suppressed while popped out), plus a dimmed full-bleed banner backdrop on the idle (no-channel) stage behind the welcome card. Verified live solo.

## 9. Builds (PAUSED — do not cook until owner says so)

Artifacts land in `release/` (gitignored). Current on-disk installers predate: settings popup, avatars, icon-only buttons, inverse badges, lighter palette, accent spectrum, fonts, in-app theme, voice-cam toggle. They **do** include: Crew Crow's branding, clickable links, gradient tiles/counters, cam-off CSS silhouette, online/cam-on badges.

- **Windows generic (friend builds):** build with env cleared so nothing is baked in, then `electron-builder --win nsis portable`:
  `VITE_VDO_ROOM= VITE_VDO_PASSWORD= VITE_INVITE_HASHES= VITE_GUEST_PASSWORD_HASH= npm run build`
  Verify with the secrets scan (room/password/hashes must count 0 in `dist/` and in `win-unpacked/resources/app.asar`). Filenames: `Crew-Crows-Setup-<v>-x64.exe`, `Crew-Crows-<v>-x64.exe` (portable). Unsigned — SmartScreen “More info → Run anyway” is expected.
- **Linux baked (owner builds):** plain `npm run build` (uses `.env.local`) then `electron-builder --linux AppImage deb`. Filenames: `Crew-Crows-<v>.AppImage`, `Crew-Crows-<v>.deb` (`linux.artifactName` in package.json; productName is `Crew Crows` without apostrophe because AppImage validates `productFilename`).
- Versioning: minor bump per feature batch (`npm version minor --no-git-tag-version`). Last bump: 1.12.0.
- **Never rebuild `dist/` while an electron-builder run is packaging it** (mixed assets / secret leakage into generic Windows builds is the real risk; the localStorage scan catches leaks after the fact).

## 10. Testing

- `npm test` (Vitest, 91 tests at last run), `npm run lint` (oxlint; one pre-existing react-refs warning in AppShell is expected), `npm run build`.
- No React/DOM component tests; visual QA is via CDP against Electron instances.
- **Rig recipe (isolated, safe):** separate `HOME=/tmp/opencode/crewtest-home` (A), `crewtest2-home` (B), `crewtest3-home` (C); Xvfb `:99` (`CREW_OZONE=x11` for lean GPU-off runs); vite dev on **5199** with generic env (`VITE_VDO_ROOM=` etc. + `--bypass-lock`); Electron with `--remote-debugging-port=9231/9234/9236`, `--mute-audio` on any instance that might hear a peer (**fake mic is a loud test tone — always mute rigs that can hear it**), `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream` for fake cameras. **Never** touch ports 9226/5173 (the owner’s live app), the real camera, or the owner’s profile. Helper CDP scripts live in `/tmp/opencode/cdp-*.mjs` (may not persist — recreate from patterns in git history shell logs if gone). Known hazard: 3 simultaneous rig Electrons OOM/slow under machine load — prefer 1–2 peers, sequential joins, and check `uptime` first.
- The owner’s live instance (CDP 9226) may be in a call — **never reload/restart it without checking**; idle-state reloads for screenshots have been acceptable so far.

## 11. Passkey lobby + guardian (design only, not implemented)

Full plan: `docs/passkey-lobby-plan.md`. Short version:

- Verified by spikes (Python guardian in headless Chromium, isolated rigs): datamode lobby works; guest→director key presentation arrives via legacy `sendChat` (~1s, sender identifiable) **but broadcasts to all lobby guests** (targeted sendData also broadcast; only director→guest targeted legacy is private) ⇒ **challenge–response (pubkey ECDSA preferred) is required**, plaintext passkey presentation leaks to co-lobby occupants. Admitted guest self-releases into the real room (`joinGroup`) ✓. `&requireapproval` approval works only via undocumented `approveJoinRequest(uuid)` eval in the director frame (timing-only correlation, pending guests show no label); guest self-approve does **not** work ✓. `&requireapproval` **fails open when the director/guardian is absent** — a banned user with the real room+password walks straight in; hard bans still need credential rotation.
- Guardian: Python + Playwright headless Chromium (~350 MiB) on an always-on box; keys file hot-reloaded (ban = delete/revoke line); targeted-legacy replies only. Spike code/logs in `/tmp/opencode/passkey-spike/` (may not persist; recipes in the plan).
- Hash-only key store: viable with pubkey verify (store public keys) or HMAC (stored hash becomes pass-the-hash — weaker). Downloads: hashes-only export is portable to a replacement guardian but cannot restore a lost client secret (re-issue via invite + manual approval); optional plaintext export for manual handover (Bitwarden is the security boundary). Guest-side secret storage: localStorage is fine app-only; Electron `safeStorage` is an option.
- **Rate limits (§6.1):** video warn 4 / hard 6 concurrent; voice warn 12 / hard 24; idle uncapped; keys warn 12 / hard 24; lobby occupants 12; admissions 10/min burst 6; verify budget 60/min; fail slow-mode >20/min ⇒ 60s with retry-after ≥15s; per-key cooldown 60s×2 cap 15min; per-label 3-fails/2min ⇒ 5min; outstanding nonces 16 TTL 60s; pending RA approvals ≤2. Enforcement cheap→expensive; no IP identity exists in datamode (streamID/label only, spoofable).
- **Broadcast mode (deferred research B1–B6 in plan):** possible scaling path beyond ~6 video users (one broadcaster PC). All specifics unverified.
- Open owner questions Q1–Q12 in plan §7 (owner-offline acceptance, soft-vs-hard ban default, copy-link for passkey crews, builtin crews in v1, label collisions, co-owners, hashes-only vs plaintext backup, expiry, limits surface, slow-mode collateral, cap numbers, alerting).

## 12. Video quality (researched, not implemented)

Current: `quality=0` (1080p capture, 4000 kbps target) — likely already throttled in practice. Verified params (docs.vdo.ninja): capture `quality`/`width`/`height`/`maxframerate` (join-time only; prefer `quality=1` 720p + `maxframerate=30` over strict width/height), publisher ceilings `ovb`/`mvb`/`rbr`, viewer total budget `trb` (split across visible feeds; a connected director’s `trb` may override guests — **our hidden presence director has no `trb` and may pin everyone to the 500 kbps default: verify first in spike, likely fix is `&trb=` on `buildPresenceUrl`**). Runtime receiver-side `{bitrate}`/`{scale}` commands adjust without reload; capture changes need republish. Recommended ladder: 720p30 capture for all; per-feed 1500 kbps @2 people → 1000 @3–4 → 700 @5–6, `trb = perFeed×(N−1)`. Measure via `{getStats:true}` replies (`stats.outbound[viewer].resolution` etc. — dump raw once, key names drift) and assert “Quality limited by ≠ cpu”. SPIKE BEFORE ANY DEFAULT CHANGE, on a free machine.

## 13. Pending / next steps (in order)

1. **Verify preload theme injection in the VDO iframe** (§8): single lean rig, join solo, cam on → probe `#crew-theme`, holder bg data-image, label font. If preloads don’t run in the OOPIF: fall back to tiny banner embed in base64css (keep total URL < ~7.5k chars, add length test) and keep parent overlay as the always-visible guarantee.
2. **Cook installers** when owner says so (§9): Windows generic + Linux baked, secrets-scan both `dist/` and packed `app.asar`.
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
24c7b30 Inject VDO theme in-app instead of base64css URL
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

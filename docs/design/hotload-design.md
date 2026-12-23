# Hotload builds by AI — design for CrewAiCrows

Status: **design only (read-only research, 2026-12-22).** No code changed.
Companions: `docs/TECHNICAL.md` §3/§10/§16/§17/§18, `docs/git-sync-design.md`,
`docs/spikes-2026-12-22.md`, `/tmp/opencode/ship-spike1/REPORT.md`,
`/tmp/opencode/ship-spike2/REPORT.md`.

## 0. Ground truth today (verified in code)

- **No static server exists in Crew.** `electron/` has no `express`, no
  `node:http` server, no `fs.watch` (grep: zero hits). Main loads `dist/`
  via `loadFile` (`electron/main.cjs:344`) or a dev URL. A hotload server
  is new main-process code; Node's built-in `http` suffices (no new dep —
  `package.json:25-41` has no server lib, and adding one buys nothing for
  GET-only static serving).
- **CodePanel/LivePanel already exists and is per-device.** In `code`
  channels the stage slot shows `CodePanel`
  (`src/components/AppShell.tsx:2403-2457`), VDO stays mounted offscreen
  as transport (`AppShell.tsx:2411-2430`), and the panel embeds **this
  device's own** dev-server URL (`crew.livepreview.v1`,
  `src/lib/livePreview.ts:13-20`) in a sandboxed iframe *without*
  `allow-same-origin` (`src/components/CodePanel.tsx:433-439`, rationale
  `:425-432`). The URL is never announced; presence carries only
  `{from, topic, head, state, sharing?}` (`livePreview.ts:204-211`).
- **Envelopes ride VDO `sendData`** and are dispatched in
  `VdoPeerTracker.handle` (`src/lib/vdo.ts:722-741`): `crewAgentJob`,
  `crewAgentResult`, `crewAgentStatus`, `crewLivePresence`. Unknown keys
  are ignored — that is the back-compat hook. Parsers are fail-soft per
  field (`livePreview.ts:215-284`, `agentJobs.ts:272-319`); invalid
  shapes drop silently, never throw, never persist (except chat rows
  constructed locally, §2 below).
- **Chat cards are constructed locally from envelopes, not sent as chat.**
  `appendAgentResult` (`AppShell.tsx:937-954`) turns a `crewAgentResult`
  into a `ChatEntry` on each receiving client via `appendChat`
  (`AppShell.tsx:855-869`), which persists via `saveChatHistory`
  (`src/lib/chatHistory.ts:95-115`, cap 100/channel). A hotload card
  follows exactly this pattern.
- **Shared agents are text-only today.** `runAgentJob`
  (`src/lib/agentExec.ts:44-113`) POSTs to the owner's Ollama `/api/chat`
  (`think:false`, 120s timeout) and returns text. There is **no tool
  use, no file write, no build execution** anywhere in the shared-agent
  path (`agentJobs.ts:4-14`: caps, dedupe, hop limit, opt-in only).
  "Ask agent → agent writes files" does not exist yet and is not a
  small extension of this path (see §4).
- **Git bind/sync P1–P3 exists** (`docs/git-sync-design.md`, TECHNICAL
  §18): per-device bound clone (`projectbinds.json`, main only —
  `electron/main.cjs:523-543`), fixed-argv git, explicit-click sync,
  stacked-topics model. This is the only replica-propagation substrate
  Crew has. **It is load-bearing for hotload (§1.3).**
- **IPC discipline:** narrow named preload methods only
  (`electron/preload.cjs:12-57`), typed in `src/lib/desktop.ts:5-56`,
  validated handlers in main (`validCrewId`, `electron/main.cjs:544-547`;
  picker precedent `:548-565`). Windows are `contextIsolation:true,
  sandbox:true, nodeIntegration:false` (`electron/main.cjs:295-300`).
- **Channel modes:** `"video"|"voice"|"idle"|"code"` (`src/config.ts:1`).
  `isValidChannel` (`src/lib/crews.ts:128-140`) drops unknown modes, so a
  new `"app"` mode silently deletes the channel on old clients and
  ripples into media caps (`decideMediaPublish` treats `code` as
  voice-grade 12/24, TECHNICAL §18) and Sidebar create-room. Rejected
  for v1 (§2.1).

### What Ship actually does — cited precisely, not borrowed folklore

From `docs/spikes-2026-12-22.md:15-22` and the two spike reports against
pinned nightly `d40d5832…` (ship 0.2.0 CAD v2):

- **Gate A (already-open browser updates on edit): FAIL.** Ship hot-patch
  updates the *server process* in place (native same-PID 686ms; web
  933ms; fresh fetch sees new text at +1.70s), but an untouched browser
  DOM stayed old after 20s/80 polls (SSR) and 12s (JS bundle); only
  manual reload picked it up. No `js_bundle_gen`, SSE, or WebSocket push
  observed from stock Ship (spike1 REPORT §5–6). The Ship Book itself
  admits the browser half is application code (`BookApp.Dev`) that is
  not shipped: "A cache hit by itself never updates a browser"
  (spike1 REPORT §2). **Lesson for Crew: server-side freshness ≠ client
  fan-out. Crew must build the push itself (watch → IPC → iframe
  reload, §3); there is nothing to copy.**
- **Follow (`--follow=structural/verified`, `topic follow|sync`): not in
  this build.** All subcommands/flags rejected; zero
  `FollowCoordinator`/`accepted_parent_head`/`DiagnosticRegression`
  strings in the binaries (spike2 REPORT §3.1). The documented
  paused-note on stderr also does not exist: conflicted-topic
  `status` exits 0 with empty stderr, and `topic list` still says
  `[clean]` while conflicted (spike2 REPORT §3.3, §5.1–5.2). **Lesson:
  borrow the *vocabulary* (follow, paused-conflict/diagnostic/gone/
  undone — already in `livePreview.ts:193-200`), implement the state
  machine ourselves, and derive every chip from parsed envelopes +
  locally-verified facts, never from a list badge or a builder's claim.**
- **Verified gate exists only at merge time:** a red edit still commits
  a red head, but merge is refused with "turns 1 package(s) red"
  (spike2 REPORT §3.5). Crew analog: a follower lands on a new buildId
  only when its **local replica hash verifies** (§1.3, §6) — the
  `--follow=verified` semantics the docs describe, built here because
  Ship's build doesn't have them.
- **External-editor live edits: FAIL.** Post-import `.sexp` edits are
  silently ignored; `.ship/workspace.db` is truth, files are import-only
  (spike1 REPORT §7, Gate C). Crew is the inverse — files *are* truth —
  but the corollary holds: **never expose a half-written directory as
  "the build"; publication is an explicit, verified step (§3, §4).**
- **No two-machine sync in Ship:** Unix-socket daemon only, `sync_once`
  count 0, no TCP/listen surface (spike2 REPORT §4). Crew's git
  bind/sync is our replication substrate; Ship offers no transfer
  mechanism to copy.

## 1. Artifact model (v1: static directory, replica-per-device)

### 1.1 What a "build" is

A **directory** designated by a member (main-process picker, §1.2) or by
convention (`<boundRepo>/crew-builds/<topic-slug>/`, §4). Crew serves it
as static files with `index.html` as the entry. This covers, smallest
first:

1. **Single-file HTML** — a dir containing only `index.html` (what a
   text agent or a member hand-writes; inline CSS/JS/data-URIs).
2. **Vite/other static build output** — `vite build --base=./` output
   dir (`dist/`), renamed or pointed-to as the designated dir. Relative
   asset URLs are **required** (see trap below).
3. Hand-authored multi-file static sites (games, demos) — same rules.

Not in v1: dev-server processes, server-side code execution of any kind,
SPA fallback rewriting, directory listing.

**Vite trap (document in agent prompt template + publish errors):**
default Vite build emits absolute asset paths (`/assets/index-*.js`).
Served under a token path (`/hot/<token>/`), `/assets/…` escapes the
token prefix and 404s. Convention: `vite build --base=./` (or
`base: './'`). The static server returns a plain 404 for misses (no
fallback); CodePanel's status line can hint "assets 404? rebuild with
`--base=./`" when the iframe fails — v1: static hint text only.

### 1.2 Designation and storage (mirror the git-bind discipline)

- Renderer never supplies a path. `hot:pick(crewId, slug)` opens
  `dialog.showOpenDialogSync` in main (precedent `project:pick`,
  `electron/main.cjs:548-565`); main validates (exists, directory,
  contains `index.html`, §5 caps scan) and stores the canonical
  `realpath` in main-process `userData/hotbuilds.json` (precedent
  `projectbinds.json`, `electron/main.cjs:523-543`), keyed
  `crewId → slug → {dir}`. The renderer receives display status only:
  basename, slug, buildId (short), file count, total bytes, watching.
  Paths never enter presence, chat, invites, exports, or logs
  (TECHNICAL §18 rule for binds; same rule here).
- `slug` grammar = existing topic grammar
  (`LIVE_PREVIEW_TOPIC_RE`, `livePreview.ts:25`) — reuse, validate in
  main with the same regex before lookup.
- Quick-pick: when a repo is bound for the crew, a "Use
  `crew-builds/<topic>` in bound repo" button derives the path in main
  from the bind record (main constructs the subpath; renderer supplies
  only crewId+slug). This is the path the local coding agent writes to
  (§4) and the path git sync replicates (§1.3).
- One designated dir per (crew, slug) per device. A device may be
  publisher for its own slug and viewer for others' slugs — the record
  is the same shape; *publishing* (announcing) is a separate toggle (§4).

### 1.3 Serving model — the honest core: loopback cannot cross devices

> **A loopback URL on the builder's machine is unreachable from every
> other member's machine.** "Loads live for the whole crew" therefore
> cannot mean "everyone opens the builder's server." v1 semantics:
> **announce-and-follow over a replica-per-device model** — the same
> posture as everything else in this fork (LivePanel URL per-device,
> git bind per-device, agent execution on owner's device).

- Each device's **own main process** serves **its own local copy** of
  the designated dir on `127.0.0.1:<ephemeral port>` with a
  **per-session random token in the path**:
  `http://127.0.0.1:<port>/hot/<token>/…`. Token = 128-bit
  `crypto.randomBytes` in main; port from `listen(0)`. The URL is
  returned only to the owning renderer (for its iframe) and is **never
  logged, announced, or persisted** — same rule as connection secrets
  (TECHNICAL §17).
- **One `node:http` server per active session** (not one shared server):
  a fresh port per session gives a fresh origin per session, so
  storage/origins don't bleed between builds when a session restarts.
  Cap concurrent sessions (suggested 4); starting a 5th refuses with a
  fixed string. Caveat, stated honestly: **cookies ignore ports** —
  loopback cookie isolation across ports does not exist. Containment
  therefore rests on (a) the iframe `sandbox` without
  `allow-same-origin` (opaque origin; existing posture,
  `CodePanel.tsx:425-439`), (b) the server never setting cookies and
  ignoring `Cookie` headers, (c) CSP (§5). Do not claim port separation
  isolates cookies.
- **Replica propagation = existing git bind/sync.** Builder's local
  agent/member writes the dir inside the bound repo, commits+pushes
  outside Crew (Crew never commits — git-sync non-goals), viewers click
  the existing **Sync** (fetch → ff/rebase, user-clicked only). Their
  local watcher then fires (§3) exactly as if their own agent wrote it.
  Crew transfers **zero artifact bytes** in v1.
- **Verified-follow via content hash.** At publish/start, main walks
  the dir (capped, §5) and computes `buildId` = first 16 hex chars of
  sha256 over sorted `(relpath, size, sha256(fileBytes))`. The
  announcement carries `buildId` (§2.2). A viewer's device computes the
  same hash over *its* replica; **match → followable/current;
  mismatch → paused-mismatch** ("different build on this device — Sync
  your clone"). No bytes are compared, no path is revealed. Hash
  determinism risk: CRLF conversion on checkout (Windows
  `core.autocrlf`) or generators embedding timestamps make replicas
  differ legitimately. Mitigation: none in v1 beyond honest chip text;
  rig-test A/B clones (§7). If it bites, v2 option is a builder-written
  manifest (`crew-build.json` with explicit `buildId`) — deliberately
  not v1, because agents won't reliably maintain it.
- Single-file bundle transfer over `sendData` (the only byte-transfer
  option that fits "no server" constraints) is **deferred to P3** (§7):
  it needs a size-limit spike on the VDO pipe, and a spoofed `from`
  (unauthenticated pipe, git-sync-design §3.4) writing executable HTML
  to viewers' disks is a materially worse threat than the replica
  model. Not v1.

### 1.4 Server rules (all in main, `electron/hotServer.cjs`)

- GET/HEAD only; everything else 405.
- `/hot/<token>/` prefix required; wrong/missing token → 404. `/`
  without prefix → 404 (no listing, ever).
- Path safety: URL-decode, normalize, require the resolved absolute
  path to stay under the session dir; `realpath` check defeats symlink
  escape; `..`, backslash tricks, and NUL → 404. Symlinked entries are
  refused at publish scan (§5) and skipped at serve time.
- No directory listing; a directory path → serve its `index.html` if
  present else 404. No SPA fallback.
- MIME: small explicit table (html, js/mjs, css, json, png, jpg, gif,
  svg, ico, woff2/woff, mp3, mp4, wasm, txt, md, webp) + 
  `application/octet-stream` default. `X-Content-Type-Options:
  nosniff`.
- `Cache-Control: no-store` on everything in v1 (local serving; reload
  correctness beats perf; avoids stale-bundle-after-rebuild bugs).
  Range requests: not in v1 (media seeking may break — noted risk;
  P2 can add single-range support).
- CSP on every response (§5). Server sets no cookies, sends no
  `Access-Control-Allow-Origin` (same-origin iframe only).

## 2. Panel UX

### 2.1 Placement: CodePanel preview pane (primary), Stage overlay (later), new channel mode (rejected)

**Primary (v1): the existing `code` channel.** `CodePanel` already owns
the stage slot in code channels, already sandboxes an iframe, already
hosts presence chips, the repo row, and Ask-agent. Hotload becomes one
more tab source in the same pane:

- Tabs row above the iframe: `Mine · dev server` (existing
  `previewUrl` behavior, unchanged — single-user fallback) | one tab per
  announced builder build (`‹name›'s build`) | own published build tab
  when publishing. Active tab's iframe `src` = that session's local
  loopback URL (own device serves its replica, §1.3).
- Tab badges: `● current` (replica verified), `↑ new build` (announced
  buildId ≠ local, not following), `⚠ sync needed` (no replica /
  hash mismatch), `viewing` count (§2.3). Derived locally from
  envelope + local hash — never from the builder's claim (Ship spike2
  §5.1 lesson).
- Per-tab controls: **Follow** toggle (foreign builds), **Reload**
  button (manual), publisher-only **Stop publishing**.
- Hotload row (publisher side, below presence chips, beside repo row):
  `Hotload: [Pick folder…] [Use crew-builds/‹topic›] [Publish] [Stop]`
  + status line (`‹basename› · build ‹id› · N files · watching`).
  Publish is explicit per session; an auto-publish toggle is a-device
  setting, default OFF (§4). Browser (non-desktop) build renders one
  inert line: "Hotload needs the desktop app" (mirrors the git row's
  `onPickRepo` gating, `CodePanel.tsx:190-291`).

**Fallback/later (P2): Stage overlay in video channels** — an overlay
div in the stage slot (`AppShell` stage-wrap, `AppShell.tsx:2402`)
toggled like "Watch shared screen" (`CodePanel.tsx:178-187`). Viable
because the tab/session machinery is placement-independent, but it
competes with camera tiles; not v1.

**Rejected for v1: new `"app"` channel mode.** `isValidChannel` drops
unknown modes on old clients (`crews.ts:135-138`); a new mode also
ripples through `config.ts:1`, media caps, Sidebar create-room, and
invite compat — for zero gain over `code`, whose transport-offscreen
pattern is already solved (`AppShell.tsx:2403-2430`).

### 2.2 Announcement envelope + chat card

New pipe, sibling of the existing four, dispatched in
`VdoPeerTracker.handle` next to `livePreview.ts` handling
(`vdo.ts:737-741` pattern; insert before `crewTyping`):

```ts
// sendData { crewHotBuild: { from, topic, buildId, title, action, ts } }
export type CrewHotBuild = {
  from: string;        // display name, ≤64 (spoofable — §5)
  topic: string;       // topic slug grammar (livePreview.ts:25)
  buildId: string;     // /^[a-f0-9]{16}$/ — replica content hash (§1.3)
  title: string;       // display only, ≤60, inert text
  action: "publish" | "unpublish";
  ts: number;
};
```

- Parser `parseCrewHotBuild` in new `src/lib/hotBuild.ts`: fail-soft per
  field like `parseCrewLivePresence` (`livePreview.ts:273-284`);
  invalid core → drop envelope. Old clients ignore the key entirely.
- **Chat card:** on receipt, AppShell appends a local `ChatEntry`
  (pattern: `appendAgentResult`, `AppShell.tsx:937-954`) with a new
  optional field `hotBuild: { from, topic, buildId, title }` on
  `ChatEntry` (`src/lib/chatHistory.ts:3-13` + `isValidEntry`
  `:34-46` extended; small fixed strings persist fine under existing
  caps). Text: `‹from› hotloaded a build — ‹title›`. `ChatPanel`
  renders entry.hotBuild rows as a card with an **Open** button
  (+ state: already-viewing / sync-needed, passed as a props map).
  Open = select that builder's tab (starting the local replica session
  if a dir is designated; prompting the picker / "Sync your clone"
  hint if not — §1.3 honesty, no silent wrong-build rendering).
- **Dedupe + re-announce:** dedupe key `from+topic+buildId+action` via
  existing `IdDedupe` (`agentJobs.ts:368-392`). Publishers re-announce
  on room join (presence pattern, `AppShell.tsx:714-738`) and every 15s
  while published (agent-share re-announce pattern, TECHNICAL §18 —
  join-instant-only proved lossy); dedupe makes re-announces card-free.
  New buildId while published → new announcement (new card) + followers
  auto-switch (§3, §6). `unpublish` → tab shows `gone`, card append
  "`‹from› stopped hotloading`".
- Ephemeral map `hotBuilds: Map<from+topic, CrewHotBuild>` in AppShell
  state, cleared on join/leave (presence posture, TECHNICAL §18).
  Never written to history except the card entry above.

### 2.3 Presence on the build (v1 scope, honestly)

- **Who is showing whose build:** a second tiny ephemeral envelope
  `crewHotViewing { from (viewer), builder, topic }`, sent (throttled,
  ≥5s per builder) when a member switches to a foreign tab. Renders as
  `‹viewer› is viewing` dots on the tab + chip suffix in CodePanel
  presence row. Display-only, spoofable like all `sendData` (inert
  text, cascaps) — never gates anything.
- **Follow-the-builder:** viewer-local toggle per builder (persisted
  `crew.hotbuild.v1`, load-validated like `crew.livepreview.v1`).
  Following + announced buildId verifies against local replica → tab
  switches/reloads automatically (§3). Not following → `↑ new build`
  pill; one click. Default: follow OFF; clicking **Open** on a card
  turns follow ON for that builder (the click is the consent).
- **Out of v1 scope, stated plainly:** shared cursors, click/scroll
  sync, reactions inside the artifact, in-artifact multiplayer,
  artifact state sync. Interactions stay inside the artifact, per
  viewer. Reactions = existing chat. A build needing shared state
  needs its own backend (out of scope; CSP `connect-src 'self'` blocks
  it anyway, §5).

## 3. Hot-swap

### 3.1 Watch → notify → reload (Crew-built fan-out; Ship has none, §0)

Main process per session (`electron/hotServer.cjs`):

1. `fs.watch(dir, { recursive: true })`; on error/unsupported (Linux
   recursive-watch quirks across Node versions), fall back to a 1500ms
   poll of `index.html` + file-count/mtime signature while the session
   is active. There is no existing watcher code to reuse — this is new,
   and the fallback is not optional garnish.
2. **Debounce + stability gate:** ignore events for a 400ms quiet
   period, then require the signature (index.html mtime/size + file
   count) stable across two scans 250ms apart. This is the
   half-written-artifact guard (build tools and `git checkout` write
   non-atomically): reloads only fire on a settled tree. A torn moment
   can still occur if a viewer reloads mid-write; the next settled
   event fixes it. Transient breakage during an active rebuild is
   accepted v1 behavior, noted here rather than hidden.
3. Recompute `buildId` (capped walk, incremental not required in v1 —
   dirs are ≤100MB/≤500 files, §5). Changed → IPC event
   `hot:changed { sessionId, buildId }` (narrow preload subscription,
   precedent `onJoinLink`/`onStageEvent`, `preload.cjs:25-30`).
4. Renderer: if the tab is **own build** or **following** that builder
   → reload iframe (`src` + `?v=<buildId>` bust on the document URL;
   assets are `no-store` anyway). If neither → set the tab's
   `↑ new build` pill, **never yank** the viewer. Manual Reload button
   always available.
5. Publisher side: a local buildId change while *published* triggers a
   fresh `crewHotBuild` announcement (rate-limited ≥5s between
   announcements; watch debounce already coalesces rebuild storms).

**State preservation, honestly:** the sandboxed opaque-origin iframe
cannot be inspected by the parent (no `contentWindow` access to scroll
or storage — same constraint documented at `CodePanel.tsx:431-432`).
Reload loses in-artifact scroll/state. v1 preserves only panel-level
state (active tab, follow toggles). Any artifact wanting continuity
across rebuilds must persist it bring-your-own-way inside the artifact
(e.g. URL hash) — Crew cannot help, and must not add
`allow-same-origin` to try (§5).

### 3.2 Dev-server URL embed vs Crew-served static — decided

| | Existing LivePanel (dev-server URL) | Crew-served static (this design) |
|---|---|---|
| Runs on | Member's own machine, server they start | Each viewer's own Crew main |
| Sees builder's build? | **No** — `localhost:5173` is the viewer's own server | Yes, via replica (§1.3) |
| Hot reload | Vite HMR already; own pane only | Watch→reload per replica (§3.1) |
| Crew exec surface | None (never starts/contacts it) | None (static GET only) |
| Failure mode | Dead server → broken iframe | Missing replica → sync-needed chip |

**Pick Crew-served static for the crew-visible feature; keep the
dev-server URL as the unchanged `Mine · dev server` tab** (single-user
convenience, zero new surface). Vite dev HMR does not fan out to other
members' machines any more than Ship's same-PID patch fanned out to an
already-open browser (spike1 Gate A) — that fan-out is precisely what
§3.1 + §1.3 build.

## 4. Agent flow

**Constraint first:** the shared-agent path is text-in/text-out
(`agentExec.ts:44-113`) — it cannot write files or run builds, and
making it do so would put a write/execute surface on the owner's
device reachable by any member's prompt. **v1 does not extend it.**
Crew itself never writes artifact files and never runs build commands
(no exec surface; mirrors the git runner's fixed-argv/no-shell
discipline, git-sync-design §2.1).

v1 flow (execution stays on the builder/owner's device):

1. Member (or their **local coding agent with tools**, running outside
   Crew on the builder's device — OpenCode/bridge/etc.) writes/builds
   into the designated dir. Convention for agents: bound repo +
   `crew-builds/<topic>/`, built with relative-base flags
   (`vite build --base=./`). A prompt snippet lives in CodePanel's
   Ask-agent help text / docs stating exactly this contract
   (dir, `index.html` entry, relative assets, caps).
2. Watcher detects a settled change (§3.1) → CodePanel hotload row
   shows `New build detected (‹id›) — [Hotload]`. If already published,
   followers reload per §3.1 step 4–5; if not published, **nothing is
   announced until the member clicks Hotload** (explicit publish gate;
   the anti-half-written-dirty-tree guard). Optional per-device
   auto-publish toggle (default OFF) skips the click for members who
   want it.
3. Publish → main starts session (scan+caps+hash+server+watch, §1.4,
   §5) → renderer sends `crewHotBuild` + card locally → crew follows
   per §2.2–2.3 via their replicas.
4. Member-initiated path (no agent): dev does their own
   `vite build`, clicks `Publish this folder` (picker) — same step 2–3.
   A "Build…" button that runs the member's build is **not** v1 (shell
   surface); revisit only behind a fixed-argv design like gitRunner's.

**Ask-agent integration in v1 is limited to** a prompt-template button
in the existing Ask form ("Ask agent to draft a single-file build") —
the agent returns HTML text in chat; a member saves it into the
designated dir by hand (editor/agent) and publishes via step 2.
Auto-saving LLM output to disk is an explicit non-goal for v1
(owner decision §8.3). In CodePanel this is one preset that fills the
prompt textarea; zero new IPC, zero new trust surface.

## 5. Safety

Boundary = iframe `sandbox` (existing posture, `CodePanel.tsx:425-439`):
`sandbox="allow-scripts allow-forms allow-popups"`, **never**
`allow-same-origin` (with it, same-origin script strips its own sandbox
and reaches the parent origin's storage — the comment at
`CodePanel.tsx:426-432` already records this). Artifacts run with an
opaque origin: no parent access, no `localStorage` for the app origin,
no top-navigation. Residual artifact powers (canvas, audio, CPU,
annoying pixels) are accepted crew-consented risk behind the Open
click; CSP below narrows network exfil/beaconing but is
defense-in-depth, not the boundary.

Server/CSP (every response from `hotServer.cjs`):

```
Content-Security-Policy:
  default-src 'self';
  script-src 'self' 'unsafe-inline' 'unsafe-eval';
  style-src 'self' 'unsafe-inline';
  img-src 'self' data: blob:;
  font-src 'self' data:;
  media-src 'self' data: blob:;
  connect-src 'self';
  worker-src 'self' blob:;
  frame-ancestors 'self';
  base-uri 'none'; form-action 'none'
X-Content-Type-Options: nosniff
Cache-Control: no-store
```

`connect-src 'self'` blocks artifact→internet/LAN calls and websocket
etc. in v1 (builds must be self-contained; CDN-dependent builds break
— owner decision §8.4). `'unsafe-inline'/'unsafe-eval'` are required
for typical game/demo bundles; the sandbox, not CSP, is the isolation
boundary, so this tradeoff is recorded rather than pretended away.
Note CSP applies to the served document; an artifact navigating itself
(top-nav blocked by sandbox) or opening popups (allowed, existing
posture) still lands on opaque-origin pages.

Caps (enforced at publish scan in main; refusal = fixed safe strings,
raw paths/errors never to renderer beyond basename):

- ≤500 files served (excluding nothing — scan counts all; `.git` and
  `node_modules` inside the designated dir → refuse with hint, since a
  repo-root pick is certainly wrong), ≤100MB total, ≤25MB single file.
  (Numbers are proposals — owner decision §8.5.)
- `index.html` must exist at dir root. Symlinks refused at scan.
- Loopback-only bind (`127.0.0.1`), ephemeral port, 128-bit path token,
  GET/HEAD only, no cookie setting (§1.3–1.4).
- Sessions capped (4); server+watcher closed on Stop, unpublish, crew
  switch, and app quit (cleanup in main; no orphan listeners).
- `sendData` spoofing: `from` is a display name on an unauthenticated
  pipe (git-sync-design §3.4 caveat applies verbatim). A forged
  "Guest1 hotloaded…" card can only (a) display inert text, (b) prompt
  a viewer to open *their own local replica* in a sandbox. It cannot
  push bytes, paths, or URLs to anyone. Cards show the name as claimed;
  chips must never present buildId match as identity proof — hash
  verifies *content*, not sender.

## 6. Multiplayer semantics (borrowed vocabulary, own implementation)

State per builder, derived locally (envelope + local facts), reusing
the existing presence vocabulary (`livePreview.ts:193-200`) where it
fits — no new enum:

| State | Meaning (locally derived) | UI |
|---|---|---|
| `current` | Announced buildId == local replica hash | Tab enabled, `●` |
| `paused-mismatch` → rendered from `paused-conflict` family | Announced ≠ local (stale replica) | `⚠ sync needed`, Open offers Sync hint |
| `paused-diagnostic` | Local dir missing/invalid/caps-refused, or no replica designated | `⚠ build not on this device` |
| `gone` | `unpublish` received / builder left channel | Tab greyed, `stopped` |
| `undone` | Builder re-announces a previously-seen older buildId | `↩ rolled back` chip; followers reload |
| `unknown` | Envelope parse partial (core dropped → no entry at all) | — |

Rules:

- **Follow = verified or nothing** (Ship `--follow=verified` analog,
  §0): a follower switches only when the announced buildId verifies
  locally. A mismatch never renders the wrong build as if current —
  the Ship spike2 §5.4 lesson (base-relative diff hiding upstream
  drift) applied to builds: always compare against the announced head,
  show staleness explicitly.
- **Paused is a first-class visible state**, not a silent freeze
  (spike2 §5.2: Ship's build has no paused note; Crew ships its own
  chiptext). Resume is automatic on verification (sync/watch event),
  no re-click needed if following.
- **Landing content into a shared topic** (committing a build so the
  crew's replicas can sync it) remains the existing verified gate:
  git-sync P2 stacked topics + merge queue, outside Crew's publish
  action. Publishing ≠ landing; the card says "on ‹builder›'s device,
  sync to get it" until replicas verify. No Ship-style topic merge is
  reimplemented here.
- Conflicts between two builders are per-topic tabs, never merged —
  builds are immutable content-addressed snapshots; "merging" builds
  is source-level git work, out of scope.

## 7. Phased plan, files, effort, risk

Sequencing note up front: **this design touches files with concurrent
owners.** At research time `git status` showed `electron/main.cjs`,
`electron/preload.cjs`, `src/components/ConnectionsSettings.tsx` and
`src/lib/connections*.ts` already modified by parallel work, and
Stage/AppShell/vdo are flagged owned. Hotload P0 is therefore ordered
**new-files-first** (zero-conflict), then IPC/preload/desktop, then
AppShell/CodePanel wiring last — land after the current main/preload
changes settle, or queue the patches. Fork first (`CrewAiCrows`), mirror
to upstream `crew` per-feature only when inert-by-default + additive
(envelope unknown-key drop, browser-inert) per merge-back contract §6.
Each phase separate/revertible; verification ladder = `npm test`, lint
(baseline: 4 pre-existing warnings — see PROJECT.md), `npm run build`,
node checks, two-peer rig (§10 rules: isolated HOMEs, Vite 5199,
CDP 9231+, fake media, never 9226/5173).

### P0 — Server + session core, no crew fan-out yet (M)

New files (safe to land anytime):

- `electron/hotServer.cjs` — caps scan, content hash, MIME table,
  safe-path resolver, per-session `node:http` server + token/port,
  watcher with poll fallback, stability gate. Exports pure helpers.
- `electron/hotServer.check.cjs` — `node --test` (gitRunner.check
  pattern): traversal/symlink 404s, caps refusal, index-missing
  refusal, hash stability across mtime-only changes, wrong-token 404,
  no listing.

Then:

- `electron/main.cjs` — `hot:pick`, `hot:start`, `hot:stop`,
  `hot:status` handlers (inside existing `registerIpc`,
  `electron/main.cjs:426+`; `hotbuilds.json` beside `projectbinds.json`
  `:523-543`; dialog precedent `:551`; slug regex re-validated in main).
  Session registry + cleanup on quit.
- `electron/preload.cjs` — `pickHotBuild`, `startHotBuild`,
  `stopHotBuild`, `getHotBuildStatus`, `onHotBuildChanged` (narrow,
  named; precedent `:36-56`, `:30`).
- `src/lib/desktop.ts` — `HotBuildStatus` type (basename, slug, short
  buildId, fileCount, totalBytes, watching — **never path, never URL**
  except a dedicated own-session `url` field returned only by
  `hot:start` to the local renderer) + method signatures.

P0 exit proof: `node --test electron/hotServer.check.cjs` green;
manual: start a session on a fixture dir via a scratch IPC harness or
CodePanel row stub, fetch with curl (200/token-404/traversal-404),
watch a rebuild → `hot:changed` fires once after settle.

### P1 — UX: tabs, publish, follow, cards (M–L)

- `src/lib/hotBuild.ts` (+ `hotBuild.test.ts`) — envelope build/parse,
  caps, follow-state pure helpers (announced vs local → §6 state),
  `crew.hotbuild.v1` follow-prefs load/save (mirror
  `livePreview.ts:140-187`).
- `src/lib/vdo.ts` — dispatch `crewHotBuild`/`crewHotViewing`
  (`:711-741` block; handlers beside `onLivePresence` `:647-654`).
- `src/lib/chatHistory.ts` — `ChatEntry.hotBuild?` + `isValidEntry`
  arm (small bounded strings; persists via existing path).
- `src/components/ChatPanel.tsx` — card render for `entry.hotBuild`
  (Open button → new `onOpenHotBuild(entry)` prop; state map prop).
- `src/components/CodePanel.tsx` — hotload row (pick/publish/stop/
  status; reuse repo-row styling `:190-291`), tabs row (builders from
  props; iframe `src` precedence: active tab session URL > existing
  `previewUrl` dev-server tab; iframe attrs unchanged
  `:433-439`), follow toggles, new-build pill, viewing dots.
- `src/components/AppShell.tsx` — hot state (`hotBuilds` map,
  own-session status, per-tab reload nonces), envelope handlers
  (append card + dedupe, §2.2), publish/unpublish senders (join +
  15s re-announce + buildId-change, rate-limited), `crewHotViewing`
  sender, `hot:changed` subscription → reload-if-following, Open
  handler (start local session or surface sync-needed).
- `src/index.css` — `.codepanel__hot*`, tab/pill/card classes beside
  existing `.codepanel__*` (`src/index.css:2643+`).
- Docs same-change: TECHNICAL §18 subsection (hotload model, storage
  key, caps), §3 table row if `crew.hotbuild.v1` lands.

Tests: parser/caps/dedupe unit tests; `chatHistory` card-validation
test; rig: A publishes fixture build (same bound repo, topic branch) →
B sees card → Open → tab shows build → A rebuilds → B (following)
reloads onto new buildId; B not-synced → `sync needed` chip, never
wrong content; forged-envelope CDP injection → card only, no session
starts without local dir. Effort ~2–3 focused days incl. rig.

### P2 — Stage overlay + polish (M, after P1 proves daily)

- Stage-overlay toggle in video channels (stage-wrap sibling in
  `AppShell.tsx:2402`; reuses P1 tabs/session state). CodeChannel-only
  until then.
- Range-request support in `hotServer.cjs` (media seeking), optional
  CSP allowlist toggle (owner decision §8.4), pop-out window for
  hotload (new window type — stage pop-out is VDO-only,
  `electron/stage.html`; defer unless asked).
- Build-tool affordances: `vite build --base=./` hint surfacing from
  404 detection; one-click publish on watcher-detect (per-device
  auto-publish toggle, §4).

### P3 — Single-file bundle transfer (sketch only; needs spike + owner call)

Only if replica-sync friction proves unacceptable: spike first —
measure real `sendData` size/reliability limits over VDO (unknown
today; chat images cap at 262144 chars by Crew's own choice, skill §2,
not a proven pipe limit). Design if viable: publisher sends one
`index.html` ≤256KB in the publish envelope; viewer **Open click** is
consent → main writes to `userData/hotrecv/<hash>/index.html` → serve
via P0 machinery. Spoofable sender (§5) makes this strictly worse than
replicas; sandbox+CSP contain execution but cannot verify provenance.
Do not build before the spike.

### Top risks (ranked)

1. **Replica friction kills the magic** — "hotloads live for the crew"
   is, in v1, "announces live; renders after your clone syncs." If the
   crew won't git-sync, cards dead-end. Mitigated by honest chips;
   fixed only by P3 (with its own risks). *This is the design's
   central tradeoff — see owner decision §8.1.*
2. **Hash determinism across clones** (CRLF, generated timestamps) →
   permanent `paused-mismatch`. Rig-test early in P0 with two real
   clones; fall back to manifest buildId if needed.
3. **Torn reloads mid-rebuild** — transient broken iframe; stability
   gate (§3.1) reduces but cannot eliminate (rsync/git aren't atomic
   across a tree).
4. **Absolute-asset builds 404** (`/assets/…`) — convention +
   hint; agent prompt template must state `--base=./`.
5. **Watcher cost/quirks** on big trees (Linux recursive watch) —
   caps + poll fallback; sessions closed on crew switch.
6. **Concurrent-edit collisions** on `main.cjs`/`preload.cjs`/
   `AppShell.tsx` — sequencing note above; new-files-first ordering.

## 8. Open owner decisions (5, crisp)

1. **Propagation:** accept git-replica-only v1 ("Sync your clone to
   follow"), or prioritize the P3 single-file transfer spike before
   P1? (Recommendation: replica v1; spike P3 in parallel later.)
2. **Placement:** CodePanel (code channels) primary as designed, or is
   video-channel Stage overlay a P1 requirement? (Recommendation:
   CodePanel P1, overlay P2.)
3. **Agent writes:** local coding-agent-writes-files (Crew inert,
   recommended) vs Crew auto-saving shared-agent text output as builds
   (new write surface; recommend against for v1)?
4. **CSP/network:** strict `connect-src 'self'` v1 (self-contained
   builds only, CDN breaks) vs a per-device CDN-allowlist toggle in
   P1?
5. **Caps + follow default:** 500 files / 100MB / 25MB-single / 4
   sessions (§5) and follow-defaults-OFF with Open-click enabling
   (§2.3) — accept, or tune before P0?

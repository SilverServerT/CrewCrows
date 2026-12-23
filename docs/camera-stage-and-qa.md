# Camera stage: working code + QA pipeline

Status: **working implementation** (merged PR #1 by steveseguin, preserved in
history; release v1.21.1). This is the reference for how the embedded video
Stack renders cameras over the four crow rows and how the QA pipeline proves
it still works.

## What the camera code does now

### Scope

- **Embedded video Stack** (`layoutPreset === "stack" && channel.mode ===
  "video"`) uses VDO.Ninja's iframe API in the **single group iframe** — no
  parent row overlay, no extra viewing iframes, no VDO.Ninja server changes.
- **Other layouts/channels keep their previous paths:** `tiles` stays the
  separate-view iframe preset; `grid` (2×2), `row` (single row), voice/idle/
  code rooms, and standalone browser links keep the `base64css` CSS-grid path.

### URL and in-iframe background

`buildVdoUrl` (`src/lib/vdo.ts`) for `cameraStack` adds:

- `rows=4`
- `style=1` (VDO hides cam-off / audio-only feeds instead of painting
  placeholder/black tiles)
- `cover`, `margin=5`, `rounded=14`
- a small `CAMERA_STACK_CSS` theme in `base64css` — **no embedded images and
  no grid-layout rules**, so the URL stays under 4096 chars (`vdo.test.ts`
  guards this)

The full four-row artwork (`src/assets/brand/cam-slots.webp`) is imported
with Vite `?inline` and sent into the cross-origin iframe on `joined-room`
(and on every iframe reload) via:

```js
bridge.send({
  style: `body#main{background:url("${camSlotsBackdrop}") center/100% 100% no-repeat!important}`,
  layout: stackLayoutRef.current,
});
```

That keeps the image out of the URL and works with the opaque Electron
iframe. Camera-off joins also avoid sending `changeVideoDevice` until the
camera is enabled, so saving a camera selection does not start a video track.

### Fixed camera rows by stream ID

`stackLayout(slots)` (`src/lib/viewTiles.ts`) maps each slot's **actual VDO
stream ID** (labels are not keys for the layout API) to:

```js
{ x: 2, y: 1.2 + index * 24.7, w: 96, h: 23.8, margin: 0, cover: true }
```

The four `cam-slots.webp` crow bands are spaced 505px apart on the 1020×2040
image, which these percentages align to. No `text`/`textBackground` props are
set, so VDO's custom number badges never appear. The display name comes from
VDO's native `.video-label`, styled by `CAMERA_STACK_CSS` into a soft dark
pill with a colored dot (green/blue/purple/orange by row), Fredoka/system
font, rounded corners and soft shadow.

The layout is sent with `bridge.send({ layout })` whenever the slot set
changes (and re-sent on join/reload). A muted camera keeps its layout row;
`&style=1` hides its feed, so its crow shows through underneath while every
other camera stays exactly where it was.

### Slot tracking and camera state

- Stack reuses the Tiles slot registry (`reconcileTileSlots` in
  `src/lib/viewTiles.ts`) with its **6-second absent grace period** for
  guest-reload stream-ID rotation.
- `VdoPeerTracker` (`src/lib/vdo.ts`) now records camera events:
  - `push-video-track` → local self stream ID (`onCameraStream` →
    `cameraStreamId`)
  - `new-video-track-added`, `remote-video-mute-state` → per-peer
    `videoTrack` / `videoMuted`
  - `view-connection` / `push-connection` / `connection-info` →
    `{ UUID, streamID, label, videoOn }`
- `videoOn` in Stack therefore comes from the actual stage tracks (not the
  director's `videoVisible` approximation); self uses `camEnabled`.
- Audio-only/mic-only peers get no camera slot; max 4 slots; the self seat
  never moves; a later rejoin appends at the end.

### Files

| File | Role |
| --- | --- |
| `src/lib/vdo.ts` | `cameraStack` URL params, `CAMERA_STACK_CSS`, `VdoPeerTracker` camera events, `VdoBridge` type |
| `src/components/AppShell.tsx` | `cameraStack` flag, slot effect, `stackLayout` bridge send, join/reload `style`+`layout`, camera-off device guard |
| `src/lib/viewTiles.ts` | `stackLayout` percentage map, shared `reconcileTileSlots` registry/grace |
| `src/components/Stage.tsx` | single iframe; parent backdrops only for non-Stack/empty paths; Stack artwork lives in-frame |
| `src/lib/vdo.test.ts`, `src/lib/viewTiles.test.ts` | unit checks for URL/CSS, tracker events, layout geometry, muted-row stability |

## QA pipeline (how it is verified)

### 1. Unit tests — `npm test` (741 tests, 62 files)

Camera-specific coverage:

- `src/lib/vdo.test.ts`:
  - `cameraStack` URL has `rows=4`, `style=1`, `cover`, `videodevice=0` when
    cam off, URL length < 4096, and `base64css` has no `data:image`,
    `grid-template`, or `#videosource` hacks;
  - non-Stack layouts do not get `rows`;
  - `VdoPeerTracker` tracks `push-video-track`, `new-video-track-added`,
    `remote-video-mute-state`, and view/push connection teardown into
    `videoOn`.
- `src/lib/viewTiles.test.ts`:
  - `stackLayout([]) === false`;
  - 1–4 slots map to x 2 / w 96 / h 23.8 / cover and y values
    `1.2, 25.9, 50.6, 75.3`; no `text` property (no number badges);
  - muting a camera keeps the same layout; rotated stream IDs keep seat order;
  - existing slot lifecycle (grace period, self seat, audio-only excluded)
    remains covered.

### 2. Electron helper checks — `npm run test:electron` (145 checks)

Node-side `node:test` checks for main-process helpers (git runner, build
room, project setup/clone, hotload server, MCP stdio, whisper intake, cloud
whisper config, chat image store, skill library). Camera UI logic is
renderer-side, so the directed coverage lives in units + UI/sync QA.

### 3. Isolated single-instance UI QA — `CI=true node scripts/ui-qa.mjs`
(40 scenarios, strict visual baselines)

- Private Xvfb display, throwaway `HOME`, random CDP port — never the live
  profile. App-origin console errors fail the run.
- `stage.mjs`: backdrop geometry / single-row / tiles / 4-crow invariants,
  stage sizing across viewports, code-room panel.
- `chat.mjs` also covers locked stage width (380px) + flexible 300px-min chat.
- `visual.mjs` checks settings/chat/code-panel baselines.
- Overall latest run: **44/44 passed** (also gates the Linux release job in
  `.github/workflows/release.yml`; Windows release jobs skip Xvfb-only QA).

### 4. Two-instance live VDO sync QA — `node scripts/ui-qa/sync.mjs`
(not part of default CI; needs internet + VDO.Ninja signaling)

Starts two isolated Electron peers with separate throwaway HOMEs and
Chromium fake-media flags, joins real VDO.Ninja signaling, and captures the
stage element via CDP for pixel analysis:

- `sync-invite-join-rooms`, `sync-presence-chat`, `sync-chat-catchup`,
  `sync-agent-rename`, `sync-two-camera-layout` → **5/5 passed**
- with `--peer-tiles`: adds `sync-peer-tiles` and
  `sync-single-camera-layout` → **7/7 passed**

Camera assertions:

- `sync-two-camera-layout`:
  - empty `.stage` capture saved before enabling cameras;
  - `waitForGreenStageRows(..., expectedRows=2, totalRows=4)` uses
    `cameraGreenRowAnalysis` to require two quarter-height green camera rows
    with a low-green gap at the row boundary;
  - `diffPixelBounds(empty, stack)` checks `rowChangePct.slice(2)` (rows 3
    and 4) stays under 8% — proving the lower crows remain visible while two
    cameras occupy rows 1–2;
  - then switches to Tiles preset and verifies two half-height tiles and the
    0/1/2/3/4 tile CSS fixture.
- `sync-single-camera-layout` (with `--peer-tiles`): one remote fake camera
  stays in row 1 — green coverage is 10–35% of stage height and
  `rowChangePct.slice(1)` < 8% for rows 2–4 above the empty backdrop.
- Both peers assert zero uncaught page exceptions; screenshots/artifacts land
  in `qa-out/sync-*.png`.

### Verification status (v1.21.1)

- 741 unit tests / 62 files passed
- 145 Electron checks passed
- 27 worker checks passed
- `npm run lint`: 4 known baseline warnings (no new ones)
- `npm run build`: green (larger chunk warning only from inlined artwork)
- UI QA: **44/44** strict scenarios
- Sync QA: **5/5** default, **7/7** with `--peer-tiles`
- PR #1 was reviewed on its branch with the same suite before merge
  (`7aa5f30`), then released as v1.21.0 and refined in v1.21.1 (name pills,
  no number badges).

## Known limits / not automated

- Real physical webcams and the packaged desktop **pop-out** stage are not
  covered by the automated sync suite (the PR author noted pop-out untested
  in a packaged build; inline/Electron renderer flow is covered).
- Live 3-camera and 4-camera end-to-end runs are not in default sync QA
  (would need 3–4 heavy Electron peers); layout geometry for 1–4 is
  unit-tested and the PR author verified 0–4 simulated cameras locally.
- Sync QA depends on external VDO.Ninja signaling/network, so it stays
  on-demand rather than a blocking CI gate.

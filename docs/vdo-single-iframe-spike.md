# Spike: VDO.Ninja single-iframe backdrop + stream-ID layout (tested 2026-12-23)

Tested the VDO.Ninja dev's suggestions in an isolated Electron rig (Xvfb,
throwaway HOME, Chromium fake camera, two VDO guests in the same room/group,
local HTTP test assets). Temp harnesses lived in `/tmp/opencode` only.

## Results (all positive, with one key detail)

### 1. `&background=<encoded URL>` works inside VDO

- Served a solid `#ff00ff` SVG from a local HTTP server and passed it as
  `&background=http%3A%2F%2F127.0.0.1…%2Fbg.svg`.
- Screenshot of the iframe showed solid magenta across the full page.
- A `data:` URL background did **not** apply in the first run (dark fallback);
  it was not re-tested with `style=1`, but a normal URL is the documented
  path (`https://docs.vdo.ninja/advanced-settings/design-parameters/and-background`).
- Caveat for the app: the URL must be reachable by the `vdo.ninja` iframe
  (the existing public `cam-slots.webp` GitHub-raw URL or a local
  main-process asset route; local HTTP from `127.0.0.1` worked inside
  Electron).

### 2. `&style=1` hides cam-off/audio-only feeds

- With `videodevice=0`/`audiodevice=0` + fake camera + `background=…`:
  - **without** `style=1`, VDO's disabled self-preview painted the fake
    camera pattern over the background;
  - **with** `style=1`, the self preview was gone and the magenta background
    showed cleanly.
- Confirms it can replace the `#container,#videosource{display:none}` hack
  for cam-off self preview and hides audio-only/cam-off peers instead of
  showing empty/placeholder tiles.

### 3. CSS via iframe API `postMessage({ style })` works

- Sent from the parent page after load:
  `iframe.contentWindow.postMessage({ style: "html,body,#main,.main,#videos,#gridlayout{background:#ff00ff!important}" }, "https://vdo.ninja")`
- Screenshot went solid magenta (same as `#ff00ff`), confirming the style
  sheet was injected into the cross-origin iframe.
- `&css=<local HTTP URL>` also applied the same stylesheet (magenta).
- This removes the `base64css` URL-length budget for the Electron app; the
  theme/layout CSS can be sent via `postMessage` instead. Standalone browser
  links would still need a URL CSS channel (`base64css` or hosted CSS file).

### 4. `layout` command works — keys must be **stream IDs**, not labels

Two fake-camera guests (labels `SpikeMain`, `SpikePeer`) in the same group.
VDO peer/info events exposed the actual stream IDs (`Rz5WRy9`, `qWcrVCT`).

- Sending `layout` keyed by display labels:
  `{ layout: { SpikeMain: {…}, SpikePeer: {…} } }` → VDO emitted
  `layout-updated` with the object, but all tiles disappeared (background
  only).
- Sending `layout` as an array with `slot: 0/1` also hid the tiles in this
  test (no stream mapping match).
- Sending `layout` keyed by the real stream IDs:
  ```js
  iframe.contentWindow.postMessage({
    layout: {
      Rz5WRy9: { x: 0, y: 0, w: 100, h: 25, cover: true },
      qWcrVCT: { x: 0, y: 25, w: 100, h: 25, cover: true },
    },
  }, "https://vdo.ninja");
  ```
  → first tile rendered in the top 25%, second tile in the next 25%, bottom
  50% showed the magenta background. Screenshot:
  `docs/images/vdo-single-iframe-spike.png`.

`getGuestList` returned `{}` in this `cleanoutput` test, so do not rely on it;
our existing `VdoPeerTracker` already receives peer events with
`{ UUID, streamID, label }` (`view-connection`, `push-connection`,
`connection-info`) and the hidden director `getDetails` gives per-stream
group + `videoVisible`. That is enough to map stream IDs to slots and keep
each camera fixed when another turns off (`style=1` hides the off feed and
the background crow shows through at that slot).

## What this enables in CrewCrows

1. Use one VDO iframe: `background=<backdrop URL>` + `style=1`, theme CSS
   injected via `postMessage({ style })` — no `base64css` budget, no parent
   row overlay, no per-slot base64 embeds.
2. Drive positions with `postMessage({ layout })` keyed by stream ID; map
   peer `streamID`/`label` from `VdoPeerTracker` + director group/video data.
   Keep slot assignment stable so a cam-off row reveals the crow backdrop
   while other cameras stay in place.
3. Could also cover `stack`/`grid`/`row` presets with one iframe; whether to
   keep the separate-view `tiles` preset or fold it into layout is a
   follow-up decision (layout API may cover it too).
4. For standalone links (no parent `postMessage`), keep `base64css` or a
   hosted CSS URL; in-app uses the iframe API.

## Implemented in PR #1

VDO.Ninja dev Steve Seguin turned this spike into PR #1 (`35a020a`, merged
`7aa5f30`, 2026-12-23), merged to preserve the contribution history. As
built, embedded video Stack (`layoutPreset === "stack" && channel.mode ===
"video"`):

- sends `&rows=4&style=1&cover&margin=5&rounded=14` + a compact
  `CAMERA_STACK_CSS` (no embedded images/grid rules in `base64css`);
- sends the bundled `cam-slots.webp` (`?inline` data URL) as a
  `postMessage({ style: 'body#main{background:url("…") center/100% 100% no-repeat!important}' })`
  on join/reload — so the app keeps `data:` artwork out of the URL and
  doesn't need a hosted background file (the `&background=URL` option from
  the spike remains an alternative);
- positions cameras by real VDO stream ID via `postMessage({ layout })`
  (`stackLayout` in `src/lib/viewTiles.ts`, x 2 / w 96 / h 23.8,
  y 1.2 + index*24.7, matching the four 505px bands in the 1020×2040
  artwork); names render via VDO's native `.video-label`, styled as dark
  pills with colored dots (no custom number badges);
- reuses the Tiles slot registry + 6s guest-reload grace period and adds
  `VdoPeerTracker` camera track/mute events (`push-video-track`,
  `new-video-track-added`, `remote-video-mute-state`) so turning a camera off
  leaves its row showing the crow underlay while other cameras stay put.

See also the consolidated working write-up + QA pipeline: [`camera-stage-and-qa.md`](camera-stage-and-qa.md).

Verified locally on the PR branch before merge: 737/737 unit tests, 144
Electron checks, lint 4 baseline warnings, build green, UI QA 40/40, sync
5/5, `--peer-tiles` 7/7.

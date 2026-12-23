# Separate view-link tiles — design (spike-gated)

Status: **implemented as the opt-in `tiles` preset** (default stays `stack`), following the spike verdict (`/tmp/opencode/viewlinks-spike/REPORT.md`: FEASIBLE-WITH-CAVEATS — room+`viewonly` tile URL, `&volume=0&videoonly` mute, `&scale=60`). Owner slot semantics as built: cam-off keeps the slot (crow band), leave vacates after a 6s grace (guest-reload streamID rotation), rejoin appends; max 4 video slots. See TECHNICAL §8 for the as-built summary.
Goal: stable tile slots in the stage — a peer exiting leaves a crow in
their slot instead of reflowing everyone — by replacing the single
VDO mixer guest's rendering with one `&view=<streamID>` iframe per
remote video peer, laid out by *our* CSS grid over the premade crow
backdrop.

## Why

Today one group guest (`&cleanoutput` mixer) renders all tiles inside
VDO's page. Crew styles it via base64css grids, but tile lifecycle is
VDO's: exit = tile removed + reflow; take-the-stage-height row sizing
fights the mixer. With per-peer view iframes in the parent page, Crew
owns tile lifecycle: layout preset = parent CSS grid, empty slot =
backdrop crow band (premade 1020×2040 image, bands at quarter
positions), cam-off = unmount tile (crow band), exit = unmount tile
(crow band), rejoin = remount at the same slot index.

## Architecture

```
Stage (parent page)
├─ backdrop <img> (premade 4-band crows, always behind, object-fit contain)
├─ tiles grid (parent CSS, stable slot order)
│   ├─ self tile: view iframe of own streamID (or none — see below)
│   ├─ peer tile(s): view iframe per remote video streamID, muted
│   └─ empty slots: backdrop bands show through
├─ hidden group guest iframe (existing bridge guest, visually hidden):
│   chat send/receive, presence, publish (mic/cam),
│   MASTER audio path (all remote audio + own publish)
└─ director guest (unchanged, PresenceObserver)
```

- **Stream discovery:** `VdoPeerTracker` peer events already carry
  `streamID` per peer (`view-connection-info`); director `getDetails`
  lists streams by label/group. Slot order = first-seen order of
  video-capable peers (stable list in AppShell state, max 4 video
  slots in v1; audio-only peers get no tile, as today).
- **Tile lifecycle:** peer appears with video → mount view iframe
  (`https://vdo.ninja/?view=<id>&password=…&cleanoutput=&showlabels=…`,
  params from spike). Cam off → unmount (crow band). Exit → unmount
  (crow band). Rejoin → remount same slot.
- **Self tile:** view own streamID loopback (VDO allows viewing own
  published stream) so self preview follows the same path; fallback
  keep guest self-preview visible only for self tile if loopback view
  proves flaky.
- **Audio:** group guest stays the single audio path. View tiles MUST
  be silent: spike decides mechanism (URL param vs `{volume:0}`
  postMessage vs listener mute). If per-tile mute works, per-tile
  volume becomes a free feature later; v1 is muted-always.
- **Resolution/bandwidth:** publisher capture unchanged (tier setting
  360p/720p/1080p, default 720p). View links may force receive
  resolution (spike TBD: `width/height/maxwidth/scale` on view URL);
  even without it, decode count is identical to mixer (each remote
  stream decoded once), extra cost is per-iframe page/signaling
  overhead only. 4 people ≈ 3 inbound ≤1000 kbps-capped streams,
  same as today.
- **Screenshare:** a screenshare publish is just another streamID —
  its tile is a view iframe like any other. Native/OBS screen guests
  are dedicated hidden second guests in the sibling group
  `<channel>:screen` (`screenGroupFor`), so the main webcam mixer
  never renders them; direct feed URLs (`buildScreenFeedUrl`) drive
  the compact chat preview (`scale: 60`) and the full-res pop-out screen
  window (no `scale`).
- **Pop-out:** the stage pop-out keeps the mixer guest window
  (existing stage.html); tiles grid stays inline-only. Screen shares
  have their own pop-out feed window (`screen-window:open`). Later
  the stage pop-out could host the same tile grid (parent page
  already owns it).

## Layout integration

- New preset id `tiles` alongside `stack|grid|row` (Settings →
  Appearance). Default remains `stack` until rig-proved/stable.
- In `tiles` preset the guest iframe is visually hidden
  (1px/offscreen transport pattern) and `.stage__tiles` grid renders
  in the stage slot instead; CodePanel mode unchanged (tiles grid
  replaces CodePanel preview area? No — CodePanel is code channels;
  tiles apply to video/voice stage only).
- Backdrop alignment: premade bands are at exact quarters of the
  stage box (contain-fit); tile grid rows are quarters of the same
  box — crow bands sit behind tiles and show through empty slots.

## Risks / spike gates (from `/tmp/opencode/viewlinks-spike/`)

1. Audio mute path for view iframes (blocker if none works).
2. View-link resolution forcing (nice-to-have; absence = decode at
   publisher res, same as mixer).
3. View iframe load latency on join (measure; hide until
   `loadeddata`/first frame to avoid black flash — crow band covers
   the wait visually, which is the point).
4. CPU with 4 tiles + hidden mixer guest (guest still decodes all
   streams for audio/mixer even if hidden — its video elements are
   display:none via transport CSS but VDO still decodes? If the
   hidden guest's mixer decodes everything AND view tiles decode
   again, that's 2× decode. Mitigation: guest joins with
   `&videodevice=0` audio-only publishing? It must still *receive*
   for audio... VDO guest receiving video streams decodes them
   regardless of tile visibility. Options: (a) accept 2× decode at
   4 peers (measurable), (b) guest uses `&view=`-style audio-only
   join (`&audiodevice=0&videodevice=0` publish, receive audio only —
   does a no-publish guest still receive+decode remote video for its
   mixer? It shows tiles, so yes). Hardware decode (default when GPU
   available) makes (a) acceptable; spike measures CPU.

## Rollout

1. Spike verdict (audio mute + render + resolution + exit behavior).
2. Fork prototype behind `tiles` preset; rig proof: 4 fake-cam peers,
   exit→crow slot stability, cam-off→crow, rejoin→remount, audio
   single-path check.
3. Mirror to Crew (same port pattern as previous stages), rebuild,
   relaunch; default preset unchanged (`stack`) until owner compares.

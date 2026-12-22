# ViewLinksSpike REPORT — per-peer VDO.Ninja VIEW-link iframes as tiles

Date: 2026-12-22 · Drivers/logs: `/tmp/opencode/viewlinks-spike/`
(`drive.mjs`+`drive.log`+`result.json` run 1 baseline-fail, `drive2.mjs` top-level
diagnose (killed mid-run, `result2.json` partial), `drive3.mjs`+`drive3.log`+
`result3.json` = the run all verdicts below come from; host page
`/tmp/opencode/viewlinks-host/host.html`; screenshots `T1iframe_2tiles.png`,
`FINAL_mixer.png`, `T5_late.png`, `TOP-D-room-viewonly.png`, `pubA.png`).

## Verdict: FEASIBLE-WITH-CAVEATS

Per-peer VIEW iframes render side-by-side in a CSS grid, can be muted per tile,
can be resolution-capped per tile, and an empty slot stays put (blank) when its
publisher leaves. **But the mission-prescribed URL does not work as-is** for
publishers who joined a password room: a bare `?view=<id>` link never connects
(0 videos, top-level and in iframe). The working tile URL must also carry the
**room** and **`&viewonly`** (see template below). A separate group guest is
still needed for audio — which is exactly the current Crew stage guest, so the
redesign would be: N muted view-tile iframes (video/layout) + 1 hidden/group
mixer guest (audio), instead of the mixer guest doing both.

## Method / setup

- Own rigs only: publishers Electron **CDP 9411 (PubA) / 9414 (PubB)**, viewer
  Electron **CDP 9417**, host `python3 -m http.server 5539` serving
  `/tmp/opencode/viewlinks-host/host.html` (dark page, 2-tile CSS grid, iframes
  `allow="camera;microphone;fullscreen;autoplay"`). HOMEs
  `/tmp/opencode/viewlinks-{a,b,viewer}`. Flags: `--disable-gpu
  --use-fake-device-for-media-stream --use-fake-ui-for-media-stream` (no
  `--mute-audio`, so viewer audio state is observable). Repo Electron
  (`CrewAiCrows/node_modules/.bin/electron electron/main.cjs`), CDP
  `Page.navigate` top-level for publishers, OOPIF-target probing for tiles.
  9226/5173/5219/5519/9321/9331 never touched. No repo edits.
- Room note: mission room `viewlink-spike-42` replaced by alnum
  `viewlinkspike42` (spike4 proved hyphen rooms trigger VDO's
  "replaced by an underscore" modal for some modes; alnum removes that noise).
- Publishers: `?room&password=bisect-pass-123&group=general&label=PubA|PubB&autostart&webcam=&push=`
  → live @~2 s, self-preview `videosource` **1280×720** fake-cam (green pattern,
  `pubA.png`). Run-3 streamIDs: A=`W5s5nPc`, B=`6mxb92z` (run 1: `zUYkMwh`/`mTGDfzD`).
  StreamIDs read from publisher page `session.streamID`.
- VDO source grep (`/tmp/opencode/crewai-sharespike/vdo-src/{main,lib}.js`, captured
  earlier): `view|streamid|v|V|pull` → `session.view/view_set` (main.js:4152);
  `mute|muted|m` → own-mic mute only (main.js:2222); `volume|vol` → default
  playback volume 0–100 (main.js, `session.volume`, applied to each new video
  element in lib.js:1756/6514/6898); `videoonly` → `session.noaudio=[]`
  (main.js ~2997, and lib.js `muteOutcome` treats empty `noaudio[]` as muted);
  `speakermute|sm|ms` → `session.speakerMuted`; `scale` → receive scale %;
  else-branch `viewwidth|vw` / `viewheight|vh`; `width|height|quality` → own
  publish capture settings. No `maxwidth/maxheight/resolution` params exist.
  **Key startup path:** `viewonly|nopush|noseed|viewmode` sets
  `session.dataMode=true` → `joinDataMode()` (lib.js:27655) → `session.connect()`
  + `joinRoom()` if roomid, else `play()` → `watchStream(view_set[j])`
  (lib.js:5861). Without dataMode, `play()` only fires from publish flows.

## Test 1 — RENDER: YES, with room+viewonly (bare view link: NO)

Top-level diagnosis on the viewer window (drive2, `result2.json`):

| Candidate (top-level, viewer=PubA) | Renders? | Evidence |
|---|---|---|
| `?view=<id>&password` (canonical bare) | **NO** | 14 s polls: `videoCount=0, holders=0, seeding=false, dataMode=false`, no join UI error |
| `+&viewonly&cleanoutput&showlabels` (no room) | **NO** | `dataMode=true` parsed, still 0 videos for 14 s |
| `+&datamode&cleanoutput&showlabels` (no room) | **NO** | identical |
| **`?room=<ROOM>&view=<id>&password&viewonly&cleanoutput&showlabels`** | **YES @2 s** | `videosource_<uuid>` 550×309 live, `holders=1`, `TOP-D-room-viewonly.png` |

Why: publishers joined a passworded room, so their in-room identity is the
room-desalted streamID (lib.js joinRoom "STREAM ID DESALTED" path); a room-less
view guest doing `play()`→`watchStream(rawID)` finds nobody. With `roomid`
present, `joinDataMode` joins the room and `play(streamID)` matches desalted IDs.

Iframe tiles with the working form (drive3 T1, poll @2.5 s, confirmed live):
`?room=viewlinkspike42&view=<id>&password=bisect-pass-123&viewonly&cleanoutput&showlabels=`
→ **liveN=2**, each guest `videoCount=1, holders=1`, **398×224 (A) / 266×149 (B)**
(adaptive ramp; publisher capture is 1280×720), `T1iframe_2tiles.png` shows both
fake-cam patterns with `PubA`/`PubB` labels (`showlabels` works). Baseline audio:
video elements `muted=false, volume=1` (audio ON per tile at baseline).
No console/exception/Log errors on pubs, viewer, or guests (`result3.json`).

Run 1 (drive.mjs) also proved the bare form fails **in iframes** identically
(13 polls × 32 s, `videoCount=0`) — so this is not an embedding artifact.

## Test 2 — AUDIO MUTE PATH: YES (`&volume=0&videoonly` combined)

Lib grep candidates: `&volume=0`, `&videoonly`, `&noaudio`, `&speakermute`,
`&mute`, postMessage `{volume:0}`. Tested combined URL form on the working base
(T2, @2.5 s): both tiles live, and per tile —

- `session.volume=0`, `session.noaudio=[]` (videoonly parsed),
- remote `<video>` elements: **`muted=true, volume=0`, `paused=false`** (playing, silent),
- vs baseline `muted=false, volume=1`.

So `&videoonly` (muteOutcome path) + `&volume=0` (element volume) together give a
documented URL-only mute; no host-page JavaScript needed. Attribution between
the two params was not separated (combined form is the recommendation; code
shows each independently zeroes a layer — lib.js:1756 element volume, and the
`noaudio=[]→muteOutcome` branch). `&speakermute` was observed parsed in code
but not isolated in a tile reload; `{volume:0}/{mute:true}/{speakerMuted:true}`
postMessages were sent to already-muted tiles (no observable change, video
stayed `muted=true,vol=0`) — **postMessage mute is unproven in isolation, and
not needed** since the URL form works.

Audio-only alternative verified in FINAL (below): a third iframe running the
group guest (`room&group=general&webcam&push&videodevice=0&audiodevice=0&cleanoutput&groupmode…&scale=60`)
renders both pubs **unmuted** (`muted=false, volume=1`, 320×180 ×2) while both
view tiles are muted — i.e. the existing Crew stage guest can remain the sole
audio source. (Fake-device audio is a tone; "audible" is inferred from
element/session state, not listened to.)

## Test 3 — RESOLUTION REQUEST: `&scale=` and `&viewwidth/&viewheight=` work; `&width/height/quality=` do not

Publisher capture 1280×720; decoded `videoWidth×Height` in view tiles:

| Tile URL addition | Tile A | Tile B | Note |
|---|---|---|---|
| (baseline, no cap) | 398×224 @2.5 s | 266×149 @2.5 s | adaptive ramp; top-level TOP-D reached 550×309 @2 s |
| `&scale=30` | **192×108** | **192×108** | `session.scale=30` |
| `&viewwidth=320&viewheight=180` | **160×90** | **160×90** | `session.viewwidth/viewheight` parsed; result ≈ half the box |
| `&width=320&height=180&quality=0` | 398×224 | 266×149 | identical to baseline — publish-side params, no receive effect |
| `&scale=60` (FINAL) | 384×216 | 384×216 | =60% of 640×360ish source ramp |

No `&resolution=`, `&maxwidth=`, `&maxheight=` params exist in VDO source
(grep count 0). `&vb=` (bitrate) exists for view_set (main.js ~27789) but was
not needed given scale/viewwidth work directly. Note the baseline is adaptive:
sans cap the decoder ramps (T5 tile A climbed 384→768 wide over ~15 s), so caps
are the only way to pin tile cost.

## Test 4 — LATENCY / CPU sanity

- Latency: tiles live at first 2.5 s poll in every working variant (top-level
  TOP-D @2 s); group/mixer guest likewise ≤2.5 s (consistent with spike5).
- CPU: viewer Electron tree sampled during FINAL (2 muted view tiles @scale60 +
  1 group guest tile = 3 iframes / 4 remote streams): **ps %CPU summed = 56.4
  across 10 processes** (lifetime-average %CPU, not instantaneous; largest:
  main renderer 10.5). Qualitative vs one mixer guest (spike5-era observation):
  per-peer tiles multiply WebRTC connections (N view connections + 1 group
  connection vs 1), so viewer decode/CPU scales ~linearly with tiles; at
  `scale=30–60` caps the decoded frames are small (≤384×216), keeping it sane
  for a 2–6 tile grid, but this is strictly more connections than today.
  No errors/throttling observed at this size.

## Test 5 — STABLE SLOT: YES — empty dark slot, grid unchanged

Killed PubB's Electron process group during FINAL. Polls (drive3 T5):
t+3 s / t+6 s PubB tile still live (last frames); **by t+9.7 s the tile's
`<video>` and `.holder` are removed** (`videoCount=0, holders=0`, body text
back to just the VDO footer), and stay that way at t+12.7/15.7 s.
`T5_late.png`: TileB area is **blank dark-navy** (iframe still in grid, no
placeholder, no avatar, no error text) while TileA keeps streaming and
resolution-ramping, and the mixer guest drops to PubA only. So a departed
peer's slot reads as an empty dark tile — exactly the stable-slot behaviour
wanted (host CSS decides final look; VDO itself renders nothing).

## Recommended tile URL template (if viable — it is, with above caveats)

```
https://vdo.ninja/?room=<ROOM>&view=<streamID>&password=<PWD>&viewonly&cleanoutput&showlabels&volume=0&videoonly&scale=60
```

- `room` + `viewonly` are **mandatory** for room publishers (bare view = black tile).
- `volume=0&videoonly` = silent tile; keep the existing group guest as the only audio.
- `scale=60` (or `viewwidth/viewheight`) pins decode size; remove/raise for larger tiles.
- One iframe per peer requires knowing each peer's `streamID` in the host
  (Crew's presence/director plumbing already tracks peers; spike did not test
  streamID discovery inside Crew, only VDO-side rendering).

## Caveats / blockers

1. **StreamID knowledge:** tiles are keyed by streamID; join/leave churn means
   iframe `src` updates per peer (or a host that creates/removes tile iframes
   from the peer list). A tile for a not-yet-publishing peer shows the same
   blank slot as Test 5 — acceptable, but layout code must handle it.
2. **Connection multiplication:** N tiles + mixer = N+1 inbound WebRTC
   connections in the viewer (vs 1 today). CPU/bandwidth scale with tiles;
   scale caps mitigate decode cost but not connection count.
3. **Room+viewonly coupling:** tile guests join the room in data mode; if Crew
   ever moves publishers out of rooms, bare view links would need re-testing
   (room-less publishers were not tested here — canonical room-less view
   behaviour for non-room pubs remains unverified).
4. **Adaptive ramp:** uncapped tiles grow resolution/bitrate over time
   (observed 266→768 wide); always set `scale`/`viewwidth` per tile size.
5. postMessage volume control unproven in isolation (URL mute suffices).

## Teardown

- All own processes killed (pubs, viewer, host server); final check in
  `result3.json`: **9411/9414/9417/5539 free**. No repo edits.

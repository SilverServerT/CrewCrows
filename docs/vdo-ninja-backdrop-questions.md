# VDO.Ninja mixer: 4-crow background + camera tiles overlaid — where we're stuck

> **Resolved:** Steve's single-iframe solution landed as PR #1 (`35a020a`, merged `7aa5f30`, v1.21.0/1.21.1). See the working architecture + QA pipeline write-up in [`camera-stage-and-qa.md`](camera-stage-and-qa.md). The original questions below are kept for history.

Hi! We're building **CrewCrows**, a small Electron desktop app that embeds
VDO.Ninja as a cross-origin iframe for group video rooms. We're trying to get a
specific stage look and hit a few limits of the mixer/CSS path. Short context +
questions below — any pointer would help a lot.

## What we want

A 4-row "crows wearing headphones" artwork fills the room stage as the
background; live cameras sit **over** their row slots like tiles, and slots
without a live camera show the crow artwork underneath. Gaps/edges show the
backdrop.

<img src="images/vdo-target-overlay.png" alt="Target layout: 4 crow rows background with live camera tiles over rows 1-2 and crow placeholders visible in rows 3-4" width="360">

With 1–4 live cameras we currently adapt the row split (1 fills, 2–4 equal rows
— discussed below), but ideally the crow backdrop stays behind/around tiles
instead of disappearing when a camera connects.

## What currently happens

| 0 live cameras | 1 live camera (current, QA fake cam) | 2 live cameras (current, QA fake cam) |
| --- | --- | --- |
| <img src="images/vdo-backdrop-0-cameras.png" alt="4-crow stack backdrop with no cameras" width="240"> | <img src="images/vdo-current-1-camera.png" alt="Single camera fills the whole stage, backdrop hidden" width="240"> | <img src="images/vdo-current-2-cameras.png" alt="Two cameras stacked in equal rows over dark gaps" width="240"> |

**Important caveat:** the green screenshots are QA fake-camera captures of our
current layout workaround, not VDO rendering the background under tiles. A
single live camera now stays in row 1 over parent-rendered crow rows 2–4
(fixed 4-row VDO grid + parent row overlay); 2+ live cameras switch to
adaptive equal rows that fill the stage and hide the backdrop. The overlay
mockup above is still the target for tiles sitting over the backdrop in
general.

We also built a separate-view `tiles` layout (one muted `&view=<streamID>`
iframe per peer in a parent-owned grid over the backdrop) as a workaround:

<img src="images/vdo-current-tiles-2-cameras.png" alt="Tiles preset: parent grid with two view-only peer iframes" width="300">

## How we embed VDO.Ninja

Main stage guest URL (`https://vdo.ninja/`):
`room`, `password`, `label`, `group=<channel>`, `groupmode`, `cleanoutput`,
`autostart`, `hidechat`, `showlabels`, `getloudness`, `webcam`/`push` (for
camera channels), `audiodevice=0` / `videodevice=0` for media-off joins, and
**`base64css=<base64(buildVdoThemeCss(...))>`** with our theme/grid overrides.

We can't touch the iframe from the parent: Electron preload / `insertCSS` /
protocol rewrite / CDP auto-attach don't reach the cross-origin OOPIF; only
`&base64css=` has worked. (We also tried `&transparent`; it painted white in
our Electron OOPIF, so we reverted to an opaque guest + parent backdrop.)

## What we've tried / why it's hard

1. **Parent backdrop only works with zero live video.** We draw the full
   4-crow image as an `<img>` over/behind the stage iframe from the parent
   page, but once VDO renders a live video tile it covers the backdrop. We
   hide the parent backdrop when any live video track exists (because it
   otherwise shows around a single full-stage tile, which looks wrong).
2. **`&base64css=` size budget is tight (~8 KB URL).** Embedding the full
   1020×2040 crow image as a data URL blows past nginx's URI limit (we hit
   live `414 Request-URI Too Large`). We currently embed four 96px per-slot
   WebPs (~2.3 KB total base64) as `.holder` background layers with
   `nth-child(4n+2/3/4)` rules — a `#gridlayout` CSS-grid override then drives
   1–4 adaptive rows. Full image at good quality won't fit.
3. **Keeping 4 fixed rows underneath broke as soon as 1 camera joined.** Our
   first attempt kept `#gridlayout` as `repeat(4, 1fr)` with four crow rows
   behind it. With zero live tiles that looked right (the parent backdrop /
   empty grid showed all 4 crows), but as soon as a single
   `.container_holder_video`/`.holder` appeared, VDO's dynamic holder +
   aspect-ratio/absolute positioning conflicted with the fixed 4-row grid: the
   one live tile stretched/overflowed or collapsed the rows ("borked") and the
   remaining slots no longer lined up with the backdrop. We now work around
   this by keeping the fixed 4 rows for 0–1 live holders (single camera in
   row 1, parent overlay drawing crow rows 2–4 with an opaque backing so the
   VDO video can't bleed through), and switching 2+ holders to adaptive rows
   via `:has(>.container_holder_video ~ .container_holder_video)` (which
   hides the backdrop because tiles fill the stage). That works for 1 camera
   and avoids broken layout, but tiles are still opaque and 2+ cameras cover
   the crows — hence this write-up.
4. **Tiles are opaque and slot mapping is brittle.** `.holder` / `.container_holder_video`
   / `#gridlayout` are styled by us with CSS grid + `:has(>.container_holder_video)`
   for adaptive rows; `.holder` gets a `background-image` crow so a cam-off
   tile shows it under the video. But:
   - a publisher with mic+cam both off (or audio-only) gets **no tile at all**
     in `cleanoutput`, so a fixed 4-slot board with crow placeholders can't be
     kept in the mixer;
   - the DOM children/order of `.container_holder_video` changes as
     peers join/leave/reconnect, so `nth-child` slot numbering can shift;
   - the self-preview `<video id="videosource">` still paints black over the
     holder even with a disabled track when cam is off; we currently hide
     `#container,#videosource{display:none!important}` to expose the holder
     crow, but that also hides the tile's own label/box in some states.
5. **Separate view tiles work but are a workaround.** One parent-owned iframe
   per peer (`&view=...&volume=0&videoonly&scale=60`) over the backdrop gives
   us clean overlay/grid control, but doubles connections, needs a separate
   transport guest for audio/chat, and loses mixer behavior (e.g. screen-share
   layout, labels).

## Short questions for you

1. Is there a supported way to put a **background image behind mixer tiles**
   or make the mixer/tile backgrounds transparent (e.g. a param, CSS variable,
   or remote URL CSS/image that doesn't count against the `base64css` URL
   budget)? Does `base64css` allow `url(https://...)` assets?
2. Can `cleanoutput` / mixer **keep a placeholder tile** (with label) for
   camera-off / audio-only participants, or expose a stable slot index/data
   attribute/event we can target for slot backgrounds and parent overlays?
3. What's the recommended way to handle **cam-off self-preview** when
   `videodevice=0`? Is hiding `#container,#videosource` the right approach or
   is there an official class/param to prevent the black preview from painting
   over `.holder`?
4. Is overriding `#gridlayout` with CSS grid + `.container_holder_video` /
   `.holder` overrides (and `:has(>.container_holder_video)`) a safe/stable
   approach, or is there a supported layout/theme hook for 1–4 equal rows or
   fixed 4-row slots?
5. Would you consider/support a small feature for this: **per-slot background
   image / transparent tile background / placeholder holders for cam-off and
   audio-only peers**? Even a documented DOM contract for `.holder` ordering
   would let us align a parent overlay reliably.

Happy to share the generated URL/CSS or a small repro if useful. Thanks!

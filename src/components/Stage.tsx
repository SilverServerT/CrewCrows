import { forwardRef, useEffect, useRef, useState } from "react";
import type { Channel } from "../config";
import camOffBanner from "../assets/brand/cam-off-banner.webp";
import camSlotsBackdrop from "../assets/brand/cam-slots.webp?inline";
import welcomeCard from "../assets/brand/welcome-card.webp";
import {
  buildTileUrl,
  tileShouldMount,
  type TileSlot,
} from "../lib/viewTiles";
import { isScreenShareLabel } from "../lib/vdo";
import { peerVolumeKey } from "../lib/peerVolumes";
import { CrowBadge } from "./CrowBadge";

const CROWS_BG_REMOTE =
  "https://raw.githubusercontent.com/SilverServerT/CrewCrows/assets/src/assets/brand/cam-slots.webp";

type Props = {
  channel: Channel | null;
  iframeSrc: string | null;
  popped?: boolean;
  /**
   * Bump to force a fresh iframe element (full page reload) for the same
   * channel/src — recovery when the inline guest was hung up but a pop-out
   * failed to open, so the dead page is replaced instead of leaving a
   * stranded session. The element is also remounted per channel id.
   */
  frameKey?: string | number;
  /** No cameras connected: show the 4callers stack as the stage background. */
  showSlotsBg?: boolean;
  /** Parent overlay for layouts without the in-frame Stack backdrop. */
  singleRowBackdrop?: boolean;
  /**
   * `tiles` layout preset: the group guest becomes a hidden offscreen
   * transport (sole audio/chat/publish path) and per-peer muted view
   * iframes render in the parent-owned slot grid over the crow
   * backdrop, which is always behind in this mode. Pop-out is
   * unaffected (the mixer guest window stays the pop-out surface).
   */
  tilesMode?: boolean;
  tileSlots?: TileSlot[];
  tileRoom?: string;
  tilePassword?: string;
  /** Lowercased display names muted for this device (show an icon). */
  mutedPeerLabels?: string[];
  onOpenPeerVolume?: (name: string, x: number, y: number) => void;
};

/**
 * One muted view-link tile iframe. Hidden until the VDO page has
 * loaded plus a short settle delay, so the crow band behind the slot
 * covers the join wait instead of flashing black.
 */
function TileViewFrame({
  src,
  title,
  streamID,
}: {
  src: string;
  title: string;
  streamID: string;
}) {
  const [ready, setReady] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    // Fallback reveal if the load event is somehow missed (hash
    // navigation within the same frame); onLoad normally wins. The
    // parent keys this frame by streamID, so a new stream remounts
    // with ready=false without needing a reset here.
    const fallback = window.setTimeout(() => setReady(true), 3000);
    return () => {
      window.clearTimeout(fallback);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, [src]);

  return (
    <iframe
      className={`stage__tile-frame${ready ? " stage__tile-frame--ready" : ""}`}
      title={title}
      src={src}
      data-stream-id={streamID}
      allow="autoplay;fullscreen"
      allowFullScreen
      onLoad={() => {
        if (timerRef.current !== null) window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => setReady(true), 600);
      }}
    />
  );
}

export const Stage = forwardRef<HTMLIFrameElement, Props>(function Stage(
  {
    channel,
    iframeSrc,
    popped = false,
    showSlotsBg = false,
    singleRowBackdrop = false,
    frameKey,
    tilesMode = false,
    tileSlots = [],
    tileRoom,
    tilePassword,
    mutedPeerLabels,
    onOpenPeerVolume,
  },
  ref,
) {
  // Paint the bundled backdrop instantly (no blank flash while the
  // guest/cam is still loading), then swap to the GitHub copy once it
  // arrives — identical image, invisible swap. Offline keeps bundled.
  const [bgSrc, setBgSrc] = useState(camSlotsBackdrop);
  useEffect(() => {
    const img = new Image();
    img.onload = () => setBgSrc(CROWS_BG_REMOTE);
    img.src = CROWS_BG_REMOTE;
  }, []);
  const tilesActive = tilesMode && !popped;
  const firstScreenIndex = tilesActive
    ? tileSlots.findIndex((slot) => isScreenShareLabel(slot.label))
    : -1;
  const hasScreenTile = firstScreenIndex >= 0;
  const mutedNameSet = new Set(
    (mutedPeerLabels ?? []).map((name) => peerVolumeKey(name)),
  );
  // Stack draws the artwork inside the mixer as soon as a camera is live.
  const liveVideoCount = tileSlots.filter(
    (slot) => slot.videoOn && slot.present,
  ).length;
  const showFullBackdrop = showSlotsBg && !popped && liveVideoCount === 0;
  const showRowBackdrop =
    singleRowBackdrop && !popped && liveVideoCount === 1;
  return (
    <section className={`stage${tilesActive ? " stage--tiles" : ""}`}>
      {!channel || !iframeSrc ? (
        <div className="stage__idle">
          {popped && channel ? (
            <>
              <h2>Stage popped out</h2>
              <p>
                Video and audio are in the floating window. Use “Dock stage”
                below to bring it back.
              </p>
            </>
          ) : (
            <>
              <img
                className="stage__banner-bg"
                src={camOffBanner}
                alt=""
                aria-hidden
              />
              <img
                className="stage__welcome-img"
                src={welcomeCard}
                alt=""
                width={352}
                height={134}
              />
              <h2>Welcome in</h2>
              <p>
                Choose a channel from the sidebar to join with voice or
                camera.
              </p>
            </>
          )}
        </div>
      ) : tilesActive ? (
        <>
          {/* Crow backdrop always behind the tiles grid in this mode:
              empty/cam-off slots reveal their band through the grid. */}
          <img
            className="stage__slots-bg"
            src={bgSrc}
            onError={() => setBgSrc(camSlotsBackdrop)}
            alt=""
            aria-hidden
          />
          {/* Hidden offscreen transport guest (2px pattern, same as
              the presence/code transports): chat, presence, publish
              and the single audio path. Never visible. */}
          <iframe
            key={`${channel.id}:${frameKey ?? ""}`}
            ref={ref}
            className="stage__frame stage__frame--transport"
            title={`VDO.Ninja · ${channel.name}`}
            src={iframeSrc}
            allow="camera;microphone;fullscreen;display-capture;autoplay"
            allowFullScreen
          />
          <div
            className={`stage__tiles${hasScreenTile ? " stage__tiles--has-screen" : ""}`}
            data-tile-count={tileSlots.length > 0 ? String(tileSlots.length) : undefined}
            aria-label="Camera tiles"
          >
            {tileSlots.map((slot, i) => {
              const label = slot.label || slot.streamID;
              const mutedForMe =
                !slot.isSelf && mutedNameSet.has(peerVolumeKey(label));
              return (
              <div
                key={slot.streamID}
                className={`stage__tile${i === firstScreenIndex ? " stage__tile--screen" : ""}`}
                data-stream-id={slot.streamID}
                data-tile-index={i}
                data-tile-self={slot.isSelf ? "yes" : undefined}
                data-tile-video={slot.videoOn ? "on" : "off"}
                data-tile-present={slot.present ? "yes" : "no"}
                data-peer-muted={mutedForMe ? "yes" : undefined}
                onContextMenu={
                  !slot.isSelf && onOpenPeerVolume
                    ? (e) => {
                        e.preventDefault();
                        onOpenPeerVolume(label, e.clientX, e.clientY);
                      }
                    : undefined
                }
              >
                {!slot.isSelf && onOpenPeerVolume ? (
                  <div
                    className="stage__tile-hit"
                    aria-hidden="true"
                    onContextMenu={(e) => {
                      e.preventDefault();
                      onOpenPeerVolume(label, e.clientX, e.clientY);
                    }}
                  />
                ) : null}
                {mutedForMe ? (
                  <span
                    className="stage__tile-muted"
                    title="Muted for you"
                    aria-label="Muted for you"
                  >
                    <CrowBadge kind="silent" size={16} />
                  </span>
                ) : null}
                {tileShouldMount(slot) ? (
                  <TileViewFrame
                    key={slot.streamID}
                    src={buildTileUrl({
                      room: tileRoom,
                      password: tilePassword,
                      streamID: slot.streamID,
                      label: slot.label,
                    })}
                    streamID={slot.streamID}
                    title={`VDO.Ninja view · ${slot.label ?? slot.streamID}`}
                  />
                ) : null}
              </div>
              );
            })}
          </div>
        </>
      ) : (
        <>
          <iframe
            key={`${channel.id}:${frameKey ?? ""}`}
            ref={ref}
            className="stage__frame"
            title={`VDO.Ninja · ${channel.name}`}
            src={iframeSrc}
            allow="camera;microphone;fullscreen;display-capture;autoplay"
            allowFullScreen
          />
          {showFullBackdrop ? (
            <img
              className="stage__slots-bg"
              src={bgSrc}
              onError={() => setBgSrc(camSlotsBackdrop)}
              alt=""
              aria-hidden
            />
          ) : showRowBackdrop ? (
            <div className="stage__row-backdrop" aria-hidden>
              {[1, 2, 3].map((row) => (
                <div
                  key={row}
                  className="stage__row-bg"
                  style={{
                    gridRow: row + 1,
                    backgroundImage: `url(${bgSrc})`,
                    backgroundPositionY: `${(row / 3) * 100}%`,
                  }}
                />
              ))}
            </div>
          ) : null}
        </>
      )}
    </section>
  );
});

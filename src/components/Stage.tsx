import { forwardRef, useState } from "react";
import type { Channel } from "../config";
import camOffBanner from "../assets/brand/cam-off-banner.webp";
import camSlotsBackdrop from "../assets/brand/cam-slots.webp";
import welcomeCard from "../assets/brand/welcome-card.webp";

const CROWS_BG_REMOTE =
  "https://raw.githubusercontent.com/SilverServerT/crew-crows/assets/src/assets/brand/cam-slots.webp";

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
  /**
   * Kept for caller compat; no longer gates the backdrop. The 4-crow
   * stack always sits behind the transparent guest when not popped —
   * empty/holder areas reveal it, real video tiles cover their own.
   */
  showSlotsBg?: boolean;
};

export const Stage = forwardRef<HTMLIFrameElement, Props>(function Stage(
  { channel, iframeSrc, popped = false, frameKey },
  ref,
) {
  const [bgSrc, setBgSrc] = useState(CROWS_BG_REMOTE);
  return (
    <section className="stage">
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
          {/* Backdrop always behind the (transparent) guest: empty
              slots/rows reveal the crow bands; tiles cover their own. */}
          {!popped ? (
            <img
              className="stage__slots-bg"
              src={bgSrc}
              onError={() => setBgSrc(camSlotsBackdrop)}
              alt=""
              aria-hidden
            />
          ) : null}
        </>
      )}
    </section>
  );
});

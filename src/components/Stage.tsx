import { forwardRef } from "react";
import type { Channel } from "../config";
import camOffBanner from "../assets/brand/cam-off-banner.webp";
import welcomeCard from "../assets/brand/welcome-card.webp";

type Props = {
  channel: Channel | null;
  iframeSrc: string | null;
  popped?: boolean;
  /** Solo in a channel with camera off: show the cam-off banner image. */
  showBanner?: boolean;
};

export const Stage = forwardRef<HTMLIFrameElement, Props>(function Stage(
  { channel, iframeSrc, popped = false, showBanner = false },
  ref,
) {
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
            ref={ref}
            className="stage__frame"
            title={`VDO.Ninja · ${channel.name}`}
            src={iframeSrc}
            allow="camera;microphone;fullscreen;display-capture;autoplay"
            allowFullScreen
          />
          {showBanner && !popped ? (
            <img
              className="stage__banner-overlay"
              src={camOffBanner}
              alt=""
              aria-hidden
            />
          ) : null}
        </>
      )}
    </section>
  );
});

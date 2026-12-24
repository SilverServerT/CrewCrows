import { useState } from "react";
import { shortenLinkText } from "../lib/links";
import { canLoadPictures, loadPicture, pictureHost } from "../lib/pictureLink";

type Props = {
  alt: string;
  href: string;
  onImageLoad: () => void;
};

type State =
  | { status: "idle" | "loading" }
  | { status: "shown"; src: string }
  | { status: "failed"; error: string };

/**
 * A linked picture. It is loaded only on this viewer's click, because loading
 * tells the site who is reading; the choice is not stored or sent anywhere.
 */
export function ChatPictureCard({ alt, href, onImageLoad }: Props) {
  const [state, setState] = useState<State>({ status: "idle" });
  const host = pictureHost(href);
  const link = (
    <a
      className="chat__link"
      href={href}
      title={href}
      target="_blank"
      rel="noopener noreferrer"
    >
      {shortenLinkText(href)}
    </a>
  );
  if (!canLoadPictures()) return link;

  async function show() {
    setState({ status: "loading" });
    const result = await loadPicture(href);
    setState(
      result.ok
        ? { status: "shown", src: result.src }
        : { status: "failed", error: result.error },
    );
  }

  return (
    <span className="chat__picture">
      {alt ? <span className="chat__picture-alt">{alt}</span> : null}
      {state.status === "shown" ? (
        <>
          <img
            className="chat__picture-img"
            src={state.src}
            alt={alt || `Picture from ${host}`}
            onLoad={onImageLoad}
          />
          <span className="chat__picture-from">From {host}</span>
        </>
      ) : (
        <span className="chat__picture-row">
          <span className="chat__picture-from">{host}</span>
          <button
            type="button"
            className="btn btn--ghost chat__picture-show"
            aria-label={`Show picture from ${host}`}
            disabled={state.status === "loading"}
            onClick={() => void show()}
          >
            {state.status === "loading" ? "Loading…" : "Show picture"}
          </button>
        </span>
      )}
      {state.status === "failed" ? (
        <span className="chat__picture-error" role="alert">
          {state.error}
        </span>
      ) : null}
      {link}
    </span>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { handleDialogKey } from "../lib/dialogKeys";
import { makePhoneCodes, nextPhoneCode } from "../lib/ownPhones";
import { buildPhoneLink, phoneQr } from "../lib/phoneLink";
import type { ResolvedTheme } from "../lib/theme";
import { phoneLabel, type VdoPeer } from "../lib/vdo";

/** White dots a scanner needs around the code. */
const QUIET = 4;

/** Trial: see `phoneLink.ts` for how to remove it. */
export function PhoneJoinModal({
  guestLink,
  displayName,
  accent,
  theme,
  channelName,
  peers,
  onClose,
}: {
  guestLink: string;
  displayName: string;
  accent: string;
  theme: ResolvedTheme;
  channelName: string;
  peers: readonly VdoPeer[];
  onClose: () => void;
}) {
  const popupRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [codes] = useState(makePhoneCodes);
  const code = nextPhoneCode(codes, peers);
  const qr = useMemo(() => phoneQr(buildPhoneLink(guestLink, displayName, { accent, theme }, code)), [guestLink, displayName, accent, theme, code]);

  useEffect(() => {
    const opener = document.activeElement;
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) {
        opener.focus({ preventScroll: true });
      }
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" && e.key !== "Tab") return;
      e.stopPropagation();
      handleDialogKey(e, popupRef.current, onClose);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const box = (qr?.size ?? 0) + QUIET * 2;
  return createPortal(
    <>
      <div className="settings-backdrop confirm-backdrop" onClick={onClose} aria-hidden />
      <div
        ref={popupRef}
        tabIndex={-1}
        className="settings-popup confirm-popup phone-join"
        role="dialog"
        aria-modal="true"
        aria-labelledby="phone-join-title"
        aria-describedby="phone-join-text"
      >
        <div className="settings-head">
          <h2 className="settings-title" id="phone-join-title">
            Join {channelName} from your phone
          </h2>
        </div>
        <div className="confirm-body">
          {qr ? (
            <svg
              className="phone-join__qr"
              viewBox={`${-QUIET} ${-QUIET} ${box} ${box}`}
              role="img"
              aria-label="QR code to join from a phone"
              shapeRendering="crispEdges"
            >
              <rect x={-QUIET} y={-QUIET} width={box} height={box} fill="#fff" />
              <path d={qr.path} fill="#000" />
            </svg>
          ) : null}
          <p id="phone-join-text">
            {qr
              ? `Scan it with your phone’s camera. You join as “${phoneLabel(displayName)}”, with your mic, camera and sound off. The code contains the room password, so only show it to people you would invite.`
              : "This room’s link is too long for a QR code. Use the copy link button and send the link to your phone instead."}
          </p>
          <div className="confirm-actions">
            <button ref={closeRef} type="button" className="btn btn--primary" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      </div>
    </>,
    document.body,
  );
}

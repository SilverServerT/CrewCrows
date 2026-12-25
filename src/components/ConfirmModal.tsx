import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { handleDialogKey } from "../lib/dialogKeys";

type Props = {
  title: string;
  children: ReactNode;
  /** A choice or a message between the text and the buttons. */
  extra?: ReactNode;
  /** Names what happens, for example "Delete room". */
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  /** The confirm button destroys nothing, so it is not red. */
  safe?: boolean;
  /** A second, harmless way to go on, for example "Keep it running". */
  alternative?: { label: string; onChoose: () => void };
};

/**
 * "Are you sure?" popup for things that cannot be undone. Mounted only while
 * asking. It may open on top of another popup.
 */
export function ConfirmModal({
  title,
  children,
  extra,
  confirmLabel,
  onConfirm,
  onCancel,
  alternative,
  safe = false,
}: Props) {
  const popupRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  // Start on Cancel, so a stray Enter destroys nothing. Give focus back after.
  useEffect(() => {
    const opener = document.activeElement;
    cancelRef.current?.focus({ preventScroll: true });
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) {
        opener.focus({ preventScroll: true });
      }
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" && e.key !== "Tab") return;
      // A popup behind this one listens for the same keys.
      e.stopPropagation();
      handleDialogKey(e, popupRef.current, onCancel);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onCancel]);

  return createPortal(
    <>
      <div
        className="settings-backdrop confirm-backdrop"
        onClick={onCancel}
        aria-hidden
      />
      <div
        ref={popupRef}
        tabIndex={-1}
        className="settings-popup confirm-popup"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-body"
      >
        <div className="settings-head">
          <h2 className="settings-title" id="confirm-title">
            {title}
          </h2>
        </div>
        <div className="confirm-body">
          <p id="confirm-body">{children}</p>
          {extra}
          <div className="confirm-actions">
            <button
              ref={cancelRef}
              type="button"
              className="btn btn--ghost"
              onClick={onCancel}
            >
              Cancel
            </button>
            {alternative ? (
              <button
                type="button"
                className="btn btn--ghost"
                onClick={alternative.onChoose}
              >
                {alternative.label}
              </button>
            ) : null}
            <button
              type="button"
              className={`btn ${safe ? "btn--primary" : "btn--danger"}`}
              onClick={onConfirm}
            >
              {confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </>,
    document.body,
  );
}

import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { canRotateCrewCredentials, encodeCrewInvite, type Crew } from "../lib/crews";
import crewLogo from "../assets/brand/crew-server-logo.webp";

type Props = {
  open: boolean;
  onClose: () => void;
  crews: Crew[];
  activeCrew: Crew | null;
  onJoinCrew: (code: string) => string | null;
  onCreateCrew: (name: string) => { ok: true } | { ok: false; error: string };
  onLeaveCrew: (crewId: string) => void;
  onRotateCrew: () => void;
};

/**
 * Server/crew management window opened from the Crews section.
 * Keeps create/join/leave/rotate off the crew tile rail while preserving
 * the existing actions and invite copy flow.
 */
export function ServerSettingsModal({
  open,
  onClose,
  crews,
  activeCrew,
  onJoinCrew,
  onCreateCrew,
  onLeaveCrew,
  onRotateCrew,
}: Props) {
  const popupRef = useRef<HTMLDivElement>(null);
  const [joinCodeText, setJoinCodeText] = useState("");
  const [joinError, setJoinError] = useState<string | null>(null);
  const [newCrewName, setNewCrewName] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [confirmingRotate, setConfirmingRotate] = useState(false);
  const [rotateAck, setRotateAck] = useState(false);

  const canRotate = activeCrew !== null && canRotateCrewCredentials(activeCrew);

  useEffect(() => {
    if (!open) return;
    popupRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key !== "Tab") return;
      const popup = popupRef.current;
      if (!popup) return;
      const focusable = Array.from(
        popup.querySelectorAll<HTMLElement>(
          "a[href]:not([tabindex='-1']), button:not(:disabled):not([tabindex='-1']), input:not(:disabled):not([tabindex='-1']), select:not(:disabled):not([tabindex='-1']), textarea:not(:disabled):not([tabindex='-1']), [tabindex]:not([tabindex='-1'])",
        ),
      );
      if (focusable.length === 0) {
        e.preventDefault();
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const active = document.activeElement;
      if (e.shiftKey) {
        if (active === popup || active === first || !popup.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || !popup.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  async function copyInvite() {
    if (!activeCrew) return;
    const code = encodeCrewInvite(activeCrew);
    let ok = false;
    try {
      await navigator.clipboard.writeText(code);
      ok = true;
    } catch {
      try {
        const ta = document.createElement("textarea");
        ta.value = code;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand("copy");
        ta.remove();
      } catch {
        ok = false;
      }
    }
    if (!ok) return;
    setCopiedInvite(true);
    window.setTimeout(() => setCopiedInvite(false), 2000);
  }

  function submitJoin(e: FormEvent) {
    e.preventDefault();
    const error = onJoinCrew(joinCodeText);
    if (error) {
      setJoinError(error);
      return;
    }
    setJoinCodeText("");
    setJoinError(null);
    onClose();
  }

  function submitCreate(e: FormEvent) {
    e.preventDefault();
    const name = newCrewName.trim();
    if (!name) return;
    const result = onCreateCrew(name);
    if (!result.ok) {
      setCreateError(result.error);
      return;
    }
    setNewCrewName("");
    setCreateError(null);
    onClose();
  }

  function leaveActiveCrew() {
    if (!activeCrew) return;
    if (
      window.confirm(
        `Leave "${activeCrew.name}"? This device will forget it — rejoin anytime with an invite code.`,
      )
    ) {
      onLeaveCrew(activeCrew.id);
      onClose();
    }
  }

  if (!open) return null;

  return createPortal(
    <>
      <div className="settings-backdrop" onClick={onClose} aria-hidden />
      <div
        ref={popupRef}
        tabIndex={-1}
        className="settings-popup server-settings-popup"
        role="dialog"
        aria-modal="true"
        aria-label="Server settings"
      >
        <div className="settings-head">
          <h2 className="settings-title">Server settings</h2>
          <button
            type="button"
            className="btn btn--ghost settings-close"
            aria-label="Close server settings"
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <div className="server-settings-body">
          {activeCrew ? (
            <>
              <div className="server-settings-current">
                <img
                  className="crew-logo crew-logo--server"
                  src={crewLogo}
                  alt=""
                  aria-hidden="true"
                  draggable={false}
                />
                <div className="server-settings-current__meta">
                  <span className="server-settings-current__name">
                    {activeCrew.name}
                  </span>
                  <span className="server-settings-current__sub">
                    Active server · {crews.length}{" "}
                    {crews.length === 1 ? "server" : "servers"} on this device
                  </span>
                </div>
              </div>
              <div className="server-settings-actions">
                <button
                  type="button"
                  className="btn btn--primary room-create__btn"
                  onClick={() => void copyInvite()}
                >
                  {copiedInvite ? "Copied!" : "Copy invite"}
                </button>
                {canRotate && !confirmingRotate ? (
                  <button
                    type="button"
                    className="btn btn--ghost crew-rotate-btn"
                    title="Generate a new room id and password for this server (use if the old ones may be compromised)"
                    onClick={() => {
                      setConfirmingRotate(true);
                      setRotateAck(false);
                    }}
                  >
                    Rotate room key &amp; pass
                  </button>
                ) : null}
                <button
                  type="button"
                  className="btn btn--danger crew-rotate-btn"
                  onClick={leaveActiveCrew}
                >
                  Leave server
                </button>
              </div>
              {confirmingRotate ? (
                <div
                  className="rotate-confirm"
                  role="alertdialog"
                  aria-labelledby="server-rotate-confirm-title"
                  aria-describedby="server-rotate-confirm-body"
                >
                  <p className="rotate-confirm__title" id="server-rotate-confirm-title">
                    Rotate room key &amp; password?
                  </p>
                  <p className="rotate-confirm__body" id="server-rotate-confirm-body">
                    This gives <strong>{activeCrew.name}</strong> a brand-new
                    room and password. Old invite codes and links stop working
                    immediately —{" "}
                    <strong>everyone in the server will need a new invite</strong>{" "}
                    from you. You&apos;ll be disconnected from any channel.
                  </p>
                  <label className="rotate-confirm__ack">
                    <input
                      type="checkbox"
                      checked={rotateAck}
                      autoFocus
                      onChange={(e) => setRotateAck(e.target.checked)}
                    />
                    <span>Yes — my crew will need new invites</span>
                  </label>
                  <div className="room-create__row">
                    <button
                      type="button"
                      className="btn btn--danger room-create__btn"
                      disabled={!rotateAck}
                      onClick={() => {
                        setConfirmingRotate(false);
                        setRotateAck(false);
                        onRotateCrew();
                      }}
                    >
                      Rotate now
                    </button>
                    <button
                      type="button"
                      className="btn btn--ghost room-create__btn"
                      onClick={() => {
                        setConfirmingRotate(false);
                        setRotateAck(false);
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : null}
            </>
          ) : null}

          <form className="server-settings-section" onSubmit={submitJoin}>
            <h3>Join a server</h3>
            <textarea
              className="mic-select crew-join-input"
              value={joinCodeText}
              onChange={(e) => setJoinCodeText(e.target.value)}
              placeholder="Paste server invite code or link"
              rows={3}
              aria-label="Server invite code or link"
              aria-invalid={joinError ? true : undefined}
              aria-describedby={joinError ? "server-join-error" : undefined}
            />
            {joinError ? (
              <p className="gate__hint" role="alert" id="server-join-error">
                {joinError}
              </p>
            ) : null}
            <div className="room-create__row">
              <button
                type="submit"
                className="btn btn--primary room-create__btn"
                disabled={!joinCodeText.trim()}
              >
                Join server
              </button>
            </div>
          </form>

          <form className="server-settings-section" onSubmit={submitCreate}>
            <h3>Create a server</h3>
            <input
              className="mic-select"
              value={newCrewName}
              onChange={(e) => setNewCrewName(e.target.value)}
              placeholder="New server name"
              maxLength={40}
              aria-label="New server name"
              aria-invalid={createError ? true : undefined}
              aria-describedby={createError ? "server-create-error" : undefined}
            />
            {createError ? (
              <p className="gate__hint" role="alert" id="server-create-error">
                {createError}
              </p>
            ) : null}
            <div className="room-create__row">
              <button
                type="submit"
                className="btn btn--primary room-create__btn"
                disabled={!newCrewName.trim()}
              >
                Create server
              </button>
            </div>
          </form>
        </div>
      </div>
    </>,
    document.body,
  );
}

import { useSyncExternalStore } from "react";
import { chatSaveStatus } from "../lib/chatSaveStatus";

/** Stays until it is dismissed or saving works again. */
export function ChatSaveNotice() {
  const trouble = useSyncExternalStore(
    chatSaveStatus.subscribe,
    chatSaveStatus.showsTrouble,
    chatSaveStatus.showsTrouble,
  );
  if (!trouble) return null;
  return (
    <div className="media-notice" role="alert">
      <span>
        New chat messages are no longer saved on this computer, because the
        space for chat is full. You can still read them until you switch rooms
        or close CrewCrows. Messages saved earlier are kept.
      </span>
      <button
        type="button"
        className="btn btn--ghost media-notice__close"
        aria-label="Dismiss notice"
        onClick={chatSaveStatus.dismiss}
      >
        ×
      </button>
    </div>
  );
}

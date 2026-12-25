import { useCallback, useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from "react";
import type { Session } from "../lib/invite";
import { stillTyping, typingLabel, type TypingUsers } from "../lib/typing";

type Options = {
  /** Owned by the shell, whose bridge effect writes it. */
  typingUsers: TypingUsers;
  setTypingUsers: Dispatch<SetStateAction<TypingUsers>>;
  displayName: string;
  sendToRoom: (data: Record<string, unknown>) => number;
  sessionRef: RefObject<Session>;
  channelIdRef: RefObject<string | null>;
};

/** "… is typing", sent and shown. */
export function useTyping({
  typingUsers,
  setTypingUsers,
  displayName,
  sendToRoom,
  sessionRef,
  channelIdRef,
}: Options) {
  const lastTypingSentRef = useRef(0);

  const onTypingActivity = useCallback(() => {
    const now = Date.now();
    if (now - lastTypingSentRef.current < 2500) return;
    lastTypingSentRef.current = now;
    sendToRoom({
      crewTyping: {
        from: sessionRef.current.displayName,
        channelId: channelIdRef.current,
      },
    });
  }, [sendToRoom, sessionRef, channelIdRef]);

  useEffect(() => {
    const iv = window.setInterval(
      () => setTypingUsers((prev) => stillTyping(prev, Date.now())),
      1000,
    );
    return () => window.clearInterval(iv);
  }, [setTypingUsers]);

  /** On joining or leaving a room. */
  const resetTyping = useCallback(() => {
    setTypingUsers({});
    lastTypingSentRef.current = 0;
  }, [setTypingUsers]);

  return {
    typingLabel: typingLabel(typingUsers, displayName),
    onTypingActivity,
    resetTyping,
  };
}

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { Channel } from "../config";
import type { Crew } from "../lib/crews";
import type { CrewDesktop } from "../lib/desktop";
import {
  isValidChatUid,
  lastChatEntryId,
  loadAllChatHistory,
  loadChatHistory,
  nextChatEntryId,
  saveChatHistory,
  type ChatEntry,
} from "../lib/chatHistory";
import { newChatUid } from "../lib/chatSync";
import {
  loadChatReadState,
  markChannelRead as markChannelReadState,
  saveChatReadState,
  type ChatReadState,
} from "../lib/chatRead";
import {
  addChatEntry,
  appendCapped,
  computeUnreadByCrew,
  patchEntry,
  setEntryImage,
  storedImageRefs,
  upgradeEntryUid,
} from "../lib/chatStore";

/**
 * The visible chat list, the stored histories behind it and what is unread.
 * Every writer takes the crew and channel it captured, so a late result lands
 * in its own room even after a switch.
 */
export function useChatStore({
  crews,
  crewId: activeCrewId,
  channels,
  displayName,
  crewRef,
  channelIdRef,
  desktop,
}: {
  crews: Crew[];
  crewId: string;
  /** Live room list of the active crew. */
  channels: Channel[];
  displayName: string;
  crewRef: RefObject<Crew>;
  /** Open channel; the caller keeps it current. */
  channelIdRef: RefObject<string | null>;
  desktop: CrewDesktop | null;
}) {
  const [chatMessages, setChatMessages] = useState<ChatEntry[]>([]);
  const [chatReadState, setChatReadState] = useState<ChatReadState>(() =>
    loadChatReadState(),
  );
  const [unreadVersion, setUnreadVersion] = useState(0);
  const bumpUnread = useCallback(() => {
    setUnreadVersion((v) => v + 1);
  }, []);
  const markChannelRead = useCallback(
    (crewId: string, channelId: string, at = Date.now()) => {
      setChatReadState((prev) => {
        const next = markChannelReadState(prev, crewId, channelId, at);
        if (next === prev) return prev;
        saveChatReadState(next);
        return next;
      });
    },
    [],
  );

  // Read/unread: active channel is marked read on focus/visibility return;
  // unread counts derive from persisted history + device-local lastReadAt.
  useEffect(() => {
    const markActiveRead = () => {
      const activeId = channelIdRef.current;
      if (activeId) {
        markChannelRead(crewRef.current.id, activeId, Date.now());
      }
    };
    const onFocus = () => {
      markActiveRead();
      bumpUnread();
    };
    const onBlur = () => {
      bumpUnread();
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        markActiveRead();
        bumpUnread();
      }
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [bumpUnread, markChannelRead, channelIdRef, crewRef]);

  const unreadByCrew = useMemo(() => {
    void unreadVersion;
    return computeUnreadByCrew({
      crews,
      crewId: activeCrewId,
      channels,
      history: loadAllChatHistory(),
      readState: chatReadState,
      displayName,
    });
  }, [crews, activeCrewId, channels, chatReadState, unreadVersion, displayName]);

  const chatIdRef = useRef(0);
  // After leaving the crew there is no list to update, but a late result of
  // the owner's still belongs in storage.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const appendChat = useCallback(
    (
      entry: Omit<ChatEntry, "id">,
      channelId: string,
      crewId: string = crewRef.current.id,
    ) => {
      const storageKey = `${crewId}:${channelId}`;
      const visible =
        mountedRef.current &&
        crewRef.current.id === crewId &&
        channelId === channelIdRef.current;
      // chatIdRef already covers the open channel's history (openChannelHistory).
      const existing = visible ? [] : loadChatHistory(storageKey);
      chatIdRef.current = nextChatEntryId(chatIdRef.current, existing);
      const full: ChatEntry = {
        ...entry,
        uid: isValidChatUid(entry.uid) ? entry.uid : newChatUid(),
        id: chatIdRef.current,
      };
      if (visible) {
        setChatMessages((prev) => {
          const next = addChatEntry(prev, full);
          if (next === prev) return prev;
          saveChatHistory(storageKey, next);
          return next;
        });
        if (typeof document === "undefined" || document.hasFocus()) {
          markChannelRead(crewId, channelId, Date.now());
        }
        bumpUnread();
        return full.id;
      }
      // Async result for a channel that is not on screen (e.g. an agent
      // reply or generated image finishing after a channel switch):
      // persist to that channel's history without polluting the visible list.
      saveChatHistory(storageKey, addChatEntry(existing, full));
      bumpUnread();
      return full.id;
    },
    [bumpUnread, markChannelRead, channelIdRef, crewRef],
  );

  const pruneChatImages = useCallback(() => {
    if (!desktop?.pruneChatImages) return;
    try {
      const refs = storedImageRefs(loadAllChatHistory());
      void desktop.pruneChatImages(refs).catch(() => {});
    } catch {
      // Best-effort cleanup.
    }
  }, [desktop]);
  useEffect(() => {
    pruneChatImages();
  }, [pruneChatImages]);

  // Swap an inline data URL for its persisted crew-image:// ref once the
  // main-process store finishes writing it. Uses the captured crew/channel
  // identity so a channel/crew switch mid-save cannot misroute the row.
  const replaceChatImage = useCallback(
    (
      messageId: number,
      imageRef: string,
      channelId: string,
      crewId: string,
      original: Omit<ChatEntry, "id">,
    ) => {
      const storageKey = `${crewId}:${channelId}`;
      const updated: ChatEntry = {
        ...original,
        uid: isValidChatUid(original.uid) ? original.uid : newChatUid(),
        id: messageId,
        image: imageRef,
      };
      const visible =
        mountedRef.current &&
        crewRef.current.id === crewId &&
        channelId === channelIdRef.current;
      if (visible) {
        setChatMessages((prev) => {
          const next = setEntryImage(prev, messageId, imageRef) ?? [
            ...prev,
            updated,
          ];
          saveChatHistory(storageKey, next);
          return next;
        });
        return;
      }
      const existing = loadChatHistory(storageKey);
      const next =
        setEntryImage(existing, messageId, imageRef) ??
        appendCapped(existing, updated);
      saveChatHistory(storageKey, next);
    },
    [channelIdRef, crewRef],
  );

  // Update metadata on a single existing chat entry (used by Build Room
  // image pushes to store the pushed git path/branch persistently).
  const updateChatEntryMeta = useCallback(
    (
      messageId: number,
      channelId: string,
      crewId: string,
      patch: Partial<ChatEntry>,
    ) => {
      const storageKey = `${crewId}:${channelId}`;
      const apply = (entries: ChatEntry[]) =>
        patchEntry(entries, messageId, patch);
      const visible =
        mountedRef.current &&
        crewRef.current.id === crewId &&
        channelId === channelIdRef.current;
      if (visible) {
        setChatMessages((prev) => {
          const next = apply(prev);
          if (next === prev) return prev;
          saveChatHistory(storageKey, next);
          return next;
        });
        return;
      }
      const existing = loadChatHistory(storageKey);
      const next = apply(existing);
      if (next !== existing) saveChatHistory(storageKey, next);
    },
    [channelIdRef, crewRef],
  );

  // Attach the sender's stable uid to an entry first stored from VDO's native
  // chat echo (no uid), avoiding a duplicate when the crewChat pipe lands next.
  const upgradeChatUid = useCallback(
    (messageId: number, uid: string, channelId: string, crewId: string) => {
      if (!isValidChatUid(uid)) return;
      const storageKey = `${crewId}:${channelId}`;
      const applyUid = (entries: ChatEntry[]) =>
        upgradeEntryUid(entries, messageId, uid);
      const visible =
        mountedRef.current &&
        crewRef.current.id === crewId &&
        channelId === channelIdRef.current;
      if (visible) {
        setChatMessages((prev) => {
          const next = applyUid(prev);
          if (next === prev) return prev;
          saveChatHistory(storageKey, next);
          return next;
        });
        return;
      }
      const existing = loadChatHistory(storageKey);
      const next = applyUid(existing);
      if (next !== existing) saveChatHistory(storageKey, next);
    },
    [channelIdRef, crewRef],
  );

  /** Empty the visible list; stored histories stay. */
  const clearVisibleChat = useCallback(() => {
    setChatMessages([]);
  }, []);

  /** Show a channel's stored history and raise the id counter past it. */
  const openChannelHistory = useCallback(
    (crewId: string, channelId: string) => {
      const history = loadChatHistory(`${crewId}:${channelId}`);
      chatIdRef.current = lastChatEntryId(chatIdRef.current, history);
      setChatMessages(history);
    },
    [],
  );

  return {
    chatMessages,
    setChatMessages,
    chatIdRef,
    unreadByCrew,
    bumpUnread,
    markChannelRead,
    appendChat,
    replaceChatImage,
    updateChatEntryMeta,
    upgradeChatUid,
    pruneChatImages,
    clearVisibleChat,
    openChannelHistory,
  };
}

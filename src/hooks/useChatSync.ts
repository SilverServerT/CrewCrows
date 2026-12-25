import {
  useCallback,
  useEffect,
  useRef,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import type { Channel } from "../config";
import type { Crew } from "../lib/crews";
import type { Session } from "../lib/invite";
import type { VdoBridge, VdoPeer } from "../lib/vdo";
import {
  loadChatHistory,
  saveChatHistory,
  type ChatEntry,
} from "../lib/chatHistory";
import {
  buildChatSyncReply,
  buildChatSyncRequest,
  mergeChatCatchup,
  selectChatSyncEntries,
  type CrewChatSync,
} from "../lib/chatSync";
import {
  dropExpired,
  dropOldest,
  hasRecentSyncRequest,
} from "../lib/chatStore";

const CHAT_SYNC_PENDING_TTL_MS = 15_000;
const CHAT_SYNC_PENDING_MAX = 50;
const CHAT_SYNC_REQUEST_COALESCE_MS = 1_500;
const CHAT_SYNC_REPLY_DEDUPE_TTL_MS = 30_000;
const CHAT_SYNC_REPLY_DEDUPE_MAX = 128;

/** Chat catch-up (crewChatSync over VDO sendData) for the open channel. */
export function useChatSync({
  connected,
  channel,
  peers,
  onHeardInRoom,
  sendToRoom,
  bridgeRef,
  channelIdRef,
  crewRef,
  sessionRef,
  chatIdRef,
  setChatMessages,
  markChannelRead,
  bumpUnread,
}: {
  connected: boolean;
  channel: Channel | null;
  /** People shown in this channel. */
  peers: VdoPeer[];
  /** Someone asked for the messages of a room, so they are in it. */
  onHeardInRoom: (sender: string, channelId: string) => void;
  /** Send to the people in this channel; returns how many. */
  sendToRoom: (data: Record<string, unknown>) => number;
  bridgeRef: RefObject<VdoBridge | null>;
  channelIdRef: RefObject<string | null>;
  crewRef: RefObject<Crew>;
  sessionRef: RefObject<Session>;
  // The rest comes from useChatStore.
  chatIdRef: RefObject<number>;
  setChatMessages: Dispatch<SetStateAction<ChatEntry[]>>;
  markChannelRead: (crewId: string, channelId: string, at?: number) => void;
  bumpUnread: () => void;
}) {
  // Chat catch-up request bookkeeping + reply dedupe + peer appearance watch.
  const chatSyncPendingRef = useRef<
    Map<string, { crewId: string; channelId: string; ts: number }>
  >(new Map());
  const chatSyncReplyDedupeRef = useRef<Map<string, number>>(new Map());
  const knownChatPeersRef = useRef<Set<string>>(new Set());

  // Requests are scoped to the active channel group. Pending requestIds expire
  // after CHAT_SYNC_PENDING_TTL_MS; unsolicited or expired replies are ignored.
  const requestChatSync = useCallback(
    (channelId: string, opts?: { coalesce?: boolean }) => {
      if (!channelId || channelIdRef.current !== channelId) return;
      if (!bridgeRef.current) return;
      const now = Date.now();
      const pending = chatSyncPendingRef.current;
      dropExpired(pending, now, CHAT_SYNC_PENDING_TTL_MS, (info) => info.ts);
      if (
        opts?.coalesce &&
        hasRecentSyncRequest(pending.values(), {
          crewId: crewRef.current.id,
          channelId,
          now,
          windowMs: CHAT_SYNC_REQUEST_COALESCE_MS,
        })
      ) {
        return;
      }
      const req = buildChatSyncRequest({
        from: sessionRef.current.displayName,
        channelId,
      });
      if (!req) return;
      pending.set(req.requestId, {
        crewId: crewRef.current.id,
        channelId,
        ts: Date.now(),
      });
      dropOldest(pending, CHAT_SYNC_PENDING_MAX);
      try {
        // Nobody here yet: the next one to appear triggers a new request.
        if (sendToRoom({ crewChatSync: req }) === 0) pending.delete(req.requestId);
      } catch {
        // Transport not ready yet; next join/peer appearance retries.
      }
    },
    [bridgeRef, channelIdRef, crewRef, sendToRoom, sessionRef],
  );

  const receiveChatSync = useCallback(
    (sync: CrewChatSync, sender: string | null) => {
      const selfName = sessionRef.current.displayName;
      if (!sync || sync.from === selfName) return;
      if (sync.kind === "request" && sender) onHeardInRoom(sender, sync.channelId);
      const crewId = crewRef.current.id;
      const activeChannelId = channelIdRef.current;
      if (!activeChannelId || sync.channelId !== activeChannelId) return;
      const now = Date.now();
      if (sync.kind === "request") {
        const dedupe = chatSyncReplyDedupeRef.current;
        dropExpired(dedupe, now, CHAT_SYNC_REPLY_DEDUPE_TTL_MS, (ts) => ts);
        const dedupeKey = `${sync.from}\u0000${sync.requestId}`;
        if (dedupe.has(dedupeKey)) return;
        dedupe.set(dedupeKey, now);
        dropOldest(dedupe, CHAT_SYNC_REPLY_DEDUPE_MAX);
        const storageKey = `${crewId}:${sync.channelId}`;
        const history = loadChatHistory(storageKey);
        const entries = selectChatSyncEntries(history);
        // Nothing syncable stored here: skip the reply to save traffic.
        if (entries.length === 0) return;
        const reply = buildChatSyncReply({
          from: selfName,
          channelId: sync.channelId,
          requestId: sync.requestId,
          entries,
        });
        if (!reply) return;
        try {
          // Only to the one who asked.
          bridgeRef.current?.send({
            sendData: { crewChatSync: reply },
            ...(sender ? { UUID: sender } : {}),
          });
        } catch {
          // Best-effort catch-up.
        }
        return;
      }
      // Reply: only accept one that matches an unexpired pending request.
      const pending = chatSyncPendingRef.current;
      const req = pending.get(sync.requestId);
      if (!req) return;
      if (now - req.ts > CHAT_SYNC_PENDING_TTL_MS) {
        pending.delete(sync.requestId);
        return;
      }
      if (req.crewId !== crewId || req.channelId !== sync.channelId) return;
      pending.delete(sync.requestId);
      const incoming = Array.isArray(sync.entries) ? sync.entries : [];
      if (incoming.length === 0) return;
      const storageKey = `${crewId}:${sync.channelId}`;
      const local = loadChatHistory(storageKey);
      const merged = mergeChatCatchup(local, incoming, { via: sync.from });
      if (merged.added <= 0) return;
      saveChatHistory(storageKey, merged.entries);
      for (const entry of merged.entries) {
        if (typeof entry.id === "number" && entry.id > chatIdRef.current) {
          chatIdRef.current = entry.id;
        }
      }
      if (channelIdRef.current === sync.channelId) {
        setChatMessages((prev) => {
          // Merge against the live list too so a concurrent local append
          // between the storage read and this update is never clobbered.
          const next = mergeChatCatchup(prev, incoming, { via: sync.from });
          for (const entry of next.entries) {
            if (typeof entry.id === "number" && entry.id > chatIdRef.current) {
              chatIdRef.current = entry.id;
            }
          }
          saveChatHistory(storageKey, next.entries);
          return next.entries;
        });
        // Catch-up entries in the active channel are visible now: mark read.
        markChannelRead(crewId, sync.channelId, Date.now());
      }
      bumpUnread();
    },
    [
      bumpUnread,
      markChannelRead,
      bridgeRef,
      channelIdRef,
      chatIdRef,
      crewRef,
      onHeardInRoom,
      sessionRef,
      setChatMessages,
    ],
  );

  // Catch-up triggers: (re)connect / channel change (coalesced) and whenever
  // a new human peer appears in the active channel group (they may have
  // missed, or hold, messages we didn't get). Requests are active-group only.
  useEffect(() => {
    if (!connected || !channel) return;
    requestChatSync(channel.id, { coalesce: true });
  }, [connected, channel, requestChatSync]);

  useEffect(() => {
    if (!channel) {
      knownChatPeersRef.current = new Set();
      return;
    }
    const keys = new Set<string>();
    for (const peer of peers) {
      keys.add(peer.uuid || `${peer.label ?? ""}:${peer.streamID ?? ""}`);
    }
    const known = knownChatPeersRef.current;
    let added = false;
    for (const key of keys) {
      if (!known.has(key)) {
        added = true;
        break;
      }
    }
    knownChatPeersRef.current = keys;
    if (added && connected && keys.size > 0) {
      requestChatSync(channel.id);
    }
  }, [peers, connected, channel, requestChatSync]);

  /** Forget open requests and seen peers when the channel changes. */
  const resetChatSync = useCallback(() => {
    chatSyncPendingRef.current.clear();
    knownChatPeersRef.current = new Set();
  }, []);

  return { requestChatSync, receiveChatSync, resetChatSync };
}

import { MAX_STORED_PER_CHANNEL, type ChatEntry } from "./chatHistory";
import { isChatImageRef } from "./chatImageStore";
import { agentAnswerKey } from "./chatKeys";
import {
  computeUnreadByChannel,
  sumUnread,
  type ChannelUnread,
  type ChatReadState,
} from "./chatRead";

/**
 * Same cap as persistence (100/channel): the live list must not hold messages
 * a reload would drop, and each image entry can be up to ~256k chars of data
 * URL held in the DOM.
 */
export function appendCapped(
  entries: ChatEntry[],
  entry: ChatEntry,
): ChatEntry[] {
  return [...entries.slice(-(MAX_STORED_PER_CHANNEL - 1)), entry];
}

/**
 * `appendCapped`, except that an agent answer already in the list (catch-up
 * may bring it before the live result) gets no second row. Returns the same
 * array when nothing changed.
 */
export function addChatEntry(
  entries: ChatEntry[],
  entry: ChatEntry,
): ChatEntry[] {
  const key = agentAnswerKey(entry);
  const at = key ? entries.findIndex((e) => agentAnswerKey(e) === key) : -1;
  if (at < 0) return appendCapped(entries, entry);
  const { cut, ...known } = entries[at];
  if (entry.text === known.text) return entries;
  // Only a shortened copy takes the longer text. A full row that ends in other
  // words is another message: a peer may have sent a look-alike first.
  if (!cut) return appendCapped(entries, entry);
  return entries.map((e, i) =>
    i === at ? { ...known, text: entry.text } : e,
  );
}

/** Null when the message is not in the list: the caller decides how to add it. */
export function setEntryImage(
  entries: ChatEntry[],
  messageId: number,
  image: string,
): ChatEntry[] | null {
  let found = false;
  const mapped = entries.map((m) => {
    if (m.id !== messageId) return m;
    found = true;
    return { ...m, image };
  });
  return found ? mapped : null;
}

/** Returns the same array when nothing changed. */
export function patchEntry(
  entries: ChatEntry[],
  messageId: number,
  patch: Partial<ChatEntry>,
): ChatEntry[] {
  let changed = false;
  const next = entries.map((entry) => {
    if (entry.id !== messageId) return entry;
    changed = true;
    return { ...entry, ...patch };
  });
  return changed ? next : entries;
}

/** Returns the same array when nothing changed. */
export function upgradeEntryUid(
  entries: ChatEntry[],
  messageId: number,
  uid: string,
): ChatEntry[] {
  let changed = false;
  const next = entries.map((entry) => {
    if (entry.id !== messageId || entry.uid === uid) return entry;
    changed = true;
    return { ...entry, uid };
  });
  return changed ? next : entries;
}

/** Every stored image ref that some history still shows. */
export function storedImageRefs(
  histories: Record<string, ChatEntry[]>,
): string[] {
  const refs: string[] = [];
  for (const entries of Object.values(histories)) {
    for (const e of entries) {
      if (e.image && isChatImageRef(e.image)) refs.push(e.image);
    }
  }
  return refs;
}

export type CrewUnread = {
  channels: Record<string, ChannelUnread>;
  total: number;
  mentions: number;
};

type ChannelList = ReadonlyArray<{ id: string }>;

/**
 * Unread counts for every crew. The active crew uses its live room list, the
 * others their saved ones.
 */
export function computeUnreadByCrew({
  crews,
  crewId,
  channels,
  history,
  readState,
  displayName,
}: {
  crews: ReadonlyArray<{
    id: string;
    channels: ChannelList;
    customChannels?: ChannelList;
  }>;
  crewId: string;
  channels: ChannelList;
  history: Record<string, ChatEntry[]>;
  readState: ChatReadState;
  displayName: string;
}): Record<string, CrewUnread> {
  const crewLists: Array<{ id: string; channelIds: string[] }> = [];
  for (const c of crews) {
    const list =
      c.id === crewId ? channels : [...c.channels, ...(c.customChannels ?? [])];
    const seen = new Set<string>();
    const channelIds: string[] = [];
    for (const ch of list) {
      if (!seen.has(ch.id)) {
        seen.add(ch.id);
        channelIds.push(ch.id);
      }
    }
    crewLists.push({ id: c.id, channelIds });
  }
  if (!crewLists.some((c) => c.id === crewId)) {
    crewLists.push({ id: crewId, channelIds: channels.map((c) => c.id) });
  }
  const out: Record<string, CrewUnread> = {};
  for (const entry of crewLists) {
    const histories: Record<string, ChatEntry[]> = {};
    for (const channelId of entry.channelIds) {
      histories[channelId] = history[`${entry.id}:${channelId}`] ?? [];
    }
    const channelMap = computeUnreadByChannel(
      histories,
      readState[entry.id],
      displayName,
    );
    const total = sumUnread(channelMap);
    out[entry.id] = {
      channels: channelMap,
      total: total.count,
      mentions: total.mentions,
    };
  }
  return out;
}

// The three helpers below work on maps held in refs, so they change them in
// place.

/** Drop entries older than `ttlMs`. */
export function dropExpired<K, V>(
  map: Map<K, V>,
  now: number,
  ttlMs: number,
  stampOf: (value: V) => number,
): void {
  for (const [key, value] of map) {
    if (now - stampOf(value) > ttlMs) map.delete(key);
  }
}

/** Drop the oldest inserted entries until at most `max` are left. */
export function dropOldest<K, V>(map: Map<K, V>, max: number): void {
  while (map.size > max) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

export function hasRecentSyncRequest(
  pending: Iterable<{ crewId: string; channelId: string; ts: number }>,
  {
    crewId,
    channelId,
    now,
    windowMs,
  }: { crewId: string; channelId: string; now: number; windowMs: number },
): boolean {
  for (const info of pending) {
    if (
      info.channelId === channelId &&
      info.crewId === crewId &&
      now - info.ts < windowMs
    ) {
      return true;
    }
  }
  return false;
}

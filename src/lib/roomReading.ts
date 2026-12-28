/**
 * Rooms this device lets an outside AI read. Off unless the user turns it on
 * for a room. Only what people say from then on counts: no AI's words or
 * pictures, and never what is private on this device. Main saves them (electron/roomReader.cjs); the AI reads that.
 */
import type { ChatEntry, ChatStorage } from "./chatHistory";
import type { RoomMessage } from "./desktop";

/** The only place with its name. It shows in chat as any AI's, with its owner. */
export const READER_NAME = "PixelCrow";
export const READER_AGENT = { name: READER_NAME, model: "Claude" };
export const ROOM_READING_KEY = "crew.roomReading.v1";
const NOTICE_UID = "reads-along-";
/** By then a picture is on disk, unless that failed. */
const PICTURE_WAIT_MS = 30_000;

/** `crewId:channelId`, as in the chat history, to when it was turned on. */
export type ReadRooms = Readonly<Record<string, number>>;

export function loadReadRooms(storage: ChatStorage = localStorage): ReadRooms {
  try {
    const saved: unknown = JSON.parse(storage.getItem(ROOM_READING_KEY) ?? "{}");
    if (!saved || typeof saved !== "object") return {};
    return Object.fromEntries(
      Object.entries(saved).filter(([, since]) => Number.isFinite(since)),
    );
  } catch {
    return {};
  }
}

/** Throws when it cannot be saved: a switch must never only look off. */
export function saveReadRoom(
  key: string,
  since: number | null,
  storage: ChatStorage = localStorage,
): ReadRooms {
  const { [key]: _was, ...others } = loadReadRooms(storage);
  const rooms = since === null ? others : { ...others, [key]: since };
  storage.setItem(ROOM_READING_KEY, JSON.stringify(rooms));
  return rooms;
}

/** Rooms of this crew that may be read, and so also be answered in. */
export function readChannelIds(rooms: ReadRooms, crewId: string): string[] {
  const start = `${crewId}:`;
  return Object.keys(rooms)
    .filter((key) => key.startsWith(start))
    .map((key) => key.slice(start.length));
}

export const readingNoticeUid = (id: string) => `${NOTICE_UID}${id}`;

const isNotice = (entry: ChatEntry) =>
  entry.self && Boolean(entry.uid?.startsWith(NOTICE_UID));

/** Friends who come later must find the notice too, so it is repeated. */
export function needsReadingNotice(
  entries: readonly ChatEntry[],
  since: number,
): boolean {
  return !entries.some((entry) => isNotice(entry) && entry.time >= since);
}

/** What the AI may read of a room's stored messages. */
export function messagesToRead(
  entries: readonly ChatEntry[],
  since: number,
  now: number,
): RoomMessage[] {
  return entries.flatMap((entry) => {
    const { uid, time, from, text, image } = entry;
    if (!uid || time < since) return [];
    if (entry.private || entry.system) return [];
    // Only what people say (owner's decision, 2026-12-28), so no AI starts work
    // through another one. This covers the notice too.
    if (entry.agent || entry.aiImage) return [];
    const stored = image?.startsWith("crew-image://");
    if (image && !stored && now - time < PICTURE_WAIT_MS) return [];
    return [
      {
        uid,
        time,
        from,
        text,
        ...(entry.self ? { here: true } : {}),
        ...(entry.via ? { via: entry.via } : {}),
        ...(stored ? { image } : {}),
      },
    ];
  });
}

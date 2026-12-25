import type { VdoChatMessage } from "./vdo";

const SELF_TEXT_ECHO_MS = 3_000;
const SELF_IMAGE_ECHO_MS = 5_000;
/** The app's own copy and VDO's copy of one message arrive at most this far apart. */
const TWO_COPIES_MS = 10_000;
const MAX_KEYS = 200;

type Received = Pick<VdoChatMessage, "text" | "from" | "image" | "uid">;

export type EchoVerdict =
  | { kind: "show" }
  | { kind: "drop" }
  /** VDO's copy is on screen already as row `id`: give that row the uid. */
  | { kind: "upgrade"; id: number };

function dropOldest(map: Map<string, unknown>) {
  if (map.size <= MAX_KEYS) return;
  const oldest = map.keys().next().value;
  if (oldest !== undefined) map.delete(oldest);
}

const keyOf = (msg: Received) =>
  msg.text && !msg.image ? `${msg.from || "Peer"}\u0000${msg.text}` : "";

/**
 * Decides whether an incoming chat message was already shown. One message can
 * come back to its sender, and arrives twice from other apps: once with a uid
 * (ours) and once without (VDO's own chat).
 */
export function createChatEcho() {
  let sentText: { text: string; ts: number } | null = null;
  let sentImages: Array<{ dataUrl: string; ts: number }> = [];
  const withUid = new Map<string, { count: number; ts: number }>();
  const withoutUid = new Map<string, Array<{ id: number; ts: number }>>();

  const forgetOld = (now: number) => {
    for (const [key, info] of withUid) {
      if (now - info.ts > TWO_COPIES_MS) withUid.delete(key);
    }
    for (const [key, rows] of withoutUid) {
      const fresh = rows.filter((row) => now - row.ts <= TWO_COPIES_MS);
      if (fresh.length > 0) withoutUid.set(key, fresh);
      else withoutUid.delete(key);
    }
  };

  /** Our own message coming back. */
  const isOwnEcho = (msg: Received, selfName: string, now: number) => {
    if (msg.from !== selfName) return false;
    if (sentText?.text === msg.text && now - sentText.ts < SELF_TEXT_ECHO_MS) {
      return true;
    }
    if (!msg.image) return false;
    const at = sentImages.findIndex(
      (sent) =>
        now - sent.ts < SELF_IMAGE_ECHO_MS && sent.dataUrl === msg.image,
    );
    if (at < 0) return false;
    sentImages = sentImages.filter((_, index) => index !== at);
    return true;
  };

  return {
    isOwnEcho,
    noteSentText(text: string, now: number) {
      sentText = { text, ts: now };
    },
    noteSentImage(dataUrl: string, now: number) {
      sentImages = [
        ...sentImages.filter((e) => now - e.ts < SELF_IMAGE_ECHO_MS).slice(-4),
        { dataUrl, ts: now },
      ];
    },
    /** For a message that is not our own echo. */
    receive(msg: Received, now: number): EchoVerdict {
      const key = keyOf(msg);
      if (!key) return { kind: "show" };
      forgetOld(now);
      if (msg.uid) {
        const [row, ...rest] = withoutUid.get(key) ?? [];
        if (row) {
          if (rest.length > 0) withoutUid.set(key, rest);
          else withoutUid.delete(key);
          return { kind: "upgrade", id: row.id };
        }
        withUid.set(key, { count: (withUid.get(key)?.count ?? 0) + 1, ts: now });
        dropOldest(withUid);
        return { kind: "show" };
      }
      const seen = withUid.get(key);
      if (!seen) return { kind: "show" };
      if (seen.count <= 1) withUid.delete(key);
      else withUid.set(key, { ...seen, count: seen.count - 1 });
      return { kind: "drop" };
    },
    /** A message was shown as row `id`; its other copy may still come. */
    noteShown(msg: Received, id: number, now: number) {
      const key = keyOf(msg);
      if (!key || msg.uid) return;
      withoutUid.set(key, [...(withoutUid.get(key) ?? []), { id, ts: now }]);
      dropOldest(withoutUid);
    },
    /** On joining or leaving a room. Sent pictures stay: their echo can be late. */
    reset() {
      sentText = null;
      withUid.clear();
      withoutUid.clear();
    },
  };
}

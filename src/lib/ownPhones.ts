import type { VdoPeer } from "./vdo";

/**
 * Every scan opens a new tab and the old one stays in the call, so the owner's
 * newest phone page wins and Crew ends the older ones ("Join from phone",
 * trial: see `phoneLink.ts`). Crew picks the stream ID and the key of every
 * code, because anyone in the crew can take the name "Alex (phone)".
 */
export type PhoneCode = {
  /** Differs per code, so a page that is still open loads again. */
  visit: number;
  streamID: string;
  /** The page only hangs up for someone who knows it. */
  key: string;
};

const STORAGE = "crew.phoneCodes.v1";
const KEPT = 60;
/** Per opened window: a phone uses one up, see `nextPhoneCode`. */
const PER_WINDOW = 6;

function randomHex(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
}

function isPhoneCode(value: unknown): value is PhoneCode {
  const c = value as PhoneCode | null;
  return typeof c === "object" && c !== null &&
    typeof c.visit === "number" && typeof c.streamID === "string" && typeof c.key === "string";
}

/** Oldest first. */
export function loadPhoneCodes(): PhoneCode[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE) ?? "[]");
    return Array.isArray(saved) ? saved.filter(isPhoneCode) : [];
  } catch {
    return [];
  }
}

/** New codes, remembered so that a later one can end the page of an earlier one. */
export function makePhoneCodes(): PhoneCode[] {
  const fresh = Array.from({ length: PER_WINDOW }, () => ({
    visit: Math.floor(Math.random() * 1e6),
    streamID: `crewph${randomHex(6)}`,
    key: randomHex(12),
  }));
  try {
    localStorage.setItem(STORAGE, JSON.stringify([...loadPhoneCodes(), ...fresh].slice(-KEPT)));
  } catch {
    // Storage is full or blocked: joining works, but older pages stay until they are closed.
  }
  return fresh;
}

function newestUsed(codes: readonly PhoneCode[], peers: readonly VdoPeer[]): number {
  return codes.findLastIndex((c) => peers.some((p) => p.connected && p.streamID === c.streamID));
}

/** The code to show: VDO refuses a stream ID that is in use, so a used one makes way for the next. */
export function nextPhoneCode(codes: readonly PhoneCode[], peers: readonly VdoPeer[]): PhoneCode {
  return codes[Math.min(newestUsed(codes, peers) + 1, codes.length - 1)];
}

/** The owner's pages that a newer code took over from, each with its own key. */
export function replacedPhones(
  codes: readonly PhoneCode[],
  peers: readonly VdoPeer[],
): Array<{ uuid: string; key: string }> {
  return codes.slice(0, Math.max(0, newestUsed(codes, peers))).flatMap((c) =>
    peers.filter((p) => p.connected && p.streamID === c.streamID).map((p) => ({ uuid: p.uuid, key: c.key })),
  );
}

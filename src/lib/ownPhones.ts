import { phoneLabel, type VdoPeer } from "./vdo";

/**
 * Every scan opens a new tab and the old one stays in the call, so the owner's
 * newest phone page wins and Crew ends the older ones ("Join from phone",
 * trial: see `phoneLink.ts`).
 */

/** Streams by the round in which they were first seen; higher is newer. */
export type PhoneRanks = Readonly<Record<string, number>>;

type OwnPhone = VdoPeer & { streamID: string };

function ownPhones(peers: readonly VdoPeer[], displayName: string): OwnPhone[] {
  const label = phoneLabel(displayName);
  return peers.filter((p): p is OwnPhone => p.connected && Boolean(p.streamID) && p.label?.trim() === label);
}

/** Remembers gone phones too: an old tab that wakes up later is still the old one. */
export function rankPhones(ranks: PhoneRanks, peers: readonly VdoPeer[], displayName: string): PhoneRanks {
  const fresh = ownPhones(peers, displayName).filter((p) => !Object.hasOwn(ranks, p.streamID));
  if (!fresh.length) return ranks;
  const round = Math.max(0, ...Object.values(ranks)) + 1;
  return { ...ranks, ...Object.fromEntries(fresh.map((p) => [p.streamID, round])) };
}

/** The owner's phones that a newer one took over from. */
export function replacedPhones(ranks: PhoneRanks, peers: readonly VdoPeer[], displayName: string): VdoPeer[] {
  const phones = ownPhones(peers, displayName);
  const newest = Math.max(0, ...phones.map((p) => ranks[p.streamID] ?? 0));
  return phones.filter((p) => (ranks[p.streamID] ?? 0) < newest);
}

const KEY_STORAGE = "crew-phone-key";
let memoryKey = "";

/** Secret of this computer: a phone page only hangs up for someone who knows it. */
export function phoneKey(): string {
  try {
    const saved = localStorage.getItem(KEY_STORAGE);
    if (saved && /^[a-f0-9]{24}$/.test(saved)) return saved;
  } catch {
    // No storage: the key then lasts until Crew closes.
  }
  if (!memoryKey) {
    const bytes = crypto.getRandomValues(new Uint8Array(12));
    memoryKey = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  try {
    localStorage.setItem(KEY_STORAGE, memoryKey);
  } catch {
    // Same as above.
  }
  return memoryKey;
}

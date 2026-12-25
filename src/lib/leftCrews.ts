import { ACTIVE_CREW_KEY, BUILTIN_CREW_ID, LAST_CHANNEL_KEY, type Crew } from "./crews";
import { BUILD_ROOM_ACCESS_KEY } from "./buildRoomAccess";
import { CHAT_HISTORY_KEY } from "./chatHistory";
import { CHAT_READ_KEY } from "./chatRead";
import { KNOWLEDGE_APPROVALS_KEY } from "./knowledgeApproval";
import { ONBOARDING_STORAGE_KEY } from "./onboarding";
import { KEPT_PROJECTS_KEY } from "./projectChange";
import { PROJECT_JOIN_SKIP_KEY } from "./projectJoinSkip";

/**
 * What stays on this device after leaving a crew. Everything is stored under
 * the crew's local id and an invite makes a new id, so the old one is kept to
 * give the chats back after joining again.
 */

export const LEFT_CREWS_KEY = "crew.leftCrews.v1";
const MAX_LEFT = 50;

/** Everything the page stores per crew: by crew id, or by `crewId:roomId`. */
const CREW_KEYS = [
  CHAT_HISTORY_KEY,
  CHAT_READ_KEY,
  LAST_CHANNEL_KEY,
  BUILD_ROOM_ACCESS_KEY,
  KNOWLEDGE_APPROVALS_KEY,
  ONBOARDING_STORAGE_KEY,
  PROJECT_JOIN_SKIP_KEY,
  KEPT_PROJECTS_KEY,
];

type LeftCrew = Pick<Crew, "id" | "room" | "password">;
type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const isLeftCrew = (value: unknown): value is LeftCrew => {
  const c = value as LeftCrew | null;
  return (
    typeof c === "object" &&
    c !== null &&
    typeof c.id === "string" &&
    typeof c.room === "string" &&
    typeof c.password === "string"
  );
};

function load(storage: StorageLike): LeftCrew[] {
  try {
    const saved: unknown = JSON.parse(storage.getItem(LEFT_CREWS_KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter(isLeftCrew) : [];
  } catch {
    return [];
  }
}

function save(list: LeftCrew[], storage: StorageLike): void {
  try {
    if (list.length === 0) storage.removeItem(LEFT_CREWS_KEY);
    else storage.setItem(LEFT_CREWS_KEY, JSON.stringify(list.slice(-MAX_LEFT)));
  } catch {
    // Without it, joining again starts with an empty chat.
  }
}

export function rememberLeftCrew(
  { id, room, password }: Crew,
  storage: StorageLike = localStorage,
): void {
  if (id === BUILTIN_CREW_ID) return;
  const others = load(storage).filter((c) => c.id !== id);
  save([...others, { id, room, password }], storage);
}

/**
 * The invited crew, under its old id when this device was in it before. Room
 * and password must both match: whoever is in the crew can get its old chats.
 */
export function withOldId(
  crew: Crew,
  takenIds: readonly string[],
  storage: StorageLike = localStorage,
): Crew {
  const old = load(storage).findLast(
    (c) => c.room === crew.room && c.password === crew.password,
  );
  return old && !takenIds.includes(old.id) ? { ...crew, id: old.id } : crew;
}

/** Delete all the page stores about a crew. Throws when that fails. */
export function deleteCrewData(
  crewId: string,
  storage: StorageLike = localStorage,
): void {
  for (const key of CREW_KEYS) {
    const raw = storage.getItem(key);
    if (!raw) continue;
    let saved: unknown;
    try {
      saved = JSON.parse(raw);
    } catch {
      // Damaged: nothing can read it, and what it holds is unknown.
      storage.removeItem(key);
      continue;
    }
    if (typeof saved !== "object" || saved === null) continue;
    const kept = Object.entries(saved).filter(
      ([k]) => k !== crewId && !k.startsWith(`${crewId}:`),
    );
    storage.setItem(key, JSON.stringify(Object.fromEntries(kept)));
  }
  if (storage.getItem(ACTIVE_CREW_KEY) === crewId) {
    storage.removeItem(ACTIVE_CREW_KEY);
  }
  save(load(storage).filter((c) => c.id !== crewId), storage);
}

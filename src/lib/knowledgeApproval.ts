import type { CrewDesktop } from "./desktop";
import { KNOWLEDGE_AGENTS_FILE, KNOWLEDGE_FILE } from "./sharedKnowledge";

/**
 * Owner approval of a build room's shared notes. Everyone who can push to
 * the repo can change them, and they become instructions for this device's
 * agents, so the owner's jobs use only text the owner approved. Kept on this
 * device, never synced.
 */

export const KNOWLEDGE_APPROVALS_KEY = "crew.knowledge.approvals.v1";
export const KNOWLEDGE_FILES = [KNOWLEDGE_FILE, KNOWLEDGE_AGENTS_FILE] as const;
export type KnowledgePath = (typeof KNOWLEDGE_FILES)[number];

export type KnowledgeRoom = { crewId: string; channelId: string };
/** Approved text by `crewId:channelId`, then by file. */
type KnowledgeApprovals = Record<string, Partial<Record<KnowledgePath, string>>>;
type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function isKnowledgeFile(path: string): path is KnowledgePath {
  return (KNOWLEDGE_FILES as readonly string[]).includes(path);
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

const roomKey = (room: KnowledgeRoom) => `${room.crewId}:${room.channelId}`;

export function loadKnowledgeApprovals(
  storage: StorageLike | null = defaultStorage(),
): KnowledgeApprovals {
  try {
    const parsed: unknown = JSON.parse(
      storage?.getItem(KNOWLEDGE_APPROVALS_KEY) ?? "{}",
    );
    if (!isRecord(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed)
        .filter((entry): entry is [string, Record<string, unknown>] =>
          isRecord(entry[1]),
        )
        .map(([key, files]) => [
          key,
          Object.fromEntries(
            KNOWLEDGE_FILES.filter(
              (path) => typeof files[path] === "string",
            ).map((path) => [path, files[path] as string]),
          ),
        ]),
    );
  } catch {
    return {};
  }
}

/** Last approved text; undefined when none was ever approved. */
export function approvedKnowledge(
  room: KnowledgeRoom,
  path: KnowledgePath,
  storage: StorageLike | null = defaultStorage(),
): string | undefined {
  const all = loadKnowledgeApprovals(storage);
  const key = roomKey(room);
  return Object.hasOwn(all, key) ? all[key][path] : undefined;
}

/** Approve exactly `text`. False when it could not be saved. */
export function approveKnowledge(
  room: KnowledgeRoom,
  path: string,
  text: string,
  storage: StorageLike | null = defaultStorage(),
): boolean {
  if (!storage || !isKnowledgeFile(path)) return false;
  const all = loadKnowledgeApprovals(storage);
  const key = roomKey(room);
  const next = { ...all, [key]: { ...all[key], [path]: text } };
  try {
    storage.setItem(KNOWLEDGE_APPROVALS_KEY, JSON.stringify(next));
    return true;
  } catch {
    return false;
  }
}

/**
 * Notes text for one job. `current` is null when the file can't be read.
 * `unapproved`: the owner should be told that notes exist but are not used.
 */
export function knowledgeForJob(input: {
  local: boolean;
  current: string | null;
  approved: string | undefined;
}): { text: string; unapproved: boolean } {
  const { local, current, approved } = input;
  if (!local) return { text: current ?? "", unapproved: false };
  if (approved !== undefined) return { text: approved, unapproved: false };
  return { text: "", unapproved: Boolean(current?.trim()) };
}

/**
 * After an agent wrote a notes file: approve the new text if it was the
 * owner's own job and the write started from (`base`) the approved text.
 */
export function approveOwnKnowledgeWrite(
  write: {
    local: boolean;
    room: KnowledgeRoom;
    path: string;
    /** File text the write started from; null when unknown. */
    base: string | null;
    content: string;
  },
  storage: StorageLike | null = defaultStorage(),
): boolean {
  const { local, room, path, base, content } = write;
  if (!local || base === null || !isKnowledgeFile(path)) return false;
  if (approvedKnowledge(room, path, storage) !== base) return false;
  return approveKnowledge(room, path, content, storage);
}

export function needsKnowledgeReview(
  current: string,
  approved: string | undefined,
): boolean {
  return current !== (approved ?? "");
}

/** Current text of a notes file; "" when missing, null when unreadable. */
export async function readKnowledge(
  desktop: Pick<CrewDesktop, "readProjectFile">,
  room: KnowledgeRoom,
  path: KnowledgePath,
): Promise<{ text: string | null; truncated: boolean }> {
  try {
    const r = await desktop.readProjectFile(room.crewId, room.channelId, path);
    if (r.ok) return { text: r.text, truncated: r.truncated };
    return { text: r.code === "not-found" ? "" : null, truncated: false };
  } catch {
    return { text: null, truncated: false };
  }
}

/** All but the mark that makes the character before it an emoji. */
const HIDDEN_CHARACTERS =
  /[\p{Cc}\p{Cf}]|(?!\uFE0F)\p{Default_Ignorable_Code_Point}|(?<![\p{Extended_Pictographic}\d#*])\uFE0F/gu;

/**
 * Spell out control and format characters (bidi overrides, zero-width
 * characters) and others that draw nothing, so the owner sees everything the
 * approval covers.
 */
export function showHiddenCharacters(text: string): string {
  return text.replace(HIDDEN_CHARACTERS, (char) =>
    char === "\n" || char === "\t"
      ? char
      : `\\u{${(char.codePointAt(0) ?? 0).toString(16)}}`,
  );
}

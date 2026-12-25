import { slugifyRoomId, type Channel } from "../config";

/**
 * Where an outside AI's post goes, whatever room is open or asked for (owner's
 * decision, 2026-12-25): pictures in ImageGen, texts in Build Room.
 */
const ROOM_FOR = { picture: "image-gen", text: "build-room" } as const;

export type AiPostKind = keyof typeof ROOM_FOR;

/** The room's id in this crew, or null when it has no such room. */
export function aiRoom(
  kind: AiPostKind,
  channels: readonly Pick<Channel, "id" | "name" | "preset">[],
): string | null {
  const wanted = ROOM_FOR[kind];
  const room =
    channels.find((c) => c.id === wanted) ??
    channels.find((c) => c.preset === wanted) ??
    channels.find((c) => slugifyRoomId(c.name) === wanted);
  return room?.id ?? null;
}

/**
 * Which room a peer is in. VDO.Ninja sends data and chat to the whole crew,
 * in every room, so both sides check: we send to the people in our room, and
 * drop what came from another one.
 */

import { screenGroupFor, isScreenShareLabel, type PresenceStreamGroups, type VdoPeer } from "./vdo";

type ScopePeer = Pick<VdoPeer, "uuid" | "streamID" | "label">;

/** The rooms presence reports for a peer; null when it is not mapped yet. */
export function peerRooms(
  peer: ScopePeer,
  { byStream, byLabel }: PresenceStreamGroups,
): string[] | null {
  return (
    (peer.streamID ? byStream[peer.streamID] : undefined) ??
    (peer.label ? byLabel[peer.label.toLowerCase()] : undefined) ??
    null
  );
}

/** True in the room, false in another one, null when not known yet. */
export function isPeerInRoom(
  peer: ScopePeer,
  groups: PresenceStreamGroups,
  channelId: string,
): boolean | null {
  const rooms = peerRooms(peer, groups);
  if (!rooms) return null;
  return (
    rooms.includes(channelId) ||
    (isScreenShareLabel(peer.label) && rooms.includes(screenGroupFor(channelId)))
  );
}

export type IncomingSource = {
  /** The room the sender says it is in; older versions don't say. */
  channelId?: string;
  /** The connection it came on, when VDO names it. */
  sender?: string | null;
  from: string;
};

/**
 * Whether a message belongs in `channelId`. What the sender says goes first,
 * because presence runs seconds behind a room switch. Someone who is not
 * mapped yet is let through, so nothing is lost right after they join.
 */
export function belongsInRoom(
  source: IncomingSource,
  peers: readonly VdoPeer[],
  groups: PresenceStreamGroups,
  channelId: string,
): boolean {
  if (source.channelId !== undefined) return source.channelId === channelId;
  const connection = source.sender
    ? peers.find((p) => p.uuid === source.sender)
    : undefined;
  if (connection) return isPeerInRoom(connection, groups, channelId) !== false;
  const name = source.from.trim().toLowerCase();
  const named = name
    ? peers.filter((p) => p.label?.trim().toLowerCase() === name)
    : [];
  return (
    named.length === 0 ||
    named.some((p) => isPeerInRoom(p, groups, channelId) !== false)
  );
}

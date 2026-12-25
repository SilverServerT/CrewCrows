/**
 * Which room a peer is in. VDO.Ninja sends data and chat to the whole crew,
 * in every room, so both sides check. Chat names its room and is kept there;
 * the rest goes to the people in our room, and from elsewhere it is dropped.
 */

import { compareVersions } from "./peerVersion";
import { isAgentGuest, isListedPeer, screenGroupFor, isScreenShareLabel, type PresenceStreamGroups, type VdoPeer } from "./vdo";

type ScopePeer = Pick<VdoPeer, "uuid" | "streamID" | "label">;

/** The rooms presence reports for a peer; null when it is not mapped yet. */
export function peerRooms(
  peer: ScopePeer,
  { byStream, byLabel }: PresenceStreamGroups,
): string[] | null {
  // Both names are chosen by the peer: "constructor" is no room list.
  const own = (rooms: Record<string, string[]>, key: string | undefined) =>
    key && Object.hasOwn(rooms, key) ? rooms[key] : undefined;
  return (
    own(byStream, peer.streamID) ??
    own(byLabel, peer.label?.toLowerCase()) ??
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

/** The room each connection last said it is in, by uuid. */
export type HeardRooms = Readonly<Record<string, { channelId: string; at: number }>>;

/** Presence has caught up with a room switch by then. */
const HEARD_MS = 30_000;

/**
 * Connections that get what we say in `channelId`: the people shown there, plus
 * those who just said they came in. Presence runs seconds behind a switch, and
 * a message sent in that gap would never reach them.
 */
export function roomTargets(
  shown: readonly Pick<VdoPeer, "uuid">[],
  peers: readonly Pick<VdoPeer, "uuid">[],
  heard: HeardRooms,
  channelId: string | null,
  now: number,
): string[] {
  const arrived = peers.filter(({ uuid }) => {
    const said = heard[uuid];
    return said?.channelId === channelId && now - said.at < HEARD_MS;
  });
  return [...new Set([...shown, ...arrived].map((p) => p.uuid))];
}

/** Older apps show a message for another room in the room they have open. */
const KEEPS_ROOMS_APART = "1.26.0";

/**
 * Connections that get chat for a room: the people in it, plus everyone in
 * another room whose app keeps it there as unread.
 */
export function crewTargets(
  inRoom: readonly string[],
  peers: readonly VdoPeer[],
  appVersion: (uuid: string) => string | null,
): string[] {
  const elsewhere = peers.filter((p) => {
    if (!isListedPeer(p) || isScreenShareLabel(p.label)) return false;
    if (isAgentGuest(p.streamID, p.label)) return false;
    const app = appVersion(p.uuid);
    return app !== null && compareVersions(app, KEEPS_ROOMS_APART) >= 0;
  });
  return [...new Set([...inRoom, ...elsewhere.map((p) => p.uuid)])];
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

/**
 * What to do with the plain chat copy for browser guests (phones). VDO has no
 * way to chat to one guest: a target is ignored and every room gets it
 * (measured 2026-12-24). So hold it back while a guest is, or may be, elsewhere.
 */
export function guestChatRoute(
  peers: readonly VdoPeer[],
  groups: PresenceStreamGroups,
  channelId: string,
  isGuest: (uuid: string) => boolean,
): "none" | "send" | "hold" {
  const rooms = peers
    .filter((p) => !isScreenShareLabel(p.label) && isGuest(p.uuid))
    .map((p) => isPeerInRoom(p, groups, channelId));
  if (rooms.every((here) => here === false)) return "none";
  return rooms.every((here) => here === true) ? "send" : "hold";
}

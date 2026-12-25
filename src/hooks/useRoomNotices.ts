import { useCallback, useEffect, useRef } from "react";
import type { Channel } from "../config";
import { isPeerInRoom } from "../lib/channelScope";
import type { ChatEntry } from "../lib/chatHistory";
import type { CrewDesktop } from "../lib/desktop";
import {
  createJoinAnnouncementState,
  observeJoinPeers,
  type JoinAnnouncementState,
} from "../lib/joinAnnouncements";
import { busierRoom } from "../lib/roomNotices";
import type { PresenceStreamGroups, VdoPeer } from "../lib/vdo";

type Options = {
  desktop: CrewDesktop | null;
  channel: Channel | null;
  channels: Channel[];
  visibleHumanPeers: VdoPeer[];
  presenceGroups: PresenceStreamGroups;
  roomCounts: Record<string, number> | null;
  displayName: string;
  appendChat: (entry: Omit<ChatEntry, "id">, channelId: string) => unknown;
};

/**
 * "Someone joined", in this room's chat and as a system notice. `notify` keeps
 * its identity for the whole shell: the bridge effect depends on it.
 */
export function useRoomNotices({
  desktop,
  channel,
  channels,
  visibleHumanPeers,
  presenceGroups,
  roomCounts,
  displayName,
  appendChat,
}: Options) {
  const notify = useCallback(
    (title: string, body?: string) => {
      try {
        if (desktop) {
          void desktop.notify(title, body);
          return;
        }
        if (!("Notification" in window)) return;
        if (Notification.permission === "granted") {
          const n = new Notification(title, { body });
          n.onclick = () => window.focus();
        } else if (Notification.permission === "default") {
          void Notification.requestPermission();
        }
      } catch {
        // Notifications are best-effort.
      }
    },
    [desktop],
  );

  // Notify when a new peer joins the active channel (unfocused only).
  // Identity is the normalized display label per channel, not the VDO
  // UUID: a reconnect/stream rotation can give one person a new UUID,
  // which used to print duplicate join lines. The helper also suppresses
  // repeat joins within a reconnect grace window and dedupes multiple
  // stream entries for the same person.
  const joinAnnouncementRef = useRef<JoinAnnouncementState>(
    createJoinAnnouncementState(),
  );
  useEffect(() => {
    if (!channel) {
      joinAnnouncementRef.current = createJoinAnnouncementState();
      return;
    }
    // Until the director's first group map lands, visiblePeers still
    // contains cross-group peers (fail-open for the member list) —
    // announcing now would print join rows for guests in other
    // channels. Wait for the map; baseline then sets from the
    // filtered list.
    if (
      Object.keys(presenceGroups.byStream).length === 0 &&
      Object.keys(presenceGroups.byLabel).length === 0
    ) {
      return;
    }
    const result = observeJoinPeers(joinAnnouncementRef.current, {
      channelId: channel.id,
      // Only people confirmed in this room: someone presence hasn't placed
      // yet may just have joined another one.
      peers: visibleHumanPeers.filter(
        (p) => isPeerInRoom(p, presenceGroups, channel.id) === true,
      ),
      selfName: displayName,
      now: Date.now(),
    });
    joinAnnouncementRef.current = result.state;
    const fresh = result.fresh;
    if (fresh.length === 0) return;
    appendChat(
      {
        text: `${fresh.map((p) => p.label).join(", ")} joined ${channel.name}`,
        from: "Crew",
        self: false,
        system: true,
        time: Date.now(),
      },
      channel.id,
    );
    if (document.hasFocus()) return;
    notify(
      `${fresh[0]?.label} joined ${channel.name}`,
      fresh.length > 1 ? `+${fresh.length - 1} more` : undefined,
    );
  }, [appendChat, visibleHumanPeers, channel, notify, presenceGroups, displayName]);

  // Notify when occupancy grows in a room we're not sitting in.
  const prevCountsRef = useRef<Record<string, number> | null>(null);
  useEffect(() => {
    if (!roomCounts) return;
    const prev = prevCountsRef.current;
    prevCountsRef.current = roomCounts;
    if (!prev || document.hasFocus()) return;
    const busier = busierRoom(prev, roomCounts, channel?.id ?? null);
    if (!busier) return;
    const { id, count } = busier;
    const name = channels.find((c) => c.id === id)?.name ?? id;
    notify(`${name} — ${count} ${count === 1 ? "person" : "people"}`, "Someone joined");
  }, [roomCounts, channel, channels, notify]);

  return { notify };
}

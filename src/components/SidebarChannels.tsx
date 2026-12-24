import { useRef, useState } from "react";
import type { Channel, ChannelMode, ChannelPreset } from "../config";
import type { ChannelUnread } from "../lib/chatRead";
import { isChannelPreset, presetById } from "../lib/roomPresets";
import { ConfirmModal } from "./ConfirmModal";
import { CreateRoomModal } from "./CreateRoomModal";
import { CrowBadge } from "./CrowBadge";

type Props = {
  channels: Channel[];
  activeChannelId: string | null;
  agents?: Array<{
    online?: boolean;
  }>;
  roomCounts: Record<string, number> | null;
  roomAgents?: Record<string, string[]>;
  /** Per-channel unread count + @mention count (active channel omitted). */
  channelUnread?: Record<string, ChannelUnread>;
  customChannelIds: string[];
  onSelectChannel: (channel: Channel) => void;
  onDeleteRoom: (id: string) => void;
  onOpenAgentsRoom?: () => void;
  onCreateRoom: (name: string, mode: ChannelMode, preset?: ChannelPreset) => void;
};

export function SidebarChannels({
  channels,
  activeChannelId,
  agents = [],
  roomCounts,
  roomAgents,
  channelUnread,
  customChannelIds,
  onSelectChannel,
  onDeleteRoom,
  onOpenAgentsRoom,
  onCreateRoom,
}: Props) {
  const [creatingRoom, setCreatingRoom] = useState(false);
  const [deletingRoom, setDeletingRoom] = useState<Channel | null>(null);
  const addRoomRef = useRef<HTMLButtonElement>(null);

  function closeCreateRoom() {
    setCreatingRoom(false);
    addRoomRef.current?.focus({ preventScroll: true });
  }

  return (
    <div className="sidebar__section sidebar__section--channels">
      <div className="sidebar__section-head">
        <h2 className="sidebar__label">Channels</h2>
        <button
          ref={addRoomRef}
          type="button"
          className="section-add-btn"
          aria-haspopup="dialog"
          onClick={() => setCreatingRoom(true)}
        >
          + Room
        </button>
      </div>
      <ul className="channel-list">
        {channels.map((channel) => {
          const active = channel.id === activeChannelId;
          const count = roomCounts ? (roomCounts[channel.id] ?? 0) : null;
          // AI agents are not counted as people: the room's people count
          // stays human-only; an online agent in the active room gets a
          // separate AI marker in the room list.
          const roomAiLabels = roomAgents?.[channel.id] ?? [];
          const hasRoomAi = roomAiLabels.length > 0;
          const showAi =
            hasRoomAi || (active && agents.some((a) => a.online !== false));
          const unread = channelUnread?.[channel.id];
          const unreadCount =
            !active && unread && unread.count > 0 ? unread.count : 0;
          const mentionCount =
            unreadCount > 0 && unread && unread.mentions > 0
              ? unread.mentions
              : 0;
          const unreadAria =
            unreadCount > 0
              ? `, ${unreadCount} unread message${unreadCount === 1 ? "" : "s"}${
                  mentionCount > 0
                    ? `, ${mentionCount} mention${mentionCount === 1 ? "" : "s"}`
                    : ""
                }`
              : "";
          const presetGlyph =
            channel.preset && isChannelPreset(channel.preset)
              ? presetById(channel.preset)?.icon
              : null;
          return (
            <li key={channel.id}>
              <button
                type="button"
                className={`channel ${active ? "channel--active" : ""}`}
                aria-current={active ? "true" : undefined}
                aria-label={`${channel.name} (${channel.mode === "video" ? "cam" : channel.mode}, ${count ?? "…"} people${showAi ? ", AI in room" : ""}${unreadAria})`}
                onClick={() => onSelectChannel(channel)}
              >
                <span className="channel__glyph" aria-hidden>
                  {presetGlyph ? (
                    presetGlyph
                  ) : channel.mode === "voice" ? (
                    <CrowBadge kind="voice" size={22} />
                  ) : channel.mode === "idle" ? (
                    <CrowBadge kind="afk" size={22} />
                  ) : channel.mode === "code" ? (
                    "</>"
                  ) : (
                    "◉"
                  )}
                </span>
                <span className="channel__name">
                  {channel.name}
                  {showAi ? (
                    <span
                      className="channel__ai"
                      title={
                        hasRoomAi
                          ? `AI in this room: ${roomAiLabels.join(", ")}`
                          : "AI agents available in this room"
                      }
                    >
                      AI
                    </span>
                  ) : null}
                </span>
                <span className="channel__badges">
                  {unreadCount > 0 ? (
                    <>
                      {mentionCount > 0 ? (
                        <span
                          className="channel__mention"
                          title={`${mentionCount} unread mention${mentionCount === 1 ? "" : "s"}`}
                          aria-hidden="true"
                        >
                          @
                        </span>
                      ) : null}
                      <span
                        className="channel__unread"
                        title={`${unreadCount} unread message${unreadCount === 1 ? "" : "s"}`}
                        aria-hidden="true"
                      >
                        {unreadCount > 99 ? "99+" : unreadCount}
                      </span>
                    </>
                  ) : null}
                  <span
                    className={`channel__count${count !== null && count > 0 ? " channel__count--on" : ""}`}
                    title="People in this room"
                  >
                    {count ?? "…"}
                  </span>
                </span>
              </button>
              {customChannelIds.includes(channel.id) ? (
                <button
                  type="button"
                  className="channel__del"
                  title={`Delete room ${channel.name}`}
                  aria-label={`Delete room ${channel.name}`}
                  onClick={() => setDeletingRoom(channel)}
                >
                  ×
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {onOpenAgentsRoom ? (
        <button
          type="button"
          className="sidebar__agents-room"
          onClick={onOpenAgentsRoom}
        >
          <span className="sidebar__agents-room-icon" aria-hidden="true">
            ✦
          </span>
          <span>Agents &amp; models</span>
        </button>
      ) : null}
      {creatingRoom ? (
        <CreateRoomModal
          onClose={closeCreateRoom}
          channels={channels}
          onCreateRoom={onCreateRoom}
        />
      ) : null}
      {deletingRoom ? (
        <ConfirmModal
          title="Delete room?"
          confirmLabel="Delete room"
          onCancel={() => setDeletingRoom(null)}
          onConfirm={() => {
            onDeleteRoom(deletingRoom.id);
            setDeletingRoom(null);
            // The button that asked goes away with the room.
            addRoomRef.current?.focus({ preventScroll: true });
          }}
        >
          This deletes <strong>{deletingRoom.name}</strong> and its chat
          history.
        </ConfirmModal>
      ) : null}
    </div>
  );
}

import type { FormEvent } from "react";
import type { Channel, ChannelMode } from "../config";
import { CrowBadge } from "./CrowBadge";

export type SidebarChannelsState = {
  creatingRoom: boolean;
  roomName: string;
  roomMode: ChannelMode;
  setCreatingRoom: (creating: boolean) => void;
  setRoomName: (name: string) => void;
  setRoomMode: (mode: ChannelMode) => void;
  submitRoom: (e: FormEvent) => void;
};

type Props = {
  channels: Channel[];
  activeChannelId: string | null;
  agents?: Array<{
    online?: boolean;
  }>;
  roomCounts: Record<string, number> | null;
  roomAgents?: Record<string, string[]>;
  customChannelIds: string[];
  onSelectChannel: (channel: Channel) => void;
  onDeleteRoom: (id: string) => void;
  onOpenAgentsRoom?: () => void;
  state: SidebarChannelsState;
};

export function SidebarChannels({
  channels,
  activeChannelId,
  agents = [],
  roomCounts,
  roomAgents,
  customChannelIds,
  onSelectChannel,
  onDeleteRoom,
  onOpenAgentsRoom,
  state,
}: Props) {
  const {
    creatingRoom,
    roomName,
    roomMode,
    setCreatingRoom,
    setRoomName,
    setRoomMode,
    submitRoom,
  } = state;

  return (
    <div className="sidebar__section">
      <div className="sidebar__section-head">
        <h2 className="sidebar__label">Channels</h2>
        {!creatingRoom ? (
          <button
            type="button"
            className="section-add-btn"
            onClick={() => {
              setRoomName("");
              setRoomMode("video");
              setCreatingRoom(true);
            }}
          >
            + Room
          </button>
        ) : null}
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
          return (
            <li key={channel.id}>
              <button
                type="button"
                className={`channel ${active ? "channel--active" : ""}`}
                aria-current={active ? "true" : undefined}
                aria-label={`${channel.name} (${channel.mode === "video" ? "cam" : channel.mode}, ${count ?? "…"} people${showAi ? ", AI in room" : ""})`}
                onClick={() => onSelectChannel(channel)}
              >
                <span className="channel__glyph" aria-hidden>
                  {channel.mode === "voice" ? (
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
                <span
                  className={`channel__count${count !== null && count > 0 ? " channel__count--on" : ""}`}
                  title="People in this room"
                >
                  {count ?? "…"}
                </span>
              </button>
              {customChannelIds.includes(channel.id) ? (
                <button
                  type="button"
                  className="channel__del"
                  title={`Delete room ${channel.name}`}
                  aria-label={`Delete room ${channel.name}`}
                  onClick={() => {
                    if (
                      window.confirm(
                        `Delete room "${channel.name}" and its chat history?`,
                      )
                    ) {
                      onDeleteRoom(channel.id);
                    }
                  }}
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
        <form className="room-create" onSubmit={submitRoom}>
          <input
            className="mic-select"
            value={roomName}
            onChange={(e) => setRoomName(e.target.value)}
            placeholder="Room name"
            maxLength={40}
            autoFocus
            aria-label="Room name"
          />
          <div className="room-create__row">
            <select
              className="mic-select room-create__select"
              value={roomMode}
              onChange={(e) => setRoomMode(e.target.value as ChannelMode)}
              aria-label="Room type"
            >
              <option value="video">Video</option>
              <option value="voice">Voice</option>
              <option value="idle">Idle (chat only)</option>
              <option value="code">Code (live preview)</option>
            </select>
            <button
              type="submit"
              className="btn btn--primary room-create__btn"
              disabled={!roomName.trim()}
            >
              Create
            </button>
            <button
              type="button"
              className="btn btn--ghost room-create__btn"
              onClick={() => setCreatingRoom(false)}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}

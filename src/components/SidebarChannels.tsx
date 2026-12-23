import { useRef, type FormEvent } from "react";
import type { Channel, ChannelMode } from "../config";
import type { ChannelUnread } from "../lib/chatRead";
import {
  ROOM_PRESETS,
  isChannelPreset,
  presetById,
  type RoomPresetId,
} from "../lib/roomPresets";
import { CrowBadge } from "./CrowBadge";

export type SidebarChannelsState = {
  creatingRoom: boolean;
  roomName: string;
  roomMode: ChannelMode;
  setCreatingRoom: (creating: boolean) => void;
  setRoomName: (name: string) => void;
  setRoomMode: (mode: ChannelMode) => void;
  submitRoom: (e: FormEvent) => void;
  createPresetRoom: (presetId: RoomPresetId) => void;
};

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
  state: SidebarChannelsState;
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
    createPresetRoom,
  } = state;
  const roomNameRef = useRef<HTMLInputElement>(null);

  return (
    <div className="sidebar__section sidebar__section--channels">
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
        <div className="room-presets" role="group" aria-label="Room presets">
          {ROOM_PRESETS.map((preset) => {
            const disabled = Boolean(preset.disabled);
            const reasonId = `room-preset-reason-${preset.id}`;
            const isCustom = preset.id === "custom";
            const isWide = isCustom || disabled;
            return (
              <button
                key={preset.id}
                type="button"
                data-preset={preset.id}
                className={`room-preset${isWide ? " room-preset--wide" : ""}${
                  disabled ? " room-preset--disabled" : ""
                }${isCustom ? " room-preset--custom" : ""}`}
                disabled={disabled}
                aria-disabled={disabled || undefined}
                aria-describedby={disabled ? reasonId : undefined}
                title={disabled ? preset.disabledReason : preset.description}
                onClick={() => {
                  if (disabled) return;
                  if (isCustom) {
                    roomNameRef.current?.focus();
                    return;
                  }
                  if (isChannelPreset(preset.id)) {
                    createPresetRoom(preset.id);
                  }
                }}
              >
                <span className="room-preset__top">
                  <span className="room-preset__icon" aria-hidden>
                    {preset.icon}
                  </span>
                  <span className="room-preset__label">{preset.label}</span>
                  {disabled ? (
                    <span className="room-preset__soon">Soon</span>
                  ) : null}
                </span>
                <span
                  id={disabled ? reasonId : undefined}
                  className={`room-preset__desc${disabled ? " room-preset__desc--reason" : ""}`}
                >
                  {disabled ? preset.disabledReason : preset.description}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
      {creatingRoom ? (
        <form className="room-create" onSubmit={submitRoom}>
          <input
            ref={roomNameRef}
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

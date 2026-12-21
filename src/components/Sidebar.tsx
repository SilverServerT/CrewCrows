import { useState, type FormEvent } from "react";
import { config, type Channel, type ChannelMode } from "../config";
import { sha256Hex } from "../lib/invite";
import type {
  AudioFilters,
  PresenceGuest,
  VdoDevice,
  VdoPeer,
} from "../lib/vdo";

type Props = {
  collapsed: boolean;
  onToggleSidebar: () => void;
  channels: Channel[];
  activeChannelId: string | null;
  peers: VdoPeer[];
  /** Per-stream loudness levels (streamID -> 0..1). */
  levels: Record<string, number>;
  /** Own mic level when unambiguous, else null. */
  selfLevel: number | null;
  micDevices: VdoDevice[];
  selectedMicId: string | null;
  onSelectMic: (deviceId: string | null, label: string | null) => void;
  onRenameName: (name: string) => void;
  waitingGuests: PresenceGuest[];
  roomCodeHash: string;
  onSetRoomCodeHash: (hash: string) => void;
  /** Direct vdo.ninja link (current channel, or first channel when idle). */
  copyLink: string;
  audioFilters: AudioFilters;
  onToggleAudioFilter: (key: keyof AudioFilters, enabled: boolean) => void;
  videoDevices: VdoDevice[];
  selectedCamId: string | null;
  onSelectCam: (deviceId: string | null, label: string | null) => void;
  videoAspect: string | null;
  onSelectVideoAspect: (value: string | null) => void;
  faceCrop: boolean;
  onToggleFaceCrop: (enabled: boolean) => void;
  customChannelIds: string[];
  /** Occupant counts per room id from presence observer; null until first poll. */
  roomCounts: Record<string, number> | null;
  onCreateRoom: (name: string, mode: ChannelMode) => void;
  onDeleteRoom: (id: string) => void;
  selfName: string;
  onSelectChannel: (channel: Channel) => void;
  onSignOut: () => void;
};

function LevelMeter({ level }: { level: number | null }) {
  const pct = level === null ? 0 : Math.max(0, Math.min(100, level * 100));
  const speaking = level !== null && level > 0.08;
  return (
    <span
      className={`member__meter${speaking ? " member__meter--speaking" : ""}`}
      aria-hidden
      title={level === null ? undefined : `Volume ${Math.round(pct)}%`}
    >
      <i style={{ width: `${pct}%` }} />
    </span>
  );
}

export function Sidebar({
  collapsed,
  onToggleSidebar,
  channels,
  activeChannelId,
  peers,
  levels,
  selfLevel,
  micDevices,
  selectedMicId,
  onSelectMic,
  onRenameName,
  waitingGuests,
  roomCodeHash,
  onSetRoomCodeHash,
  copyLink,
  audioFilters,
  onToggleAudioFilter,
  videoDevices,
  selectedCamId,
  onSelectCam,
  videoAspect,
  onSelectVideoAspect,
  faceCrop,
  onToggleFaceCrop,
  customChannelIds,
  roomCounts,
  onCreateRoom,
  onDeleteRoom,
  selfName,
  onSelectChannel,
  onSignOut,
}: Props) {
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(selfName);
  const [copied, setCopied] = useState(false);
  const [roomCodeCurrent, setRoomCodeCurrent] = useState("");
  const [roomCodeNew, setRoomCodeNew] = useState("");
  const [roomCodeMsg, setRoomCodeMsg] = useState<string | null>(null);
  const [creatingRoom, setCreatingRoom] = useState(false);
  const [roomName, setRoomName] = useState("");
  const [roomMode, setRoomMode] = useState<ChannelMode>("video");

  function submitRoom(e: FormEvent) {
    e.preventDefault();
    const name = roomName.trim();
    if (!name) return;
    onCreateRoom(name, roomMode);
    setCreatingRoom(false);
    setRoomName("");
  }

  function startEditName() {
    setNameDraft(selfName);
    setEditingName(true);
  }

  async function copyText(text: string) {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand("copy");
        ta.remove();
      } catch {
        ok = false;
      }
    }
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  async function submitRoomCode(e: FormEvent) {
    e.preventDefault();
    if (!roomCodeNew) return;
    if (roomCodeHash) {
      const currentHash = await sha256Hex(roomCodeCurrent);
      if (currentHash !== roomCodeHash) {
        setRoomCodeMsg("Current code is incorrect.");
        return;
      }
    }
    onSetRoomCodeHash(await sha256Hex(roomCodeNew));
    setRoomCodeCurrent("");
    setRoomCodeNew("");
    setRoomCodeMsg("Room code updated.");
  }

  function saveName(e: FormEvent) {
    e.preventDefault();
    const name = nameDraft.trim();
    if (!name) return;
    onRenameName(name);
    setEditingName(false);
  }

  if (collapsed) {
    return (
      <aside className="sidebar sidebar--rail">
        <button
          type="button"
          className="rail-btn"
          onClick={onToggleSidebar}
          title="Expand sidebar"
          aria-label="Expand sidebar"
        >
          »
        </button>
        <div className="rail-channels">
          {channels.map((channel) => (
            <button
              key={channel.id}
              type="button"
              className={`rail-btn${channel.id === activeChannelId ? " rail-btn--active" : ""}`}
              title={`${channel.name} (${roomCounts ? (roomCounts[channel.id] ?? 0) : "…"} people)`}
              aria-label={channel.name}
              onClick={() => onSelectChannel(channel)}
            >
              {channel.mode === "voice" ? "◎" : channel.mode === "idle" ? "○" : "◉"}
            </button>
          ))}
        </div>
      </aside>
    );
  }

  return (
    <aside className="sidebar">
      <header className="sidebar__header">
        <div className="sidebar__header-row">
          <h1 className="sidebar__brand">{config.serverName}</h1>
          <button
            type="button"
            className="rail-btn rail-btn--small"
            onClick={onToggleSidebar}
            title="Collapse sidebar"
            aria-label="Collapse sidebar"
          >
            «
          </button>
        </div>
        {editingName ? (
          <form className="name-edit" onSubmit={saveName}>
            <input
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              maxLength={32}
              autoFocus
              onFocus={(e) => e.target.select()}
              aria-label="Display name"
            />
            <button type="submit" className="btn btn--primary name-edit__btn">
              Save
            </button>
            <button
              type="button"
              className="btn btn--ghost name-edit__btn"
              onClick={() => {
                setNameDraft(selfName);
                setEditingName(false);
              }}
            >
              Cancel
            </button>
          </form>
        ) : (
          <p className="sidebar__you">
            Signed in as {selfName}{" "}
            <button
              type="button"
              className="name-edit-btn"
              onClick={startEditName}
              title="Change display name"
            >
              Edit
            </button>
          </p>
        )}
      </header>

      <div className="sidebar__section">
        <h2 className="sidebar__label">Channels</h2>
        <ul className="channel-list">
          {channels.map((channel) => {
            const active = channel.id === activeChannelId;
            const count = roomCounts ? (roomCounts[channel.id] ?? 0) : null;
            return (
              <li key={channel.id}>
                <button
                  type="button"
                  className={`channel ${active ? "channel--active" : ""}`}
                  onClick={() => onSelectChannel(channel)}
                >
                  <span className="channel__glyph" aria-hidden>
                    {channel.mode === "voice" ? "◎" : channel.mode === "idle" ? "○" : "◉"}
                  </span>
                  <span className="channel__name">{channel.name}</span>
                  <span
                    className={`channel__count${count !== null && count > 0 ? " channel__count--on" : ""}`}
                    title="People in this room"
                  >
                    {count ?? "…"}
                  </span>
                  <span className="channel__mode">
                    {channel.mode === "voice" ? "voice" : channel.mode === "idle" ? "idle" : "cam"}
                  </span>
                </button>
                {customChannelIds.includes(channel.id) ? (
                  <button
                    type="button"
                    className="channel__del"
                    title={`Delete room ${channel.name}`}
                    aria-label={`Delete room ${channel.name}`}
                    onClick={() => onDeleteRoom(channel.id)}
                  >
                    ×
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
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
        ) : (
          <button
            type="button"
            className="btn btn--ghost room-new-btn"
            onClick={() => {
              setRoomName("");
              setRoomMode("video");
              setCreatingRoom(true);
            }}
          >
            + New room
          </button>
        )}
      </div>

      <details className="sidebar__section side-details side-details--pop">
        <summary className="sidebar__label">Video crop</summary>
        <div className="side-pop">
          <select
            className="mic-select"
            aria-label="Camera"
            value={selectedCamId ?? "default"}
            onChange={(e) => {
              const opt = e.target.options[e.target.selectedIndex];
              onSelectCam(
                e.target.value === "default" ? null : e.target.value,
                e.target.value === "default" ? null : (opt?.text ?? null),
              );
            }}
            disabled={videoDevices.length === 0}
          >
            <option value="default">System default</option>
            {videoDevices
              .filter((d) => d.deviceId !== "default")
              .map((device, index) => (
                <option key={`${device.deviceId}-${index}`} value={device.deviceId}>
                  {device.label || `Camera ${index + 1}`}
                </option>
              ))}
          </select>
          <select
            className="mic-select"
            aria-label="Video aspect ratio"
            value={videoAspect ?? "auto"}
            onChange={(e) =>
              onSelectVideoAspect(e.target.value === "auto" ? null : e.target.value)
            }
          >
            <option value="auto">Auto aspect</option>
            <option value="landscape">16:9 Landscape</option>
            <option value="1.33333">4:3</option>
            <option value="square">Square 1:1</option>
            <option value="portrait">Portrait 9:16</option>
          </select>
          <div className="audio-filters">
            <label className="audio-filter">
              <input
                type="checkbox"
                checked={faceCrop}
                onChange={(e) => onToggleFaceCrop(e.target.checked)}
              />
              <span>Auto face crop</span>
            </label>
          </div>
        </div>
      </details>

      <div className="sidebar__section">
        <h2 className="sidebar__label">Microphone</h2>
        <select
          className="mic-select"
          aria-label="Microphone"
          value={selectedMicId ?? "default"}
          onChange={(e) => {
            const opt = e.target.options[e.target.selectedIndex];
            onSelectMic(
              e.target.value === "default" ? null : e.target.value,
              e.target.value === "default" ? null : (opt?.text ?? null),
            );
          }}
          disabled={micDevices.length === 0}
        >
          <option value="default">System default</option>
          {micDevices
            .filter((d) => d.deviceId !== "default")
            .map((device, index) => (
              <option key={`${device.deviceId}-${index}`} value={device.deviceId}>
                {device.label || `Microphone ${index + 1}`}
              </option>
            ))}
        </select>
        <details className="side-details side-details--pop">
          <summary className="sidebar__label">Audio filters</summary>
          <div className="audio-filters">
            {(
              [
                ["echoCancellation", "Echo cancellation"],
                ["noiseSuppression", "Noise suppression"],
                ["autoGain", "Auto gain"],
                ["noiseGate", "Noise gate"],
                ["compressor", "Compressor"],
                ["limiter", "Limiter"],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="audio-filter">
                <input
                  type="checkbox"
                  checked={audioFilters[key]}
                  disabled={audioFilters.proAudio}
                  onChange={(e) => onToggleAudioFilter(key, e.target.checked)}
                />
                <span>{label}</span>
              </label>
            ))}
            <label className="audio-filter">
              <input
                type="checkbox"
                checked={audioFilters.proAudio}
                onChange={(e) => onToggleAudioFilter("proAudio", e.target.checked)}
              />
              <span>Pro audio</span>
            </label>
          </div>
        </details>
      </div>

      <div className="sidebar__section">
        <h2 className="sidebar__label">Room code</h2>
        {config.guestPasswordHash ? (
          <p className="gate__hint">
            Set by this build — guests enter it in the waiting room.
          </p>
        ) : (
          <form className="room-code-form" onSubmit={submitRoomCode}>
            {roomCodeHash ? (
              <input
                type="password"
                className="mic-select"
                value={roomCodeCurrent}
                onChange={(e) => setRoomCodeCurrent(e.target.value)}
                placeholder="Current code"
                autoComplete="off"
                aria-label="Current room code"
              />
            ) : null}
            <input
              type="password"
              className="mic-select"
              value={roomCodeNew}
              onChange={(e) => setRoomCodeNew(e.target.value)}
              placeholder={roomCodeHash ? "New code" : "Set a room code"}
              autoComplete="off"
              aria-label="New room code"
            />
            <button
              type="submit"
              className="btn btn--primary name-edit__btn"
              disabled={!roomCodeNew || (Boolean(roomCodeHash) && !roomCodeCurrent)}
            >
              Save code
            </button>
            {roomCodeMsg ? <p className="gate__hint">{roomCodeMsg}</p> : null}
          </form>
        )}
      </div>

      <div className="sidebar__section sidebar__section--grow">
        <h2 className="sidebar__label">In channel</h2>
        {activeChannelId ? (
          <>
          <ul className="member-list">
            <li className="member member--self">
              <span>{selfName} (you)</span>
              <LevelMeter level={selfLevel} />
            </li>
            {peers.map((peer) => (
              <li key={peer.uuid} className="member">
                <span>{peer.label || peer.streamID || "Peer"}</span>
                <LevelMeter
                  level={peer.streamID ? (levels[peer.streamID] ?? 0) : null}
                />
              </li>
            ))}
          </ul>
          {waitingGuests.length > 0 ? (
            <>
              <h3 className="sidebar__label">Waiting</h3>
              <ul className="member-list">
                {waitingGuests.slice(0, 3).map((guest) => (
                  <li key={guest.streamID} className="member">
                    <span>{guest.label || guest.streamID}</span>
                    <span className="member__waiting-note">in lobby</span>
                  </li>
                ))}
                {waitingGuests.length > 3 ? (
                  <li className="member">
                    <span>+{waitingGuests.length - 3} more waiting</span>
                  </li>
                ) : null}
              </ul>
            </>
          ) : null}
          </>
        ) : (
          <p className="sidebar__hint">Join a channel to see who’s here.</p>
        )}
      </div>

      <footer className="sidebar__footer">
        <button
          type="button"
          className="btn btn--ghost invite-copy"
          onClick={() => void copyText(copyLink)}
          disabled={copied}
          title="Copy a direct vdo.ninja link for this channel (no app needed) — contains the room password, DM only"
        >
          {copied ? "Copied!" : "Copy link"}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onSignOut}>
          Sign out
        </button>
      </footer>
    </aside>
  );
}

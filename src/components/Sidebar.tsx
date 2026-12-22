import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import type { Channel, ChannelMode } from "../config";
import {
  canRotateCrewCredentials,
  encodeCrewInvite,
  type Crew,
} from "../lib/crews";
import { APP_NAME, APP_VERSION } from "../branding";
import { ACCENTS } from "../lib/accent";
import { THEME_MODES, type ThemeMode } from "../lib/theme";
import { LAYOUT_PRESETS, VIDEO_QUALITIES } from "../lib/vdo";
import type { VideoQualityId } from "../lib/vdo";
import crowMark from "../assets/brand/crow-mark.webp";
import { CrowAvatar } from "./CrowAvatar";
import { CrowBadge } from "./CrowBadge";
import { ConnectionsSettings } from "./ConnectionsSettings";
import { WhisperSettings } from "./WhisperSettings";
import type { WhisperSettings as WhisperSettingsType } from "../lib/whisper";
import { AgentShareSettings } from "./AgentShareSettings";
import { MicTester } from "./MicTester";
import type { AgentShareSettings as AgentShareSettingsType } from "../lib/agentJobs";
import type {
  AudioFilters,
  VdoDevice,
  VdoPeer,
} from "../lib/vdo";
import {
  agentStatusBadge,
  isAgentStatusFresh,
  type CrewAgentStatus,
} from "../lib/agentStatus";
import { isObsVirtualCamera } from "../lib/obsCamera";

type Props = {
  collapsed: boolean;
  onToggleSidebar: () => void;
  channels: Channel[];
  activeChannelId: string | null;
  peers: VdoPeer[];
  /** Peers' agent activity (crewAgentStatus pipe), keyed by display name. */
  agentStatusByFrom?: Record<string, CrewAgentStatus>;
  /** Agents in this channel (local runnable connections + shared agents). */
  agents?: Array<{
    name: string;
    handle: string;
    owner?: string;
    status?: CrewAgentStatus;
    online?: boolean;
    offlineReason?: string;
    /** True when the agent is shared with the crew (own or peer share). */
    shared?: boolean;
  }>;
  /** Per-stream loudness levels (streamID -> 0..1). */
  levels: Record<string, number>;
  /** Own mic level when unambiguous, else null. */
  selfLevel: number | null;
  micDevices: VdoDevice[];
  selectedMicId: string | null;
  onSelectMic: (deviceId: string | null, label: string | null) => void;
  onRenameName: (name: string) => void;
  /** Direct vdo.ninja link (current channel, or first channel when idle). */
  copyLink: string;
  audioFilters: AudioFilters;
  onToggleAudioFilter: (key: keyof AudioFilters, enabled: boolean) => void;
  videoDevices: VdoDevice[];
  selectedCamId: string | null;
  onSelectCam: (deviceId: string | null, label: string | null) => void;
  videoAspect: string | null;
  onSelectVideoAspect: (value: string | null) => void;
  videoQuality: VideoQualityId;
  onSelectVideoQuality: (id: VideoQualityId) => void;
  faceCrop: boolean;
  onToggleFaceCrop: (enabled: boolean) => void;
  customChannelIds: string[];
  /** Occupant counts per room id from presence observer; null until first poll. */
  roomCounts: Record<string, number> | null;
  /** Legacy AI agent guests per room id (labels), from presence. */
  roomAgents?: Record<string, string[]>;
  onCreateRoom: (name: string, mode: ChannelMode) => void;
  onDeleteRoom: (id: string) => void;
  selfName: string;
  onSelectChannel: (channel: Channel) => void;
  onSignOut: () => void;
  whisperSettings: WhisperSettingsType;
  whisperToken: string;
  onSaveWhisper: (settings: WhisperSettingsType, token: string) => string | null;
  agentShare: AgentShareSettingsType;
  onSaveAgentShare: (settings: AgentShareSettingsType) => string | null;
  /** Open the Agents & models room panel. */
  onOpenAgentsRoom?: () => void;
  /** Active crew display name (sidebar header). */
  crewName: string;
  crews: Crew[];
  activeCrewId: string;
  onSwitchCrew: (crewId: string) => void;
  onCreateCrew: (name: string) => { ok: true } | { ok: false; error: string };
  onJoinCrew: (code: string) => string | null;
  onLeaveCrew: (crewId: string) => void;
  /** Cycle the active crew's room id + password (owned crews only). */
  onRotateCrew: () => void;
  accent: string;
  onSelectAccent: (id: string) => void;
  themeMode: ThemeMode;
  onSelectThemeMode: (mode: ThemeMode) => void;
  time24h: boolean;
  onToggleTime24h: (enabled: boolean) => void;
  layoutPreset: string;
  onSelectLayoutPreset: (id: string) => void;
};

function LevelMeter({ level }: { level: number | null }) {
  const pct = level === null ? 0 : Math.max(0, Math.min(100, level * 100));
  // Hold the speaking highlight ~900ms past the last above-threshold
  // sample so inter-word pauses don't strobe the meter (render-adjust
  // timestamp; loudness ticks keep re-rendering so expiry is timely).
  const rawSpeaking = level !== null && level > 0.08;
  const [lastAboveAt, setLastAboveAt] = useState(0);
  const now = Date.now();
  if (rawSpeaking && now - lastAboveAt > 100) setLastAboveAt(now);
  const speaking =
    rawSpeaking || (lastAboveAt > 0 && now - lastAboveAt < 900);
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
  agentStatusByFrom,
  agents = [],
  levels,
  selfLevel,
  micDevices,
  selectedMicId,
  onSelectMic,
  onRenameName,
  copyLink,
  audioFilters,
  onToggleAudioFilter,
  videoDevices,
  selectedCamId,
  onSelectCam,
  videoAspect,
  onSelectVideoAspect,
  videoQuality,
  onSelectVideoQuality,
  faceCrop,
  onToggleFaceCrop,
  customChannelIds,
  roomCounts,
  roomAgents,
  onCreateRoom,
  onDeleteRoom,
  selfName,
  onSelectChannel,
  onSignOut,
  whisperSettings,
  whisperToken,
  onSaveWhisper,
  agentShare,
  onSaveAgentShare,
  onOpenAgentsRoom,
  crewName,
  crews,
  activeCrewId,
  onSwitchCrew,
  onCreateCrew,
  onJoinCrew,
  onLeaveCrew,
  onRotateCrew,
  accent,
  onSelectAccent,
  themeMode,
  onSelectThemeMode,
  time24h,
  onToggleTime24h,
  layoutPreset,
  onSelectLayoutPreset,
}: Props) {
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(selfName);
  const [copied, setCopied] = useState(false);
  const [creatingRoom, setCreatingRoom] = useState(false);
  const [creatingCrew, setCreatingCrew] = useState(false);
  const [newCrewName, setNewCrewName] = useState("");
  const [joiningCrew, setJoiningCrew] = useState(false);
  const [joinCodeText, setJoinCodeText] = useState("");
  const [crewFormError, setCrewFormError] = useState<string | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [confirmingRotate, setConfirmingRotate] = useState(false);
  const [rotateAck, setRotateAck] = useState(false);
  const activeCrew = crews.find((c) => c.id === activeCrewId) ?? null;
  const canRotate = activeCrew !== null && canRotateCrewCredentials(activeCrew);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState("appearance");
  const settingsBtnRef = useRef<HTMLButtonElement>(null);
  const settingsPopupRef = useRef<HTMLDivElement>(null);
  const settingsScrollRef = useRef<HTMLDivElement>(null);

  const settingsSections = [
    { id: "appearance", label: "Appearance" },
    { id: "video", label: "Video" },
    { id: "audio", label: "Audio" },
    { id: "connections", label: "Connections" },
    { id: "whisper", label: "Whisper" },
    { id: "agents", label: "Agent share" },
    ...(canRotate && activeCrew
      ? [{ id: "crew", label: "Crew" }]
      : []),
  ];

  function scrollToSettingsSection(id: string) {
    setSettingsSection(id);
    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    document
      .getElementById(`settings-section-${id}`)
      ?.scrollIntoView({
        behavior: reduceMotion ? "auto" : "smooth",
        block: "start",
      });
  }

  // Radiogroup keyboard pattern: only the checked option is a tab stop;
  // arrow/Home/End keys move focus and selection together (wraps).
  function onRadioGroupKeyDown(
    e: ReactKeyboardEvent<HTMLDivElement>,
    ids: readonly string[],
    select: (id: string) => void,
  ) {
    const keys = [
      "ArrowRight",
      "ArrowDown",
      "ArrowLeft",
      "ArrowUp",
      "Home",
      "End",
    ];
    if (!keys.includes(e.key)) return;
    const radios = Array.from(
      e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]'),
    );
    const current = radios.indexOf(e.target as HTMLButtonElement);
    if (current < 0) return;
    e.preventDefault();
    let next: number;
    if (e.key === "Home") next = 0;
    else if (e.key === "End") next = radios.length - 1;
    else if (e.key === "ArrowRight" || e.key === "ArrowDown")
      next = (current + 1) % radios.length;
    else next = (current - 1 + radios.length) % radios.length;
    const id = ids[next];
    if (id === undefined) return;
    select(id);
    radios[next]?.focus();
  }

  function onSettingsScroll() {
    const scroller = settingsScrollRef.current;
    if (!scroller) return;
    let current = settingsSections[0]?.id ?? "appearance";
    for (const section of settingsSections) {
      const el = document.getElementById(`settings-section-${section.id}`);
      if (el && el.offsetTop <= scroller.scrollTop + 100) current = section.id;
    }
    setSettingsSection((prev) => (prev === current ? prev : current));
  }
  useEffect(() => {
    if (!settingsOpen) return;
    settingsPopupRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSettingsOpen(false);
        settingsBtnRef.current?.focus({ preventScroll: true });
        return;
      }
      if (e.key !== "Tab") return;
      // Basic modal trap: keep Tab inside the dialog (aria-modal).
      const popup = settingsPopupRef.current;
      if (!popup) return;
      const focusable = Array.from(
        popup.querySelectorAll<HTMLElement>(
          "a[href]:not([tabindex='-1']), button:not(:disabled):not([tabindex='-1']), input:not(:disabled):not([tabindex='-1']), select:not(:disabled):not([tabindex='-1']), textarea:not(:disabled):not([tabindex='-1']), [tabindex]:not([tabindex='-1'])",
        ),
      );
      if (focusable.length === 0) {
        e.preventDefault();
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const active = document.activeElement;
      if (e.shiftKey) {
        if (active === popup || active === first || !popup.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (
        active === last ||
        !popup.contains(active)
      ) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [settingsOpen]);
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

  function submitCrew(e: FormEvent) {
    e.preventDefault();
    const name = newCrewName.trim();
    if (!name) return;
    const result = onCreateCrew(name);
    if (!result.ok) {
      setCrewFormError(result.error);
      return;
    }
    setCreatingCrew(false);
    setNewCrewName("");
    setCrewFormError(null);
  }

  function submitJoinCrew(e: FormEvent) {
    e.preventDefault();
    const error = onJoinCrew(joinCodeText);
    if (error) {
      setCrewFormError(error);
      return;
    }
    setJoiningCrew(false);
    setJoinCodeText("");
    setCrewFormError(null);
  }

  function leaveCrew(crew: Crew) {
    if (
      window.confirm(
        `Leave "${crew.name}"? This device will forget it — rejoin anytime with an invite code.`,
      )
    ) {
      onLeaveCrew(crew.id);
    }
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

  async function copyCrewInvite() {
    if (!activeCrew) return;
    let ok = false;
    try {
      await navigator.clipboard.writeText(encodeCrewInvite(activeCrew));
      ok = true;
    } catch {
      try {
        const ta = document.createElement("textarea");
        ta.value = encodeCrewInvite(activeCrew);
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
    setCopiedInvite(true);
    window.setTimeout(() => setCopiedInvite(false), 2000);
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
        {!activeChannelId ? (
          <img
            className="rail-logo"
            src={crowMark}
            alt=""
            width={28}
            height={28}
          />
        ) : null}
        <button
          type="button"
          className="rail-btn"
          onClick={onToggleSidebar}
          title="Expand sidebar"
          aria-label="Expand sidebar"
        >
          »
        </button>
        <div className="rail-channels rail-crews" aria-label="Your crews">
          {crews.map((c) => (
            <button
              key={c.id}
              type="button"
              className={`rail-btn rail-btn--crew${c.id === activeCrewId ? " rail-btn--active" : ""}`}
              title={c.name}
              aria-label={c.name}
              aria-current={c.id === activeCrewId ? "true" : undefined}
              onClick={() => onSwitchCrew(c.id)}
            >
              {c.name.trim().charAt(0).toUpperCase() || "C"}
            </button>
          ))}
        </div>
        <div className="rail-divider" aria-hidden />
        <div className="rail-channels">
          {channels.map((channel) => (
            <button
              key={channel.id}
              type="button"
              className={`rail-btn${channel.id === activeChannelId ? " rail-btn--active" : ""}`}
              title={`${channel.name} (${roomCounts ? (roomCounts[channel.id] ?? 0) : "…"} people)`}
              aria-label={`${channel.name} (${roomCounts ? (roomCounts[channel.id] ?? 0) : "…"} people)`}
              aria-current={channel.id === activeChannelId ? "true" : undefined}
              onClick={() => onSelectChannel(channel)}
            >
              {channel.mode === "voice" ? (
                <CrowBadge kind="voice" size={22} />
              ) : channel.mode === "idle" ? (
                <CrowBadge kind="afk" size={22} />
              ) : channel.mode === "code" ? (
                "</>"
              ) : (
                "◉"
              )}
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
          {activeChannelId ? (
            <h1 className="sidebar__brand">{crewName}</h1>
          ) : (
            <div className="brand-lockup">
              <img
                className="brand-lockup__logo"
                src={crowMark}
                alt=""
                width={34}
                height={34}
              />
              <div className="brand-lockup__texts">
                <span className="brand-lockup__name">{APP_NAME}</span>
                <h1 className="sidebar__brand">{crewName}</h1>
              </div>
            </div>
          )}
          <span className="sidebar__version">v{APP_VERSION}</span>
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
        {activeCrew?.project?.repoUrl ? (
          <div className="sidebar__project">
            <span>Project:</span>{" "}
            {activeCrew.project.repoUrl.startsWith("http") ? (
              <a
                href={activeCrew.project.repoUrl}
                target="_blank"
                rel="noopener noreferrer"
                title={activeCrew.project.repoUrl}
              >
                {activeCrew.project.repoUrl.replace(/^https?:\/\//, "")}
              </a>
            ) : (
              <span title={activeCrew.project.repoUrl}>
                {activeCrew.project.repoUrl}
              </span>
            )}
            {activeCrew.project.defaultBranch ? (
              <span> · {activeCrew.project.defaultBranch}</span>
            ) : null}
          </div>
        ) : null}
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
          <div className="sidebar__you">
            <CrowAvatar name={selfName} size={26} />
            <span className="sidebar__you-name">{selfName}</span>
            <button
              type="button"
              className="sidebar__you-btn"
              onClick={startEditName}
              title="Change display name"
              aria-label="Change display name"
            >
              <span aria-hidden>✎</span>
            </button>
            <button
              type="button"
              className="sidebar__you-btn"
              onClick={onSignOut}
              title="Sign out"
              aria-label="Sign out"
            >
              <span aria-hidden>⎋</span>
            </button>
          </div>
        )}
      </header>

      <div className="sidebar__section">
        <div className="sidebar__section-head">
          <h2 className="sidebar__label">Crews</h2>
          {!creatingCrew && !joiningCrew ? (
            <button
              type="button"
              className="section-add-btn"
              onClick={() => {
                setJoiningCrew(true);
                setCreatingCrew(false);
                setCrewFormError(null);
              }}
            >
              Join crew
            </button>
          ) : null}
        </div>
        <div className="crew-tiles">
          <button
            type="button"
            className="crew-tile crew-tile--create"
            onClick={() => {
              setCreatingCrew(true);
              setJoiningCrew(false);
              setCrewFormError(null);
            }}
            title="New crew"
            aria-label="New crew"
          >
            <span aria-hidden>+</span>
          </button>
          {crews.map((c) => (
            <button
              key={c.id}
              type="button"
              className={`crew-tile${c.id === activeCrewId ? " crew-tile--active" : ""}`}
              onClick={() => onSwitchCrew(c.id)}
              aria-current={c.id === activeCrewId ? "true" : undefined}
              aria-label={c.name}
              title={c.id === activeCrewId ? `${c.name} (current)` : `Switch to ${c.name}`}
            >
              <span aria-hidden>
                {c.name.trim().charAt(0).toUpperCase() || "C"}
              </span>
            </button>
          ))}
          {activeCrew ? (
            <button
              type="button"
              className="crew-tile crew-tile--leave"
              title={`Leave ${activeCrew.name}`}
              aria-label={`Leave ${activeCrew.name}`}
              onClick={() => leaveCrew(activeCrew)}
            >
              <span aria-hidden>×</span>
            </button>
          ) : null}
        </div>
        {creatingCrew ? (
          <form className="room-create" onSubmit={submitCrew}>
            <input
              className="mic-select"
              value={newCrewName}
              onChange={(e) => setNewCrewName(e.target.value)}
              placeholder="New crew name"
              maxLength={40}
              autoFocus
              aria-label="New crew name"
              aria-invalid={crewFormError ? true : undefined}
              aria-describedby={crewFormError ? "crew-form-error" : undefined}
            />
            <div className="room-create__row">
              <button
                type="submit"
                className="btn btn--primary room-create__btn"
                disabled={!newCrewName.trim()}
              >
                Create
              </button>
              <button
                type="button"
                className="btn btn--ghost room-create__btn"
                onClick={() => {
                  setCreatingCrew(false);
                  setCrewFormError(null);
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        ) : joiningCrew ? (
          <form className="room-create" onSubmit={submitJoinCrew}>
            <textarea
              className="mic-select crew-join-input"
              value={joinCodeText}
              onChange={(e) => setJoinCodeText(e.target.value)}
              placeholder="Paste crew invite code or link"
              rows={3}
              autoFocus
              aria-label="Crew invite code or link"
              aria-invalid={crewFormError ? true : undefined}
              aria-describedby={crewFormError ? "crew-form-error" : undefined}
            />
            <div className="room-create__row">
              <button
                type="submit"
                className="btn btn--primary room-create__btn"
                disabled={!joinCodeText.trim()}
              >
                Join
              </button>
              <button
                type="button"
                className="btn btn--ghost room-create__btn"
                onClick={() => {
                  setJoiningCrew(false);
                  setCrewFormError(null);
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        ) : null}
        {crewFormError ? (
          <p className="gate__hint" role="alert" id="crew-form-error">
            {crewFormError}
          </p>
        ) : null}
      </div>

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
                    onClick={() => onDeleteRoom(channel.id)}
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

      <div className="sidebar__section settings-zone">
        {settingsOpen
          ? createPortal(
          <>
            <div
              className="settings-backdrop"
              onClick={() => {
                setSettingsOpen(false);
                settingsBtnRef.current?.focus({ preventScroll: true });
              }}
              aria-hidden
            />
            <div
              ref={settingsPopupRef}
              tabIndex={-1}
              className="settings-popup"
              role="dialog"
              aria-modal="true"
              aria-label="Settings"
            >
              <div className="settings-head">
                <h2 className="settings-title">Settings</h2>
                <button
                  type="button"
                  className="btn btn--ghost settings-close"
                  aria-label="Close settings"
                  onClick={() => {
                    setSettingsOpen(false);
                    settingsBtnRef.current?.focus({ preventScroll: true });
                  }}
                >
                  ×
                </button>
              </div>
              <div className="settings-body">
                <nav className="settings-nav" aria-label="Settings sections">
                  {settingsSections.map((section) => (
                    <button
                      key={section.id}
                      type="button"
                      className={`settings-nav-btn${
                        settingsSection === section.id
                          ? " settings-nav-btn--active"
                          : ""
                      }`}
                      aria-current={
                        settingsSection === section.id ? "true" : undefined
                      }
                      onClick={() => scrollToSettingsSection(section.id)}
                    >
                      {section.label}
                    </button>
                  ))}
                </nav>
              <div
                ref={settingsScrollRef}
                className="settings-scroll"
                onScroll={onSettingsScroll}
              >
      <div className="settings-group" id="settings-section-appearance">
        <h2 className="sidebar__label">Accent color</h2>
        <div
          className="theme-mode-row"
          role="radiogroup"
          aria-label="Theme mode"
          onKeyDown={(e) =>
            onRadioGroupKeyDown(e, THEME_MODES, (id) =>
              onSelectThemeMode(id as ThemeMode),
            )
          }
        >
          {THEME_MODES.map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={themeMode === m}
              tabIndex={themeMode === m ? 0 : -1}
              className={`theme-mode-btn${themeMode === m ? " theme-mode-btn--active" : ""}`}
              onClick={() => onSelectThemeMode(m)}
            >
              {m === "auto" ? "Auto" : m === "dark" ? "Dark" : "Light"}
            </button>
          ))}
        </div>
        <div
          className="accent-row"
          role="radiogroup"
          aria-label="Accent color"
          onKeyDown={(e) =>
            onRadioGroupKeyDown(
              e,
              ACCENTS.map((a) => a.id),
              onSelectAccent,
            )
          }
        >
          {ACCENTS.map((a) => (
            <button
              key={a.id}
              type="button"
              role="radio"
              aria-checked={a.id === accent}
              tabIndex={a.id === accent ? 0 : -1}
              aria-label={a.label}
              title={a.label}
              className={`accent-swatch${a.id === accent ? " accent-swatch--active" : ""}`}
              style={{ "--sw": a.accent } as CSSProperties}
              onClick={() => onSelectAccent(a.id)}
            />
          ))}
        </div>
        <div className="audio-filters">
          <label className="audio-filter">
            <input
              type="checkbox"
              checked={time24h}
              onChange={(e) => onToggleTime24h(e.target.checked)}
            />
            <span>24-hour time</span>
          </label>
        </div>
      </div>

      <div className="settings-group" id="settings-section-video">
        <h2 className="sidebar__label">Video crop</h2>
        <div>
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
          {isObsVirtualCamera(
            videoDevices.find((d) => d.deviceId === selectedCamId)?.label ??
              "",
          ) ? (
            <p className="sidebar__hint">
              OBS Virtual Camera selected — capture a window in OBS, start
              Virtual Camera, and keep Camera on. It shows as your camera
              tile; use 1080p for sharp text.
            </p>
          ) : null}
          <select
            className="mic-select"
            aria-label="Camera quality"
            value={videoQuality}
            onChange={(e) =>
              onSelectVideoQuality(e.target.value as VideoQualityId)
            }
          >
            {VIDEO_QUALITIES.map((q) => (
              <option key={q.id} value={q.id}>
                {q.label}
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
          <div
            className="theme-mode-row"
            role="radiogroup"
            aria-label="Mixer layout"
            onKeyDown={(e) =>
              onRadioGroupKeyDown(
                e,
                LAYOUT_PRESETS.map((p) => p.id),
                onSelectLayoutPreset,
              )
            }
          >
            {LAYOUT_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={layoutPreset === p.id}
                tabIndex={layoutPreset === p.id ? 0 : -1}
                className={`theme-mode-btn${layoutPreset === p.id ? " theme-mode-btn--active" : ""}`}
                onClick={() => onSelectLayoutPreset(p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>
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
      </div>

      <div className="sidebar__section" id="settings-section-audio">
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
        <MicTester
          deviceId={selectedMicId}
          deviceLabel={
            micDevices.find((d) => d.deviceId === selectedMicId)?.label ??
            null
          }
        />
        <h3 className="sidebar__label">Audio filters</h3>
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
      </div>

      <div className="settings-group" id="settings-section-connections">
        <h2 className="sidebar__label">Connections</h2>
        <ConnectionsSettings crews={crews} />
      </div>

      <div className="settings-group" id="settings-section-whisper">
        <h2 className="sidebar__label">Whisper</h2>
        <WhisperSettings
          settings={whisperSettings}
          token={whisperToken}
          onSave={onSaveWhisper}
        />
      </div>

      <div className="settings-group" id="settings-section-agents">
        <h2 className="sidebar__label">Agent share</h2>
        <AgentShareSettings
          settings={agentShare}
          crews={crews}
          onSave={onSaveAgentShare}
        />
      </div>

      {canRotate && activeCrew ? (
        <div className="settings-group" id="settings-section-crew">
          <h2 className="sidebar__label">Crew settings</h2>
          {confirmingRotate ? (
            <div
              className="rotate-confirm"
              role="alertdialog"
              aria-labelledby="rotate-confirm-title"
              aria-describedby="rotate-confirm-body"
            >
              <p className="rotate-confirm__title" id="rotate-confirm-title">
                Rotate room key &amp; password?
              </p>
              <p className="rotate-confirm__body" id="rotate-confirm-body">
                This gives <strong>{activeCrew.name}</strong> a brand-new
                room and password. Old invite codes and links stop
                working immediately —{" "}
                <strong>everyone in the crew will need a new invite</strong>{" "}
                from you. You&apos;ll be disconnected from any channel.
              </p>
              <label className="rotate-confirm__ack">
                <input
                  type="checkbox"
                  checked={rotateAck}
                  autoFocus
                  onChange={(e) => setRotateAck(e.target.checked)}
                />
                <span>Yes — my crew will need new invites</span>
              </label>
              <div className="room-create__row">
                <button
                  type="button"
                  className="btn btn--danger room-create__btn"
                  disabled={!rotateAck}
                  onClick={() => {
                    setConfirmingRotate(false);
                    setRotateAck(false);
                    onRotateCrew();
                  }}
                >
                  Rotate now
                </button>
                <button
                  type="button"
                  className="btn btn--ghost room-create__btn"
                  onClick={() => {
                    setConfirmingRotate(false);
                    setRotateAck(false);
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="btn btn--ghost crew-rotate-btn"
              title="Generate a new room id and password for this crew (use if the old ones may be compromised)"
              onClick={() => {
                setConfirmingRotate(true);
                setRotateAck(false);
              }}
            >
              Rotate room key &amp; pass
            </button>
          )}
        </div>
      ) : null}
              </div>
              </div>
            </div>
          </>, document.body) : null}
      </div>

      <div className="sidebar__section sidebar__section--grow">
        <h2 className="sidebar__label">In channel</h2>
        {activeChannelId ? (
          <>
          <ul className="member-list">
            <li className="member member--self">
              <span className="member__who">
                <CrowAvatar name={selfName} size={26} />
                <span className="member__name">{selfName} (you)</span>
              </span>
              <LevelMeter level={selfLevel} />
            </li>
            {peers.map((peer) => {
              const status = peer.label
                ? agentStatusByFrom?.[peer.label]
                : undefined;
              return (
                <li key={peer.uuid} className="member">
                  <span className="member__who">
                    <CrowAvatar
                      name={peer.label || peer.streamID || "Peer"}
                      size={26}
                    />
                    <span className="member__name">
                      {peer.label || peer.streamID || "Peer"}
                    </span>
                    {status &&
                    isAgentStatusFresh(status) &&
                    !status.detail.startsWith("shared:") ? (
                      <span className="member__agent">
                        {agentStatusBadge(status)}
                      </span>
                    ) : null}
                  </span>
                  <LevelMeter
                    level={
                      peer.streamID || peer.label
                        ? (levels[peer.streamID ?? ""] ??
                          (peer.label ? levels[peer.label] : undefined) ??
                          0)
                        : null
                    }
                  />
                </li>
              );
            })}
            {agents.map((agent) => {
              const offline = agent.online === false;
              return (
                <li
                  key={`agent:${agent.name}`}
                  className={`member member--agent${offline ? " member--agent--offline" : ""}`}
                  title={`@${agent.handle}${
                    agent.owner ? ` · via ${agent.owner}` : ""
                  }${offline ? ` · ${agent.offlineReason ?? "Offline"}` : ""}`}
                >
                  <span className="member__who">
                    <CrowAvatar
                      name={`agent-${agent.name}`}
                      size={26}
                      offline={offline}
                      title={agent.offlineReason ?? "Offline"}
                    />
                    <span className="member__namecol">
                      <span className="member__name">{agent.name}</span>
                      <span className="member__sub">
                        @{agent.handle}
                        {agent.owner ? ` · via ${agent.owner}` : ""}
                      </span>
                    </span>
                    {offline ? (
                      <span
                        className="member__offline"
                        title={agent.offlineReason ?? "Offline"}
                      >
                        {agent.offlineReason ?? "Offline"}
                      </span>
                    ) : null}
                    <span className="member__agent member__agent--ai">AI</span>
                    {agent.shared ? (
                      <span
                        className="member__agent member__agent--shared"
                        title={
                          agent.owner
                            ? `Shared by ${agent.owner} — runs on their device with their key`
                            : "Shared with the crew — others can ask this agent; runs on this device with your key"
                        }
                      >
                        Shared
                      </span>
                    ) : null}
                    {agent.status &&
                    isAgentStatusFresh(agent.status) &&
                    !agent.status.detail.startsWith("shared:") ? (
                      <span className="member__agent">
                        {agentStatusBadge(agent.status)}
                      </span>
                    ) : null}
                  </span>
                </li>
              );
            })}
          </ul>
          </>
        ) : (
          <p className="sidebar__hint">Join a channel to see who’s here.</p>
        )}
      </div>

      <footer className="sidebar__controls">
        <div className="controls-card__head">
          <CrowAvatar name={selfName} size={26} />
          <span className="controls-card__title">In Channel</span>
          {activeChannelId ? (
            <span className="controls-card__count">
              {peers.length + 1}
            </span>
          ) : null}
        </div>
        <div className="controls-card__actions">
          <button
            type="button"
            className="btn btn--ghost controls-card__btn"
            onClick={() => void copyCrewInvite()}
            disabled={!activeCrew}
            title="Copy this crew's invite code — friends paste it under “Join a crew”. Contains the room password, DM only"
          >
            {copiedInvite ? "Copied!" : "Invite"}
          </button>
          <button
            type="button"
            className="btn btn--ghost controls-card__btn controls-card__link"
            onClick={() => void copyText(copyLink)}
            aria-label={copied ? "Copied! Copy link" : "Copy link"}
            title="Copy a direct vdo.ninja link for this channel (no app needed) — contains the room password, DM only"
          >
            <span aria-hidden>🔗</span>
          </button>
          <button
            ref={settingsBtnRef}
            type="button"
            className="btn btn--ghost controls-card__btn"
            onClick={() => setSettingsOpen((v) => !v)}
            aria-expanded={settingsOpen}
            aria-haspopup="dialog"
          >
            <span aria-hidden>{"\u2699\uFE0F"}</span> Settings
          </button>
        </div>
      </footer>
    </aside>
  );
}

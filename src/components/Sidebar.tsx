import { useCallback, useRef, useState, type FormEvent } from "react";
import type { Channel, ChannelMode } from "../config";
import {
  encodeCrewInvite,
  type Crew,
} from "../lib/crews";
import type { ThemeMode } from "../lib/theme";
import type { VideoQualityId } from "../lib/vdo";
import crowMark from "../assets/brand/crow-mark.webp";
import { CrowAvatar } from "./CrowAvatar";
import { CrowBadge } from "./CrowBadge";
import { SidebarChannels } from "./SidebarChannels";
import { SidebarCrews } from "./SidebarCrews";
import { SidebarHeader } from "./SidebarHeader";
import { SidebarMembers } from "./SidebarMembers";
import { SidebarSettings } from "./SidebarSettings";
import type { AgentShareSettings as AgentShareSettingsType } from "../lib/agentJobs";
import type { UiSoundEvent, UiSoundSettings } from "../lib/uiSounds";
import type {
  AudioFilters,
  VdoDevice,
  VdoPeer,
} from "../lib/vdo";
import type { CrewAgentStatus } from "../lib/agentStatus";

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
  soundSettings: UiSoundSettings;
  onChangeSoundSettings: (settings: UiSoundSettings) => void;
  onTestSound: (event: UiSoundEvent) => void;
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
  soundSettings,
  onChangeSoundSettings,
  onTestSound,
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
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState("appearance");
  const [confirmingRotate, setConfirmingRotate] = useState(false);
  const [rotateAck, setRotateAck] = useState(false);
  const settingsBtnRef = useRef<HTMLButtonElement>(null);
  const activeCrew = crews.find((c) => c.id === activeCrewId) ?? null;

  const closeSettings = useCallback(() => {
    setSettingsOpen(false);
    settingsBtnRef.current?.focus({ preventScroll: true });
  }, []);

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

  function cancelEditName() {
    setNameDraft(selfName);
    setEditingName(false);
  }

  function saveName(e: FormEvent) {
    e.preventDefault();
    const name = nameDraft.trim();
    if (!name) return;
    onRenameName(name);
    setEditingName(false);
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
      <SidebarHeader
        activeChannelId={activeChannelId}
        crewName={crewName}
        activeCrew={activeCrew}
        selfName={selfName}
        onSignOut={onSignOut}
        onToggleSidebar={onToggleSidebar}
        state={{
          editingName,
          nameDraft,
          onNameDraftChange: setNameDraft,
          onStartEditName: startEditName,
          onSaveName: saveName,
          onCancelEditName: cancelEditName,
        }}
      />

      <SidebarCrews
        crews={crews}
        activeCrewId={activeCrewId}
        activeCrew={activeCrew}
        onSwitchCrew={onSwitchCrew}
        state={{
          creatingCrew,
          newCrewName,
          joiningCrew,
          joinCodeText,
          crewFormError,
          setCreatingCrew,
          setNewCrewName,
          setJoiningCrew,
          setJoinCodeText,
          setCrewFormError,
          submitCrew,
          submitJoinCrew,
          leaveCrew,
        }}
      />

      <SidebarChannels
        channels={channels}
        activeChannelId={activeChannelId}
        agents={agents}
        roomCounts={roomCounts}
        roomAgents={roomAgents}
        customChannelIds={customChannelIds}
        onSelectChannel={onSelectChannel}
        onDeleteRoom={onDeleteRoom}
        onOpenAgentsRoom={onOpenAgentsRoom}
        state={{
          creatingRoom,
          roomName,
          roomMode,
          setCreatingRoom,
          setRoomName,
          setRoomMode,
          submitRoom,
        }}
      />

      <div className="sidebar__section settings-zone">
        <SidebarSettings
          open={settingsOpen}
          onClose={closeSettings}
          crews={crews}
          activeCrewId={activeCrewId}
          selfName={selfName}
          settingsSection={settingsSection}
          onSettingsSectionChange={setSettingsSection}
          confirmingRotate={confirmingRotate}
          onConfirmingRotateChange={setConfirmingRotate}
          rotateAck={rotateAck}
          onRotateAckChange={setRotateAck}
          accent={accent}
          onSelectAccent={onSelectAccent}
          themeMode={themeMode}
          onSelectThemeMode={onSelectThemeMode}
          time24h={time24h}
          onToggleTime24h={onToggleTime24h}
          micDevices={micDevices}
          selectedMicId={selectedMicId}
          onSelectMic={onSelectMic}
          audioFilters={audioFilters}
          onToggleAudioFilter={onToggleAudioFilter}
          soundSettings={soundSettings}
          onChangeSoundSettings={onChangeSoundSettings}
          onTestSound={onTestSound}
          videoDevices={videoDevices}
          selectedCamId={selectedCamId}
          onSelectCam={onSelectCam}
          videoAspect={videoAspect}
          onSelectVideoAspect={onSelectVideoAspect}
          videoQuality={videoQuality}
          onSelectVideoQuality={onSelectVideoQuality}
          faceCrop={faceCrop}
          onToggleFaceCrop={onToggleFaceCrop}
          layoutPreset={layoutPreset}
          onSelectLayoutPreset={onSelectLayoutPreset}
          agentShare={agentShare}
          onSaveAgentShare={onSaveAgentShare}
          onRotateCrew={onRotateCrew}
        />
      </div>

      <SidebarMembers
        activeChannelId={activeChannelId}
        selfName={selfName}
        selfLevel={selfLevel}
        peers={peers}
        levels={levels}
        agents={agents}
        agentStatusByFrom={agentStatusByFrom}
      />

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

import { lazy, Suspense } from "react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import type { Channel, ChannelMode, ChannelPreset } from "../config";
import { presetById } from "../lib/roomPresets";
import {
  encodeCrewInvite,
  type Crew,
} from "../lib/crews";
import { resolveTheme, type ThemeMode } from "../lib/theme";
import type { VideoQualityId } from "../lib/vdo";
import crowMark from "../assets/brand/crow-mark.webp";
import crewLogo from "../assets/brand/crew-server-logo.webp";
import { CrowAvatar } from "./CrowAvatar";
import type { LevelStore } from "../lib/levels";
import { CrowBadge } from "./CrowBadge";
import { SidebarChannels } from "./SidebarChannels";
import { SidebarCrews } from "./SidebarCrews";
import { SidebarHeader } from "./SidebarHeader";
import { SidebarMembers } from "./SidebarMembers";
import type { AgentShareSettings as AgentShareSettingsType } from "../lib/agentJobs";
import type { UiSoundEvent, UiSoundSettings } from "../lib/uiSounds";
import type { MuteHotkeySettings } from "../lib/muteHotkey";
import type { PeerVolumesMap } from "../lib/peerVolumes";
import type { SelfMic } from "./PersonMuteButton";
import type {
  AudioFilters,
  VdoDevice,
  VdoPeer,
} from "../lib/vdo";
import type { CrewAgentStatus } from "../lib/agentStatus";
import type { ChannelUnread } from "../lib/chatRead";

const SidebarSettings = lazy(() => import("./SidebarSettings").then((m) => ({ default: m.SidebarSettings })));
const ServerSettingsModal = lazy(() => import("./ServerSettingsModal").then((m) => ({ default: m.ServerSettingsModal })));
const PhoneJoinModal = lazy(() => import("./PhoneJoinModal").then((m) => ({ default: m.PhoneJoinModal })));

type Props = {
  collapsed: boolean;
  onToggleSidebar: () => void;
  channels: Channel[];
  activeChannelId: string | null;
  peers: VdoPeer[];
  /** Why a peer is marked as outdated, by connection. */
  versionMarks?: Record<string, string>;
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
  levelStore: LevelStore;
  selfLevelId: string | null;
  levelPeers: VdoPeer[];
  /** Device-local per-person volume/mute preferences. */
  peerVolumes?: PeerVolumesMap;
  onOpenPeerVolume?: (name: string, x: number, y: number) => void;
  onTogglePeerMute?: (name: string) => void;
  /** Own mic for the button on your own row; null in idle rooms. */
  selfMic?: SelfMic;
  lostPeers?: Array<{ streamID: string; label?: string }>;
  /** Own mic level when unambiguous, else null. */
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
  muteHotkey: MuteHotkeySettings;
  onChangeMuteHotkey: (settings: MuteHotkeySettings) => void;
  muteHotkeyError?: string | null;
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
  /** Per-channel unread count + @mention count for the active crew. */
  channelUnread?: Record<string, ChannelUnread>;
  /** Aggregate unread count + @mention count per crew id. */
  crewUnread?: Record<string, ChannelUnread>;
  onCreateRoom: (name: string, mode: ChannelMode, preset?: ChannelPreset) => void;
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
  /** Ask Sidebar to open Settings on a specific section. */
  openSettingsRequest?: { section: string; seq: number } | null;
  /** Called when the Settings popup opens/closes (used to resume the tour). */
  onSettingsOpenChange?: (open: boolean) => void;
  /** Close Settings and start the onboarding tour again (replay mode). */
  onReplayOnboarding?: () => void;
};

export function Sidebar({
  collapsed,
  onToggleSidebar,
  channels,
  activeChannelId,
  peers,
  versionMarks,
  agentStatusByFrom,
  agents = [],
  levelStore,
  selfLevelId,
  levelPeers,
  peerVolumes,
  onOpenPeerVolume,
  onTogglePeerMute,
  selfMic,
  lostPeers,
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
  muteHotkey,
  onChangeMuteHotkey,
  muteHotkeyError,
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
  channelUnread,
  crewUnread,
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
  openSettingsRequest,
  onSettingsOpenChange,
  onReplayOnboarding,
}: Props) {
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(selfName);
  const [copied, setCopied] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [serverSettingsOpen, setServerSettingsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [phoneJoinOpen, setPhoneJoinOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState("appearance");
  const [confirmingRotate, setConfirmingRotate] = useState(false);
  const [rotateAck, setRotateAck] = useState(false);
  const settingsBtnRef = useRef<HTMLButtonElement>(null);
  const activeCrew = crews.find((c) => c.id === activeCrewId) ?? null;

  // External request (e.g. onboarding "Open Connections"): open the popup
  // on the requested section during render and scroll to it once mounted.
  const [handledSettingsRequest, setHandledSettingsRequest] = useState<
    number | null
  >(null);
  const [pendingScrollSection, setPendingScrollSection] = useState<
    string | null
  >(null);

  const closeSettings = useCallback(() => {
    setSettingsOpen(false);
    setPendingScrollSection(null);
    settingsBtnRef.current?.focus({ preventScroll: true });
    onSettingsOpenChange?.(false);
  }, [onSettingsOpenChange]);

  if (
    openSettingsRequest &&
    openSettingsRequest.seq !== handledSettingsRequest
  ) {
    setHandledSettingsRequest(openSettingsRequest.seq);
    setSettingsSection(openSettingsRequest.section);
    setSettingsOpen(true);
    setPendingScrollSection(openSettingsRequest.section);
  }

  useEffect(() => {
    if (!settingsOpen || !pendingScrollSection) return;
    const section = pendingScrollSection;
    const raf = window.requestAnimationFrame(() => {
      document.getElementById(`settings-section-${section}`)?.scrollIntoView({
        behavior: "auto",
        block: "start",
      });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [settingsOpen, pendingScrollSection, handledSettingsRequest]);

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
          {crews.map((c) => {
            const isActive = c.id === activeCrewId;
            const unread = crewUnread?.[c.id];
            const unreadCount =
              !isActive && unread && unread.count > 0 ? unread.count : 0;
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
            return (
              <button
                key={c.id}
                type="button"
                className={`rail-btn rail-btn--crew${isActive ? " rail-btn--active" : ""}`}
                title={`${c.name}${unreadAria}`}
                aria-label={`${c.name}${unreadAria}`}
                aria-current={isActive ? "true" : undefined}
                onClick={() => onSwitchCrew(c.id)}
              >
                <img
                  className="crew-logo crew-logo--rail"
                  src={crewLogo}
                  alt=""
                  aria-hidden="true"
                  draggable={false}
                />
                {unreadCount > 0 ? (
                  <span
                    className={`rail-btn__badge${mentionCount > 0 ? " rail-btn__badge--mention" : ""}`}
                    aria-hidden="true"
                  >
                    {mentionCount > 0
                      ? "@"
                      : unreadCount > 99
                        ? "99+"
                        : unreadCount}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
        <div className="rail-divider" aria-hidden />
        <div className="rail-channels">
          {channels.map((channel) => {
            const unread = channelUnread?.[channel.id];
            const unreadCount =
              channel.id !== activeChannelId && unread && unread.count > 0
                ? unread.count
                : 0;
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
            const label = `${channel.name} (${roomCounts ? (roomCounts[channel.id] ?? 0) : "…"} people${unreadAria})`;
            const presetGlyph = channel.preset
              ? presetById(channel.preset)?.icon
              : null;
            return (
              <button
                key={channel.id}
                type="button"
                className={`rail-btn${channel.id === activeChannelId ? " rail-btn--active" : ""}`}
                title={label}
                aria-label={label}
                aria-current={channel.id === activeChannelId ? "true" : undefined}
                onClick={() => onSelectChannel(channel)}
              >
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
                {unreadCount > 0 ? (
                  <span
                    className={`rail-btn__badge${mentionCount > 0 ? " rail-btn__badge--mention" : ""}`}
                    aria-hidden="true"
                  >
                    {mentionCount > 0
                      ? "@"
                      : unreadCount > 99
                        ? "99+"
                        : unreadCount}
                  </span>
                ) : null}
              </button>
            );
          })}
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
        crewUnread={crewUnread}
        onSwitchCrew={onSwitchCrew}
        onOpenServerSettings={() => setServerSettingsOpen(true)}
      />
      {serverSettingsOpen ? (
        <Suspense fallback={null}><ServerSettingsModal
          open
          onClose={() => setServerSettingsOpen(false)}
          crews={crews}
          activeCrew={activeCrew}
          onJoinCrew={onJoinCrew}
          onCreateCrew={onCreateCrew}
          onLeaveCrew={onLeaveCrew}
          onRotateCrew={onRotateCrew}
        /></Suspense>
      ) : null}

      <SidebarChannels
        channels={channels}
        activeChannelId={activeChannelId}
        agents={agents}
        roomCounts={roomCounts}
        roomAgents={roomAgents}
        channelUnread={channelUnread}
        customChannelIds={customChannelIds}
        onSelectChannel={onSelectChannel}
        onDeleteRoom={onDeleteRoom}
        onOpenAgentsRoom={onOpenAgentsRoom}
        onCreateRoom={onCreateRoom}
      />

      <div className="sidebar__section settings-zone">
        {settingsOpen ? <Suspense fallback={null}><SidebarSettings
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
          muteHotkey={muteHotkey}
          onChangeMuteHotkey={onChangeMuteHotkey}
          muteHotkeyError={muteHotkeyError}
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
          onReplayOnboarding={onReplayOnboarding}
        /></Suspense> : null}
      </div>

      <SidebarMembers
        activeChannelId={activeChannelId}
        selfName={selfName}
        peers={peers}
        versionMarks={versionMarks}
        levelStore={levelStore}
        selfLevelId={selfLevelId}
        levelPeers={levelPeers}
        peerVolumes={peerVolumes}
        onOpenPeerVolume={onOpenPeerVolume}
        onTogglePeerMute={onTogglePeerMute}
        selfMic={selfMic}
        lostPeers={lostPeers}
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
            type="button"
            className="btn btn--ghost controls-card__btn controls-card__link"
            onClick={() => setPhoneJoinOpen(true)}
            disabled={!activeCrew}
            aria-label="Join from phone"
            title="Show a QR code to join this channel from a phone"
          >
            <svg
              className="phone-join__icon"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              aria-hidden
            >
              <rect x="4" y="1.25" width="8" height="13.5" rx="1.75" />
              <path d="M7 12.25h2" />
            </svg>
          </button>
          <button
            ref={settingsBtnRef}
            type="button"
            className="btn btn--ghost controls-card__btn"
            onClick={() => {
              if (settingsOpen) closeSettings();
              else setSettingsOpen(true);
            }}
            aria-expanded={settingsOpen}
            aria-haspopup="dialog"
          >
            <span aria-hidden>{"\u2699\uFE0F"}</span> Settings
          </button>
        </div>
        {phoneJoinOpen ? (
          <Suspense fallback={null}><PhoneJoinModal
            guestLink={copyLink}
            displayName={selfName}
            accent={accent}
            theme={resolveTheme(themeMode)}
            channelName={(channels.find((c) => c.id === activeChannelId) ?? channels[0])?.name ?? ""}
            onClose={() => setPhoneJoinOpen(false)}
          /></Suspense>
        ) : null}
      </footer>
    </aside>
  );
}

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  uniqueRoomId,
  type Channel,
  type ChannelMode,
  type ChannelPreset,
  type RoomProject,
} from "../config";
import {
  useAgentChat,
  type AgentDispatchContext,
} from "../hooks/useAgentChat";
import {
  isImageConnectionReady,
  useChatImageGen,
} from "../hooks/useChatImageGen";
import { useChatTts } from "../hooks/useChatTts";
import { useAgentVoice } from "../hooks/useAgentVoice";
import { useCloudWhisper } from "../hooks/useCloudWhisper";
import { usePeerVersions } from "../hooks/usePeerVersions";
import { useScreenShare } from "../hooks/useScreenShare";
import { applyAccent, loadAccent, saveAccent } from "../lib/accent";
import {
  applyThemeMode,
  loadThemeMode,
  resolveTheme,
  saveThemeMode,
  type ResolvedTheme,
  type ThemeMode,
} from "../lib/theme";
import {
  getDesktop,
  type CrewUpdateInfo,
  type ProjectBranch,
  type ProjectStatus,
  type WhisperIntakeJob,
} from "../lib/desktop";
import { loadTime24h, saveTime24h } from "../lib/timeFormat";
import {
  createJoinAnnouncementState,
  observeJoinPeers,
  type JoinAnnouncementState,
} from "../lib/joinAnnouncements";
import { presenceHeadFor, projectStatusSummary } from "../lib/projectBind";
import { parseCommandLine } from "../lib/roomProject";
import {
  buildCrewRoomCatalog,
  mergeRoomCatalog,
  type CrewRoomCatalog,
  type RoomCommandSuggestions,
} from "../lib/roomCatalog";
import { buildCrewRepoToolset } from "../lib/crewTools";
import {
  allowsAgentWriteTools,
  getBuildRoomAccess,
  loadBuildRoomAccess,
  saveBuildRoomAccess,
  setBuildRoomAccess,
  type BuildRoomAgentAccess,
  type BuildRoomAccessMap,
} from "../lib/buildRoomAccess";
import { isVirtualCamera } from "../lib/obsCamera";
import {
  agentDisplayName,
  agentHandleFor,
  agentMatchesLabel,
  buildCrewAgentJob,
  buildCrewAgentResult,
  IdDedupe,
  loadAgentShareSettings,
  newAgentJobId,
  nextJobAfterResult,
  saveAgentShareSettings,
  type AgentShareSettings,
  type CrewAgentJob,
  type CrewAgentResult,
} from "../lib/agentJobs";
import {
  approvedKnowledge,
  approveOwnKnowledgeWrite,
  isKnowledgeFile,
  KNOWLEDGE_FILES,
  knowledgeForJob,
  readKnowledge,
} from "../lib/knowledgeApproval";
import { buildSharedKnowledgePrompt } from "../lib/sharedKnowledge";
import { buildSkillCatalogPrompt } from "../lib/skillPrompt";
import { AgentExecError } from "../lib/agentExec";
import {
  connectionAllowsEmptyModel,
  isConnectionRunnable,
  runAgentJobForConnection,
} from "../lib/agentRunner";
import { connectionIdsWithSecret, getSecret } from "../lib/connectionSecrets";
import { mergeLevels } from "../lib/levels";
import {
  isConnectionEnabled,
  loadConnections,
  mcpConnectionsForJob,
  type ConnectionEntry,
} from "../lib/connections";
import {
  localGpuBackend,
  prepareLocalGpuFor,
} from "../lib/localGpu";
import { dataUrlToChatImage, grabStreamFrame } from "../lib/image";
import {
  buildSharedAgentDetail,
  mergeSharedAgents,
  parseSharedAgentDetail,
  sharedAnnouncementKey,
  sharedConnectionsForCrew,
  type SharedAgentOwnEntry,
} from "../lib/sharedAgents";
import {
  connectionAvailability,
  knownPeerAgents,
} from "../lib/agentAvailability";
import { AgentsRoom } from "./AgentsRoom";
import type { Session } from "../lib/invite";
import camSlotsBackdrop from "../assets/brand/cam-slots.webp?inline";
import { clearSession, updateDisplayName } from "../lib/invite";
import {
  DEFAULT_AUDIO_FILTERS,
  buildPresenceUrl,
  buildStandaloneVdoLink,
  buildVdoUrl,
  isAgentGuest,
  isScreenShareLabel,
  screenGroupFor,
  loadLayoutPreset,
  saveLayoutPreset,
  loadVideoQuality,
  saveVideoQuality,
  type VideoQualityId,
  createVdoBridge,
  createVdoBridgeForTransport,
  vdoDeviceIndex,
  type AudioFilters,
  type VdoBridge,
  type VdoChatMessage,
  type VdoDevice,
  type VdoPeer,
  type PresenceScreenStream,
  type PresenceStreamGroups,
} from "../lib/vdo";
import { createMicGuardWatch, type MicGuardWatch } from "../lib/micGuard";
import type { Crew } from "../lib/crews";
import {
  clearLastChannelId,
  loadLastChannelId,
  saveLastChannelId,
} from "../lib/crews";
import {
  decideMediaPublish,
  joinNoticeFor,
  mediaNoticeFor,
} from "../lib/mediaCaps";
import {
  createJobQueue,
  createKeyedThrottle,
  createThrottle,
  LIMIT_NOTICE_GAP_MS,
  LIMIT_STATUS_GAP_MS,
  RemoteJobLimiter,
} from "../lib/agentJobLimits";
import {
  AGENT_REFUSAL_TEXT,
  REFUSAL_LIMITS,
  type AgentVersionGate,
  type CrewVersionMessage,
} from "../lib/peerVersion";
import { shouldPlayBurstChime } from "../lib/intakeLimits";
import {
  createWhisperInbox,
  createWhisperLedger,
  speechOutcome,
  type WhisperInbox,
  type WhisperPlay,
} from "../lib/whisperInbox";
import {
  loadUiSoundSettings,
  playUiSound,
  saveUiSoundSettings,
  type UiSoundEvent,
  type UiSoundSettings,
} from "../lib/uiSounds";
import {
  isAcceleratorReleaseKey,
  HOLD_INTERRUPT_GUARD_MS,
  loadMuteHotkeySettings,
  matchesAccelerator,
  saveMuteHotkeySettings,
  shouldApplyHotkeyToggle,
  type MuteHotkeySettings,
} from "../lib/muteHotkey";
import { playMicMuteCue } from "../lib/micCue";
import {
  effectivePeerVolume,
  loadPeerVolumes,
  peerVolumeKey,
  peerVolumePrefFor,
  savePeerVolumes,
  setPeerVolumePref,
  type PeerVolumePref,
  type PeerVolumesMap,
} from "../lib/peerVolumes";
import {
  reconcileTileSlots,
  stackLayout,
  TILE_ABSENT_GRACE_MS,
  type TileSlot,
} from "../lib/viewTiles";
import {
  buildCrewLivePresence,
  loadLivePreviewSettings,
  saveLivePreviewSettings,
  type CrewLivePresence,
  type LivePreviewSettings,
} from "../lib/livePreview";
import {
  isAgentStatusFresh,
  type CrewAgentStatus,
} from "../lib/agentStatus";
import {
  buildCrewHotBuild,
  buildCrewHotViewing,
  buildIdMatches,
  deriveHotBuildState,
  DEV_HOT_TAB_ID,
  foreignHotTabId,
  hotBuildKey,
  loadHotFollowPrefs,
  ownHotTabId,
  saveHotFollowPrefs,
  type CrewHotBuild,
  type CrewHotViewing,
  type HotBuildCard,
  type HotFollowPrefs,
} from "../lib/hotload";
import { LIVE_PREVIEW_TOPIC_RE } from "../lib/livePreview";
import { ChatPanel } from "./ChatPanel";
import { CodePanel, type HotTabView } from "./CodePanel";
import {
  clearChatHistory,
  isValidChatUid,
  lastChatEntryId,
  loadAllChatHistory,
  loadChatHistory,
  nextChatEntryId,
  saveChatHistory,
  MAX_STORED_PER_CHANNEL,
  type ChatAiImageMeta,
  type ChatEntry,
} from "../lib/chatHistory";
import {
  buildChatSyncReply,
  buildChatSyncRequest,
  mergeChatCatchup,
  newChatUid,
  selectChatSyncEntries,
  type CrewChatSync,
} from "../lib/chatSync";
import {
  computeUnreadByChannel,
  loadChatReadState,
  markChannelRead as markChannelReadState,
  saveChatReadState,
  sumUnread,
  type ChannelUnread,
  type ChatReadState,
} from "../lib/chatRead";
import { isChatImageRef, persistChatImage } from "../lib/chatImageStore";
import { buildPushedImagesPrompt } from "../lib/pushedImages";
import {
  agentChatPeers,
  relayAgentChat,
  resolveAgentJobConnection,
  startAgentJob,
  acceptAgentJob,
  LOCAL_LINEAGE,
  isLocalLineage,
  type AgentJobLineage,
  type RouteAgentChat,
} from "../lib/agentJobAuth";
import {
  AgentJobLedger,
  agentResultKey,
  placeOwnAgentResult,
  placePeerAgentResult,
  type AgentResultPlacement,
} from "../lib/agentResults";
import { summarizeForSpeech } from "../lib/tts";
import { ControlBar } from "./ControlBar";
import { CrewOnboardingWizard } from "./CrewOnboardingWizard";
import { MediaEnablePrompt } from "./MediaEnablePrompt";
import {
  loadMediaPromptState,
  markMediaPromptAnswered,
  shouldShowMediaPrompt,
  type MediaPromptState,
} from "../lib/mediaPrompt";
import {
  isCrewOnboardingDone,
  markCrewOnboardingDone,
} from "../lib/onboarding";
import { Sidebar } from "./Sidebar";
import { PresenceObserver } from "./PresenceObserver";
import { ScreenShareGuest } from "./ScreenShareGuest";
import { Stage } from "./Stage";

type StartResult = { ok: true } | { ok: false; error: string };

type Props = {
  session: Session;
  crew: Crew;
  crews: Crew[];
  onRename: (session: Session) => void;
  onSignOut: () => void;
  onSwitchCrew: (crewId: string) => void;
  onCreateCrew: (crewName: string, displayName: string) => StartResult;
  onJoinCrew: (code: string, displayName: string) => StartResult;
  onLeaveCrew: (crewId: string) => void;
  onRotateCrew: (crewId: string) => void;
  onUpdateCrew: (crew: Crew) => void;
};

const FRESHNESS_TICK_MS = 30_000;
const MIC_DEVICES_KEY = "crew.audioDevices.v1";
const MIC_SELECTION_KEY = "crew.micDeviceId.v1";

const CHAT_SYNC_PENDING_TTL_MS = 15_000;
const CHAT_SYNC_PENDING_MAX = 50;
const CHAT_SYNC_REQUEST_COALESCE_MS = 1_500;
const CHAT_SYNC_REPLY_DEDUPE_TTL_MS = 30_000;
const CHAT_DIRECT_PIPE_DEDUPE_MS = 10_000;

function loadCachedMicDevices(): VdoDevice[] {
  try {
    const raw = localStorage.getItem(MIC_DEVICES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as VdoDevice[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (d) => d && typeof d.deviceId === "string" && d.kind === "audioinput",
    );
  } catch {
    return [];
  }
}

type MicSelection = { deviceId: string; label: string };

const MIC_SELECTION_V2_KEY = "crew.micSelection.v1";

function loadMicSelection(): MicSelection | null {
  try {
    const raw = localStorage.getItem(MIC_SELECTION_V2_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as MicSelection;
      if (parsed && typeof parsed.deviceId === "string") {
        return {
          deviceId: parsed.deviceId,
          label: typeof parsed.label === "string" ? parsed.label : "",
        };
      }
    }
    const legacy = localStorage.getItem(MIC_SELECTION_KEY);
    return legacy ? { deviceId: legacy, label: "" } : null;
  } catch {
    return null;
  }
}

function persistMicSelection(sel: MicSelection | null): void {
  try {
    if (sel) {
      localStorage.setItem(MIC_SELECTION_V2_KEY, JSON.stringify(sel));
      localStorage.setItem(MIC_SELECTION_KEY, sel.deviceId);
    } else {
      localStorage.removeItem(MIC_SELECTION_V2_KEY);
      localStorage.removeItem(MIC_SELECTION_KEY);
    }
  } catch {
    // Persistence is best-effort.
  }
}

const VIDEO_DEVICES_KEY = "crew.videoDevices.v1";
const CAM_SELECTION_KEY = "crew.camSelection.v1";

function loadCachedVideoDevices(): VdoDevice[] {
  try {
    const raw = localStorage.getItem(VIDEO_DEVICES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as VdoDevice[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (d) => d && typeof d.deviceId === "string" && d.kind === "videoinput",
    );
  } catch {
    return [];
  }
}

function loadCamSelection(): MicSelection | null {
  try {
    const raw = localStorage.getItem(CAM_SELECTION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as MicSelection;
    if (parsed && typeof parsed.deviceId === "string") {
      return {
        deviceId: parsed.deviceId,
        label: typeof parsed.label === "string" ? parsed.label : "",
      };
    }
    return null;
  } catch {
    return null;
  }
}

function persistCamSelection(sel: MicSelection | null): void {
  try {
    if (sel) localStorage.setItem(CAM_SELECTION_KEY, JSON.stringify(sel));
    else localStorage.removeItem(CAM_SELECTION_KEY);
  } catch {
    // Persistence is best-effort.
  }
}

const AUDIO_FILTERS_KEY = "crew.audioFilters.v1";
const SPEAKER_MUTED_KEY = "crew.speakerMuted.v1";

function loadAudioFilters(): AudioFilters {
  try {
    const raw = localStorage.getItem(AUDIO_FILTERS_KEY);
    if (!raw) return DEFAULT_AUDIO_FILTERS;
    return { ...DEFAULT_AUDIO_FILTERS, ...(JSON.parse(raw) as Partial<AudioFilters>) };
  } catch {
    return DEFAULT_AUDIO_FILTERS;
  }
}

function loadSpeakerMuted(): boolean {
  try {
    return localStorage.getItem(SPEAKER_MUTED_KEY) === "1";
  } catch {
    return false;
  }
}


/**
 * Per device and app run, not per shell: switching crews must not reset what
 * others have used up.
 */
const remoteJobLimiter = new RemoteJobLimiter();
const allowLimitNotice = createThrottle(LIMIT_NOTICE_GAP_MS);
const allowLimitStatus = createThrottle(LIMIT_STATUS_GAP_MS);
const allowVersionRefusal = createKeyedThrottle(REFUSAL_LIMITS);

/** Shared by all shells of this run: a crew switch mounts a new one. */
const whisperLedger = createWhisperLedger();

export function AppShell({ session, crew, crews, onRename, onSignOut, onSwitchCrew, onCreateCrew, onJoinCrew, onLeaveCrew, onRotateCrew, onUpdateCrew }: Props) {
  const desktop = useMemo(() => getDesktop(), []);
  // Accent color + light/dark mode (auto follows the OS preference).
  const [accent, setAccent] = useState<string>(loadAccent);
  const [layoutPreset, setLayoutPreset] = useState<string>(loadLayoutPreset);
  useEffect(() => {
    saveLayoutPreset(layoutPreset);
  }, [layoutPreset]);
  const [videoQuality, setVideoQuality] =
    useState<VideoQualityId>(loadVideoQuality);
  useEffect(() => {
    saveVideoQuality(videoQuality);
  }, [videoQuality]);
  // Chat timestamps default to 24-hour; the Settings toggle switches
  // back to 12-hour. Persisted best-effort (crew.time24h.v1).
  const [time24h, setTime24h] = useState<boolean>(loadTime24h);
  useEffect(() => {
    saveTime24h(time24h);
  }, [time24h]);
  const [themeMode, setThemeMode] = useState<ThemeMode>(loadThemeMode);
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    resolveTheme(loadThemeMode()),
  );
  useEffect(() => {
    applyAccent(accent, resolvedTheme);
    saveAccent(accent);
  }, [accent, resolvedTheme]);
  useEffect(() => {
    const apply = () => setResolvedTheme(applyThemeMode(themeMode));
    apply();
    saveThemeMode(themeMode);
    if (themeMode !== "auto") return;
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = () => apply();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [themeMode]);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const bridgeRef = useRef<VdoBridge | null>(null);
  // Loudness bookkeeping: streamIDs of the currently visible peers, and
  // the presumed self streamID (the single loudness key matching no peer).
  // Used to prune `levels` when peers leave / the self streamID rotates on
  // an iframe reload, instead of merging forever.
  const peerStreamIdsRef = useRef<Set<string>>(new Set());
  // Loudness keys may be peer LABELS instead of streamIDs (VDO build
  // dependent, rig-verified): track visible labels alongside IDs so
  // label-keyed loudness isn't mistaken for the self stream.
  const peerLabelsRef = useRef<Set<string>>(new Set());
  const selfLevelStreamIdRef = useRef<string | null>(null);
  const [selfLevelId, setSelfLevelId] = useState<string | null>(null);

  const [channel, setChannel] = useState<Channel | null>(null);
  const cameraStack = layoutPreset === "stack" && channel?.mode === "video";
  const [cameraStreamId, setCameraStreamId] = useState<string | null>(null);
  // Mic starts muted on every fresh join; the user unmutes explicitly.
  const [micMuted, setMicMuted] = useState(true);
  // Incoming call audio (speaker/headphones) mute preference, persisted.
  const [speakerMuted, setSpeakerMuted] = useState(loadSpeakerMuted);
  const [peerVolumes, setPeerVolumes] = useState<PeerVolumesMap>(() =>
    loadPeerVolumes(),
  );
  const peerVolumesRef = useRef(peerVolumes);
  const appliedPeerVolumesRef = useRef<Map<string, number>>(new Map());
  const [peerVolumeMenu, setPeerVolumeMenu] = useState<{
    name: string;
    x: number;
    y: number;
  } | null>(null);
  // One-time per-device join prompt asking whether to turn on mic/camera.
  const [mediaPromptState, setMediaPromptState] = useState<MediaPromptState>(
    () => loadMediaPromptState(),
  );
  // Chat-first joins: no mic/camera is published until the user enables it.
  const [micEnabled, setMicEnabled] = useState(false);
  const [camEnabled, setCamEnabled] = useState(false);
  const [connected, setConnected] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<CrewUpdateInfo | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);

  useEffect(() => {
    if (!desktop) return;
    return desktop.onUpdateEvent((info) => {
      if (info.type === "error") {
        setUpdateBusy(false);
        return;
      }
      setUpdateInfo(info);
      // Same-major updates auto-download in the main process; major
      // jumps stay manual (releases page only).
      if (info.type === "available") setUpdateBusy(!info.major);
    });
  }, [desktop]);
  const [peers, setPeers] = useState<VdoPeer[]>([]);
  const [presenceGroups, setPresenceGroups] = useState<PresenceStreamGroups>({
    byStream: {},
    byLabel: {},
  });

  // VDO peer events are room-wide: guests in other channels signal too.
  // Filter to the current channel's group via the director's per-stream
  // group map (fail-open for peers the director hasn't mapped yet).
  const visiblePeers = useMemo(() => {
    if (!channel) return [];
    // Legacy bridge/PC2 AI guests are not people: keep them out of the
    // member list, levels and tile slots (their room still gets the AI
    // marker via roomAgentGroups).
    const humans = peers.filter((p) => !isAgentGuest(p.streamID, p.label));
    const { byStream, byLabel } = presenceGroups;
    if (
      Object.keys(byStream).length === 0 &&
      Object.keys(byLabel).length === 0
    ) {
      return humans;
    }
    return humans.filter((p) => {
      const screenGroup = screenGroupFor(channel.id);
      const inGroup = (groups: string[]) =>
        groups.includes(channel.id) ||
        (isScreenShareLabel(p.label) && groups.includes(screenGroup));
      const byId = p.streamID ? byStream[p.streamID] : undefined;
      if (byId) return inGroup(byId);
      const byName = p.label ? byLabel[p.label.toLowerCase()] : undefined;
      if (byName) return inGroup(byName);
      return true;
    });
  }, [peers, presenceGroups, channel]);
  // People lists exclude dedicated screen-share guests; tiles still use
  // visiblePeers so the screen stream renders as a tile for everyone.
  const visibleHumanPeers = useMemo(
    () => visiblePeers.filter((p) => !isScreenShareLabel(p.label)),
    [visiblePeers],
  );
  const visibleHumanPeersRef = useRef<VdoPeer[]>(visibleHumanPeers);
  useEffect(() => {
    visibleHumanPeersRef.current = visibleHumanPeers;
  }, [visibleHumanPeers]);
  useEffect(() => {
    peerVolumesRef.current = peerVolumes;
  }, [peerVolumes]);
  const applyPeerVolumes = useCallback(
    (peerList: VdoPeer[], map: PeerVolumesMap, force = false) => {
      const bridge = bridgeRef.current;
      if (!bridge) return;
      const seen = new Set<string>();
      for (const peer of peerList) {
        if (!peer.streamID) continue;
        const key = peerVolumeKey(peer.label ?? "");
        if (!key) continue;
        const pref = map[key];
        if (!pref) continue;
        seen.add(peer.streamID);
        const volume = effectivePeerVolume(pref);
        if (
          !force &&
          appliedPeerVolumesRef.current.get(peer.streamID) === volume
        ) {
          continue;
        }
        bridge.setPeerVolume(peer.streamID, volume);
        appliedPeerVolumesRef.current.set(peer.streamID, volume);
      }
      if (force) {
        for (const id of [...appliedPeerVolumesRef.current.keys()]) {
          if (!seen.has(id)) appliedPeerVolumesRef.current.delete(id);
        }
      }
    },
    [],
  );
  const updatePeerVolume = useCallback(
    (name: string, patch: Partial<PeerVolumePref>) => {
      const next = savePeerVolumes(
        setPeerVolumePref(peerVolumesRef.current, name, patch),
      );
      peerVolumesRef.current = next;
      setPeerVolumes(next);
      const key = peerVolumeKey(name);
      const pref = peerVolumePrefFor(next, name);
      const volume = effectivePeerVolume(pref);
      const bridge = bridgeRef.current;
      for (const peer of visibleHumanPeersRef.current) {
        if (!peer.streamID) continue;
        if (peerVolumeKey(peer.label ?? "") !== key) continue;
        if (bridge) {
          bridge.setPeerVolume(peer.streamID, volume);
          appliedPeerVolumesRef.current.set(peer.streamID, volume);
        }
      }
    },
    [],
  );
  const openPeerVolumeMenu = useCallback(
    (name: string, x: number, y: number) => {
      if (!peerVolumeKey(name)) return;
      const width = 248;
      const height = 178;
      const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
      const vh = typeof window !== "undefined" ? window.innerHeight : 768;
      setPeerVolumeMenu({
        name,
        x: Math.max(8, Math.min(x, Math.max(8, vw - width - 8))),
        y: Math.max(8, Math.min(y, Math.max(8, vh - height - 8))),
      });
    },
    [],
  );
  useEffect(() => {
    if (!peerVolumeMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPeerVolumeMenu(null);
    };
    const onDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest?.(".peer-volume-menu")) return;
      setPeerVolumeMenu(null);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [peerVolumeMenu]);
  const mutedPeerLabels = useMemo(
    () =>
      Object.entries(peerVolumes)
        .filter(([, pref]) => pref.muted)
        .map(([key]) => key),
    [peerVolumes],
  );
  const [levels, setLevels] = useState<Record<string, number>>({});
  const [chatMessages, setChatMessages] = useState<ChatEntry[]>([]);
  const [chatReadState, setChatReadState] = useState<ChatReadState>(() =>
    loadChatReadState(),
  );
  const [unreadVersion, setUnreadVersion] = useState(0);
  const bumpUnread = useCallback(() => {
    setUnreadVersion((v) => v + 1);
  }, []);
  const markChannelRead = useCallback(
    (crewId: string, channelId: string, at = Date.now()) => {
      setChatReadState((prev) => {
        const next = markChannelReadState(prev, crewId, channelId, at);
        if (next === prev) return prev;
        saveChatReadState(next);
        return next;
      });
    },
    [],
  );
  const [roomCounts, setRoomCounts] = useState<Record<string, number> | null>(null);
  const [roomAgentGroups, setRoomAgentGroups] = useState<Record<string, string[]>>({});
  const [roomVideoCounts, setRoomVideoCounts] = useState<Record<string, number> | null>(null);
  const [roomCameraCounts, setRoomCameraCounts] = useState<Record<string, number> | null>(null);
  const [presenceScreenStreams, setPresenceScreenStreams] = useState<
    Record<string, PresenceScreenStream>
  >({});
  // `tiles` layout: director per-stream video presence + the ordered
  // slot registry (see src/lib/viewTiles.ts). Maintained in every
  // preset so switching to Tiles mid-call shows slots immediately.
  const [presenceStreamVideo, setPresenceStreamVideo] = useState<Record<string, boolean> | null>(null);
  const [tileSlots, setTileSlots] = useState<TileSlot[]>([]);
  const [customChannels, setCustomChannels] = useState<Channel[]>(crew.customChannels);
  const customChannelsRef = useRef<Channel[]>(customChannels);
  useEffect(() => {
    customChannelsRef.current = customChannels;
  }, [customChannels]);
  const [micDevices, setMicDevices] = useState<VdoDevice[]>(loadCachedMicDevices);
  const [micSelection, setMicSelection] = useState<MicSelection | null>(loadMicSelection);
  const [videoDevices, setVideoDevices] = useState<VdoDevice[]>(loadCachedVideoDevices);
  const [camSelection, setCamSelection] = useState<MicSelection | null>(loadCamSelection);
  // Main webcam always uses a physical camera; virtual cameras (OBS etc.)
  // are reserved for the dedicated screen-share guest.
  const physicalVideoDevices = useMemo(
    () => videoDevices.filter((d) => !isVirtualCamera(d.label)),
    [videoDevices],
  );
  const selectedMainCam =
    camSelection && !isVirtualCamera(camSelection.label) ? camSelection : null;
  const mainCamDeviceId =
    selectedMainCam?.deviceId ?? physicalVideoDevices[0]?.deviceId;
  const [typingUsers, setTypingUsers] = useState<Record<string, number>>({});
  const [audioFilters, setAudioFilters] = useState<AudioFilters>(loadAudioFilters);
  const [uiSoundSettings, setUiSoundSettings] =
    useState<UiSoundSettings>(loadUiSoundSettings);
  const uiSoundSettingsRef = useRef(uiSoundSettings);
  useEffect(() => {
    uiSoundSettingsRef.current = uiSoundSettings;
  }, [uiSoundSettings]);
  const playSound = useCallback((event: UiSoundEvent) => {
    playUiSound(event, uiSoundSettingsRef.current);
  }, []);
  const changeUiSoundSettings = useCallback((next: UiSoundSettings) => {
    const saved = saveUiSoundSettings(next);
    uiSoundSettingsRef.current = saved;
    setUiSoundSettings(saved);
  }, []);
  const testUiSound = useCallback((event: UiSoundEvent) => {
    playUiSound(event, uiSoundSettingsRef.current, { force: true });
  }, []);
  const [muteHotkey, setMuteHotkey] = useState<MuteHotkeySettings>(() =>
    loadMuteHotkeySettings(),
  );
  const [muteHotkeyError, setMuteHotkeyError] = useState<string | null>(null);
  const changeMuteHotkey = useCallback((next: MuteHotkeySettings) => {
    const saved = saveMuteHotkeySettings(next);
    setMuteHotkey(saved);
    setMuteHotkeyError(null);
  }, []);
  const [videoAspect, setVideoAspect] = useState<string | null>(() => {
    try {
      return localStorage.getItem("crew.videoAspect.v1") || null;
    } catch {
      return null;
    }
  });
  const [faceCrop, setFaceCrop] = useState<boolean>(() => {
    try {
      return localStorage.getItem("crew.faceCrop.v1") === "1";
    } catch {
      return false;
    }
  });
  const [pinned, setPinned] = useState(false);
  const [stagePopped, setStagePopped] = useState(false);
  useEffect(() => {
    if (!connected) return;
    applyPeerVolumes(visibleHumanPeers, peerVolumes);
  }, [connected, stagePopped, visibleHumanPeers, peerVolumes, applyPeerVolumes]);

  // Bumped when a pop-out fails after the inline guest was hung up, to
  // force a fresh inline iframe (see toggleStage).
  const [inlineReloadNonce, setInlineReloadNonce] = useState(0);
  // Join watchdog: a fresh guest that never reaches joined-room (seen
  // on first-join into a brand-new group, esp. creator in a new code
  // channel) gets exactly one forced iframe remount per channel join.
  const joinWatchdogFiredForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!channel || connected || stagePopped) return;
    const channelId = channel.id;
    const timer = window.setTimeout(() => {
      if (joinWatchdogFiredForRef.current === channelId) return;
      joinWatchdogFiredForRef.current = channelId;
      setInlineReloadNonce((n) => n + 1);
    }, 20_000);
    return () => window.clearTimeout(timer);
  }, [channel, connected, stagePopped]);
  // After a few seconds stuck on "Connecting…", expose a manual Retry that
  // performs the same inline guest remount as the watchdog. Hidden when the
  // stage is popped out (the inline iframe is not mounted then) and reset
  // automatically on connection or channel change.
  const [stalledConnectChannelId, setStalledConnectChannelId] = useState<
    string | null
  >(null);
  useEffect(() => {
    if (!channel || connected || stagePopped) return;
    const channelId = channel.id;
    const timer = window.setTimeout(() => {
      setStalledConnectChannelId(channelId);
    }, 7_000);
    return () => window.clearTimeout(timer);
  }, [channel, connected, stagePopped, inlineReloadNonce]);
  const showConnectRetry = Boolean(
    channel &&
      !connected &&
      !stagePopped &&
      stalledConnectChannelId === channel.id,
  );
  const retryConnection = useCallback(() => {
    if (!channel || connected || stagePopped) return;
    joinWatchdogFiredForRef.current = channel.id;
    setStalledConnectChannelId(null);
    setInlineReloadNonce((n) => n + 1);
  }, [channel, connected, stagePopped]);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem("crew.sidebarCollapsed.v1") === "1";
    } catch {
      return false;
    }
  });

  const [chatWidth, setChatWidth] = useState<number>(() => {
    try {
      const raw = Number(localStorage.getItem("crew.chatWidth.v1"));
      if (Number.isFinite(raw) && raw >= 180 && raw <= 560) return raw;
      return typeof window !== "undefined" && window.innerWidth >= 1200
        ? 460
        : 300;
    } catch {
      return 300;
    }
  });
  const handleChatWidthChange = useCallback((w: number) => {
    setChatWidth(w);
  }, []);
  const handleChatWidthCommit = useCallback((w: number) => {
    setChatWidth(w);
    try {
      localStorage.setItem("crew.chatWidth.v1", String(w));
    } catch {
      // Persistence is best-effort.
    }
  }, []);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("crew.sidebarCollapsed.v1", next ? "1" : "0");
      } catch {
        // Persistence is best-effort.
      }
      return next;
    });
  }, []);

  // Latest control preferences for the bridge's joined-room callback,
  // which is attached once per connection.
  const prefsRef = useRef({
    micMuted: true,
    micEnabled: false,
    camEnabled: false,
    speakerMuted,
  });
  const autoJoinedRef = useRef(false);
  const autoJoinScheduledRef = useRef(false);
  const crewRef = useRef(crew);
  crewRef.current = crew;
  const roomCountsRef = useRef(roomCounts);
  useEffect(() => {
    roomCountsRef.current = roomCounts;
  }, [roomCounts]);
  const roomVideoCountsRef = useRef(roomVideoCounts);
  useEffect(() => {
    roomVideoCountsRef.current = roomVideoCounts;
  }, [roomVideoCounts]);
  const roomCameraCountsRef = useRef(roomCameraCounts);
  useEffect(() => {
    roomCameraCountsRef.current = roomCameraCounts;
  }, [roomCameraCounts]);
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!mediaNotice) return;
    const timer = setTimeout(() => setMediaNotice(null), 8000);
    return () => clearTimeout(timer);
  }, [mediaNotice]);
  const sendCrewVersion = useCallback(
    (UUID: string, crewVersion: CrewVersionMessage) =>
      bridgeRef.current?.send({ sendData: { crewVersion }, UUID }),
    [],
  );
  const { versionTracker, versionMarks } = usePeerVersions({
    send: sendCrewVersion,
    channelId: channel?.id ?? null,
    peers: visibleHumanPeers,
    desktop,
    notify: setMediaNotice,
  });

  // Live preview (`code` channels): preview URL + topic persist locally
  // (crew.livepreview.v1); the settings form lives inside CodePanel.
  // Sending is wired below; receiving goes through the tracker's
  // onLivePresence hook (vdo.ts), upserted by sender below. Presence is
  // ephemeral UI state only — never persisted to channel history.
  const [previewSettings, setPreviewSettings] =
    useState<LivePreviewSettings>(() => loadLivePreviewSettings());
  const previewSettingsRef = useRef(previewSettings);
  useEffect(() => {
    previewSettingsRef.current = previewSettings;
  }, [previewSettings]);
  // Peers' presence lands here via the tracker's onLivePresence hook,
  // upserted by sender; our own chip is derived in render below instead
  // of stored, so clearing/changing the topic updates it automatically.
  const [crewLivePresence, setCrewLivePresence] = useState<CrewLivePresence[]>(
    [],
  );
  // (Stale rows are cleared synchronously in joinChannel/leaveChannel.)
  // Peers' agent activity (crewAgentStatus pipe), keyed by sender
  // display name; ephemeral roster badges only, never history.
  const [agentStatusByFrom, setAgentStatusByFrom] = useState<
    Record<string, CrewAgentStatus>
  >({});
  // Per-agent shared announcements from peers (a peer may share several
  // agents; keyed by owner+agent). Freshness is handled by mergeSharedAgents.
  const [peerSharedAnnouncements, setPeerSharedAnnouncements] = useState<
    Record<string, { owner: string; detail: string; ts: number }>
  >({});
  const [, setConnectionsVersion] = useState(0);
  const refreshConnections = useCallback(() => {
    setConnectionsVersion((v) => v + 1);
  }, []);
  useEffect(() => {
    if (typeof window === "undefined") return;
    window.addEventListener("crew-connections-changed", refreshConnections);
    return () =>
      window.removeEventListener(
        "crew-connections-changed",
        refreshConnections,
      );
  }, [refreshConnections]);
  // Peer agents and their status expire by age, which only a render notices.
  // In a quiet room nothing else renders, so do it on a slow clock.
  const [, setFreshnessTick] = useState(0);
  useEffect(() => {
    const interval = window.setInterval(
      () => setFreshnessTick((n) => n + 1),
      FRESHNESS_TICK_MS,
    );
    return () => window.clearInterval(interval);
  }, []);

  const [agentsRoomOpen, setAgentsRoomOpen] = useState(false);
  const closeAgentsRoom = useCallback(() => setAgentsRoomOpen(false), []);
  // Onboarding wizard: auto-shows once per crew/device until completed or
  // skipped; replayable from Settings without touching saved settings.
  const [onboardingOpen, setOnboardingOpen] = useState(
    () => !isCrewOnboardingDone(undefined, crew.id),
  );
  const [onboardingSuspended, setOnboardingSuspended] = useState(false);
  const [onboardingRun, setOnboardingRun] = useState(0);
  const resumeOnboardingRef = useRef(false);
  // Settings popup/section are owned by Sidebar; requests are sent as a
  // prop instead of driving its DOM from here.
  const [settingsRequest, setSettingsRequest] = useState<{
    section: string;
    seq: number;
  } | null>(null);

  // AppShell is keyed by active crew id in App.tsx, so switching crews
  // remounts this shell and re-evaluates onboarding from storage above.

  const finishOnboarding = useCallback(
    (options: { skipped?: boolean } = {}) => {
      // First run marks completion; replaying an already-completed crew
      // closes without overwriting its original completedAt.
      if (!isCrewOnboardingDone(undefined, crew.id)) {
        markCrewOnboardingDone(undefined, crew.id, options);
      }
      setOnboardingOpen(false);
      setOnboardingSuspended(false);
      resumeOnboardingRef.current = false;
    },
    [crew.id],
  );

  const openConnectionsSettings = useCallback(() => {
    setAgentsRoomOpen(false);
    setSettingsRequest((prev) => ({
      section: "connections",
      seq: (prev?.seq ?? 0) + 1,
    }));
  }, []);

  const handleOpenConnectionsFromWizard = useCallback(() => {
    resumeOnboardingRef.current = true;
    setOnboardingSuspended(true);
    openConnectionsSettings();
  }, [openConnectionsSettings]);

  const handleSettingsOpenChange = useCallback((open: boolean) => {
    if (!open && resumeOnboardingRef.current) {
      resumeOnboardingRef.current = false;
      setOnboardingSuspended(false);
    }
  }, []);

  const replayOnboarding = useCallback(() => {
    resumeOnboardingRef.current = false;
    setOnboardingSuspended(false);
    setOnboardingRun((n) => n + 1);
    setOnboardingOpen(true);
  }, []);

  // Hotload builds v1 (docs/hotload-design.md): announce-and-follow over
  // replica-per-device serving. Announced builds are ephemeral pipe
  // state; local sessions live in the main process (token URLs never
  // announced/logged/persisted). Follow prefs persist (crew.hotbuild.v1).
  const [hotBuilds, setHotBuilds] = useState<Record<string, CrewHotBuild>>({});
  const [hotLocal, setHotLocal] = useState<
    Record<string, { buildId: string | null; hasLocal: boolean }>
  >({});
  const [hotSessions, setHotSessions] = useState<
    Record<
      string,
      {
        url: string;
        port: number;
        buildId: string;
        displayedBuildId: string;
        slug: string;
      }
    >
  >({});
  const [ownHot, setOwnHot] = useState<{
    slug: string;
    url: string;
    port: number;
    buildId: string;
    name: string;
    fileCount: number;
    totalBytes: number;
  } | null>(null);
  const ownHotRef = useRef(ownHot);
  useEffect(() => {
    ownHotRef.current = ownHot;
  }, [ownHot]);
  const [hotFollow, setHotFollowState] = useState<HotFollowPrefs>(() =>
    loadHotFollowPrefs(),
  );
  const hotFollowRef = useRef(hotFollow);
  useEffect(() => {
    hotFollowRef.current = hotFollow;
  }, [hotFollow]);
  const setHotFollow = useCallback((key: string, value: boolean) => {
    setHotFollowState((prev) => {
      const next: HotFollowPrefs = {
        follow: { ...prev.follow, [key]: value },
      };
      saveHotFollowPrefs(next);
      return next;
    });
  }, []);
  const [activeHotTab, setActiveHotTab] = useState(DEV_HOT_TAB_ID);
  const activeHotTabRef = useRef(activeHotTab);
  useEffect(() => {
    activeHotTabRef.current = activeHotTab;
  }, [activeHotTab]);
  const [hotPills, setHotPills] = useState<Record<string, string>>({});
  const [hotReloadNonces, setHotReloadNonces] = useState<
    Record<string, number>
  >({});
  const [hotViewing, setHotViewing] = useState<Record<string, string[]>>({});
  const [hotloadBusy, setHotloadBusy] = useState(false);
  const [hotloadError, setHotloadError] = useState<string | null>(null);
  const [hotDetectedBuildId, setHotDetectedBuildId] = useState<string | null>(
    null,
  );
  const hotBuildsRef = useRef(hotBuilds);
  useEffect(() => {
    hotBuildsRef.current = hotBuilds;
  }, [hotBuilds]);
  const hotSessionsRef = useRef(hotSessions);
  useEffect(() => {
    hotSessionsRef.current = hotSessions;
  }, [hotSessions]);
  const hotDedupeRef = useRef(new IdDedupe());
  const lastHotAnnounceRef = useRef(0);
  const hotViewingSentRef = useRef<Record<string, number>>({});

  const {
    screenSharing,
    screenSharingRef,
    screenMode,
    screenObsDeviceId,
    screenSession,
    toggleShareWindow,
    toggleObsScreenShare,
    obsCamSharing,
    activeScreenShare,
    legacyScreenShareActive,
    screenSharePreview,
    openScreenPopout,
    resetScreenShare,
  } = useScreenShare({
    channel,
    crew,
    displayName: session.displayName,
    desktop,
    presenceScreenStreams,
    presenceStreamVideo,
    visiblePeers,
    videoDevices,
    setMediaNotice,
  });

  // Self streamID for tiles: the guest's peer tracker never lists
  // self (rig-verified), so resolve it from the director map — the
  // one stream in this channel's group that is not a remote peer.
  // Fall back to the loudness-learned ID only when the director
  // knows that streamID (loudness keys can be labels, not IDs).
  const selfDirectorStreamId = useMemo(() => {
    if (!channel) return null;
    const peerIds = new Set(
      peers.map((p) => p.streamID).filter((id): id is string => Boolean(id)),
    );
    const extras = Object.entries(presenceGroups.byStream)
      .filter(([id, groups]) => groups.includes(channel.id) && !peerIds.has(id))
      .map(([id]) => id);
    return extras.length === 1 ? (extras[0] ?? null) : null;
  }, [channel, peers, presenceGroups]);
  const selfTileStreamId =
    selfDirectorStreamId ??
    (selfLevelId &&
    presenceStreamVideo &&
    Object.prototype.hasOwnProperty.call(presenceStreamVideo, selfLevelId)
      ? selfLevelId
      : null);

  // Stack and Tiles share the slot registry and its guest-reload grace
  // period. Leaving or changing channels clears the registry.
  // The update is deferred a tick so the registry state lands after
  // the peers/presence commit that triggered it, not mid-effect.
  useEffect(() => {
    if (!channel) return;
    const now = Date.now();
    const peersForTiles = (cameraStack ? visibleHumanPeers : visiblePeers)
      .filter((p): p is VdoPeer & { streamID: string } => Boolean(p.streamID));
    // A disabled camera track can still be visible to the presence director.
    // The stage knows which of its received tracks are actually unmuted.
    const videoByStream = cameraStack
      ? Object.fromEntries(peersForTiles.map((p) => [p.streamID, !!p.videoOn]))
      : presenceStreamVideo;
    const timer = window.setTimeout(() => {
      setTileSlots((prev) =>
        reconcileTileSlots(prev, {
          peers: peersForTiles,
          videoByStream,
          selfStreamID: cameraStack ? cameraStreamId : selfTileStreamId,
          selfLabel: session.displayName,
          selfVideoOn: camEnabled,
          now,
        }),
      );
    }, 0);
    return () => window.clearTimeout(timer);
  }, [channel, visiblePeers, visibleHumanPeers, presenceStreamVideo, selfTileStreamId, camEnabled, session.displayName, cameraStack, cameraStreamId]);

  // Send a new layout only when a seat changes, not on every presence poll.
  const stackLayoutRef = useRef<ReturnType<typeof stackLayout>>(false);
  useEffect(() => {
    if (!cameraStack) {
      stackLayoutRef.current = false;
      return;
    }
    const layout = legacyScreenShareActive ? false : stackLayout(tileSlots);
    if (JSON.stringify(layout) === JSON.stringify(stackLayoutRef.current)) return;
    stackLayoutRef.current = layout;
    bridgeRef.current?.send({ layout });
  }, [cameraStack, tileSlots, legacyScreenShareActive]);

  // Vacate absent slots promptly at grace expiry even when no peer /
  // presence update lands in between (presence polls are 8s apart).
  useEffect(() => {
    const absent = tileSlots.filter((s) => !s.present && !s.isSelf);
    if (absent.length === 0) return;
    const now = Date.now();
    const delay = Math.max(
      50,
      Math.min(...absent.map((s) => s.lastSeenAt + TILE_ABSENT_GRACE_MS)) - now + 50,
    );
    const timer = window.setTimeout(() => {
      setPresenceStreamVideo((prev) => (prev ? { ...prev } : {}));
    }, delay);
    return () => window.clearTimeout(timer);
  }, [tileSlots]);
  const [watchSharedScreen, setWatchSharedScreen] = useState(false);

  // Bound local repo (desktop only, read-only P1): main process holds
  // the path; renderer sees display status. Bound HEAD wins over the
  // manual head label in presence announcements.
  const [projectStatusState, setProjectStatusState] = useState<{
    channelId: string;
    status: ProjectStatus | null;
  } | null>(null);
  const activeProjectChannelId = channel?.id ?? "";
  const projectStatus =
    projectStatusState && projectStatusState.channelId === activeProjectChannelId
      ? projectStatusState.status
      : null;
  const [projectBranches, setProjectBranches] = useState<
    ProjectBranch[] | null
  >(null);
  const [switchingBranch, setSwitchingBranch] = useState<string | null>(null);
  const projectStatusRef = useRef<ProjectStatus | null>(null);
  useEffect(() => {
    projectStatusRef.current = projectStatus;
  }, [projectStatus]);

  const refreshProjectStatus = useCallback(() => {
    if (!desktop) return;
    const channelId = channel?.id ?? "";
    if (!channelId) return;
    void desktop
      .getProjectStatus(crew.id, channelId)
      .then((result) => {
        if (result.ok) {
          setProjectStatusState({ channelId, status: result.status });
        } else setMediaNotice(result.error);
      })
      .catch(() => setMediaNotice("Couldn't read the bound repo."));
  }, [crew.id, channel?.id, desktop]);

  useEffect(() => {
    if (!desktop || channel?.mode !== "code") return;
    refreshProjectStatus();
  }, [desktop, channel?.id, channel?.mode, refreshProjectStatus]);

  const loadProjectBranches = useCallback(() => {
    if (!desktop) return;
    const channelId = channel?.id ?? "";
    if (!channelId) return;
    void desktop
      .listProjectBranches(crew.id, channelId)
      .then((result) => {
        if (result.ok) setProjectBranches(result.branches);
        else {
          setMediaNotice(result.error);
          setProjectBranches([]);
        }
      })
      .catch(() => {
        setMediaNotice("Couldn't list branches.");
        setProjectBranches([]);
      });
  }, [crew.id, channel?.id, desktop]);

  const pickProjectRepo = useCallback(() => {
    if (!desktop) return;
    const channelId = channel?.id ?? "";
    if (!channelId) return;
    void desktop
      .pickProjectRepo(crew.id, channelId)
      .then((result) => {
        if (result.ok) {
          setProjectStatusState({ channelId, status: result.status });
          setProjectBranches(null);
          loadProjectBranches();
        } else setMediaNotice(result.error);
      })
      .catch(() => setMediaNotice("Couldn't open the repo picker."));
  }, [crew.id, channel?.id, desktop, loadProjectBranches]);

  const [syncingRepo, setSyncingRepo] = useState(false);
  const syncProjectRepo = useCallback(() => {
    if (!desktop || syncingRepo) return;
    const channelId = channel?.id ?? "";
    if (!channelId) return;
    setSyncingRepo(true);
    void desktop
      .syncProject(crew.id, channelId)
      .then((result) => {
        if (!result.ok) {
          setMediaNotice(result.error);
          return;
        }
        if (result.status) {
          setProjectStatusState({ channelId, status: result.status });
        }
        if (result.outcome === "conflict") {
          setMediaNotice(
            "Sync stopped on a conflict and was rolled back — resolve it in your clone, then sync again.",
          );
        }
      })
      .catch(() => setMediaNotice("Sync failed — nothing was overwritten."))
      .finally(() => setSyncingRepo(false));
  }, [crew.id, channel?.id, desktop, syncingRepo]);

  const switchProjectBranch = useCallback(
    (branch: string) => {
      if (!desktop || switchingBranch !== null) return;
      const channelId = channel?.id ?? "";
      if (!channelId) return;
      setSwitchingBranch(branch);
      void desktop
        .switchProjectBranch(crew.id, channelId, branch)
        .then((result) => {
          if (result.ok) {
            setProjectStatusState({ channelId, status: result.status });
            loadProjectBranches();
          } else {
            setMediaNotice(result.error);
          }
        })
        .catch(() => setMediaNotice("Switching branches failed."))
        .finally(() => setSwitchingBranch(null));
    },
    [crew.id, channel?.id, desktop, switchingBranch, loadProjectBranches],
  );

  const unbindProjectRepo = useCallback(() => {
    if (!desktop) return;
    const channelId = channel?.id ?? "";
    if (!channelId) return;
    void desktop
      .unbindProject(crew.id, channelId)
      .then((result) => {
        if (result.ok) {
          setProjectStatusState({ channelId, status: null });
          setProjectBranches(null);
        }
        else setMediaNotice(result.error);
      })
      .catch(() => setMediaNotice("Couldn't unbind the repo."));
  }, [crew.id, channel?.id, desktop]);



  const savePreview = useCallback(
    (url: string, topic: string, head: string): string | null => {
      const saved = saveLivePreviewSettings({ url, topic, head });
      if (!saved.ok) return saved.error;
      previewSettingsRef.current = saved.value;
      setPreviewSettings(saved.value);
      return null;
    },
    [],
  );

  // Announce our own presence when topic/head/sharing/channel changes
  // (send is best-effort via the bridge; also re-sent on joined-room).
  useEffect(() => {
    if (channel?.mode !== "code") return;
    const selfPresence = buildCrewLivePresence({
      from: session.displayName,
      topic: previewSettings.topic,
      head: presenceHeadFor(projectStatus, previewSettings.head),
      state: "current",
      sharing: screenSharing,
    });
    if (!selfPresence) return;
    try {
      bridgeRef.current?.send({
        sendData: { crewLivePresence: selfPresence },
      });
    } catch {
      // Transport not ready yet; re-sent when the room joins.
    }
  }, [
    channel?.mode,
    previewSettings.topic,
    previewSettings.head,
    projectStatus,
    screenSharing,
    session.displayName,
  ]);
  const channels = useMemo<Channel[]>(
    () => [
      ...crew.channels,
      ...customChannels.filter(
        (c) => !crew.channels.some((cfg) => cfg.id === c.id),
      ),
    ],
    [crew, customChannels],
  );
  const channelsRef = useRef<Channel[]>(channels);
  useEffect(() => {
    channelsRef.current = channels;
  }, [channels]);
  const sessionRef = useRef(session);
  useEffect(() => {
    sessionRef.current = session;
  }, [session]);
  const channelIdRef = useRef<string | null>(null);
  const lastAgentAnswerRef = useRef<
    Record<string, { agent: string; owner?: string; ts: number }>
  >({});
  useEffect(() => {
    channelIdRef.current = channel?.id ?? null;
  }, [channel]);

  // Read/unread: active channel is marked read on focus/visibility return;
  // unread counts derive from persisted history + device-local lastReadAt.
  useEffect(() => {
    const markActiveRead = () => {
      const activeId = channelIdRef.current;
      if (activeId) {
        markChannelRead(crewRef.current.id, activeId, Date.now());
      }
    };
    const onFocus = () => {
      markActiveRead();
      bumpUnread();
    };
    const onBlur = () => {
      bumpUnread();
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        markActiveRead();
        bumpUnread();
      }
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [bumpUnread, markChannelRead]);

  const unreadByCrew = useMemo(() => {
    void unreadVersion;
    const allHistory = loadAllChatHistory();
    const crewLists: Array<{ id: string; channelIds: string[] }> = [];
    for (const c of crews) {
      const list =
        c.id === crew.id ? channels : [...c.channels, ...(c.customChannels ?? [])];
      const seen = new Set<string>();
      const channelIds: string[] = [];
      for (const ch of list) {
        if (!seen.has(ch.id)) {
          seen.add(ch.id);
          channelIds.push(ch.id);
        }
      }
      crewLists.push({ id: c.id, channelIds });
    }
    if (!crewLists.some((c) => c.id === crew.id)) {
      crewLists.push({ id: crew.id, channelIds: channels.map((c) => c.id) });
    }
    const out: Record<
      string,
      { channels: Record<string, ChannelUnread>; total: number; mentions: number }
    > = {};
    for (const entry of crewLists) {
      const histories: Record<string, ChatEntry[]> = {};
      for (const channelId of entry.channelIds) {
        histories[channelId] = allHistory[`${entry.id}:${channelId}`] ?? [];
      }
      const channelMap = computeUnreadByChannel(
        histories,
        chatReadState[entry.id],
        session.displayName,
      );
      const total = sumUnread(channelMap);
      out[entry.id] = {
        channels: channelMap,
        total: total.count,
        mentions: total.mentions,
      };
    }
    return out;
  }, [crews, crew.id, channels, chatReadState, unreadVersion, session.displayName]);
  const activeChannelUnread = unreadByCrew[crew.id]?.channels ?? {};
  const crewUnread = useMemo(() => {
    const out: Record<string, ChannelUnread> = {};
    for (const [id, info] of Object.entries(unreadByCrew)) {
      out[id] = { count: info.total, mentions: info.mentions };
    }
    return out;
  }, [unreadByCrew]);

  const [buildRoomAccessMap, setBuildRoomAccessMap] =
    useState<BuildRoomAccessMap>(() => loadBuildRoomAccess());
  const [roomCommandSuggestions, setRoomCommandSuggestions] = useState<
    Record<string, RoomCommandSuggestions>
  >({});
  const dismissedCommandSuggestionsRef = useRef<Set<string>>(new Set());
  const buildRoomAccessRef = useRef(buildRoomAccessMap);
  useEffect(() => {
    buildRoomAccessRef.current = buildRoomAccessMap;
  }, [buildRoomAccessMap]);
  const activeRoomAccess: BuildRoomAgentAccess =
    channel?.mode === "code"
      ? getBuildRoomAccess(buildRoomAccessMap, crew.id, channel.id)
      : { read: false, write: false, allowRemoteWrite: false };
  const setActiveRoomAccess = useCallback((next: BuildRoomAgentAccess) => {
    const channelId = channelIdRef.current;
    if (!channelId) return;
    setBuildRoomAccessMap((prev) => {
      const map = setBuildRoomAccess(
        prev,
        crewRef.current.id,
        channelId,
        next,
      );
      saveBuildRoomAccess(map);
      return map;
    });
  }, []);

  // Live room catalog sync: announce rooms + per-room project configs on
  // join/change; merge incoming additions/config updates (LWW by
  // project.updatedAt). Commands still need local approval before running.
  const sendRoomCatalog = useCallback((roomsOverride?: Channel[]) => {
    const rooms = roomsOverride ?? channelsRef.current;
    const catalog = buildCrewRoomCatalog({
      from: sessionRef.current.displayName,
      rooms: rooms.map((c) => ({
        id: c.id,
        name: c.name,
        mode: c.mode,
        ...(c.preset ? { preset: c.preset } : {}),
        ...(c.project ? { project: c.project } : {}),
      })),
    });
    if (!catalog) return;
    try {
      bridgeRef.current?.send({ sendData: { crewRooms: catalog } });
    } catch {
      // Transport not ready yet; re-announced on join/change/interval.
    }
  }, []);

  const roomsCatalogSig = useMemo(
    () =>
      JSON.stringify(
        [
          ...crew.channels,
          ...customChannels.filter(
            (c) => !crew.channels.some((cfg) => cfg.id === c.id),
          ),
        ].map((c) => [
          c.id,
          c.name,
          c.mode,
          c.preset ?? "",
          c.project?.repoUrl ?? "",
          c.project?.defaultBranch ?? "",
          c.project?.buildCommand ?? "",
          c.project?.outputDir ?? "",
          c.project?.verifyCommand ?? "",
          c.project?.updatedAt ?? 0,
        ]),
      ),
    [crew.channels, customChannels],
  );
  const lastRoomCatalogSigRef = useRef("");
  useEffect(() => {
    if (!connected) {
      lastRoomCatalogSigRef.current = "";
      return;
    }
    if (lastRoomCatalogSigRef.current !== roomsCatalogSig) {
      lastRoomCatalogSigRef.current = roomsCatalogSig;
      sendRoomCatalog();
    }
    // VDO sendData only reaches peers in the active channel group, so
    // re-announce periodically while connected: late joiners or peers
    // switching into this channel get the current rooms/configs without
    // needing a change event.
    const interval = window.setInterval(() => sendRoomCatalog(), 10_000);
    return () => window.clearInterval(interval);
  }, [connected, roomsCatalogSig, sendRoomCatalog]);

  const receiveRoomCatalog = useCallback(
    (catalog: CrewRoomCatalog) => {
      if (catalog.from === sessionRef.current.displayName) return;
      const current = crewRef.current;
      const merged = mergeRoomCatalog(
        {
          channels: current.channels,
          customChannels: customChannelsRef.current,
        },
        catalog,
      );
      // Peer commands are suggestions only: keep them out of the room
      // project until the owner explicitly accepts them.
      if (merged.suggestions.length > 0) {
        setRoomCommandSuggestions((prev) => {
          let next: Record<string, RoomCommandSuggestions> | null = null;
          for (const suggestion of merged.suggestions) {
            const existingRoom = (next ?? prev)[suggestion.roomId] ?? {};
            const updatedRoom: RoomCommandSuggestions = { ...existingRoom };
            let roomDirty = false;
            for (const field of ["buildCommand", "verifyCommand"] as const) {
              const command = suggestion[field];
              if (!command) continue;
              const dismissKey = `${suggestion.roomId}|${field}|${command}`;
              if (dismissedCommandSuggestionsRef.current.has(dismissKey)) {
                continue;
              }
              const existing = existingRoom[field];
              if (
                existing &&
                existing.command === command &&
                existing.ts >= suggestion.ts
              ) {
                continue;
              }
              updatedRoom[field] = {
                command,
                from: suggestion.from,
                ts: suggestion.ts,
              };
              roomDirty = true;
            }
            if (roomDirty) {
              if (!next) next = { ...prev };
              next[suggestion.roomId] = updatedRoom;
            }
          }
          return next ?? prev;
        });
      }
      if (!merged.changed) return;
      customChannelsRef.current = merged.customChannels;
      setCustomChannels(merged.customChannels);
      // The ref otherwise refreshes on render: too late for the next edit.
      const nextCrew: Crew = {
        ...current,
        channels: merged.channels,
        customChannels: merged.customChannels,
      };
      crewRef.current = nextCrew;
      onUpdateCrew(nextCrew);
    },
    [onUpdateCrew],
  );

  // Per-room project config (shared with the crew as room metadata) and
  // owner-device AI repo access toggles (never synced).
  const updateRoomProject = useCallback(
    (channelId: string, project: RoomProject) => {
      const current = crewRef.current;
      const custom = customChannelsRef.current;
      const isBuiltin = current.channels.some((c) => c.id === channelId);
      const nextChannels = isBuiltin
        ? current.channels.map((c) =>
            c.id === channelId ? { ...c, project } : c,
          )
        : current.channels;
      const nextCustom = isBuiltin
        ? custom
        : custom.map((c) => (c.id === channelId ? { ...c, project } : c));
      customChannelsRef.current = nextCustom;
      setCustomChannels(nextCustom);
      // Announce immediately with the fresh config (same-group peers may
      // not be connected when the post-render effect fires).
      sendRoomCatalog([
        ...nextChannels,
        ...nextCustom.filter(
          (c) => !nextChannels.some((b) => b.id === c.id),
        ),
      ]);
      const nextCrew: Crew = {
        ...current,
        channels: nextChannels,
        customChannels: nextCustom,
      };
      crewRef.current = nextCrew;
      onUpdateCrew(nextCrew);
    },
    [onUpdateCrew, sendRoomCatalog],
  );

  const acceptRoomCommandSuggestion = useCallback(
    (
      channelId: string,
      field: "buildCommand" | "verifyCommand",
      command: string,
    ) => {
      const current = crewRef.current;
      const room = [...current.channels, ...customChannelsRef.current].find(
        (c) => c.id === channelId,
      );
      const project: RoomProject = {
        ...(room?.project ?? {}),
        [field]: command,
        updatedAt: Date.now(),
      };
      updateRoomProject(channelId, project);
      setRoomCommandSuggestions((prev) => {
        const existing = prev[channelId];
        if (!existing) return prev;
        const nextRoom: RoomCommandSuggestions = { ...existing };
        delete nextRoom[field];
        const next = { ...prev };
        if (nextRoom.buildCommand || nextRoom.verifyCommand) {
          next[channelId] = nextRoom;
        } else {
          delete next[channelId];
        }
        return next;
      });
    },
    [updateRoomProject],
  );

  const dismissRoomCommandSuggestion = useCallback(
    (
      channelId: string,
      field: "buildCommand" | "verifyCommand",
      command: string,
    ) => {
      dismissedCommandSuggestionsRef.current.add(
        `${channelId}|${field}|${command}`,
      );
      setRoomCommandSuggestions((prev) => {
        const existing = prev[channelId];
        if (!existing) return prev;
        const nextRoom: RoomCommandSuggestions = { ...existing };
        delete nextRoom[field];
        const next = { ...prev };
        if (nextRoom.buildCommand || nextRoom.verifyCommand) {
          next[channelId] = nextRoom;
        } else {
          delete next[channelId];
        }
        return next;
      });
    },
    [],
  );

  const chatIdRef = useRef(0);
  const lastSentChatRef = useRef<{ text: string; ts: number } | null>(null);
  const lastSentChatImagesRef = useRef<Array<{ dataUrl: string; ts: number }>>(
    [],
  );
  // Live text dedupe between the crewChat pipe (carries stable uid) and
  // VDO's native legacy chat echo (no uid), keyed by from+text.
  const recentPipeChatRef = useRef<Map<string, { count: number; ts: number }>>(
    new Map(),
  );
  const recentNativeChatRef = useRef<Map<string, Array<{ id: number; ts: number }>>>(
    new Map(),
  );
  // Chat catch-up request bookkeeping + reply dedupe + peer appearance watch.
  const chatSyncPendingRef = useRef<
    Map<string, { crewId: string; channelId: string; ts: number }>
  >(new Map());
  const chatSyncReplyDedupeRef = useRef<Map<string, number>>(new Map());
  const knownChatPeersRef = useRef<Set<string>>(new Set());

  const appendChat = useCallback(
    (
      entry: Omit<ChatEntry, "id">,
      channelId: string,
      crewId: string = crewRef.current.id,
    ) => {
      const storageKey = `${crewId}:${channelId}`;
      const visible =
        crewRef.current.id === crewId && channelId === channelIdRef.current;
      // chatIdRef already covers the open channel's history (joinChannel).
      const existing = visible ? [] : loadChatHistory(storageKey);
      chatIdRef.current = nextChatEntryId(chatIdRef.current, existing);
      const full: ChatEntry = {
        ...entry,
        uid: isValidChatUid(entry.uid) ? entry.uid : newChatUid(),
        id: chatIdRef.current,
      };
      if (visible) {
        setChatMessages((prev) => {
          // Same cap as persistence (100/channel): the live list must not
          // hold messages a reload would drop, and each image entry can be
          // up to ~256k chars of data URL held in the DOM.
          const next = [...prev.slice(-(MAX_STORED_PER_CHANNEL - 1)), full];
          saveChatHistory(storageKey, next);
          return next;
        });
        if (typeof document === "undefined" || document.hasFocus()) {
          markChannelRead(crewId, channelId, Date.now());
        }
        bumpUnread();
        return full.id;
      }
      // Async result for a channel that is not on screen (e.g. an agent
      // reply or generated image finishing after a channel switch):
      // persist to that channel's history without polluting the visible list.
      const next = [...existing.slice(-(MAX_STORED_PER_CHANNEL - 1)), full];
      saveChatHistory(storageKey, next);
      bumpUnread();
      return full.id;
    },
    [bumpUnread, markChannelRead],
  );

  const pruneChatImages = useCallback(() => {
    if (!desktop?.pruneChatImages) return;
    try {
      const all = loadAllChatHistory();
      const refs: string[] = [];
      for (const entries of Object.values(all)) {
        for (const e of entries) {
          if (e.image && isChatImageRef(e.image)) refs.push(e.image);
        }
      }
      void desktop.pruneChatImages(refs).catch(() => {});
    } catch {
      // Best-effort cleanup.
    }
  }, [desktop]);
  useEffect(() => {
    pruneChatImages();
  }, [pruneChatImages]);

  // Swap an inline data URL for its persisted crew-image:// ref once the
  // main-process store finishes writing it. Uses the captured crew/channel
  // identity so a channel/crew switch mid-save cannot misroute the row.
  const replaceChatImage = useCallback(
    (
      messageId: number,
      imageRef: string,
      channelId: string,
      crewId: string,
      original: Omit<ChatEntry, "id">,
    ) => {
      const storageKey = `${crewId}:${channelId}`;
      const updated: ChatEntry = {
        ...original,
        uid: isValidChatUid(original.uid) ? original.uid : newChatUid(),
        id: messageId,
        image: imageRef,
      };
      const visible =
        crewRef.current.id === crewId && channelId === channelIdRef.current;
      if (visible) {
        setChatMessages((prev) => {
          let found = false;
          const mapped = prev.map((m) => {
            if (m.id !== messageId) return m;
            found = true;
            return { ...m, image: imageRef };
          });
          const next = found ? mapped : [...prev, updated];
          saveChatHistory(storageKey, next);
          return next;
        });
        return;
      }
      const existing = loadChatHistory(storageKey);
      const found = existing.some((m) => m.id === messageId);
      const next = found
        ? existing.map((m) =>
            m.id === messageId ? { ...m, image: imageRef } : m,
          )
        : [...existing.slice(-(MAX_STORED_PER_CHANNEL - 1)), updated];
      saveChatHistory(storageKey, next);
    },
    [],
  );

  // Update metadata on a single existing chat entry (used by Build Room
  // image pushes to store the pushed git path/branch persistently).
  const updateChatEntryMeta = useCallback(
    (
      messageId: number,
      channelId: string,
      crewId: string,
      patch: Partial<ChatEntry>,
    ) => {
      const storageKey = `${crewId}:${channelId}`;
      const apply = (entries: ChatEntry[]) => {
        let changed = false;
        const next = entries.map((entry) => {
          if (entry.id !== messageId) return entry;
          changed = true;
          return { ...entry, ...patch };
        });
        return changed ? next : entries;
      };
      const visible =
        crewRef.current.id === crewId && channelId === channelIdRef.current;
      if (visible) {
        setChatMessages((prev) => {
          const next = apply(prev);
          if (next === prev) return prev;
          saveChatHistory(storageKey, next);
          return next;
        });
        return;
      }
      const existing = loadChatHistory(storageKey);
      const next = apply(existing);
      if (next !== existing) saveChatHistory(storageKey, next);
    },
    [],
  );

  const pushChatImageToRepo = useCallback(
    async (
      messageId: number,
      dataUrl: string,
      name: string,
    ): Promise<{
      ok: boolean;
      error?: string;
      path?: string;
      branch?: string;
      commit?: string;
    }> => {
      if (!desktop?.pushChatImageToProject || !channel) {
        return {
          ok: false,
          error: "Pushing images to git is only available in the desktop app.",
        };
      }
      const crewId = crewRef.current.id;
      const channelId = channel.id;
      try {
        const result = await desktop.pushChatImageToProject(
          crewId,
          channelId,
          dataUrl,
          name,
        );
        if (!result.ok) {
          return {
            ok: false,
            error: result.error || "Couldn't push image to the repo.",
          };
        }
        updateChatEntryMeta(messageId, channelId, crewId, {
          imageRepo: {
            path: result.path,
            branch: result.branch,
            ...(result.commit ? { commit: result.commit } : {}),
            ...(result.remote ? { remote: result.remote } : {}),
            pushedAt: Date.now(),
          },
        });
        return {
          ok: true,
          path: result.path,
          branch: result.branch,
          commit: result.commit,
        };
      } catch {
        return { ok: false, error: "Couldn't push image to the repo." };
      }
    },
    [channel, desktop, updateChatEntryMeta],
  );

  // Attach the sender's stable uid to an entry first stored from VDO's native
  // chat echo (no uid), avoiding a duplicate when the crewChat pipe lands next.
  const upgradeChatUid = useCallback(
    (messageId: number, uid: string, channelId: string, crewId: string) => {
      if (!isValidChatUid(uid)) return;
      const storageKey = `${crewId}:${channelId}`;
      const applyUid = (entries: ChatEntry[]) => {
        let changed = false;
        const next = entries.map((entry) => {
          if (entry.id !== messageId || entry.uid === uid) return entry;
          changed = true;
          return { ...entry, uid };
        });
        return changed ? next : entries;
      };
      const visible =
        crewRef.current.id === crewId && channelId === channelIdRef.current;
      if (visible) {
        setChatMessages((prev) => {
          const next = applyUid(prev);
          if (next === prev) return prev;
          saveChatHistory(storageKey, next);
          return next;
        });
        return;
      }
      const existing = loadChatHistory(storageKey);
      const next = applyUid(existing);
      if (next !== existing) saveChatHistory(storageKey, next);
    },
    [],
  );

  // --- Chat catch-up (crewChatSync over VDO sendData) ----------------------
  // Requests are scoped to the active channel group. Pending requestIds expire
  // after CHAT_SYNC_PENDING_TTL_MS; unsolicited or expired replies are ignored.
  const requestChatSync = useCallback(
    (channelId: string, opts?: { coalesce?: boolean }) => {
      if (!channelId || channelIdRef.current !== channelId) return;
      const bridge = bridgeRef.current;
      if (!bridge) return;
      const now = Date.now();
      const pending = chatSyncPendingRef.current;
      for (const [id, info] of pending) {
        if (now - info.ts > CHAT_SYNC_PENDING_TTL_MS) pending.delete(id);
      }
      if (opts?.coalesce) {
        for (const info of pending.values()) {
          if (
            info.channelId === channelId &&
            info.crewId === crewRef.current.id &&
            now - info.ts < CHAT_SYNC_REQUEST_COALESCE_MS
          ) {
            return;
          }
        }
      }
      const req = buildChatSyncRequest({
        from: sessionRef.current.displayName,
        channelId,
      });
      if (!req) return;
      pending.set(req.requestId, {
        crewId: crewRef.current.id,
        channelId,
        ts: Date.now(),
      });
      while (pending.size > CHAT_SYNC_PENDING_MAX) {
        const oldest = pending.keys().next().value;
        if (oldest === undefined) break;
        pending.delete(oldest);
      }
      try {
        bridge.send({ sendData: { crewChatSync: req } });
      } catch {
        // Transport not ready yet; next join/peer appearance retries.
      }
    },
    [],
  );

  const receiveChatSync = useCallback(
    (sync: CrewChatSync) => {
      const selfName = sessionRef.current.displayName;
      if (!sync || sync.from === selfName) return;
      const crewId = crewRef.current.id;
      const activeChannelId = channelIdRef.current;
      if (!activeChannelId || sync.channelId !== activeChannelId) return;
      const now = Date.now();
      if (sync.kind === "request") {
        const dedupe = chatSyncReplyDedupeRef.current;
        for (const [key, ts] of dedupe) {
          if (now - ts > CHAT_SYNC_REPLY_DEDUPE_TTL_MS) dedupe.delete(key);
        }
        const dedupeKey = `${sync.from}\u0000${sync.requestId}`;
        if (dedupe.has(dedupeKey)) return;
        dedupe.set(dedupeKey, now);
        while (dedupe.size > 128) {
          const oldest = dedupe.keys().next().value;
          if (oldest === undefined) break;
          dedupe.delete(oldest);
        }
        const storageKey = `${crewId}:${sync.channelId}`;
        const history = loadChatHistory(storageKey);
        const entries = selectChatSyncEntries(history);
        // Nothing syncable stored here: skip the reply to save traffic.
        if (entries.length === 0) return;
        const reply = buildChatSyncReply({
          from: selfName,
          channelId: sync.channelId,
          requestId: sync.requestId,
          entries,
        });
        if (!reply) return;
        try {
          bridgeRef.current?.send({ sendData: { crewChatSync: reply } });
        } catch {
          // Best-effort catch-up.
        }
        return;
      }
      // Reply: only accept one that matches an unexpired pending request.
      const pending = chatSyncPendingRef.current;
      const req = pending.get(sync.requestId);
      if (!req) return;
      if (now - req.ts > CHAT_SYNC_PENDING_TTL_MS) {
        pending.delete(sync.requestId);
        return;
      }
      if (req.crewId !== crewId || req.channelId !== sync.channelId) return;
      pending.delete(sync.requestId);
      const incoming = Array.isArray(sync.entries) ? sync.entries : [];
      if (incoming.length === 0) return;
      const storageKey = `${crewId}:${sync.channelId}`;
      const local = loadChatHistory(storageKey);
      const merged = mergeChatCatchup(local, incoming);
      if (merged.added <= 0) return;
      saveChatHistory(storageKey, merged.entries);
      for (const entry of merged.entries) {
        if (typeof entry.id === "number" && entry.id > chatIdRef.current) {
          chatIdRef.current = entry.id;
        }
      }
      if (channelIdRef.current === sync.channelId) {
        setChatMessages((prev) => {
          // Merge against the live list too so a concurrent local append
          // between the storage read and this update is never clobbered.
          const next = mergeChatCatchup(prev, incoming);
          for (const entry of next.entries) {
            if (typeof entry.id === "number" && entry.id > chatIdRef.current) {
              chatIdRef.current = entry.id;
            }
          }
          saveChatHistory(storageKey, next.entries);
          return next.entries;
        });
        // Catch-up entries in the active channel are visible now: mark read.
        markChannelRead(crewId, sync.channelId, Date.now());
      }
      bumpUnread();
    },
    [bumpUnread, markChannelRead],
  );

  // Catch-up triggers: (re)connect / channel change (coalesced) and whenever
  // a new human peer appears in the active channel group (they may have
  // missed, or hold, messages we didn't get). Requests are active-group only.
  useEffect(() => {
    if (!connected || !channel) return;
    requestChatSync(channel.id, { coalesce: true });
  }, [connected, channel, requestChatSync]);

  useEffect(() => {
    if (!channel) {
      knownChatPeersRef.current = new Set();
      return;
    }
    const keys = new Set<string>();
    for (const peer of visibleHumanPeers) {
      keys.add(peer.uuid || `${peer.label ?? ""}:${peer.streamID ?? ""}`);
    }
    const known = knownChatPeersRef.current;
    let added = false;
    for (const key of keys) {
      if (!known.has(key)) {
        added = true;
        break;
      }
    }
    knownChatPeersRef.current = keys;
    if (added && connected && keys.size > 0) {
      requestChatSync(channel.id);
    }
  }, [visibleHumanPeers, connected, channel, requestChatSync]);

  // --- Group-shared agents -------------------------------------------------
  // This device executes jobs addressed to its shared connection only
  // (opt-in settings, exact label match). Results broadcast as
  // crewAgentResult and render as chat rows attributed to the agent.
  const [agentShare, setAgentShare] = useState<AgentShareSettings>(() =>
    loadAgentShareSettings(),
  );
  const agentShareRef = useRef(agentShare);
  useEffect(() => {
    agentShareRef.current = agentShare;
  }, [agentShare]);
  const ownSharedLabel = (() => {
    if (!agentShare.enabled) return null;
    const conn = loadConnections().find(
      (c) => c.id === agentShare.connectionId,
    );
    return conn ? agentDisplayName(conn) : null;
  })();
  const ownSharedLabelRef = useRef(ownSharedLabel);
  useEffect(() => {
    ownSharedLabelRef.current = ownSharedLabel;
  }, [ownSharedLabel]);
  const sharedAgentsRef = useRef<
    Array<{ agent: string; owner: string; handle: string }>
  >([]);

  const saveAgentShare = useCallback(
    (settings: AgentShareSettings): string | null => {
      const saved = saveAgentShareSettings(settings);
      if (!saved.ok) return saved.error;
      setAgentShare(saved.value);
      return null;
    },
    [],
  );

  const agentJobDedupeRef = useRef(new IdDedupe());
  const agentResultDedupeRef = useRef(new IdDedupe());
  // Jobs sent by THIS device (their room echoes must not be re-evaluated as
  // remote jobs) and jobs received from peers. Decides what a result may do.
  const agentJobLedgerRef = useRef(new AgentJobLedger());
  const agentSpeechRef = useRef<((result: CrewAgentResult) => void) | null>(
    null,
  );
  const routeAgentChatRef = useRef<RouteAgentChat>(null);
  // Burst protection for external/agent whisper sounds: at most one chime
  // every few seconds so image bursts don't overlap dozens of chimes.
  const intakeChimeLastRef = useRef<number | null>(null);
  // One job runs at a time; the owner's jobs go before waiting jobs of others.
  const agentQueueRef = useRef(createJobQueue());

  const sendAgentStatus = useCallback(
    (kind: "thinking" | "working" | "done" | "error", detail: string) => {
      try {
        bridgeRef.current?.send({
          sendData: {
            crewAgentStatus: {
              from: sessionRef.current.displayName,
              kind,
              detail,
              ts: Date.now(),
            },
          },
        });
      } catch {
        // Transport not ready; status is best-effort presence.
      }
    },
    [],
  );

  const appendAgentResult = useCallback(
    (result: CrewAgentResult, placement: AgentResultPlacement) => {
      const { channelId, executedHere, followUp } = placement;
      // Follow-up window: remember which agent last answered this user here.
      if (followUp) {
        lastAgentAnswerRef.current[channelId] = {
          agent: result.from,
          owner: result.owner,
          ts: Date.now(),
        };
      }
      appendChat(
        {
          text: result.text,
          // Owner name with an AI badge in chat; the speaking agent/model
          // rides along as metadata so we still know which one answered.
          from: result.owner || result.from,
          agent: {
            name: result.from,
            ...(result.handle ? { handle: result.handle } : {}),
            ...(result.model ? { model: result.model } : {}),
          },
          self: false,
          time: result.ts,
        },
        channelId,
      );
      if (executedHere) {
        playSound("whisper");
        agentSpeechRef.current?.(result);
      }
    },
    [appendChat, playSound],
  );

  /** The connection that runs this job here, if any. */
  const resolveJobConnection = useCallback(
    (job: CrewAgentJob, lineage: AgentJobLineage, selfName: string) =>
      resolveAgentJobConnection(job, {
        local: isLocalLineage(lineage),
        selfName,
        crewId: crewRef.current.id,
        agentShare: agentShareRef.current,
        connections: loadConnections(),
      }),
    [],
  );

  /** Tell the owner and the room, both rarely: peers decide how often. */
  const reportJobLimit = useCallback(
    (what: string) => {
      if (allowLimitNotice()) setMediaNotice(`Agent requests from others: ${what}`);
      if (allowLimitStatus()) {
        sendAgentStatus("error", "Agent request limit reached. Try again later.");
      }
    },
    [sendAgentStatus],
  );

  /** Reserve a run on this device. The owner's own jobs are never limited. */
  const admitJob = useCallback(
    (lineage: AgentJobLineage): boolean => {
      if (isLocalLineage(lineage)) return true;
      const answer = remoteJobLimiter.admit(lineage.rootId);
      if (answer === "queue-full") {
        reportJobLimit("too many are waiting, new ones are refused.");
      } else if (answer === "hourly-limit") {
        reportJobLimit("the hourly limit is reached, new ones are refused.");
      }
      return answer === "ok";
    },
    [reportJobLimit],
  );

  const jobStarted = useCallback((lineage: AgentJobLineage) => {
    if (!isLocalLineage(lineage)) remoteJobLimiter.started();
  }, []);

  /** Charge a relay or chain step to the request that caused it. */
  const takeFollowUp = useCallback(
    (lineage: AgentJobLineage): boolean => {
      if (isLocalLineage(lineage)) return true;
      if (remoteJobLimiter.takeFollowUp(lineage.rootId)) return true;
      reportJobLimit("one request used up its follow-ups and was stopped.");
      return false;
    },
    [reportJobLimit],
  );

  const executeAgentJob = useCallback(
    async function executeAgentJobSelf(
      job: CrewAgentJob,
      lineage: AgentJobLineage,
      // Name the job was accepted under: a rename while it waits or runs must
      // not change who answers it, or the asker drops the answer.
      selfName: string,
    ) {
      const allConns = loadConnections();
      // Provenance comes ONLY from the call site (local send path/chain) —
      // never from job.from/job.origin, which remote peers control.
      const local = isLocalLineage(lineage);
      const conn = resolveJobConnection(job, lineage, selfName);
      if (!conn) return;
      const sharedDetail = buildSharedAgentDetail({
        name: agentDisplayName(conn),
        handle: agentHandleFor(conn),
        model: conn.model,
        agentId: conn.id,
      });

      sendAgentStatus("thinking", sharedDetail);
      let text = "";
      let errorText: string | undefined;
      if (!conn.model && !connectionAllowsEmptyModel(conn)) {
        errorText =
          "No model configured for this shared agent (set Model on its connection).";
      } else {
        try {
          // Enabled MCP connections on this device become tools the
          // model may call (OpenAI-compatible / Anthropic adapters).
          // MCP tools/secrets follow job provenance: remote shared-agent
          // jobs (and their chain follow-ups, which inherit local=false)
          // get none unless the owner explicitly allowed that connection.
          const mcpConnections = mcpConnectionsForJob(
            loadConnections(),
            local,
          ).map((c) => ({ connection: c, secret: getSecret(c.id) }));
          // Build-room repo tools (opt-in per room on THIS device): the
          // agent job carries its origin channel; only code rooms with
          // owner-granted access expose the bound clone's tools.
          let builtinTools: ReturnType<typeof buildCrewRepoToolset> | undefined;
          let systemContext: string | undefined;
          const jobChannelId = job.channelId ?? channelIdRef.current ?? "";
          if (desktop && jobChannelId) {
            const crewIdNow = crewRef.current.id;
            const room = [
              ...crewRef.current.channels,
              ...customChannelsRef.current,
            ].find((c) => c.id === jobChannelId);
            const access = getBuildRoomAccess(
              buildRoomAccessRef.current,
              crewIdNow,
              jobChannelId,
            );
            if (room?.mode === "code" && access.read) {
              const project = room.project;
              // The owner's own jobs follow only notes the owner approved.
              const notesRoom = { crewId: crewIdNow, channelId: jobChannelId };
              const [notes, agentsNotes] = await Promise.all(
                KNOWLEDGE_FILES.map(async (path) =>
                  knowledgeForJob({
                    local,
                    current: (await readKnowledge(desktop, notesRoom, path))
                      .text,
                    approved: approvedKnowledge(notesRoom, path),
                  }),
                ),
              );
              if (notes.unapproved || agentsNotes.unapproved) {
                setMediaNotice(
                  "Your agent ran without the project notes: approve them in the Agents tab first.",
                );
              }
              systemContext = buildSharedKnowledgePrompt({
                primary: notes.text,
                agents: agentsNotes.text,
              });
              let skillLibraryOn = false;
              try {
                const library = await desktop.getSkillLibrary();
                if (library.enabled) {
                  skillLibraryOn = true;
                  const catalog = buildSkillCatalogPrompt(library.skills);
                  if (catalog) {
                    systemContext = systemContext
                      ? `${systemContext}\n\n${catalog}`
                      : catalog;
                  }
                }
              } catch {
                // Skill library is optional; ignore status errors.
              }
              const agentNameNow = agentDisplayName(conn);
              const agentHandleNow = agentHandleFor(conn);
              const agentModelNow = conn.model?.trim() || undefined;
              const chatPeers = agentChatPeers(conn, sharedAgentsRef.current, {
                local,
                selfName: sessionRef.current.displayName,
                crewId: crewIdNow,
                agentShare: agentShareRef.current,
                connections: loadConnections(),
              });
              const canWriteTools = allowsAgentWriteTools(access, local);
              builtinTools = buildCrewRepoToolset({
                allowWrite: canWriteTools,
                chatPeers,
                callbacks: {
                  status: async () => {
                    const r = await desktop.getProjectStatus(
                      crewIdNow,
                      jobChannelId,
                    );
                    if (!r.ok) return { ok: false, error: r.error };
                    if (!r.status) {
                      return {
                        ok: false,
                        error:
                          "No local repo is bound for this room on this device.",
                      };
                    }
                    return { ok: true, text: projectStatusSummary(r.status) };
                  },
                  listFiles: async (relPath) => {
                    const r = await desktop.listProjectFiles(
                      crewIdNow,
                      jobChannelId,
                      relPath,
                    );
                    if (!r.ok) return { ok: false, error: r.error };
                    return {
                      ok: true,
                      entries: r.entries,
                      truncated: r.truncated,
                    };
                  },
                  readFile: async (relPath) => {
                    const r = await desktop.readProjectFile(
                      crewIdNow,
                      jobChannelId,
                      relPath,
                    );
                    if (!r.ok) return { ok: false, error: r.error };
                    return {
                      ok: true,
                      text: r.text,
                      truncated: r.truncated,
                    };
                  },
                  log: async (limit?: number) => {
                    const r = await desktop.logProject(
                      crewIdNow,
                      jobChannelId,
                      limit,
                    );
                    return r.ok
                      ? { ok: true as const, entries: r.commits }
                      : { ok: false as const, error: r.error };
                  },
                  chat: async (message: string) => {
                    const from = sessionRef.current.displayName;
                    const uid = newChatUid();
                    const meta = {
                      name: agentNameNow,
                      ...(agentHandleNow ? { handle: agentHandleNow } : {}),
                      ...(agentModelNow ? { model: agentModelNow } : {}),
                    };
                    appendChat(
                      {
                        text: message,
                        from,
                        agent: meta,
                        self: false,
                        time: Date.now(),
                        uid,
                      },
                      jobChannelId,
                    );
                    if (channelIdRef.current === jobChannelId) {
                      try {
                        bridgeRef.current?.send({
                          sendData: {
                            crewChat: { text: message, from, uid, agent: meta },
                          },
                        });
                      } catch {
                        // Saved locally; live broadcast is best-effort.
                      }
                    }
                    return {
                      ok: true as const,
                      text: relayAgentChat(
                        {
                          job,
                          lineage,
                          message,
                          channelId: jobChannelId,
                          fromAgent: {
                            name: agentNameNow,
                            owner: from,
                            handle: agentHandleNow,
                          },
                        },
                        routeAgentChatRef.current,
                      ),
                    };
                  },
                  ...(skillLibraryOn
                    ? {
                        listSkills: async () => {
                          const status = await desktop.getSkillLibrary();
                          if (!status.enabled) {
                            return {
                              ok: false as const,
                              error:
                                "Skill library is off on this device — enable it in Settings → Skills.",
                            };
                          }
                          return {
                            ok: true as const,
                            skills: status.skills.map((s) => ({
                              name: s.name,
                              description: s.description,
                              category: s.category,
                              path: s.path,
                            })),
                          };
                        },
                        readSkill: async (name: string) => {
                          const r = await desktop.readSkill(name);
                          return r.ok
                            ? {
                                ok: true as const,
                                name: r.name,
                                category: r.category,
                                description: r.description,
                                text: r.text,
                                ...(r.truncated ? { truncated: true } : {}),
                              }
                            : { ok: false as const, error: r.error };
                        },
                      }
                    : {}),
                  ...(canWriteTools
                    ? {
                        writeFile: async (
                          relPath: string,
                          content: string,
                          base?: string,
                        ) => {
                          const startedFrom =
                            base ??
                            (local && isKnowledgeFile(relPath)
                              ? (await readKnowledge(desktop, notesRoom, relPath))
                                  .text
                              : null);
                          const r = await desktop.writeProjectFile(
                            crewIdNow,
                            jobChannelId,
                            relPath,
                            content,
                          );
                          if (r.ok) {
                            approveOwnKnowledgeWrite({
                              local,
                              room: notesRoom,
                              path: relPath,
                              base: startedFrom,
                              content,
                            });
                          }
                          return r.ok
                            ? { ok: true as const, path: r.path }
                            : { ok: false as const, error: r.error };
                        },
                        runBuild: async () => {
                          if (!project?.buildCommand) {
                            return {
                              ok: false as const,
                              error:
                                "No build command is configured for this room.",
                            };
                          }
                          const parsed = parseCommandLine(
                            project.buildCommand,
                          );
                          if (!parsed.ok) {
                            return { ok: false as const, error: parsed.error };
                          }
                          const r = await desktop.runProjectBuild(
                            crewIdNow,
                            jobChannelId,
                            parsed.argv,
                          );
                          if (!r.ok) {
                            return { ok: false as const, error: r.error };
                          }
                          return {
                            ok: true as const,
                            passed: r.passed,
                            exitCode: r.exitCode,
                            timedOut: r.timedOut,
                            output: r.output,
                          };
                        },
                        commit: async (message: string) => {
                          const r = await desktop.commitProject(
                            crewIdNow,
                            jobChannelId,
                            message,
                          );
                          return r.ok
                            ? {
                                ok: true as const,
                                clean: r.clean,
                                head: r.head,
                                subject: r.subject,
                                files: r.files,
                              }
                            : { ok: false as const, error: r.error };
                        },
                        push: async () => {
                          const r = await desktop.pushProjectBranch(
                            crewIdNow,
                            jobChannelId,
                          );
                          return r.ok
                            ? {
                                ok: true as const,
                                remote: r.remote,
                                branch: r.branch,
                                head: r.head,
                              }
                            : { ok: false as const, error: r.error };
                        },
                        pull: async () => {
                          const r = await desktop.pullProjectBranch(
                            crewIdNow,
                            jobChannelId,
                          );
                          return r.ok
                            ? { ok: true as const, outcome: r.outcome }
                            : { ok: false as const, error: r.error };
                        },
                        branch: async (branch: string) => {
                          const r = await desktop.branchProject(
                            crewIdNow,
                            jobChannelId,
                            branch,
                          );
                          return r.ok
                            ? {
                                ok: true as const,
                                branch: r.branch,
                                created: r.created,
                              }
                            : { ok: false as const, error: r.error };
                        },
                      }
                    : {}),
                },
              });
            }
            if (room?.mode === "code") {
              const pushedContext = buildPushedImagesPrompt(
                loadChatHistory(`${crewIdNow}:${jobChannelId}`),
                room.project?.repoUrl,
              );
              if (pushedContext) {
                systemContext = systemContext
                  ? `${systemContext}\n\n${pushedContext}`
                  : pushedContext;
              }
            }
          }
          if (localGpuBackend(conn) === "ollama") {
            // Share one GPU: evict locally loaded ComfyUI models first.
            await prepareLocalGpuFor(conn, allConns);
          }
          text = await runAgentJobForConnection(
            {
              connection: conn,
              secret: getSecret(conn.id),
              prompt: job.prompt,
              agentName: agentDisplayName(conn),
              crewName: crewRef.current.name,
              ...(systemContext ? { systemContext } : {}),
              provenance: lineage.provenance,
            },
            { mcpConnections, ...(builtinTools ? { builtinTools } : {}) },
          );
        } catch (err) {
          errorText =
            err instanceof AgentExecError
              ? err.message
              : "The agent failed to run on this device.";
        }
      }
      sendAgentStatus(errorText ? "error" : "done", sharedDetail);
      const result = buildCrewAgentResult({
        jobId: job.jobId,
        from: agentDisplayName(conn),
        owner: selfName,
        handle: agentHandleFor(conn),
        model: conn.model?.trim() || undefined,
        channelId: job.channelId,
        public: conn.publicSpeech === true,
        text: errorText ? undefined : text,
        error: errorText,
        hops: job.hops,
      });
      if (!result) return;
      agentResultDedupeRef.current.add(agentResultKey(result));
      try {
        bridgeRef.current?.send({
          sendData: { crewAgentResult: result },
        });
      } catch {
        // Broadcast is best-effort; local row still renders.
      }
      const placement = placeOwnAgentResult(
        result,
        agentJobLedgerRef.current.get(job.jobId),
        channelIdRef.current,
      );
      if (placement) appendAgentResult(result, placement);
      if (!errorText) {
        const next = nextJobAfterResult(job, text);
        if (next && takeFollowUp(lineage)) {
          // Chain steps keep the lineage of the job that started them.
          const nextConn = resolveJobConnection(next, lineage, selfName);
          if (nextConn && !admitJob(lineage)) return;
          agentJobLedgerRef.current.rememberOwn(next, lineage.provenance);
          if (nextConn) {
            agentJobLedgerRef.current.markRunHere(next.jobId, selfName);
            agentJobDedupeRef.current.add(next.jobId);
          }
          try {
            bridgeRef.current?.send({ sendData: { crewAgentJob: next } });
          } catch {
            // Chain follow-up is best-effort.
          }
          if (nextConn) {
            // Local/eligible shared chain: execute inline instead of relying
            // on VDO loopback delivery of our own job envelope back to this
            // client (rig-verified lossy). Dedupe first so loopback is ignored.
            jobStarted(lineage);
            await executeAgentJobSelf(next, lineage, selfName);
          }
        }
      }
    },
    [
      admitJob,
      appendAgentResult,
      appendChat,
      desktop,
      jobStarted,
      resolveJobConnection,
      sendAgentStatus,
      takeFollowUp,
    ],
  );

  // Re-announce our shared agent periodically while in a channel:
  // a one-shot join announcement is lost for anyone who joins later
  // (rig-verified), and enabling share mid-session must also announce.
  useEffect(() => {
    if (!ownSharedLabel || !channel) return;
    const settings = agentShareRef.current;
    const all = loadConnections();
    const ownConn =
      (settings.enabled
        ? all.find((c) => c.id === settings.connectionId)
        : undefined) ?? all.find((c) => agentMatchesLabel(c, ownSharedLabel));
    const detail = buildSharedAgentDetail({
      name: ownConn ? agentDisplayName(ownConn) : ownSharedLabel,
      handle: ownConn ? agentHandleFor(ownConn) : undefined,
      model: ownConn?.model,
      agentId: ownConn?.id,
    });
    sendAgentStatus("thinking", detail);
    const interval = window.setInterval(() => {
      sendAgentStatus("thinking", detail);
    }, 15_000);
    return () => window.clearInterval(interval);
  }, [ownSharedLabel, channel, sendAgentStatus]);

  // Ancestor of per-agent sharing: announce every connection with the
  // share flag set (multiple shared agents per device supported).
  const sharedConnectionsSig = sharedConnectionsForCrew(
    loadConnections(),
    crew.id,
  )
    .map((c) =>
      buildSharedAgentDetail({
        name: agentDisplayName(c),
        handle: agentHandleFor(c),
        model: c.model,
        agentId: c.id,
      }),
    )
    .sort()
    .join("\u0001");
  useEffect(() => {
    if (!channel) return;
    const details = sharedConnectionsForCrew(
      loadConnections(),
      crewRef.current.id,
    ).map((c) =>
      buildSharedAgentDetail({
        name: agentDisplayName(c),
        handle: agentHandleFor(c),
        model: c.model,
        agentId: c.id,
      }),
    );
    if (details.length === 0) return;
    const announce = () => {
      for (const detail of details) sendAgentStatus("thinking", detail);
    };
    announce();
    const interval = window.setInterval(announce, 15_000);
    return () => window.clearInterval(interval);
  }, [sharedConnectionsSig, channel, sendAgentStatus]);

  /** Tell a peer in chat why its job does not run here. */
  const refuseAgentJob = useCallback(
    (
      job: CrewAgentJob,
      conn: ConnectionEntry,
      selfName: string,
      reason: keyof typeof AGENT_REFUSAL_TEXT,
      connection: string | null,
    ) => {
      const { channelId } = job;
      if (!channelId || !allowVersionRefusal(connection ?? "")) return;
      const result = buildCrewAgentResult({
        jobId: job.jobId,
        from: agentDisplayName(conn),
        owner: selfName,
        handle: agentHandleFor(conn),
        channelId,
        text: AGENT_REFUSAL_TEXT[reason],
        hops: job.hops,
      });
      if (!result) return;
      agentResultDedupeRef.current.add(agentResultKey(result));
      try {
        bridgeRef.current?.send({ sendData: { crewAgentResult: result } });
      } catch {
        // Best-effort, like every result.
      }
      // Shown here too, but it is no agent answer: no chime and no speech.
      const { from: name, handle, owner, text, ts } = result;
      appendChat(
        {
          text,
          from: owner,
          agent: { name, ...(handle ? { handle } : {}) },
          self: false,
          time: ts,
        },
        channelId,
      );
    },
    [appendChat],
  );

  /**
   * Queue a job if it runs here; false when it was not accepted. For a peer's
   * job, `versionGate` is the version check of the `connection` it came on.
   */
  const receiveAgentJob = useCallback(
    (
      job: CrewAgentJob,
      lineage: AgentJobLineage,
      versionGate?: AgentVersionGate,
      connection: string | null = null,
    ): boolean => {
      const selfName = sessionRef.current.displayName;
      const accepted = acceptAgentJob(job, lineage, versionGate, {
        isNew: (jobId) => agentJobDedupeRef.current.add(jobId),
        resolve: () => resolveJobConnection(job, lineage, selfName),
        refuse: (conn, reason) =>
          refuseAgentJob(job, conn, selfName, reason, connection),
        admit: admitJob,
      });
      if (!accepted) return false;
      // Marked before it queues, so a result in our name is refused already.
      agentJobLedgerRef.current.markRunHere(job.jobId, selfName);
      agentQueueRef.current.add(isLocalLineage(lineage), () => {
        jobStarted(lineage);
        return executeAgentJob(job, lineage, selfName);
      });
      return true;
    },
    [admitJob, executeAgentJob, jobStarted, refuseAgentJob, resolveJobConnection],
  );

  const receiveAgentResult = useCallback(
    (result: CrewAgentResult, currentChannelId: string) => {
      const placement = placePeerAgentResult(result, {
        known: agentJobLedgerRef.current.get(result.jobId),
        ranHereAs: agentJobLedgerRef.current.ranHereAs(result.jobId),
        selfName: sessionRef.current.displayName,
        currentChannelId,
      });
      // Validate before deduping: a dropped result must not block the real one.
      if (!placement) return;
      if (!agentResultDedupeRef.current.add(agentResultKey(result))) return;
      appendAgentResult(result, placement);
    },
    [appendAgentResult],
  );

  // --- Hotload builds v1 ---------------------------------------------------
  // Publish = start THIS device's loopback session for the topic slug,
  // then announce identity (buildId) only. Viewers verify their own
  // replica's hash before anything opens: mismatch = "sync needed",
  // never the wrong content shown as current.

  const sendHotBuild = useCallback((build: CrewHotBuild) => {
    try {
      bridgeRef.current?.send({ sendData: { crewHotBuild: build } });
    } catch {
      // Transport not ready; re-announced on join / interval.
    }
  }, []);

  const announceOwnHot = useCallback(
    (slug: string, buildId: string) => {
      const env = buildCrewHotBuild({
        from: sessionRef.current.displayName,
        topic: slug,
        buildId,
        title: slug,
        action: "publish",
      });
      if (!env) return;
      sendHotBuild(env);
      lastHotAnnounceRef.current = Date.now();
    },
    [sendHotBuild],
  );

  const sendHotViewing = useCallback((builder: string, topic: string) => {
    const key = hotBuildKey(builder, topic);
    const now = Date.now();
    if (now - (hotViewingSentRef.current[key] ?? 0) < 5000) return;
    hotViewingSentRef.current[key] = now;
    const env = buildCrewHotViewing({
      from: sessionRef.current.displayName,
      builder,
      topic,
    });
    if (!env) return;
    try {
      bridgeRef.current?.send({ sendData: { crewHotViewing: env } });
    } catch {
      // Best-effort presence.
    }
  }, []);

  const roomOutputDirFor = useCallback(
    (channelId: string | null | undefined): string => {
      if (!channelId) return "";
      const room = [
        ...crewRef.current.channels,
        ...customChannelsRef.current,
      ].find((c) => c.id === channelId);
      return room?.project?.outputDir ?? "";
    },
    [],
  );

  const refreshHotLocal = useCallback(
    async (from: string, topic: string): Promise<string | null> => {
      if (!desktop) return null;
      const key = hotBuildKey(from, topic);
      let localId: string | null = null;
      try {
        const cid = channelIdRef.current;
        const h = await desktop.hashHotBuild(
          crewRef.current.id,
          topic,
          undefined,
          cid ?? "",
          roomOutputDirFor(cid),
        );
        if (h.ok) localId = h.buildId;
      } catch {
        localId = null;
      }
      setHotLocal((prev) => ({
        ...prev,
        [key]: { buildId: localId, hasLocal: localId !== null },
      }));
      return localId;
    },
    [desktop, roomOutputDirFor],
  );

  const publishOwnHot = useCallback(
    async (viaPick: boolean) => {
      if (!desktop || hotloadBusy) return;
      const slug = previewSettingsRef.current.topic;
      if (!LIVE_PREVIEW_TOPIC_RE.test(slug)) {
        setHotloadError("Set a valid topic slug below first, then hotload.");
        return;
      }
      setHotloadBusy(true);
      setHotloadError(null);
      try {
        const cid = channelIdRef.current;
        const result = viaPick
          ? await desktop.pickHotBuild(crew.id, slug)
          : await desktop.startHotBuild(
              crew.id,
              slug,
              undefined,
              cid ?? "",
              roomOutputDirFor(cid),
            );
        if (!result.ok || !result.session) {
          setHotloadError(
            result.ok ? "No build folder selected." : result.error,
          );
          return;
        }
        const s = result.session;
        setOwnHot({
          slug,
          url: s.url,
          port: s.port,
          buildId: s.buildId,
          name: s.name,
          fileCount: s.fileCount,
          totalBytes: s.totalBytes,
        });
        setHotSessions((prev) => ({
          ...prev,
          [slug]: {
            url: s.url,
            port: s.port,
            buildId: s.buildId,
            displayedBuildId: s.buildId,
            slug,
          },
        }));
        setHotDetectedBuildId(null);
        setActiveHotTab(ownHotTabId(slug));
        announceOwnHot(slug, s.buildId);
        const channelId = channelIdRef.current;
        if (channelId) {
          appendChat(
            {
              text: `${sessionRef.current.displayName} hotloaded a build — ${slug}`,
              from: sessionRef.current.displayName,
              self: true,
              time: Date.now(),
              hotBuild: {
                from: sessionRef.current.displayName,
                topic: slug,
                buildId: s.buildId,
                title: slug,
              },
            },
            channelId,
          );
        }
      } catch {
        setHotloadError("Couldn't start the hotload preview.");
      } finally {
        setHotloadBusy(false);
      }
    },
    [
      desktop,
      hotloadBusy,
      crew.id,
      announceOwnHot,
      appendChat,
      roomOutputDirFor,
    ],
  );

  const [buildingPublish, setBuildingPublish] = useState(false);
  const [buildPublishError, setBuildPublishError] = useState<string | null>(
    null,
  );
  const [buildPublishOutput, setBuildPublishOutput] = useState<string | null>(
    null,
  );
  const buildAndPublishOwnHot = useCallback(async () => {
    if (!desktop || buildingPublish) return;
    const channelId = channelIdRef.current;
    if (!channelId) return;
    const slug = previewSettingsRef.current.topic;
    if (!LIVE_PREVIEW_TOPIC_RE.test(slug)) {
      setBuildPublishError("Set a valid topic slug below first, then build.");
      return;
    }
    const room = [
      ...crewRef.current.channels,
      ...customChannelsRef.current,
    ].find((c) => c.id === channelId);
    const project = room?.project;
    if (!project?.outputDir) {
      setBuildPublishError("Set the room's project output dir first.");
      return;
    }
    setBuildingPublish(true);
    setBuildPublishError(null);
    setBuildPublishOutput(null);
    try {
      if (project.buildCommand) {
        const parsed = parseCommandLine(project.buildCommand);
        if (!parsed.ok) {
          setBuildPublishError(parsed.error);
          return;
        }
        const built = await desktop.runProjectBuild(
          crewRef.current.id,
          channelId,
          parsed.argv,
        );
        if (!built.ok) {
          setBuildPublishError(built.error);
          return;
        }
        setBuildPublishOutput(built.output || "");
        if (!built.passed) {
          const tail = built.output
            ? ` ${built.output.trim().split("\n").slice(-3).join(" | ").slice(0, 300)}`
            : "";
          setBuildPublishError(
            `Build failed${built.timedOut ? " (timed out)" : ""}${
              built.exitCode !== null ? ` (exit ${built.exitCode})` : ""
            }.${tail}`,
          );
          return;
        }
      }
      const result = await desktop.publishProjectBuild(
        crewRef.current.id,
        channelId,
        slug,
        project.outputDir,
      );
      if (!result.ok || !result.session) {
        setBuildPublishError(
          result.ok ? "No build output was published." : result.error,
        );
        return;
      }
      const s = result.session;
      setOwnHot({
        slug,
        url: s.url,
        port: s.port,
        buildId: s.buildId,
        name: s.name,
        fileCount: s.fileCount,
        totalBytes: s.totalBytes,
      });
      setHotSessions((prev) => ({
        ...prev,
        [slug]: {
          url: s.url,
          port: s.port,
          buildId: s.buildId,
          displayedBuildId: s.buildId,
          slug,
        },
      }));
      setHotDetectedBuildId(null);
      setActiveHotTab(ownHotTabId(slug));
      announceOwnHot(slug, s.buildId);
      appendChat(
        {
          text: `${sessionRef.current.displayName} built and hotloaded a build — ${slug}`,
          from: sessionRef.current.displayName,
          self: true,
          time: Date.now(),
          hotBuild: {
            from: sessionRef.current.displayName,
            topic: slug,
            buildId: s.buildId,
            title: slug,
          },
        },
        channelId,
      );
    } catch {
      setBuildPublishError("Build & publish failed.");
    } finally {
      setBuildingPublish(false);
    }
  }, [desktop, buildingPublish, announceOwnHot, appendChat]);

  const stopOwnHot = useCallback(async () => {
    const own = ownHotRef.current;
    if (!desktop || !own) return;
    const env = buildCrewHotBuild({
      from: sessionRef.current.displayName,
      topic: own.slug,
      buildId: own.buildId,
      title: own.slug,
      action: "unpublish",
    });
    if (env) sendHotBuild(env);
    try {
      await desktop.stopHotBuild(crewRef.current.id, own.slug);
    } catch {
      // Local cleanup below still runs.
    }
    setOwnHot(null);
    setHotSessions((prev) => {
      const next = { ...prev };
      delete next[own.slug];
      return next;
    });
    setActiveHotTab(DEV_HOT_TAB_ID);
  }, [desktop, sendHotBuild]);

  const openHotBuild = useCallback(
    async (hb: HotBuildCard): Promise<boolean> => {
      if (!desktop) return false;
      const key = hotBuildKey(hb.from, hb.topic);
      const tabId = foreignHotTabId(hb.from, hb.topic);
      setHotloadError(null);
      const localId = await refreshHotLocal(hb.from, hb.topic);
      if (!buildIdMatches(localId, hb.buildId)) {
        setHotPills((prev) => ({ ...prev, [tabId]: "sync needed" }));
        setMediaNotice(
          "Sync needed — your local copy doesn't match this build yet. Sync your clone (git sync), then Open again.",
        );
        setActiveHotTab(tabId);
        return false;
      }
      try {
        const existing = hotSessionsRef.current[hb.topic];
        if (existing && buildIdMatches(existing.buildId, hb.buildId)) {
          setHotSessions((prev) => ({
            ...prev,
            [hb.topic]: { ...existing, displayedBuildId: hb.buildId },
          }));
        } else {
          const cid = channelIdRef.current;
          const result = await desktop.startHotBuild(
            crewRef.current.id,
            hb.topic,
            undefined,
            cid ?? "",
            roomOutputDirFor(cid),
          );
          if (
            !result.ok ||
            !result.session ||
            !buildIdMatches(result.session.buildId, hb.buildId)
          ) {
            try {
              await desktop.stopHotBuild(crewRef.current.id, hb.topic);
            } catch {
              // Nothing was opened either way.
            }
            setHotPills((prev) => ({ ...prev, [tabId]: "sync needed" }));
            setMediaNotice(
              "Sync needed — your local copy doesn't match this build yet. Sync your clone (git sync), then Open again.",
            );
            setActiveHotTab(tabId);
            return false;
          }
          const s = result.session;
          setHotSessions((prev) => ({
            ...prev,
            [hb.topic]: {
              url: s.url,
              port: s.port,
              buildId: s.buildId,
              displayedBuildId: s.buildId,
              slug: hb.topic,
            },
          }));
        }
        // The Open click is the follow consent (design §2.3).
        setHotFollow(key, true);
        setHotPills((prev) => {
          const next = { ...prev };
          delete next[tabId];
          return next;
        });
        setActiveHotTab(tabId);
        sendHotViewing(hb.from, hb.topic);
        return true;
      } catch {
        setHotPills((prev) => ({ ...prev, [tabId]: "sync needed" }));
        setActiveHotTab(tabId);
        return false;
      }
    },
    [desktop, refreshHotLocal, roomOutputDirFor, setHotFollow, sendHotViewing],
  );

  const receiveHotBuild = useCallback(
    (build: CrewHotBuild) => {
      if (build.from === sessionRef.current.displayName) return;
      const key = hotBuildKey(build.from, build.topic);
      const tabId = foreignHotTabId(build.from, build.topic);
      const isNew = hotDedupeRef.current.add(
        `${key}:${build.buildId}:${build.action}`,
      );
      setHotBuilds((prev) => ({ ...prev, [key]: build }));
      const channelId = channelIdRef.current;
      if (build.action === "unpublish") {
        if (isNew && channelId) {
          appendChat(
            {
              text: `${build.from} stopped hotloading`,
              from: build.from,
              self: false,
              time: build.ts,
            },
            channelId,
          );
        }
        setHotPills((prev) => {
          const next = { ...prev };
          delete next[tabId];
          return next;
        });
        return;
      }
      if (isNew && channelId) {
        appendChat(
          {
            text: `${build.from} hotloaded a build — ${build.title || build.topic}`,
            from: build.from,
            self: false,
            time: build.ts,
            hotBuild: {
              from: build.from,
              topic: build.topic,
              buildId: build.buildId,
              title: build.title,
            },
          },
          channelId,
        );
      }
      // Verify the local replica; a follower lands on a new buildId
      // only when it verifies (paused-mismatch otherwise, pill shown).
      void (async () => {
        const localId = await refreshHotLocal(build.from, build.topic);
        const following = hotFollowRef.current.follow[key] === true;
        if (buildIdMatches(localId, build.buildId)) {
          const sess = hotSessionsRef.current[build.topic];
          if (sess) {
            if (following || activeHotTabRef.current === tabId) {
              setHotSessions((prev) =>
                prev[build.topic]
                  ? {
                      ...prev,
                      [build.topic]: {
                        ...prev[build.topic],
                        buildId: build.buildId,
                        displayedBuildId: build.buildId,
                      },
                    }
                  : prev,
              );
              setHotPills((prev) => {
                const next = { ...prev };
                delete next[tabId];
                return next;
              });
            } else {
              setHotPills((prev) => ({
                ...prev,
                [tabId]: "update available",
              }));
            }
          } else if (following && desktop) {
            try {
              const cid = channelIdRef.current;
              const result = await desktop.startHotBuild(
                crewRef.current.id,
                build.topic,
                undefined,
                cid ?? "",
                roomOutputDirFor(cid),
              );
              if (
                result.ok &&
                result.session &&
                buildIdMatches(result.session.buildId, build.buildId)
              ) {
                const s = result.session;
                setHotSessions((prev) => ({
                  ...prev,
                  [build.topic]: {
                    url: s.url,
                    port: s.port,
                    buildId: s.buildId,
                    displayedBuildId: s.buildId,
                    slug: build.topic,
                  },
                }));
                setHotPills((prev) => {
                  const next = { ...prev };
                  delete next[tabId];
                  return next;
                });
              }
            } catch {
              // Pill/state below still surfaces the mismatch honestly.
            }
          }
        } else {
          setHotPills((prev) => ({
            ...prev,
            [tabId]: following
              ? "update available — sync needed"
              : "sync needed",
          }));
        }
      })();
    },
    [appendChat, desktop, refreshHotLocal, roomOutputDirFor],
  );

  const receiveHotViewing = useCallback((viewing: CrewHotViewing) => {
    if (viewing.builder !== sessionRef.current.displayName) return;
    if (viewing.from === sessionRef.current.displayName) return;
    const key = hotBuildKey(viewing.builder, viewing.topic);
    setHotViewing((prev) => {
      const names = prev[key] ?? [];
      if (names.includes(viewing.from)) return prev;
      return { ...prev, [key]: [...names, viewing.from] };
    });
  }, []);

  const onHotPillClick = useCallback(
    async (tabId: string) => {
      const entry = Object.values(hotBuildsRef.current).find(
        (b) => foreignHotTabId(b.from, b.topic) === tabId,
      );
      if (!entry || entry.action !== "publish" || !desktop) return;
      const key = hotBuildKey(entry.from, entry.topic);
      const localId = await refreshHotLocal(entry.from, entry.topic);
      if (!buildIdMatches(localId, entry.buildId)) {
        setHotPills((prev) => ({ ...prev, [tabId]: "sync needed" }));
        setMediaNotice(
          "Sync needed — your local copy doesn't match this build yet. Sync your clone (git sync), then try the update again.",
        );
        return;
      }
      const sess = hotSessionsRef.current[entry.topic];
      if (sess) {
        setHotSessions((prev) =>
          prev[entry.topic]
            ? {
                ...prev,
                [entry.topic]: {
                  ...prev[entry.topic],
                  buildId: entry.buildId,
                  displayedBuildId: entry.buildId,
                },
              }
            : prev,
        );
      } else {
        try {
          const cid = channelIdRef.current;
          const result = await desktop.startHotBuild(
            crewRef.current.id,
            entry.topic,
            undefined,
            cid ?? "",
            roomOutputDirFor(cid),
          );
          if (
            result.ok &&
            result.session &&
            buildIdMatches(result.session.buildId, entry.buildId)
          ) {
            const s = result.session;
            setHotSessions((prev) => ({
              ...prev,
              [entry.topic]: {
                url: s.url,
                port: s.port,
                buildId: s.buildId,
                displayedBuildId: s.buildId,
                slug: entry.topic,
              },
            }));
          }
        } catch {
          // Pill stays below.
        }
      }
      // The update click is consent to follow this builder again.
      setHotFollow(key, true);
      setHotPills((prev) => {
        const next = { ...prev };
        delete next[tabId];
        return next;
      });
      setActiveHotTab(tabId);
      sendHotViewing(entry.from, entry.topic);
    },
    [desktop, refreshHotLocal, roomOutputDirFor, setHotFollow, sendHotViewing],
  );

  const toggleHotFollowTab = useCallback(
    (tabId: string) => {
      const entry = Object.values(hotBuildsRef.current).find(
        (b) => foreignHotTabId(b.from, b.topic) === tabId,
      );
      if (!entry) return;
      const key = hotBuildKey(entry.from, entry.topic);
      setHotFollow(key, hotFollowRef.current.follow[key] !== true);
    },
    [setHotFollow],
  );

  const reloadHotTab = useCallback((tabId: string) => {
    setHotReloadNonces((prev) => ({
      ...prev,
      [tabId]: (prev[tabId] ?? 0) + 1,
    }));
    // Manual reload shows the latest local snapshot of that slug.
    const slug =
      tabId.startsWith("own:")
        ? tabId.slice(4)
        : Object.values(hotBuildsRef.current).find(
            (b) => foreignHotTabId(b.from, b.topic) === tabId,
          )?.topic;
    if (slug) {
      const sess = hotSessionsRef.current[slug];
      if (sess) {
        setHotSessions((prev) =>
          prev[slug]
            ? {
                ...prev,
                [slug]: { ...prev[slug], displayedBuildId: prev[slug].buildId },
              }
            : prev,
        );
      }
    }
  }, []);

  // Settled local changes (main watcher → IPC). Own/following tabs
  // reload; anything else gets the "update available" pill and the
  // frame keeps showing the snapshot it had. While publishing, a local
  // change re-announces the new buildId (rate-limited ≥5s).
  useEffect(() => {
    if (!desktop) return;
    return desktop.onHotChanged((changed) => {
      if (changed.crewId !== crewRef.current.id) return;
      const slug = changed.slug;
      const own = ownHotRef.current;
      if (own && own.slug === slug) {
        setOwnHot((prev) =>
          prev ? { ...prev, buildId: changed.buildId } : prev,
        );
        setHotSessions((prev) =>
          prev[slug]
            ? {
                ...prev,
                [slug]: {
                  ...prev[slug],
                  buildId: changed.buildId,
                  displayedBuildId: changed.buildId,
                },
              }
            : prev,
        );
        if (Date.now() - lastHotAnnounceRef.current >= 5000) {
          announceOwnHot(slug, changed.buildId);
        }
        return;
      }
      setHotLocal((prev) => {
        const next = { ...prev };
        for (const key of Object.keys(next)) {
          if (key.endsWith(`:${slug}`)) {
            next[key] = { buildId: changed.buildId, hasLocal: true };
          }
        }
        return next;
      });
      const builders = Object.values(hotBuildsRef.current).filter(
        (b) => b.topic === slug && b.action === "publish",
      );
      let shouldDisplay = false;
      for (const b of builders) {
        const key = hotBuildKey(b.from, b.topic);
        const tabId = foreignHotTabId(b.from, b.topic);
        const following = hotFollowRef.current.follow[key] === true;
        if (following || activeHotTabRef.current === tabId) {
          shouldDisplay = true;
          if (buildIdMatches(changed.buildId, b.buildId)) {
            setHotPills((prev) => {
              const next = { ...prev };
              delete next[tabId];
              return next;
            });
          } else {
            setHotPills((prev) => ({
              ...prev,
              [tabId]: "local differs from announced build",
            }));
          }
        } else {
          setHotPills((prev) => ({
            ...prev,
            [tabId]: "update available",
          }));
        }
      }
      setHotSessions((prev) => {
        const cur = prev[slug];
        if (!cur) return prev;
        return {
          ...prev,
          [slug]: {
            ...cur,
            buildId: changed.buildId,
            displayedBuildId: shouldDisplay
              ? changed.buildId
              : cur.displayedBuildId,
          },
        };
      });
    });
  }, [desktop, announceOwnHot]);

  // Re-announce our published build periodically while in a channel
  // (join-instant-only announcements are lossy for later joiners).
  useEffect(() => {
    if (!ownHot) return;
    const interval = window.setInterval(() => {
      const cur = ownHotRef.current;
      if (cur) announceOwnHot(cur.slug, cur.buildId);
    }, 15_000);
    return () => window.clearInterval(interval);
  }, [ownHot !== null, announceOwnHot]); // eslint-disable-line react-hooks/exhaustive-deps

  // Detection assist (v1 agent flow): while the panel is open on a code
  // channel, a settled change in this device's designated/convention
  // dir for our topic raises the "new build detected" pill — nothing is
  // announced until the member clicks Hotload (explicit publish gate).
  useEffect(() => {
    if (!desktop || channel?.mode !== "code") return;
    const slug = previewSettings.topic;
    if (!LIVE_PREVIEW_TOPIC_RE.test(slug)) return;
    let cancelled = false;
    let lastSeen: string | null | undefined;
    const roomOutputDir = roomOutputDirFor(channel.id);
    const tick = async () => {
      try {
        const h = await desktop.hashHotBuild(
          crew.id,
          slug,
          undefined,
          channel.id,
          roomOutputDir,
        );
        if (cancelled || !h.ok) return;
        if (lastSeen === undefined) {
          lastSeen = h.buildId;
          return;
        }
        if (h.buildId !== lastSeen && !ownHotRef.current) {
          setHotDetectedBuildId(h.buildId);
        }
        if (ownHotRef.current && h.buildId === ownHotRef.current.buildId) {
          setHotDetectedBuildId(null);
        }
        lastSeen = h.buildId;
      } catch {
        // No local copy yet: nothing to detect.
      }
    };
    void tick();
    const id = window.setInterval(() => void tick(), 4000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [
    desktop,
    crew.id,
    channel?.id,
    channel?.mode,
    previewSettings.topic,
    roomOutputDirFor,
  ]);

  // Stop every hotload session + clear ephemeral hotload state (leave).
  const stopAllHotSessions = useCallback(() => {
    if (desktop) {
      const slugs = new Set([
        ...Object.keys(hotSessionsRef.current),
        ...(ownHotRef.current ? [ownHotRef.current.slug] : []),
      ]);
      for (const slug of slugs) {
        void desktop.stopHotBuild(crewRef.current.id, slug).catch(() => {});
      }
    }
    setOwnHot(null);
    setHotSessions({});
    setHotBuilds({});
    setHotLocal({});
    setHotPills({});
    setHotViewing({});
    setHotDetectedBuildId(null);
    setActiveHotTab(DEV_HOT_TAB_ID);
  }, [desktop]);

  const dispatchAgentJob = useCallback(
    (
      lineage: AgentJobLineage,
      agent: string,
      prompt: string,
      chainStep?: { agent: string; prompt: string; targetOwner?: string },
      echo = true,
      targetOwner?: string,
      context?: AgentDispatchContext,
    ) => {
      const channelId = context?.channelId ?? channelIdRef.current;
      const job = buildCrewAgentJob({
        jobId: newAgentJobId(),
        from: context?.from ?? sessionRef.current.displayName,
        origin: context?.origin,
        agent,
        targetOwner,
        channelId: channelId ?? undefined,
        prompt,
        hops: context?.hops ?? 0,
        chain: chainStep ? [chainStep] : undefined,
      });
      if (!job) return;
      if (echo && channelId) {
        appendChat(
          {
            text: `[${agent}] ${prompt}`,
            from: sessionRef.current.displayName,
            self: true,
            time: job.ts,
          },
          channelId,
        );
      }
      agentJobLedgerRef.current.rememberOwn(job, lineage.provenance);
      // Run here too when this device owns the shared agent: dedupe by
      // jobId makes a room-echoed copy harmless, and own agents work even
      // if VDO doesn't loop sendData back to self.
      startAgentJob(job, lineage, {
        broadcast: (started) => {
          try {
            bridgeRef.current?.send({ sendData: { crewAgentJob: started } });
          } catch {
            setMediaNotice("Couldn't reach the shared agent right now.");
          }
        },
        receive: receiveAgentJob,
      });
    },
    [appendChat, receiveAgentJob],
  );

  const { handleLocalModelChat, routeChat, routeAgentChat } = useAgentChat({
    appendChat,
    refreshConnections,
    dispatchAgentJob,
    takeFollowUp,
    setMediaNotice,
    channelIdRef,
    channelKey: channel ? `${crew.id}:${channel.id}` : null,
    sessionRef,
    sharedAgentsRef,
    lastAgentAnswerRef,
    crewRef,
    agentShareRef,
  });

  useEffect(() => {
    routeAgentChatRef.current = routeAgentChat;
  }, [routeAgentChat]);

  const sendAgentJob = useCallback(
    (
      agent: string,
      prompt: string,
      chainStep?: { agent: string; prompt: string; targetOwner?: string },
      targetOwner?: string,
    ) =>
      dispatchAgentJob(LOCAL_LINEAGE, agent, prompt, chainStep, true, targetOwner),
    [dispatchAgentJob],
  );

  const sendChat = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || !channel) return;
      const from = sessionRef.current.displayName;
      const uid = newChatUid();
      const sentAt = Date.now();
      appendChat(
        {
          text: trimmed,
          from,
          self: true,
          time: sentAt,
          uid,
        },
        channel.id,
      );
      lastSentChatRef.current = { text: trimmed, ts: sentAt };
      // Pending in-chat model picker + local model-admin commands are
      // handled locally (not broadcast).
      if (handleLocalModelChat(channel.id, trimmed)) return;
      // crewChat pipe carries the stable uid to CrewCrows peers; the legacy
      // {action:"sendChat", value} still delivers to VDO-native/standalone
      // guests (the receiver dedupes the native echo against the pipe copy).
      try {
        bridgeRef.current?.send({
          sendData: { crewChat: { text: trimmed, from, uid } },
        });
        bridgeRef.current?.send({ action: "sendChat", value: trimmed });
      } catch {
        // Transport not ready; local history still has the message.
      }
      routeChat(trimmed);
    },
    [appendChat, channel, handleLocalModelChat, routeChat],
  );

  // Opt-in test injection: routes through the same sendChat path as the
  // composer (persists history, broadcasts over VDO, runs @mentions/@crows).
  // Exposed only when Electron was launched with --test-hook / CREW_TEST_HOOK=1.
  useEffect(() => {
    type TestChatHook = {
      injectChat: (text: string) => {
        ok: boolean;
        channelId?: string | null;
        reason?: string;
      };
      activeChannelId: () => string | null;
    };
    const w = window as unknown as { __crewTest?: TestChatHook };
    if (!desktop?.testHook) return;
    w.__crewTest = {
      injectChat: (text: string) => {
        const trimmed = String(text ?? "").trim();
        if (!trimmed) return { ok: false, reason: "empty" };
        if (!channel) return { ok: false, reason: "no-channel" };
        sendChat(trimmed);
        return { ok: true, channelId: channel.id };
      },
      activeChannelId: () => channel?.id ?? null,
    };
    return () => {
      delete w.__crewTest;
    };
  }, [channel, desktop, sendChat]);

  const sendChatImage = useCallback(
    (
      dataUrl: string,
      name: string,
      aiImage?: ChatAiImageMeta,
      caption?: string,
    ) => {
      if (!channel) return;
      const meta = aiImage
        ? {
            ...(aiImage.prompt ? { prompt: aiImage.prompt } : {}),
            ...(aiImage.connection
              ? { connection: aiImage.connection }
              : {}),
            ...(aiImage.model ? { model: aiImage.model } : {}),
          }
        : undefined;
      const hasMeta = Boolean(meta && Object.keys(meta).length > 0);
      const channelId = channel.id;
      const crewId = crewRef.current.id;
      const from = sessionRef.current.displayName;
      const sentAt = Date.now();
      lastSentChatImagesRef.current = [
        ...lastSentChatImagesRef.current.filter((e) => sentAt - e.ts < 5000).slice(-4),
        { dataUrl, ts: sentAt },
      ];
      const stillInChannel = channelIdRef.current === channelId;
      if (stillInChannel) {
        bridgeRef.current?.send({
          sendData: {
            crewChatImage: {
              dataUrl,
              from,
              name,
              ...(caption ? { text: caption } : {}),
              ...(hasMeta ? { aiImage: meta } : {}),
            },
          },
        });
      } else {
        setMediaNotice(
          "Image finished after you switched channels — saved to that channel's history but not sent.",
        );
      }
      const entry: Omit<ChatEntry, "id"> = {
        text: caption ?? "",
        from,
        self: true,
        time: Date.now(),
        image: dataUrl,
        imageName: name,
        ...(hasMeta ? { aiImage: meta } : {}),
      };
      const messageId = appendChat(entry, channelId, crewId);
      // Persist locally in the background; swap the inline data URL for the
      // short crew-image:// reference once it is on disk.
      void persistChatImage(dataUrl).then((imageRef) => {
        if (imageRef !== dataUrl) {
          replaceChatImage(messageId, imageRef, channelId, crewId, entry);
        }
      });
    },
    [appendChat, replaceChatImage, channel],
  );
  const { generateChatImage, warmImageConnection } =
    useChatImageGen(sendChatImage);
  const { speakMessage, speakAuto, stopSpeaking, speakingMessageId, ttsError } =
    useChatTts();
  const { speakPublic, stopVoice, voiceError } = useAgentVoice(
    channel ? `${crew.id}:${channel.id}` : null,
  );
  // Only called for results executed on this device (appendAgentResult).
  const handleAgentSpeech = useCallback(
    (result: CrewAgentResult) => {
      const text = result.text?.trim();
      if (!text) return;
      // Voice gets a short summary (first 1-2 sentences); chat keeps the full reply.
      const spoken = summarizeForSpeech(text) || text;
      if (result.public) {
        const channelId = result.channelId ?? channelIdRef.current;
        if (!channelId) return;
        const currentCrew = crewRef.current;
        void speakPublic(
          {
            room: currentCrew.room,
            password: currentCrew.password,
            channelId,
            agentName: result.from,
          },
          spoken,
        );
      } else {
        void speakAuto(spoken);
      }
    },
    [speakAuto, speakPublic],
  );
  useEffect(() => {
    agentSpeechRef.current = handleAgentSpeech;
    return () => {
      agentSpeechRef.current = null;
    };
  }, [handleAgentSpeech]);

  const playWhisper: WhisperPlay = async (
    job,
    { firstTry, mayPublish, isOpen },
  ) => {
    const text = typeof job.text === "string" ? job.text.trim() : "";
    const image =
      typeof job.image === "string" && job.image.startsWith("data:image/")
        ? job.image
        : null;
    if (!text && !image) return "dropped";
    if (image && !mayPublish) {
      setMediaNotice(
        "An agent image that arrived outside this crew was not posted here.",
      );
      return "dropped";
    }
    const now = Date.now();
    if (firstTry && shouldPlayBurstChime(now, intakeChimeLastRef.current)) {
      intakeChimeLastRef.current = now;
      playSound("whisper");
    }
    if (!image) {
      const channelId = job.channelId ?? channelIdRef.current;
      // A public whisper from elsewhere is only played on this device.
      if (job.public && channelId && mayPublish) {
        const currentCrew = crewRef.current;
        const res = await speakPublic(
          {
            room: currentCrew.room,
            password: currentCrew.password,
            channelId,
            agentName: job.sender || "Agent",
          },
          text,
          true,
        );
        if (!res.ok && isOpen()) {
          return speechOutcome(await speakAuto(text, false, true));
        }
        return speechOutcome(res);
      }
      return speechOutcome(await speakAuto(text, false, true));
    }
    let dataUrl: string;
    try {
      dataUrl = await dataUrlToChatImage(image);
    } catch {
      setMediaNotice("Agent image couldn't be decoded.");
      return "dropped";
    }
    if (!isOpen()) return "unheard";
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const name = job.imageName || `agent-image-${stamp}.jpg`;
    const sender = job.sender || "Agent";
    const crewId = crewRef.current.id;
    const activeChannel = channelIdRef.current;
    const targetChannel =
      job.channelId ||
      activeChannel ||
      loadLastChannelId(crewId) ||
      crewRef.current.channels[0]?.id ||
      null;
    if (!targetChannel) {
      setMediaNotice("Agent image couldn't be posted — no channel found.");
      return "dropped";
    }
    if (targetChannel === activeChannel) {
      sendChatImage(dataUrl, name, { connection: sender }, text || undefined);
      return "played";
    }
    const entry: Omit<ChatEntry, "id"> = {
      text,
      from: sender,
      self: false,
      time: Date.now(),
      image: dataUrl,
      imageName: name,
      agent: { name: sender },
    };
    const messageId = appendChat(entry, targetChannel, crewId);
    void persistChatImage(dataUrl).then((imageRef) => {
      if (imageRef !== dataUrl) {
        replaceChatImage(messageId, imageRef, targetChannel, crewId, entry);
      }
    });
    setMediaNotice(
      "Agent image saved to that channel's history (it isn't the active channel).",
    );
    return "played";
  };
  const playWhisperRef = useRef(playWhisper);
  useEffect(() => {
    playWhisperRef.current = playWhisper;
  });

  // One inbox per shell. Closing it on unmount leaves unplayed whispers
  // unacknowledged, so the next shell gets them instead of both playing them.
  const whisperInboxRef = useRef<WhisperInbox | null>(null);
  useEffect(() => {
    const inbox = createWhisperInbox({
      ledger: whisperLedger,
      crewId: crewRef.current.id,
      play: (job, context) => playWhisperRef.current(job, context),
      onGiveUp: () =>
        setMediaNotice("A whisper couldn't be played and was dropped."),
    });
    whisperInboxRef.current = inbox;
    const receive = (job: WhisperIntakeJob, arrivedHere: boolean) =>
      inbox.receive(job, () => desktop?.ackWhisper(job.id), { arrivedHere });
    const off = desktop?.onWhisperJob?.((job) => receive(job, true));
    void desktop
      ?.getPendingWhispers?.()
      .then((jobs) => {
        if (!Array.isArray(jobs)) return;
        // The waiting list does not say which crew they arrived in; the
        // inbox accepts them only if no other crew was open before.
        jobs.forEach((job) => receive(job, false));
      })
      .catch(() => {});
    return () => {
      off?.();
      inbox.close();
      if (whisperInboxRef.current === inbox) whisperInboxRef.current = null;
    };
  }, [desktop]);

  useCloudWhisper({
    room: crew.room,
    onJob: (job, ack) => whisperInboxRef.current?.receive(job, ack),
  });
  // Consented screenshot sharing (desktop only): explicit composer
  // click → Chromium getDisplayMedia picker (the reliable path on
  // Linux; desktopCapturer enumeration proved flaky-to-hanging here,
  // rig-verified) → grab one frame → bounded JPEG → chat-image pipe.
  // Cancelling the picker is silent, not an error.
  const openScreenShare = useCallback(() => {
    if (!desktop) return;
    void (async () => {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: false,
        });
      } catch (err) {
        if (
          err instanceof DOMException &&
          (err.name === "AbortError" || err.name === "NotAllowedError")
        ) {
          return;
        }
        setMediaNotice("Screenshot failed — couldn't open the screen picker.");
        return;
      }
      try {
        const captured = await grabStreamFrame(stream);
        const dataUrl = await dataUrlToChatImage(captured);
        const stamp = new Date()
          .toISOString()
          .replace(/[:.]/g, "-")
          .slice(0, 19);
        sendChatImage(dataUrl, `screenshot-${stamp}.jpg`);
      } catch (err) {
        console.error("[screenshot] capture/encode failed", err);
        setMediaNotice("Screenshot failed — that source had no picture.");
      } finally {
        stream.getTracks().forEach((track) => track.stop());
      }
    })();
  }, [desktop, sendChatImage]);

  const selectedMicRef = useRef<MicSelection | null>(micSelection);
  const appliedMicRef = useRef<string | null>(null);
  const selectedCamRef = useRef<MicSelection | null>(camSelection);
  const appliedCamRef = useRef<string | null>(null);
  const lastTypingSentRef = useRef(0);
  // Latest device lists (as VDO.Ninja reported them) for resolving a chosen
  // deviceId to the list position its changeAudioDevice/changeVideoDevice
  // commands expect.
  const micDevicesRef = useRef<VdoDevice[]>(micDevices);
  const videoDevicesRef = useRef<VdoDevice[]>(videoDevices);
  useEffect(() => {
    micDevicesRef.current = micDevices;
  }, [micDevices]);
  useEffect(() => {
    videoDevicesRef.current = videoDevices;
  }, [videoDevices]);

  const selectMic = useCallback((deviceId: string | null, label: string | null) => {
    const sel: MicSelection | null = deviceId
      ? { deviceId, label: label ?? "" }
      : null;
    setMicSelection(sel);
    selectedMicRef.current = sel;
    appliedMicRef.current = null;
    persistMicSelection(sel);
    // Only while the mic publishes: switching must never turn it on. The
    // iframe URL also carries audiodevice= on (re)join, so the choice sticks
    // either way.
    if (deviceId && deviceId !== "default" && prefsRef.current.micEnabled) {
      const index = vdoDeviceIndex(micDevicesRef.current, deviceId, "audioinput");
      if (index !== null) {
        bridgeRef.current?.send({ changeAudioDevice: index });
        appliedMicRef.current = deviceId;
      }
    }
  }, []);

  const selectVideoAspect = useCallback((value: string | null) => {
    setVideoAspect(value);
    try {
      if (value) localStorage.setItem("crew.videoAspect.v1", value);
      else localStorage.removeItem("crew.videoAspect.v1");
    } catch {
      // Persistence is best-effort.
    }
  }, []);

  const toggleFaceCrop = useCallback((enabled: boolean) => {
    setFaceCrop(enabled);
    try {
      localStorage.setItem("crew.faceCrop.v1", enabled ? "1" : "0");
    } catch {
      // Persistence is best-effort.
    }
  }, []);

  const selectCam = useCallback((deviceId: string | null, label: string | null) => {
    // Virtual cameras are screen-share only; never select one as main cam.
    if (deviceId && isVirtualCamera(label)) return;
    const sel: MicSelection | null = deviceId
      ? { deviceId, label: label ?? "" }
      : null;
    setCamSelection(sel);
    selectedCamRef.current = sel;
    appliedCamRef.current = null;
    persistCamSelection(sel);
    // Only while the camera is on: switching must never turn it on.
    if (deviceId && deviceId !== "default" && prefsRef.current.camEnabled) {
      const index = vdoDeviceIndex(videoDevicesRef.current, deviceId, "videoinput");
      if (index !== null) {
        bridgeRef.current?.send({ changeVideoDevice: index });
        appliedCamRef.current = deviceId;
      }
    }
  }, []);

  const onTypingActivity = useCallback(() => {
    const now = Date.now();
    if (now - lastTypingSentRef.current < 2500) return;
    lastTypingSentRef.current = now;
    bridgeRef.current?.send({
      sendData: { crewTyping: { from: sessionRef.current.displayName } },
    });
  }, []);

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

  const toggleAudioFilter = useCallback(
    (key: keyof AudioFilters, enabled: boolean) => {
      setAudioFilters((prev) => {
        const next = { ...prev, [key]: enabled };
        try {
          localStorage.setItem(AUDIO_FILTERS_KEY, JSON.stringify(next));
        } catch {
          // Persistence is best-effort.
        }
        return next;
      });
    },
    [],
  );

  const teardownBridge = useCallback(() => {
    bridgeRef.current?.destroy();
    bridgeRef.current = null;
  }, []);

  const leaveChannel = useCallback(() => {
    bridgeRef.current?.hangup();
    teardownBridge();
    if (desktop && stagePopped) {
      void desktop.closeStage();
    }
    setStagePopped(false);
    setChannel(null);
    setConnected(false);
    setPeers([]);
    setTileSlots([]);
    setCameraStreamId(null);
    setLevels({});
    peerStreamIdsRef.current = new Set();
    selfLevelStreamIdRef.current = null;
        setSelfLevelId(null);
    // Drop the left channel's chat/typing from view: the idle screen has
    // no channel, so showing its history (or a stale "typing…") is wrong.
    setChatMessages([]);
    setTypingUsers({});
    setCrewLivePresence([]);
    setAgentStatusByFrom({});
    stopAllHotSessions();
    resetScreenShare();
    stopSpeaking();
    stopVoice();
    setWatchSharedScreen(false);
    setMediaNotice(null);
    setHotloadError(null);
    setProjectBranches(null);
    lastSentChatRef.current = null;
    lastTypingSentRef.current = 0;
    chatSyncPendingRef.current.clear();
    knownChatPeersRef.current = new Set();
    recentPipeChatRef.current.clear();
    recentNativeChatRef.current.clear();
    setMicMuted(true);
    prefsRef.current.micMuted = true;
    setMicEnabled(false);
    setCamEnabled(false);
    prefsRef.current.camEnabled = false;
  }, [desktop, stagePopped, teardownBridge, stopAllHotSessions, resetScreenShare, stopSpeaking, stopVoice]);

  // AppShell unmounts when the active crew changes (create/join/leave/switch
  // or a crew:// deep link). Run the full leave cleanup so the call, stage
  // pop-out, screen window, and main-process hotload sessions never leak.
  const leaveChannelRef = useRef<() => void>(() => {});
  useEffect(() => {
    leaveChannelRef.current = leaveChannel;
  }, [leaveChannel]);
  useEffect(
    () => () => {
      leaveChannelRef.current();
    },
    [],
  );

  // Armed at join while the camera count may still be missing; the effect
  // below disarms it after its first look at landed counts.
  const capNoticeArmedForRef = useRef<string | null>(null);

  // Other publishers with visible video in a channel (director
  // videoVisible counts), excluding self when our cam is on. Null
  // until the director first reports (the cap then falls back to the
  // presence-stream approximation in decideMediaPublish).
  const otherVideoCountFor = (channelId: string): number | null => {
    // Camera counts exclude screen-share streams (screen never consumes
    // a camera slot); self main camera is subtracted when cam is on.
    const counts = roomCameraCountsRef.current;
    if (counts == null) return null;
    const total = counts[channelId] ?? 0;
    return Math.max(0, total - (prefsRef.current.camEnabled ? 1 : 0));
  };


  const joinChannel = useCallback(
    (next: Channel) => {
      // Already here: the bridge effect would not re-run for the same
      // channel, so tearing the bridge down would cut chat and peers.
      if (channelIdRef.current === next.id) return;
      teardownBridge();
      if (desktop && stagePopped) {
        void desktop.closeStage();
        setStagePopped(false);
      }
      setConnected(false);
      joinWatchdogFiredForRef.current = null;
      setPeers([]);
      setTileSlots([]);
      setCameraStreamId(null);
      setLevels({});
      peerStreamIdsRef.current = new Set();
      selfLevelStreamIdRef.current = null;
        setSelfLevelId(null);
      setTypingUsers({});
      setCrewLivePresence([]);
    setAgentStatusByFrom({});
    stopSpeaking();
    stopVoice();
    // Hotload announcements are per-join ephemeral state; this device's
    // own published session survives a same-crew channel switch.
    setHotBuilds({});
    setHotLocal({});
    setHotPills({});
    setHotViewing({});
    setActiveHotTab(
      ownHotRef.current
        ? ownHotTabId(ownHotRef.current.slug)
        : DEV_HOT_TAB_ID,
    );
    resetScreenShare();
    setWatchSharedScreen(false);
      const history = loadChatHistory(`${crew.id}:${next.id}`);
      chatIdRef.current = lastChatEntryId(chatIdRef.current, history);
      setChatMessages(history);
      lastSentChatRef.current = null;
      lastTypingSentRef.current = 0;
      chatSyncPendingRef.current.clear();
      knownChatPeersRef.current = new Set();
      recentPipeChatRef.current.clear();
      recentNativeChatRef.current.clear();
      // Opening a channel marks it read (stored per crew/channel locally).
      markChannelRead(crew.id, next.id, Date.now());
      // Every join starts media-off (chat first); enable via toggles.
      setMicEnabled(false);
      setCamEnabled(false);
      setMicMuted(true);
      prefsRef.current.micMuted = true;
      prefsRef.current.camEnabled = false;
      setChannel(next);
      saveLastChannelId(crew.id, next.id);
      // Per-channel media caps: if this channel is already at its camera
      // cap, say so now. The join itself never turns the mic or camera on.
      const joinNotice = joinNoticeFor(
        decideMediaPublish({
          mode: next.mode,
          presenceCount: roomCountsRef.current?.[next.id] ?? null,
          otherVideoCount: otherVideoCountFor(next.id),
          selfPublishing: false,
          selfIncluded: false,
        }).reason,
      );
      if (joinNotice) setMediaNotice(joinNotice);
      capNoticeArmedForRef.current = joinNotice ? null : next.id;
    },
    [crew.id, desktop, stagePopped, teardownBridge, resetScreenShare, stopSpeaking, stopVoice, markChannelRead],
  );

  // Explicit Leave (ControlBar) forgets the auto-rejoin memory for this
  // crew. Internal leaves (crew switch, rotate, sign-out) go through
  // leaveChannel directly and keep the memory, so returning to a crew
  // restores its last channel.
  const handleExplicitLeave = useCallback(() => {
    clearLastChannelId(crew.id);
    leaveChannel();
  }, [crew.id, leaveChannel]);

  // Auto-join the remembered channel on mount (once per crew mount;
  // AppShell is keyed by crew in App.tsx). Joining stays chat-first /
  // media-off via joinChannel: mic and camera are never auto-published.
  // Scheduled a tick out and guarded by a pending flag that the cleanup
  // resets, so StrictMode's dev remount (cleanup before the timer fires)
  // re-schedules instead of losing the join; the done flag then stops
  // re-runs when pop-out/re-dock changes joinChannel's identity.
  useEffect(() => {
    if (autoJoinedRef.current || autoJoinScheduledRef.current) return;
    const rememberedId = loadLastChannelId(crew.id);
    if (!rememberedId) return;
    const remembered = [...crew.channels, ...customChannels].find(
      (c) => c.id === rememberedId,
    );
    if (!remembered) return;
    autoJoinScheduledRef.current = true;
    const timer = setTimeout(() => {
      autoJoinScheduledRef.current = false;
      autoJoinedRef.current = true;
      joinChannel(remembered);
    }, 0);
    return () => {
      clearTimeout(timer);
      autoJoinScheduledRef.current = false;
    };
  }, [crew.id, crew.channels, customChannels, joinChannel]);

  const persistCustomChannels = useCallback(
    (next: Channel[]) => {
      // Like updateRoomProject: a catalog may arrive before the next render.
      const nextCrew: Crew = { ...crewRef.current, customChannels: next };
      customChannelsRef.current = next;
      crewRef.current = nextCrew;
      setCustomChannels(next);
      onUpdateCrew(nextCrew);
    },
    [onUpdateCrew],
  );

  const createRoom = useCallback(
    (name: string, mode: ChannelMode, preset?: ChannelPreset) => {
      const trimmed = name.trim().slice(0, 40);
      if (!trimmed) return;
      const custom = customChannelsRef.current;
      const all = [
        ...crewRef.current.channels,
        ...custom.filter(
          (c) => !crewRef.current.channels.some((cfg) => cfg.id === c.id),
        ),
      ];
      const channel: Channel = {
        id: uniqueRoomId(trimmed, all.map((c) => c.id)),
        name: trimmed,
        mode,
        ...(preset ? { preset } : {}),
      };
      // Send the catalog while still connected to the current channel's
      // peers (joining the new empty room would isolate the announcement).
      sendRoomCatalog([...all, channel]);
      persistCustomChannels([...custom, channel]);
      joinChannel(channel);
    },
    [joinChannel, persistCustomChannels, sendRoomCatalog],
  );

  const deleteRoom = useCallback(
    (id: string) => {
      if (channel?.id === id) {
        // The remembered channel is going away: forget it explicitly.
        clearLastChannelId(crew.id);
        leaveChannel();
      }
      // The room is gone: its persisted history must not linger forever.
      clearChatHistory(`${crew.id}:${id}`);
      persistCustomChannels(
        customChannelsRef.current.filter((c) => c.id !== id),
      );
      pruneChatImages();
    },
    [
      channel,
      crew.id,
      leaveChannel,
      persistCustomChannels,
      pruneChatImages,
    ],
  );

  const toggleStage = useCallback(() => {
    if (!desktop || !channel) return;
    if (stagePopped) {
      // Closing the stage window re-docks inline via onStageClosed below.
      void desktop.closeStage();
      return;
    }
    // Hang up the inline connection so the pop-out is the only guest.
    bridgeRef.current?.hangup();
    const url = buildVdoUrl({
      displayName: session.displayName,
      channel,
      room: crew.room,
      password: crew.password,
      accent,
      light: resolvedTheme === "light",
      layout: layoutPreset,
      cameraStack,
      audioDevice: micSelection?.deviceId ?? undefined,
      videoDevice: mainCamDeviceId,
      micEnabled,
      startMuted: true,
      camEnabled,
      audioFilters,
      aspectRatio: videoAspect ?? undefined,
      faceCrop,
      quality: videoQuality,
      receiverScale: 100,
    });
    void desktop.openStage({ url, title: channel.name }).then((opened) => {
      if (opened) {
        setConnected(false);
        setPeers([]);
        setLevels({});
        peerStreamIdsRef.current = new Set();
        selfLevelStreamIdRef.current = null;
        setSelfLevelId(null);
        setStagePopped(true);
      } else {
        // The inline guest was already hung up above; without a pop-out
        // the user would be stranded on a dead page. Force a fresh inline
        // iframe (frameKey bump) so the guest rejoins inline.
        setInlineReloadNonce((n) => n + 1);
      }
    });
  }, [accent, audioFilters, camEnabled, cameraStack, channel, crew.password, crew.room, desktop, faceCrop, layoutPreset, micEnabled, micSelection, resolvedTheme, session.displayName, mainCamDeviceId, stagePopped, videoAspect, videoQuality]);

  // Rebuild the popped-out stage with a fresh URL (mic first-enable /
  // camera toggle change publish params the popped page can't apply live).
  const rearmMicStateRef = useRef<(() => void) | null>(null);
  const micGuardRef = useRef<MicGuardWatch | null>(null);
  const repopStage = useCallback(
    async (overrides: {
      micEnabled?: boolean;
      camEnabled?: boolean;
      videoDevice?: string | null;
    }) => {
      if (!desktop || !channel || !stagePopped) return;
      bridgeRef.current?.hangup();
      const url = buildVdoUrl({
        displayName: session.displayName,
        channel,
        room: crew.room,
        password: crew.password,
        accent,
        light: resolvedTheme === "light",
        layout: layoutPreset,
        cameraStack,
        audioDevice: micSelection?.deviceId ?? undefined,
        videoDevice:
          overrides.videoDevice === undefined
            ? mainCamDeviceId
            : (overrides.videoDevice ?? undefined),
        micEnabled: overrides.micEnabled ?? micEnabled,
        startMuted: true,
        camEnabled: overrides.camEnabled ?? camEnabled,
        audioFilters,
        aspectRatio: videoAspect ?? undefined,
        faceCrop,
          quality: videoQuality,
        receiverScale: 100,
      });
      await desktop.closeStage();
      // There is no load event for the popped guest: start guarding it now.
      rearmMicStateRef.current?.();
      const opened = await desktop.openStage({ url, title: channel.name });
      if (opened) {
        micGuardRef.current?.pageLoaded();
        setConnected(false);
        setPeers([]);
        setLevels({});
        peerStreamIdsRef.current = new Set();
        selfLevelStreamIdRef.current = null;
        setSelfLevelId(null);
        setStagePopped(true);
      }
    },
    [accent,
      layoutPreset,
      resolvedTheme,
      audioFilters,
      camEnabled,
      cameraStack,
      channel,
      crew.password,
      crew.room,
      desktop,
      faceCrop,
      micEnabled,
      micSelection,
      mainCamDeviceId,
      session.displayName,
      stagePopped,
      videoAspect,
      videoQuality],
  );

  // Desktop-only wiring: initial pin state, stage-close re-dock.
  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    void desktop.isPinned().then((value) => {
      if (!cancelled) setPinned(value);
    });
    const offPinned = desktop.onPinnedChanged(setPinned);
    const offStage = desktop.onStageClosed(() => {
      setStagePopped(false);
    });
    return () => {
      cancelled = true;
      offPinned();
      offStage();
    };
  }, [desktop]);

  const togglePin = useCallback(() => {
    if (!desktop) return;
    void desktop.setPinned(!pinned).then(setPinned);
  }, [desktop, pinned]);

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
      peers: visibleHumanPeers,
      selfName: session.displayName,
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
  }, [appendChat, visibleHumanPeers, channel, notify, presenceGroups, session.displayName]);

  // Notify when occupancy grows in a room we're not sitting in.
  const prevCountsRef = useRef<Record<string, number> | null>(null);
  useEffect(() => {
    if (!roomCounts) return;
    const prev = prevCountsRef.current;
    prevCountsRef.current = roomCounts;
    if (!prev || document.hasFocus()) return;
    for (const [id, count] of Object.entries(roomCounts)) {
      if (id === channel?.id) continue;
      if (count > (prev[id] ?? 0)) {
        const name =
          channels.find((c) => c.id === id)?.name ?? id;
        notify(`${name} — ${count} ${count === 1 ? "person" : "people"}`, "Someone joined");
        break;
      }
    }
  }, [roomCounts, channel, channels, customChannels, notify]);

  // Camera-cap notice (deferred path): joinChannel's synchronous decision
  // can miss when the director's count hasn't arrived yet (fail-open).
  // Armed only at join: evaluates exactly once, when the first post-join
  // counts land, then disarms. It only informs; it never touches the mic.
  useEffect(() => {
    if (!channel || capNoticeArmedForRef.current !== channel.id) return;
    if (roomVideoCounts == null) return; // counts not landed yet: stay armed
    capNoticeArmedForRef.current = null;
    if (camEnabled || micEnabled) return;
    const decision = decideMediaPublish({
      mode: channel.mode,
      presenceCount: roomCounts?.[channel.id] ?? null,
      otherVideoCount: otherVideoCountFor(channel.id),
      selfPublishing: false,
    });
    const notice = decision.allowCam ? null : joinNoticeFor(decision.reason);
    if (notice) setMediaNotice(notice);
  }, [roomCounts, roomVideoCounts, channel, camEnabled, micEnabled]);

  // Prune expired typing indicators.
  useEffect(() => {
    const iv = window.setInterval(() => {
      setTypingUsers((prev) => {
        const now = Date.now();
        const entries = Object.entries(prev).filter(([, exp]) => exp > now);
        return entries.length === Object.keys(prev).length
          ? prev
          : Object.fromEntries(entries);
      });
    }, 1000);
    return () => window.clearInterval(iv);
  }, []);

  const stopUnprotectedMicRef = useRef<() => void>(() => {});
  // Attach bridge whenever the channel or stage location changes.
  useEffect(() => {
    if (!channel) return;

    appliedMicRef.current = null;
    appliedCamRef.current = null;
    // Every guest starts muted (startMuted): apply the user's mute state on
    // join, or at the first other sign of a joined guest if that was missed.
    let micStateApplied = false;
    // A guest reloaded in place starts muted again without this effect
    // running again. The load event also covers signals of the old page that
    // arrive after the new URL was set.
    const rearmMicState = () => {
      micStateApplied = false;
      micGuardRef.current?.pageChanging();
    };
    const onGuestLoad = () => {
      micStateApplied = false;
      micGuardRef.current?.pageLoaded();
    };
    rearmMicStateRef.current = rearmMicState;
    const applyMicState = () => {
      micStateApplied = true;
      micGuardRef.current?.pageJoined();
      bridgeRef.current?.setMicMuted(prefsRef.current.micMuted);
    };
    const handlers = {
      onCameraStream: cameraStack ? setCameraStreamId : undefined,
      onMicGuardReady: (load: unknown) => micGuardRef.current?.confirm(load),
      onPeers: (next: VdoPeer[]) => {
        versionTracker.setPeers(next);
        if (next.length > 0) {
          setConnected(true);
          if (!micStateApplied) applyMicState();
        }
        // Hide our own presence-director observer from the member list.
        const visible = next.filter((p) => p.label !== "CrewPresence");
        // Loudness matching uses the FULL room peer list (all groups):
        // VDO loudness is room-wide, so cross-group bots' keys must be
        // excluded from the self computation even though they are not
        // visible in this channel's member list.
        const nextIds = new Set<string>();
        const nextLabels = new Set<string>();
        for (const p of next) {
          if (p.streamID) nextIds.add(p.streamID);
          if (p.label) nextLabels.add(p.label);
        }
        peerStreamIdsRef.current = nextIds;
        peerLabelsRef.current = nextLabels;
        // Learn our own streamID deterministically: our peer entry is
        // the one labeled with our display name.
        const selfPeer = next.find(
          (p) => p.label === sessionRef.current.displayName && p.streamID,
        );
        if (selfPeer?.streamID) {
          selfLevelStreamIdRef.current = selfPeer.streamID;
          setSelfLevelId(selfPeer.streamID);
        }
        // Prune loudness for departed peers (and stale unmatched keys from
        // before an iframe reload rotated the self streamID): merging on
        // loudness alone would keep dead streamIDs forever, and a second
        // stale unmatched key breaks the unambiguous self-level below.
        // The current self key (single unmatched loudness key) is kept.
        const selfId = selfLevelStreamIdRef.current;
        setLevels((prev) => {
          let changed = false;
          const pruned: Record<string, number> = {};
          for (const [id, level] of Object.entries(prev)) {
            if (nextIds.has(id) || nextLabels.has(id) || id === selfId) {
              pruned[id] = level;
            } else {
              changed = true;
            }
          }
          return changed ? pruned : prev;
        });
        setPeers(visible);
      },
      onLevels: (next: Record<string, number>) => {
        // Loudness only flows after room join — also a join signal if
        // joined-room-complete was missed (fast cache load race).
        setConnected(true);
        if (!micStateApplied) applyMicState();
        // Remember the self streamID when unambiguous (exactly one key
        // matching no visible peer), so onPeers pruning can keep it while
        // dropping pre-reload stale keys once the ID rotates.
        const unmatched = Object.keys(next).filter(
          (id) =>
            !peerStreamIdsRef.current.has(id) &&
            !peerLabelsRef.current.has(id),
        );
        if (unmatched.length === 1) {
          selfLevelStreamIdRef.current = unmatched[0] ?? null;
          setSelfLevelId(unmatched[0] ?? null);
        }
        setLevels((prev) => mergeLevels(prev, next));
      },
      onChat: (msg: VdoChatMessage) => {
        const selfName = sessionRef.current.displayName;
        const now = Date.now();
        const last = lastSentChatRef.current;
        // Swallow a possible self-echo of just-sent text (pipe + native).
        if (
          msg.from === selfName &&
          last &&
          msg.text === last.text &&
          now - last.ts < 3000
        ) {
          return;
        }
        // VDO loopback can echo our own image envelope; drop the duplicate.
        if (msg.image && msg.from === selfName) {
          const recent = lastSentChatImagesRef.current;
          const idx = recent.findIndex(
            (e) => now - e.ts < 5000 && e.dataUrl === msg.image,
          );
          if (idx >= 0) {
            recent.splice(idx, 1);
            return;
          }
        }
        const crewId = crewRef.current.id;
        const chatChannelId = channel.id;
        const from = msg.from || "Peer";
        const isText = Boolean(msg.text) && !msg.image;
        const dedupeKey = isText ? `${from}\u0000${msg.text}` : "";
        if (dedupeKey) {
          const pipeMap = recentPipeChatRef.current;
          const nativeMap = recentNativeChatRef.current;
          for (const [key, info] of pipeMap) {
            if (now - info.ts > CHAT_DIRECT_PIPE_DEDUPE_MS) pipeMap.delete(key);
          }
          for (const [key, list] of nativeMap) {
            const fresh = list.filter(
              (item) => now - item.ts <= CHAT_DIRECT_PIPE_DEDUPE_MS,
            );
            if (fresh.length > 0) nativeMap.set(key, fresh);
            else nativeMap.delete(key);
          }
          if (msg.uid) {
            // Pipe copy carries the sender's stable uid. If VDO's native
            // echo landed first, upgrade that row instead of adding a dup.
            const natives = nativeMap.get(dedupeKey);
            const matched = natives?.shift();
            if (natives && natives.length === 0) nativeMap.delete(dedupeKey);
            if (matched) {
              upgradeChatUid(matched.id, msg.uid, chatChannelId, crewId);
              return;
            }
            const pipe = pipeMap.get(dedupeKey);
            pipeMap.set(dedupeKey, {
              count: (pipe?.count ?? 0) + 1,
              ts: now,
            });
            if (pipeMap.size > 200) {
              const oldest = pipeMap.keys().next().value;
              if (oldest !== undefined) pipeMap.delete(oldest);
            }
          } else {
            // Native copy without uid: a matching pipe copy already landed.
            const pipe = pipeMap.get(dedupeKey);
            if (pipe && pipe.count > 0) {
              if (pipe.count <= 1) pipeMap.delete(dedupeKey);
              else pipeMap.set(dedupeKey, { ...pipe, count: pipe.count - 1 });
              return;
            }
          }
        }
        const entry: Omit<ChatEntry, "id"> = {
          text: msg.text,
          from,
          self: from === selfName,
          time: msg.time,
          ...(msg.uid ? { uid: msg.uid } : {}),
          ...(msg.agent
            ? {
                agent: {
                  name: msg.agent.name,
                  ...(msg.agent.handle ? { handle: msg.agent.handle } : {}),
                  ...(msg.agent.model ? { model: msg.agent.model } : {}),
                },
              }
            : {}),
          ...(msg.image !== undefined ? { image: msg.image } : {}),
          ...(msg.imageName !== undefined
            ? { imageName: msg.imageName }
            : {}),
          ...(msg.aiImage ? { aiImage: msg.aiImage } : {}),
        };
        const messageId = appendChat(entry, chatChannelId, crewId);
        if (dedupeKey && !msg.uid) {
          const list = recentNativeChatRef.current.get(dedupeKey) ?? [];
          list.push({ id: messageId, ts: now });
          recentNativeChatRef.current.set(dedupeKey, list);
          if (recentNativeChatRef.current.size > 200) {
            const oldest = recentNativeChatRef.current.keys().next().value;
            if (oldest !== undefined) {
              recentNativeChatRef.current.delete(oldest);
            }
          }
        }
        if (msg.image) {
          void persistChatImage(msg.image).then((imageRef) => {
            if (imageRef !== msg.image) {
              replaceChatImage(
                messageId,
                imageRef,
                chatChannelId,
                crewId,
                entry,
              );
            }
          });
        }
        if (
          msg.from &&
          msg.from !== selfName &&
          msg.text &&
          msg.text.toLowerCase().includes(selfName.toLowerCase()) &&
          !document.hasFocus()
        ) {
          notify(`${msg.from} mentioned you`, msg.text.slice(0, 120));
        }
      },
      onDevices: (all: VdoDevice[]) => {
        const applySelection = (
          sel: MicSelection | null,
          devices: VdoDevice[],
          applied: { current: string | null },
          command: "changeAudioDevice" | "changeVideoDevice",
          kind: "audioinput" | "videoinput",
          deviceIsOn: boolean,
          adopt: (s: MicSelection) => void,
          clear: () => void,
        ) => {
          if (!sel || sel.deviceId === "default") return;
          const exact = devices.find((d) => d.deviceId === sel.deviceId);
          const byLabel = sel.label
            ? devices.find((d) => d.label === sel.label)
            : undefined;
          const effective = exact ?? byLabel;
          if (!effective) {
            // Stored device isn't in this session's list (other profile /
            // unplugged): fall back to system default honestly.
            clear();
            return;
          }
          if (!exact) {
            // Same device, rotated deviceId: adopt the new id by label.
            adopt({ deviceId: effective.deviceId, label: effective.label });
          }
          // Only switch a device that is already on — re-applying it must
          // never open a mic/camera the user has off. Send the list position
          // VDO expects, resolved from the list it just reported.
          if (deviceIsOn && applied.current !== effective.deviceId) {
            const index = vdoDeviceIndex(devices, effective.deviceId, kind);
            if (index !== null) {
              bridgeRef.current?.send({ [command]: index });
              applied.current = effective.deviceId;
            }
          }
        };

        const mics = all.filter((d) => d.kind === "audioinput");
        if (mics.length > 0) {
          setMicDevices(mics);
          try {
            localStorage.setItem(MIC_DEVICES_KEY, JSON.stringify(mics));
          } catch {
            // Cache is best-effort.
          }
          applySelection(
            selectedMicRef.current,
            mics,
            appliedMicRef,
            "changeAudioDevice",
            "audioinput",
            prefsRef.current.micEnabled,
            (adopted) => {
              selectedMicRef.current = adopted;
              setMicSelection(adopted);
              persistMicSelection(adopted);
            },
            () => {
              selectedMicRef.current = null;
              setMicSelection(null);
              persistMicSelection(null);
            },
          );
        }

        const cams = all.filter((d) => d.kind === "videoinput");
        if (cams.length > 0) {
          setVideoDevices(cams);
          try {
            localStorage.setItem(VIDEO_DEVICES_KEY, JSON.stringify(cams));
          } catch {
            // Cache is best-effort.
          }
          const physical = cams.filter((d) => !isVirtualCamera(d.label));
          // Changing devices starts a track. Only switch when the camera is
          // actually on, so re-applying on reconnect never turns an off
          // camera on (any layout, not just the Stack).
          const applyCamera = prefsRef.current.camEnabled;
          const stored = selectedCamRef.current;
          if (stored && isVirtualCamera(stored.label)) {
            selectedCamRef.current = null;
            setCamSelection(null);
            persistCamSelection(null);
          }
          const desired = selectedCamRef.current;
          const exact = desired
            ? physical.find((d) => d.deviceId === desired.deviceId)
            : undefined;
          const byLabel = desired?.label
            ? physical.find((d) => d.label === desired.label)
            : undefined;
          const effective = exact ?? byLabel;
          if (effective) {
            if (!exact) {
              const adopted = {
                deviceId: effective.deviceId,
                label: effective.label,
              };
              selectedCamRef.current = adopted;
              setCamSelection(adopted);
              persistCamSelection(adopted);
            }
            if (applyCamera && appliedCamRef.current !== effective.deviceId) {
              const index = vdoDeviceIndex(
                cams,
                effective.deviceId,
                "videoinput",
              );
              if (index !== null) {
                bridgeRef.current?.send({ changeVideoDevice: index });
                appliedCamRef.current = effective.deviceId;
              }
            }
          } else {
            // No valid physical selection: adopt the preferred physical camera
            // (C920/Logitech) or none — never fall back to a virtual camera.
            const preferred =
              physical.find((d) => /c920|hd pro webcam|logitech/i.test(d.label)) ??
              physical[0];
            if (preferred) {
              const adopted = {
                deviceId: preferred.deviceId,
                label: preferred.label,
              };
              selectedCamRef.current = adopted;
              setCamSelection(adopted);
              persistCamSelection(adopted);
              if (applyCamera && appliedCamRef.current !== preferred.deviceId) {
                const index = vdoDeviceIndex(
                  cams,
                  preferred.deviceId,
                  "videoinput",
                );
                if (index !== null) {
                  bridgeRef.current?.send({ changeVideoDevice: index });
                  appliedCamRef.current = preferred.deviceId;
                }
              }
            } else if (desired) {
              selectedCamRef.current = null;
              setCamSelection(null);
              persistCamSelection(null);
              appliedCamRef.current = null;
            }
          }
        }
      },
      onTyping: (from: string) => {
        if (from === sessionRef.current.displayName) return;
        setTypingUsers((prev) => ({ ...prev, [from]: Date.now() + 3000 }));
      },
      onLivePresence: (presence: CrewLivePresence) => {
        if (presence.from === sessionRef.current.displayName) return;
        setCrewLivePresence((prev) => [
          ...prev.filter((p) => p.from !== presence.from),
          presence,
        ]);
      },
      onPeerData: (uuid: string, data: Record<string, unknown>) =>
        versionTracker.receive(uuid, data),
      onAgentJob: (job: CrewAgentJob, uuid: string | null) => {
        // Everything arriving through the bridge is remote provenance.
        // Drop echoes of jobs this device started itself; never trust the
        // payload's from/origin label.
        const ledger = agentJobLedgerRef.current;
        if (ledger.isOwn(job.jobId)) return;
        const accepted = ledger.acceptPeer(job, channel.id);
        if (!accepted) return;
        // Compatibility check, not a security one: a peer can lie about its
        // version, so every check in receiveAgentJob still applies.
        versionTracker.gateAgentJob(uuid, (versionGate) => {
          const rootId = remoteJobLimiter.openRoot();
          if (
            !receiveAgentJob(
              accepted,
              { provenance: "remote", rootId },
              versionGate,
              uuid,
            )
          ) {
            remoteJobLimiter.closeRoot(rootId);
          }
        });
      },
      onAgentResult: (result: CrewAgentResult) => {
        receiveAgentResult(result, channel.id);
      },
      onHotBuild: (build: CrewHotBuild) => {
        receiveHotBuild(build);
      },
      onCrewRooms: (catalog: CrewRoomCatalog) => {
        receiveRoomCatalog(catalog);
      },
      onChatSync: (sync: CrewChatSync) => {
        receiveChatSync(sync);
      },
      onHotViewing: (viewing: CrewHotViewing) => {
        receiveHotViewing(viewing);
      },
      onAgentStatus: (status: CrewAgentStatus) => {
        if (status.from === sessionRef.current.displayName) return;
        if (status.detail.startsWith("shared:")) {
          // Shared-agent presence is background metadata only: it feeds
          // the roster/room visual indicator, never a visible status or
          // chat notice. Key by stable connection id when present so a
          // rename replaces the peer's old entry instead of duplicating it.
          const parsed = parseSharedAgentDetail(status.detail);
          const key = parsed
            ? sharedAnnouncementKey(status.from, parsed)
            : `${status.from}\u0000${status.detail}`;
          setPeerSharedAnnouncements((prev) => {
            const existing = prev[key];
            if (existing && existing.ts > status.ts) return prev;
            const next = { ...prev };
            if (parsed?.agentId) {
              // Once a peer announces a stable id, drop any pre-upgrade
              // legacy (id-less) entries from that same owner.
              for (const [otherKey, entry] of Object.entries(next)) {
                if (otherKey === key || entry.owner !== status.from) continue;
                if (!parseSharedAgentDetail(entry.detail)?.agentId) {
                  delete next[otherKey];
                }
              }
            }
            next[key] = {
              owner: status.from,
              detail: status.detail,
              ts: status.ts,
            };
            return next;
          });
          return;
        }
        setAgentStatusByFrom((prev) => {
          const now = Date.now();
          const next: Record<string, CrewAgentStatus> = {};
          for (const [from, entry] of Object.entries(prev)) {
            if (isAgentStatusFresh(entry, now)) next[from] = entry;
          }
          next[status.from] = status;
          return next;
        });
      },
      onJoinedRoom: () => {
        setConnected(true);
        versionTracker.rejoined();
        if (cameraStack) {
          // Camera and mic switches reload the iframe, even when the row IDs stay the same.
          bridgeRef.current?.send({
            style: `body#main{background:url("${camSlotsBackdrop}") center/100% 100% no-repeat!important}`,
            layout: stackLayoutRef.current,
          });
        }
        // Catch up the active channel's text chat from connected peers.
        requestChatSync(channel.id, { coalesce: true });
        // Announce the room catalog (rooms + per-room project configs) so
        // a room added/changed on one device appears for everyone. Reset
        // the dedupe sig: a (re)join into a group must always announce.
        lastRoomCatalogSigRef.current = "";
        sendRoomCatalog();
        // Announce our shared agent (if enabled) so peers can ask it jobs.
        if (ownSharedLabelRef.current) {
          const label = ownSharedLabelRef.current;
          const all = loadConnections();
          const settings = agentShareRef.current;
          const conn =
            (settings.enabled
              ? all.find((c) => c.id === settings.connectionId)
              : undefined) ??
            all.find((c) => agentMatchesLabel(c, label));
          sendAgentStatus(
            "thinking",
            buildSharedAgentDetail({
              name: conn ? agentDisplayName(conn) : label,
              handle: conn ? agentHandleFor(conn) : undefined,
              model: conn?.model,
              agentId: conn?.id,
            }),
          );
        }
        for (const c of sharedConnectionsForCrew(
          loadConnections(),
          crewRef.current.id,
        )) {
          sendAgentStatus(
            "thinking",
            buildSharedAgentDetail({
              name: agentDisplayName(c),
              handle: agentHandleFor(c),
              model: c.model,
              agentId: c.id,
            }),
          );
        }
        // Re-announce live presence on (re)join for code channels.
        if (channel.mode === "code") {
          const selfPresence = buildCrewLivePresence({
            from: sessionRef.current.displayName,
            topic: previewSettingsRef.current.topic,
            head: presenceHeadFor(
              projectStatusRef.current,
              previewSettingsRef.current.head,
            ),
            state: "current",
            sharing: screenSharingRef.current,
          });
          if (selfPresence) {
            try {
              bridgeRef.current?.send({
                sendData: { crewLivePresence: selfPresence },
              });
            } catch {
              // Presence send is best-effort.
            }
          }
        }
        // Re-announce our published hotload build on (re)join.
        if (ownHotRef.current) {
          announceOwnHot(ownHotRef.current.slug, ownHotRef.current.buildId);
        }
        bridgeRef.current?.send({ getLoudness: true });
        bridgeRef.current?.send({ getDeviceList: true, cib: "crew-devices" });
        // Re-apply preferences in case the connection reloaded internally.
        applyMicState();
        bridgeRef.current?.setSpeakerMuted(prefsRef.current.speakerMuted);
        appliedPeerVolumesRef.current.clear();
        applyPeerVolumes(
          visibleHumanPeersRef.current,
          peerVolumesRef.current,
          true,
        );
        // Main guest is always a normal camera/chat guest now; the
        // dedicated screen guest has no bridge and never receives this.
        if (channel.mode === "video" && !prefsRef.current.camEnabled) {
          bridgeRef.current?.setCamera(false);
        }
      },
    };

    let bridge: VdoBridge | null = null;
    let inlineGuest: HTMLIFrameElement | null = null;
    if (stagePopped && desktop) {
      bridge = createVdoBridgeForTransport(
        {
          send: (message) => desktop.sendStageCommand(message),
          subscribe: (handler) => desktop.onStageEvent(handler),
        },
        handlers,
      );
    } else if (!stagePopped) {
      const iframe = iframeRef.current;
      if (!iframe) return;
      bridge = createVdoBridge(iframe, handlers);
      inlineGuest = iframe;
      inlineGuest.addEventListener("load", onGuestLoad);
    }
    if (!bridge) return;
    bridgeRef.current = bridge;
    const guard = createMicGuardWatch({
      send: bridge.send,
      isMuted: () => prefsRef.current.micMuted,
      onUnprotected: () => stopUnprotectedMicRef.current(),
    });
    micGuardRef.current = guard;
    // A popped guest has no load event to start the time limit.
    if (stagePopped) guard.pageLoaded();
    else guard.pageChanging();

    return () => {
      guard.dispose();
      if (micGuardRef.current === guard) micGuardRef.current = null;
      inlineGuest?.removeEventListener("load", onGuestLoad);
      bridge?.destroy();
      if (bridgeRef.current === bridge) {
        bridgeRef.current = null;
      }
    };
    // inlineReloadNonce: a forced iframe remount (pop-out failure recovery)
    // must rebind the bridge to the new iframe element.
  }, [
    appendChat,
    replaceChatImage,
    upgradeChatUid,
    channel,
    cameraStack,
    notify,
    stagePopped,
    desktop,
    inlineReloadNonce,
    receiveAgentJob,
    receiveAgentResult,
    receiveChatSync,
    requestChatSync,
    receiveHotBuild,
    receiveHotViewing,
    receiveRoomCatalog,
    sendRoomCatalog,
    announceOwnHot,
    sendAgentStatus,
    screenSharingRef,
    applyPeerVolumes,
    versionTracker,
  ]);

  const answerMediaPrompt = useCallback(() => {
    if (mediaPromptState.answered) return;
    setMediaPromptState({ answered: true, answeredAt: Date.now() });
    markMediaPromptAnswered();
  }, [mediaPromptState.answered]);

  const micStateRef = useRef({ micEnabled, micMuted });
  useEffect(() => {
    micStateRef.current = { micEnabled, micMuted };
    // Mirror onto the stable prefs ref so the device callbacks and bridge
    // handlers can read "is the mic live" without reading micStateRef.
    prefsRef.current.micEnabled = micEnabled;
  }, [micEnabled, micMuted]);
  const micGuardWarnedRef = useRef(false);
  // The guest page has no working mute guard: a muted mic must not stay
  // published, so reload the guest without one.
  const stopUnprotectedMic = () => {
    if (!prefsRef.current.micEnabled) return;
    prefsRef.current.micEnabled = false;
    setMicEnabled(false);
    if (stagePopped) void repopStage({ micEnabled: false });
    if (micGuardWarnedRef.current) return;
    micGuardWarnedRef.current = true;
    setMediaNotice(
      "Mute protection couldn't start, so your mic was turned off completely. Turn it on again to talk.",
    );
  };
  useEffect(() => {
    stopUnprotectedMicRef.current = stopUnprotectedMic;
  });
  const applyMicMuted = (next: boolean) => {
    micStateRef.current = { ...micStateRef.current, micMuted: next };
    setMicMuted(next);
    prefsRef.current.micMuted = next;
    micGuardRef.current?.sync();
    bridgeRef.current?.setMicMuted(next);
    playMicMuteCue(next);
  };
  const enableMicForTalk = (): boolean => {
    // Per-channel publisher cap (see mediaCaps): never become the
    // publisher that exceeds the channel's hard bound.
    if (channel) {
      const decision = decideMediaPublish({
        mode: channel.mode,
        presenceCount: roomCountsRef.current?.[channel.id] ?? null,
        otherVideoCount: otherVideoCountFor(channel.id),
        selfPublishing: micEnabled || camEnabled,
      });
      if (!decision.allowMic) {
        setMediaNotice(mediaNoticeFor(decision.reason));
        return false;
      }
    }
    // First enable publishes the mic (iframe reloads via derived src,
    // or the popped stage is rebuilt with the new URL).
    answerMediaPrompt();
    micGuardWarnedRef.current = false;
    micStateRef.current = { micEnabled: true, micMuted: false };
    setMicEnabled(true);
    setMicMuted(false);
    prefsRef.current.micMuted = false;
    playMicMuteCue(false);
    if (stagePopped) void repopStage({ micEnabled: true });
    return true;
  };
  const toggleMic = () => {
    // The global hotkey bypasses the disabled mic button: same rule here.
    if (!channel || channel.mode === "idle") return;
    if (!micEnabled) {
      enableMicForTalk();
      return;
    }
    applyMicMuted(!micMuted);
  };
  const holdTalkRef = useRef({
    active: false,
    prevEnabled: false,
    prevMuted: true,
    changed: false,
  });
  // Losing focus mid-hold hands the shortcut back to the OS while the keys
  // are still down; key auto-repeat must not re-open the mic we just closed.
  const hotkeyGuardUntilRef = useRef(0);
  const toggleMicRef = useRef<() => void>(() => {});
  const startHoldTalkRef = useRef<() => void>(() => {});
  const endHoldTalkRef = useRef<() => void>(() => {});
  const startHoldTalk = () => {
    if (holdTalkRef.current.active) return;
    if (!channel || channel.mode === "idle") return;
    const cur = micStateRef.current;
    const state = {
      active: true,
      prevEnabled: cur.micEnabled,
      prevMuted: cur.micMuted,
      changed: false,
    };
    holdTalkRef.current = state;
    if (!cur.micEnabled) {
      state.changed = enableMicForTalk();
    } else if (cur.micMuted) {
      applyMicMuted(false);
      state.changed = true;
    }
  };
  const endHoldTalk = () => {
    const state = holdTalkRef.current;
    if (!state.active) return;
    holdTalkRef.current = {
      active: false,
      prevEnabled: false,
      prevMuted: true,
      changed: false,
    };
    if (!state.changed) return;
    if (!state.prevEnabled || state.prevMuted) {
      if (micStateRef.current.micEnabled) applyMicMuted(true);
    }
  };
  useEffect(() => {
    toggleMicRef.current = toggleMic;
    startHoldTalkRef.current = startHoldTalk;
    endHoldTalkRef.current = endHoldTalk;
  });
  useEffect(() => {
    if (!desktop?.onMicShortcutToggle) return;
    return desktop.onMicShortcutToggle((opts) => {
      if (holdTalkRef.current.active) return;
      const mic = micStateRef.current;
      const apply = shouldApplyHotkeyToggle({
        now: Date.now(),
        guardUntil: hotkeyGuardUntilRef.current,
        micLive: mic.micEnabled && !mic.micMuted,
        muteOnly: opts?.muteOnly === true,
      });
      if (apply) toggleMicRef.current();
    });
  }, [desktop]);
  useEffect(() => {
    if (!desktop?.onMicShortcutStatus) return;
    return desktop.onMicShortcutStatus((error) => {
      setMuteHotkeyError(error);
      if (!error) return;
      // The user is in another app, so the settings error alone is invisible.
      void desktop
        .notify("Mute hotkey isn't working", `${error} Use the mic button to mute.`)
        .catch(() => {});
    });
  }, [desktop]);
  useEffect(() => {
    if (!muteHotkey.enabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!matchesAccelerator(e, muteHotkey.accelerator)) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest?.("[data-shortcut-recorder]")) return;
      e.preventDefault();
      if (e.repeat) return;
      startHoldTalkRef.current();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (!holdTalkRef.current.active) return;
      if (!isAcceleratorReleaseKey(e, muteHotkey.accelerator)) return;
      e.preventDefault();
      endHoldTalkRef.current();
    };
    const onBlur = () => {
      if (!holdTalkRef.current.active) return;
      hotkeyGuardUntilRef.current = Date.now() + HOLD_INTERRUPT_GUARD_MS;
      endHoldTalkRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      // Without these listeners nothing else would end a hold in progress.
      endHoldTalkRef.current();
    };
  }, [muteHotkey.enabled, muteHotkey.accelerator]);
  useEffect(() => {
    if (!desktop?.setMicShortcut) return;
    let cancelled = false;
    void desktop
      .setMicShortcut({
        enabled: muteHotkey.enabled,
        accelerator: muteHotkey.accelerator,
      })
      .then((result) => {
        if (cancelled) return;
        setMuteHotkeyError(
          result.ok
            ? null
            : result.error || "Couldn't register that shortcut.",
        );
      })
      .catch(() => {
        if (!cancelled) {
          setMuteHotkeyError("Couldn't register that shortcut.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [desktop, muteHotkey.enabled, muteHotkey.accelerator]);
  useEffect(
    () => () => {
      try {
        void desktop?.setMicShortcut?.({ enabled: false, accelerator: "" });
      } catch {
        // Best effort on unmount.
      }
    },
    [desktop],
  );

  const toggleSpeaker = () => {
    if (!channel || channel.mode === "idle") return;
    const next = !speakerMuted;
    setSpeakerMuted(next);
    prefsRef.current.speakerMuted = next;
    try {
      localStorage.setItem(SPEAKER_MUTED_KEY, next ? "1" : "0");
    } catch {
      // Persistence is best-effort.
    }
    bridgeRef.current?.setSpeakerMuted(next);
  };

  const toggleCam = () => {
    // Camera can be toggled in video and voice channels; idle stays off.
    if (!channel || channel.mode === "idle") return;
    const next = !camEnabled;
    if (next) {
      if (!mainCamDeviceId) {
        setMediaNotice(
          "No physical camera found — virtual cameras are reserved for screen sharing.",
        );
        return;
      }
      // Per-channel camera cap: at the cap the camera stays off with a
      // clear notice, and the mic stays as the user left it.
      const decision = decideMediaPublish({
        mode: channel.mode,
        presenceCount: roomCountsRef.current?.[channel.id] ?? null,
        otherVideoCount: otherVideoCountFor(channel.id),
        selfPublishing: micEnabled || camEnabled,
      });
      if (!decision.allowCam) {
        setMediaNotice(mediaNoticeFor(decision.reason));
        return;
      }
    }
    if (next) answerMediaPrompt();
    setCamEnabled(next);
    prefsRef.current.camEnabled = next;
    // Inline reload via derived iframeSrc applies videodevice on/off;
    // the popped stage is rebuilt with the new URL instead.
    if (stagePopped) void repopStage({ camEnabled: next });
  };

  const renameName = (name: string) => {
    const next = updateDisplayName(name);
    if (next) onRename(next);
  };

  const handleSignOut = () => {
    leaveChannel();
    clearSession();
    onSignOut();
  };

  const iframeSrc =
    channel && !stagePopped
      ? buildVdoUrl({
          displayName: session.displayName,
          channel,
          room: crew.room,
          password: crew.password,
          accent,
          light: resolvedTheme === "light",
          layout: layoutPreset,
          cameraStack,
          audioDevice: micSelection?.deviceId ?? undefined,
          videoDevice: mainCamDeviceId,
          micEnabled,
          startMuted: true,
          camEnabled,
          audioFilters,
          aspectRatio: videoAspect ?? undefined,
          faceCrop,
              quality: videoQuality,
        })
      : null;

  // Mic, camera, device and layout changes reload the guest in place.
  useEffect(() => {
    rearmMicStateRef.current?.();
  }, [iframeSrc]);

  // Self level: prefer the learned self streamID (from our own peer
  // entry); fall back to the one loudness key matching no visible peer
  // by streamID OR label (VDO may key loudness by label).
  const rememberedSelfId = selfLevelId;
  const unmatchedLevels = Object.keys(levels).filter(
    (id) =>
      !visiblePeers.some((p) => p.streamID === id || p.label === id),
  );
  const selfLevel =
    rememberedSelfId && levels[rememberedSelfId] !== undefined
      ? levels[rememberedSelfId]
      : unmatchedLevels.length === 1
        ? (levels[unmatchedLevels[0] ?? ""] ?? null)
        : null;

  const typingNames = Object.keys(typingUsers).filter(
    (n) => n !== session.displayName,
  );
  const typingLabel =
    typingNames.length === 0
      ? null
      : typingNames.length === 1
        ? `${typingNames[0]} is typing…`
        : `${typingNames[0]} and ${typingNames.length - 1} more typing…`;

  // Own presence chip derived from current settings (no stored sync);
  // peers (once receivable) come from crewLivePresence state.
  const selfLivePresence =
    channel?.mode === "code"
      ? buildCrewLivePresence({
          from: session.displayName,
          topic: previewSettings.topic,
          head: presenceHeadFor(projectStatus, previewSettings.head),
          state: "current",
          sharing: screenSharing,
        })
      : null;
  const codePresence = selfLivePresence
    ? [
        selfLivePresence,
        ...crewLivePresence.filter(
          (p) =>
            !(p.from === selfLivePresence.from && p.topic === selfLivePresence.topic),
        ),
      ]
    : crewLivePresence;

  // Shared agents visible in this room: own shared connections (per-
  // connection share flag + legacy single share) merged with peers'
  // per-agent announcements (freshness + dedupe in mergeSharedAgents).
  const ownSharedEntries: SharedAgentOwnEntry[] = [];
  for (const c of sharedConnectionsForCrew(loadConnections(), crew.id)) {
    ownSharedEntries.push({
      owner: session.displayName,
      agent: agentDisplayName(c),
      handle: agentHandleFor(c),
      model: c.model?.trim() || undefined,
      agentId: c.id,
    });
  }
  if (ownSharedLabel) {
    const all = loadConnections();
    const ownConn =
      (agentShare.enabled
        ? all.find((c) => c.id === agentShare.connectionId)
        : undefined) ?? all.find((c) => agentMatchesLabel(c, ownSharedLabel));
    ownSharedEntries.push({
      owner: session.displayName,
      agent: ownConn ? agentDisplayName(ownConn) : ownSharedLabel,
      handle: ownConn ? agentHandleFor(ownConn) : undefined,
      model: ownConn?.model?.trim() || undefined,
      agentId: ownConn?.id,
    });
  }
  const sharedAgents = mergeSharedAgents(
    ownSharedEntries,
    Object.values(peerSharedAnnouncements),
  );
  const knownPeerAgentList = knownPeerAgents(
    Object.values(peerSharedAnnouncements),
  );
  // Peer-shared agents only (fresh and stale, with availability), for
  // the Agents & models room.
  const peerSharedAgentsForRoom = knownPeerAgentList
    .filter((s) => s.owner !== session.displayName)
    .map((s) => ({
      agent: s.agent,
      owner: s.owner,
      handle: s.handle,
      ...(s.model ? { model: s.model } : {}),
      online: s.online,
      ...(s.reason ? { offlineReason: s.reason } : {}),
    }));
  const localAgentConnections = loadConnections().filter(
    (c) => c.kind === "llm" || c.kind === "agent",
  );
  const localMentionAgents = localAgentConnections
    .filter((c) => isConnectionEnabled(c) && isConnectionRunnable(c))
    .map((c) => ({
      name: agentDisplayName(c),
      handle: agentHandleFor(c),
    }));
  // Agents shown as channel members: own llm/agent connections (even
  // when offline, with an honest reason) plus shared agents from peers
  // (fresh or stale, deduped by owner+name; local wins same identity).
  const sidebarAgents: Array<{
    name: string;
    handle: string;
    owner?: string;
    status?: CrewAgentStatus;
    online?: boolean;
    offlineReason?: string;
    shared?: boolean;
  }> = [];
  const seenSidebarAgents = new Set<string>();
  const selfOwnerKey = session.displayName.trim().toLowerCase();
  const idsWithSecret = connectionIdsWithSecret();
  for (const conn of localAgentConnections) {
    const agentName = agentDisplayName(conn);
    const key = `${selfOwnerKey}\u0000${agentName.toLowerCase()}`;
    if (seenSidebarAgents.has(key)) continue;
    seenSidebarAgents.add(key);
    const availability = connectionAvailability(
      conn,
      idsWithSecret.has(conn.id),
    );
    sidebarAgents.push({
      name: agentName,
      handle: agentHandleFor(conn),
      online: availability.online,
      shared:
        (conn as ConnectionEntry & { shared?: boolean }).shared === true &&
        isConnectionEnabled(conn) &&
        isConnectionRunnable(conn),
      ...(availability.reason ? { offlineReason: availability.reason } : {}),
    });
  }
  for (const shared of knownPeerAgentList) {
    const sharedOwnerKey = shared.owner.trim().toLowerCase();
    const key = shared.agentId
      ? `${sharedOwnerKey}\u0000id:${shared.agentId}`
      : `${sharedOwnerKey}\u0000${shared.agent.toLowerCase()}`;
    if (seenSidebarAgents.has(key)) continue;
    seenSidebarAgents.add(key);
    sidebarAgents.push({
      name: shared.agent,
      handle: shared.handle,
      owner: shared.owner,
      shared: true,
      online: shared.online,
      ...(shared.reason ? { offlineReason: shared.reason } : {}),
    });
  }

  // Keep the ref used by sendChat (defined earlier) in sync with the
  // current shared-agent list without reading a ref during render.
  const sharedAgentsKey = sharedAgents
    .map(
      (s) =>
        `${s.owner}\u0000${s.agentId ?? s.agent}\u0000${s.agent}\u0000${s.handle}\u0000${s.model ?? ""}`,
    )
    .join("\u0001");
  useEffect(() => {
    sharedAgentsRef.current = sharedAgents;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedAgentsKey]);

  // Hotload view models: tabs for the dev server, our published build,
  // and each announced peer build; chat-card states derive from the
  // same locally-verified comparisons (never the builder's claim).
  const hotCardStates: Record<string, string> = {};
  for (const [key, build] of Object.entries(hotBuilds)) {
    if (build.action !== "publish") {
      hotCardStates[key] = "stopped";
      continue;
    }
    const local = hotLocal[key];
    const state = deriveHotBuildState({
      announcedBuildId: build.buildId,
      localBuildId: local?.buildId ?? null,
      hasLocal: local?.hasLocal ?? false,
    });
    hotCardStates[key] =
      state === "current" ? "current on this device" : "sync needed";
  }
  const hotTabs: HotTabView[] | undefined = desktop
    ? [
        {
          id: DEV_HOT_TAB_ID,
          label: "Mine · dev server",
          kind: "dev",
          url: previewSettings.url,
        },
        ...(ownHot
          ? [
              {
                id: ownHotTabId(ownHot.slug),
                label: `Mine · ${ownHot.slug}`,
                kind: "own" as const,
                url: ownHot.url,
                displayBuildId: ownHot.buildId,
                announcedBuildId: ownHot.buildId,
                localBuildId: ownHot.buildId,
                stateLabel: "● current",
                reloadNonce: hotReloadNonces[ownHotTabId(ownHot.slug)] ?? 0,
              },
            ]
          : []),
        ...Object.values(hotBuilds).map((build): HotTabView => {
          const key = hotBuildKey(build.from, build.topic);
          const tabId = foreignHotTabId(build.from, build.topic);
          const local = hotLocal[key];
          const sess = hotSessions[build.topic];
          const state =
            build.action !== "publish"
              ? "gone"
              : deriveHotBuildState({
                  announcedBuildId: build.buildId,
                  localBuildId: local?.buildId ?? sess?.buildId ?? null,
                  hasLocal: (local?.hasLocal ?? false) || Boolean(sess),
                });
          // The frame may lag the local dir (paused/unfollowed): that
          // snapshot is never presented as current.
          const displayedStale = Boolean(
            sess &&
              local?.buildId &&
              sess.displayedBuildId !== local.buildId,
          );
          return {
            id: tabId,
            label: `${build.from}'s build`,
            kind: "foreign",
            url: sess?.url ?? null,
            displayBuildId: sess?.displayedBuildId ?? null,
            announcedBuildId: build.buildId,
            localBuildId: local?.buildId ?? sess?.buildId ?? null,
            stateLabel:
              state === "gone"
                ? "stopped"
                : displayedStale
                  ? "↑ update available"
                  : state === "current"
                    ? "● current"
                    : state === "paused-mismatch"
                      ? "⚠ sync needed"
                      : "⚠ not on this device",
            pill: hotPills[tabId] ?? null,
            following: hotFollow.follow[key] === true,
            viewingNames: hotViewing[key] ?? [],
            gone: build.action !== "publish",
            reloadNonce: hotReloadNonces[tabId] ?? 0,
          };
        }),
      ]
    : undefined;

  return (
    <div className={`shell${sidebarCollapsed ? " shell--collapsed" : ""}`}>
      <PresenceObserver
        key={crew.id}
        url={buildPresenceUrl({ room: crew.room, password: crew.password })}
        onCounts={setRoomCounts}
        onStreamGroups={setPresenceGroups}
        onVideoCounts={setRoomVideoCounts}
        onStreamVideo={setPresenceStreamVideo}
        onAgentGroups={setRoomAgentGroups}
        onCameraVideoCounts={setRoomCameraCounts}
        onScreenStreams={setPresenceScreenStreams}
      />
      <ScreenShareGuest
        crew={crew}
        channel={channel}
        displayName={session.displayName}
        screenSharing={screenSharing}
        screenMode={screenMode}
        screenObsDeviceId={screenObsDeviceId}
        screenSession={screenSession}
        onStopped={resetScreenShare}
      />
      {updateInfo ? (
        <div className="update-banner" role="status">
          <span>
            CrewCrows v{updateInfo.version}{" "}
            {updateInfo.type === "downloaded"
              ? "is ready to install."
              : updateInfo.major
                ? "is available (major release — manual install)."
                : updateBusy
                  ? "is downloading…"
                  : "is available."}
          </span>
          {updateInfo.type === "downloaded" ? (
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => void desktop?.quitAndInstallUpdate()}
            >
              Restart to update
            </button>
          ) : updateInfo.major ? (
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => {
                setUpdateInfo(null);
                void desktop?.openReleases();
              }}
            >
              Release page
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn btn--primary"
                disabled={updateBusy}
                onClick={async () => {
                  setUpdateBusy(true);
                  const result = await desktop?.downloadUpdate();
                  if (result && !result.ok) {
                    setUpdateInfo(null);
                    setUpdateBusy(false);
                  }
                }}
              >
                {updateBusy ? "Downloading…" : "Download"}
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => {
                  setUpdateInfo(null);
                  void desktop?.openReleases();
                }}
              >
                Release page
              </button>
            </>
          )}
          <button
            type="button"
            className="btn btn--ghost"
            aria-label="Dismiss update notice"
            onClick={() => setUpdateInfo(null)}
          >
            ×
          </button>
        </div>
      ) : null}
      <Sidebar
        collapsed={sidebarCollapsed}
        onToggleSidebar={toggleSidebar}
        roomCounts={roomCounts}
        roomAgents={roomAgentGroups}
        channelUnread={activeChannelUnread}
        crewUnread={crewUnread}
        channels={channels}
        crewName={crew.name}
        crews={crews}
        activeCrewId={crew.id}
        onSwitchCrew={(id) => {
          leaveChannel();
          onSwitchCrew(id);
        }}
        onCreateCrew={(name) => onCreateCrew(name, session.displayName)}
        onJoinCrew={(code) => {
          const result = onJoinCrew(code, session.displayName);
          return result.ok ? null : result.error;
        }}
        onLeaveCrew={onLeaveCrew}
        accent={accent}
        onSelectAccent={setAccent}
        layoutPreset={layoutPreset}
        onSelectLayoutPreset={setLayoutPreset}
        themeMode={themeMode}
        onSelectThemeMode={setThemeMode}
        time24h={time24h}
        onToggleTime24h={setTime24h}
        onRotateCrew={() => {
          // Old room stops existing for us: hang up (closes pop-out too)
          // before App swaps in the rotated credentials.
          leaveChannel();
          onRotateCrew(crew.id);
        }}
        customChannelIds={customChannels.map((c) => c.id)}
        onCreateRoom={createRoom}
        onDeleteRoom={deleteRoom}
        activeChannelId={channel?.id ?? null}
        peers={visibleHumanPeers}
        versionMarks={versionMarks}
        agentStatusByFrom={agentStatusByFrom}
        agents={sidebarAgents}
        onOpenAgentsRoom={() => setAgentsRoomOpen(true)}
        levels={levels}
        peerVolumes={peerVolumes}
        onOpenPeerVolume={openPeerVolumeMenu}
        selfLevel={selfLevel}
        micDevices={micDevices}
        selectedMicId={micSelection?.deviceId ?? null}
        onSelectMic={selectMic}
        videoDevices={videoDevices}
        selectedCamId={camSelection?.deviceId ?? null}
        onSelectCam={selectCam}
        onRenameName={renameName}
        copyLink={buildStandaloneVdoLink({
          channel: channel ?? crew.channels[0],
          room: crew.room,
          password: crew.password,
          accent,
          light: resolvedTheme === "light",
          layout: layoutPreset,
          audioFilters,
          aspectRatio: videoAspect ?? undefined,
          faceCrop,
        })}
        videoAspect={videoAspect}
        onSelectVideoAspect={selectVideoAspect}
        faceCrop={faceCrop}
        onToggleFaceCrop={toggleFaceCrop}
        audioFilters={audioFilters}
        onToggleAudioFilter={toggleAudioFilter}
        soundSettings={uiSoundSettings}
        onChangeSoundSettings={changeUiSoundSettings}
        onTestSound={testUiSound}
        muteHotkey={muteHotkey}
        onChangeMuteHotkey={changeMuteHotkey}
        muteHotkeyError={muteHotkeyError}
        selfName={session.displayName}
        onSelectChannel={joinChannel}
        onSignOut={handleSignOut}
        videoQuality={videoQuality}
        onSelectVideoQuality={setVideoQuality}
        agentShare={agentShare}
        onSaveAgentShare={saveAgentShare}
        openSettingsRequest={settingsRequest}
        onSettingsOpenChange={handleSettingsOpenChange}
        onReplayOnboarding={replayOnboarding}
      />
      <div className="shell__main">
        <div
          className={`stage-row${
            channel?.mode === "code" ? "" : " stage-row--fixed-stage"
          }`}
          style={{ "--chat-w": `${chatWidth}px` } as CSSProperties}
        >
          <ChatPanel
            channelName={channel?.name ?? null}
            channelKey={channel ? `${crew.id}:${channel.id}` : null}
            messages={chatMessages}
            mentionNames={(() => {
              const names: Array<{ name: string; owner?: string }> = [
                { name: "crows" },
                ...visibleHumanPeers
                  .map((p) => p.label)
                  .filter((label): label is string => Boolean(label))
                  .map((name) => ({ name })),
                ...localMentionAgents.map((a) => ({
                  name: a.handle,
                  owner: session.displayName,
                })),
                ...sharedAgents.map((s) => ({
                  name: s.handle,
                  owner: s.owner,
                })),
              ];
              const counts = new Map<string, number>();
              for (const n of names) {
                const k = n.name.toLowerCase();
                counts.set(k, (counts.get(k) ?? 0) + 1);
              }
              const out: string[] = [];
              const seen = new Set<string>();
              const pushName = (value: string) => {
                const k = value.toLowerCase();
                if (seen.has(k)) return;
                seen.add(k);
                out.push(value);
              };
              for (const n of names) {
                pushName(n.name);
                if ((counts.get(n.name.toLowerCase()) ?? 0) > 1 && n.owner) {
                  pushName(`${n.name}@${n.owner}`);
                }
              }
              return out;
            })()}
            typingLabel={typingLabel}
            onTyping={onTypingActivity}
            onChatWidthChange={handleChatWidthChange}
            onChatWidthCommit={handleChatWidthCommit}
            onSend={sendChat}
            onSendImage={sendChatImage}
            onGenerateImage={desktop ? generateChatImage : undefined}
            onWarmImageConnections={desktop ? warmImageConnection : undefined}
            onSpeakMessage={desktop ? speakMessage : undefined}
            speakingMessageId={speakingMessageId}
            ttsError={ttsError || voiceError}
            getImageConnections={
              desktop
                ? () =>
                    loadConnections()
                    .filter(isImageConnectionReady)
                    .map((c) => ({ id: c.id, name: c.name }))
                : undefined
            }
            time24h={time24h}
            onShareScreen={desktop ? openScreenShare : undefined}
            screenSharePreview={screenSharePreview}
            onPopOutScreen={desktop && activeScreenShare ? openScreenPopout : null}
            onDownloadImage={
              desktop
                ? (dataUrl, name) => desktop.saveImageAs({ dataUrl, name })
                : undefined
            }
            onPushImageToRepo={
              desktop && channel?.mode === "code"
                ? pushChatImageToRepo
                : undefined
            }
            onOpenHotBuild={
              desktop
                ? (entry) => {
                    if (entry.hotBuild) void openHotBuild(entry.hotBuild);
                  }
                : undefined
            }
            hotBuildState={hotCardStates}
          />
          <div className="stage-wrap">
            {channel?.mode === "code" ? (
              <>
                {/* Limitation: pop-out still opens the VDO stage window
                    (existing toggleStage behaviour); CodePanel itself
                    has no pop-out. Stage stays mounted offscreen only
                    as the bridge transport — without its guest iframe
                    the bridge effect bails (iframeRef null) and chat /
                    presence sending would have no connection. */}
                <div
                  className={`codepanel__transport${
                    watchSharedScreen ? " codepanel__transport--visible" : ""
                  }`}
                  aria-hidden={!watchSharedScreen}
                >
                  <Stage
                    ref={iframeRef}
                    channel={channel}
                    iframeSrc={iframeSrc}
                    popped={stagePopped}
                    frameKey={inlineReloadNonce}
                    showSlotsBg={Boolean(
                      channel &&
                        !camEnabled &&
                        !legacyScreenShareActive &&
                        (!connected ||
                          (roomVideoCounts?.[channel.id] ?? 0) <= 1),
                    )}
                  />
                </div>
                <CodePanel
                  key={channel.id}
                  previewUrl={previewSettings.url}
                  topic={previewSettings.topic}
                  head={presenceHeadFor(projectStatus, previewSettings.head)}
                  presence={codePresence}
                  selfName={session.displayName}
                  crewId={crew.id}
                  channelId={channel.id}
                  roomProject={
                    channels.find((c) => c.id === channel.id)?.project
                  }
                  onSaveProject={(project) =>
                    updateRoomProject(channel.id, project)
                  }
                  commandSuggestion={roomCommandSuggestions[channel.id]}
                  onAcceptCommandSuggestion={(field, command) =>
                    acceptRoomCommandSuggestion(channel.id, field, command)
                  }
                  onDismissCommandSuggestion={(field, command) =>
                    dismissRoomCommandSuggestion(channel.id, field, command)
                  }
                  agentRepoAccess={activeRoomAccess}
                  onSetAgentRepoAccess={setActiveRoomAccess}
                  onBuildPublish={
                    desktop ? () => void buildAndPublishOwnHot() : undefined
                  }
                  buildingPublish={buildingPublish}
                  buildPublishError={buildPublishError}
                  buildLog={buildPublishOutput}
                  desktop={desktop}
                  projectStatus={desktop ? projectStatus : undefined}
                  onPickRepo={desktop ? pickProjectRepo : undefined}
                  onRefreshRepo={desktop ? refreshProjectStatus : undefined}
                  onUnbindRepo={desktop ? unbindProjectRepo : undefined}
                  onSyncRepo={desktop ? syncProjectRepo : undefined}
                  syncingRepo={syncingRepo}
                  projectBranches={desktop ? projectBranches : undefined}
                  onLoadBranches={desktop ? loadProjectBranches : undefined}
                  onSwitchBranch={
                    desktop ? switchProjectBranch : undefined
                  }
                  switchingBranch={switchingBranch}
                  sharedAgents={sharedAgents}
                  ownSharedLabel={ownSharedLabel}
                  onAskAgent={sendAgentJob}
                  onSavePreview={savePreview}
                  watchShared={watchSharedScreen}
                  onToggleWatchShared={() =>
                    setWatchSharedScreen((v) => !v)
                  }
                  hotTabs={hotTabs}
                  activeHotTab={activeHotTab}
                  onSelectHotTab={setActiveHotTab}
                  onToggleFollowHot={toggleHotFollowTab}
                  onHotPillClick={(id) => void onHotPillClick(id)}
                  onReloadHotTab={reloadHotTab}
                  hotloadStatus={
                    ownHot
                      ? {
                          name: ownHot.name,
                          buildId: ownHot.buildId,
                          fileCount: ownHot.fileCount,
                          publishing: true,
                        }
                      : null
                  }
                  hotloadBusy={hotloadBusy}
                  hotloadError={hotloadError}
                  hotDetectedBuildId={
                    LIVE_PREVIEW_TOPIC_RE.test(previewSettings.topic)
                      ? hotDetectedBuildId
                      : null
                  }
                  onHotloadPublish={
                    desktop ? () => void publishOwnHot(false) : undefined
                  }
                  onHotloadPick={
                    desktop ? () => void publishOwnHot(true) : undefined
                  }
                  onHotloadStop={
                    desktop ? () => void stopOwnHot() : undefined
                  }
                  hotloadUnavailable={!desktop}
                />
              </>
            ) : (
              <Stage
                ref={iframeRef}
                channel={channel}
                iframeSrc={iframeSrc}
                popped={stagePopped}
                frameKey={inlineReloadNonce}
                tilesMode={layoutPreset === "tiles"}
                tileSlots={tileSlots}
                tileRoom={crew.room}
                tilePassword={crew.password}
                mutedPeerLabels={mutedPeerLabels}
                onOpenPeerVolume={openPeerVolumeMenu}
                showSlotsBg={Boolean(
                  channel &&
                    !camEnabled &&
                    !legacyScreenShareActive &&
                    (cameraStack || !connected ||
                      (roomVideoCounts?.[channel.id] ?? 0) <= 1),
                )}
                singleRowBackdrop={Boolean(
                  channel && !cameraStack && !legacyScreenShareActive,
                )}
              />
            )}
          </div>
        </div>
        <div className="shell__notices">
        {mediaNotice ? (
          <div className="media-notice" role="status">
            <span>{mediaNotice}</span>
            <button
              type="button"
              className="btn btn--ghost media-notice__close"
              aria-label="Dismiss notice"
              onClick={() => setMediaNotice(null)}
            >
              ×
            </button>
          </div>
        ) : null}
        </div>
        {channel &&
        (channel.mode === "voice" || channel.mode === "video") &&
        shouldShowMediaPrompt({
          state: mediaPromptState,
          channelMode: channel.mode,
          micEnabled,
          camEnabled,
        }) ? (
          <MediaEnablePrompt
            channelName={channel.name}
            mode={channel.mode}
            micEnabled={micEnabled}
            camEnabled={camEnabled}
            onEnableMic={() => {
              answerMediaPrompt();
              toggleMic();
            }}
            onEnableCam={() => {
              answerMediaPrompt();
              toggleCam();
            }}
            onDismiss={answerMediaPrompt}
          />
        ) : null}
        <ControlBar
          channel={channel}
          micMuted={micMuted}
          camEnabled={camEnabled}
          connected={connected}
          micEnabled={micEnabled}
          selfLevel={selfLevel}
          speakerMuted={speakerMuted}
          onToggleMic={toggleMic}
          onToggleSpeaker={toggleSpeaker}
          onToggleCam={toggleCam}
          onLeaveChannel={handleExplicitLeave}
          pinned={desktop ? pinned : null}
          onTogglePin={desktop ? togglePin : null}
          stagePopped={desktop ? stagePopped : null}
          onToggleStage={desktop ? toggleStage : null}
          onShareWindow={toggleShareWindow}
          screenSharing={screenMode === "native" && screenSharing}
          onToggleObsShare={toggleObsScreenShare}
          obsCamSharing={obsCamSharing}
          onRetryConnect={showConnectRetry ? retryConnection : null}
        />
      </div>
      <AgentsRoom
        open={agentsRoomOpen}
        onClose={closeAgentsRoom}
        onAsk={(agent, prompt, owner) =>
          dispatchAgentJob(
            LOCAL_LINEAGE,
            agent,
            prompt,
            undefined,
            false,
            // Own agents are listed without an owner.
            owner || sessionRef.current.displayName,
          )
        }
        connected={connected}
        selfName={session.displayName}
        sharedAgents={peerSharedAgentsForRoom}
        onConnectionsChanged={refreshConnections}
        onOpenConnections={openConnectionsSettings}
      />
      {onboardingOpen ? (
        <CrewOnboardingWizard
          key={`${crew.id}-${onboardingRun}`}
          crewName={crew.name}
          displayName={session.displayName}
          channels={channels.map((c) => ({ name: c.name, mode: c.mode }))}
          suspended={onboardingSuspended}
          onComplete={() => finishOnboarding()}
          onSkip={() => finishOnboarding({ skipped: true })}
          onOpenConnections={handleOpenConnectionsFromWizard}
        />
      ) : null}
      {peerVolumeMenu
        ? (() => {
            const pref = peerVolumePrefFor(peerVolumes, peerVolumeMenu.name);
            const pct = Math.round(effectivePeerVolume(pref) * 100);
            return (
              <div
                className="peer-volume-menu"
                role="dialog"
                aria-label={`Volume for ${peerVolumeMenu.name}`}
                style={{ left: peerVolumeMenu.x, top: peerVolumeMenu.y }}
                onPointerDown={(e) => e.stopPropagation()}
                onContextMenu={(e) => e.preventDefault()}
              >
                <div className="peer-volume-menu__head">
                  <strong>{peerVolumeMenu.name}</strong>
                  <button
                    type="button"
                    className="peer-volume-menu__close"
                    aria-label="Close volume menu"
                    onClick={() => setPeerVolumeMenu(null)}
                  >
                    ×
                  </button>
                </div>
                <label className="peer-volume-menu__slider">
                  <span>Volume</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={pct}
                    aria-label={`Volume for ${peerVolumeMenu.name}`}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (val === 0) {
                        updatePeerVolume(peerVolumeMenu.name, { muted: true });
                      } else {
                        updatePeerVolume(peerVolumeMenu.name, {
                          volume: val / 100,
                          muted: false,
                        });
                      }
                    }}
                  />
                  <span>{pct}%</span>
                </label>
                <div className="peer-volume-menu__actions">
                  <button
                    type="button"
                    className="btn btn--ghost"
                    onClick={() =>
                      updatePeerVolume(peerVolumeMenu.name, {
                        muted: !pref.muted,
                      })
                    }
                  >
                    {pref.muted ? "Unmute for me" : "Mute for me"}
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost"
                    onClick={() =>
                      updatePeerVolume(peerVolumeMenu.name, {
                        volume: 1,
                        muted: false,
                      })
                    }
                  >
                    Reset
                  </button>
                </div>
              </div>
            );
          })()
        : null}
    </div>
  );
}

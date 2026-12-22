import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { uniqueRoomId, type Channel, type ChannelMode } from "../config";
import { applyAccent, loadAccent, saveAccent } from "../lib/accent";
import {
  applyThemeMode,
  loadThemeMode,
  resolveTheme,
  saveThemeMode,
  type ResolvedTheme,
  type ThemeMode,
} from "../lib/theme";
import { getDesktop, type CrewUpdateInfo } from "../lib/desktop";
import type { Session } from "../lib/invite";
import { clearSession, updateDisplayName } from "../lib/invite";
import {
  DEFAULT_AUDIO_FILTERS,
  buildPresenceUrl,
  buildStandaloneVdoLink,
  buildVdoUrl,
  loadLayoutPreset,
  saveLayoutPreset,
  createVdoBridge,
  createVdoBridgeForTransport,
  type AudioFilters,
  type VdoBridge,
  type VdoChatMessage,
  type VdoDevice,
  type VdoPeer,
} from "../lib/vdo";
import type { Crew } from "../lib/crews";
import {
  clearLastChannelId,
  loadLastChannelId,
  saveLastChannelId,
} from "../lib/crews";
import {
  decideMediaPublish,
  type MediaCapReason,
} from "../lib/mediaCaps";
import {
  createWhisperPoller,
  decodeWhisperAudio,
  loadWhisperSettings,
  loadWhisperToken,
  saveWhisperSettings,
  saveWhisperToken,
  type WhisperSettings,
} from "../lib/whisper";
import { ChatPanel } from "./ChatPanel";
import {
  clearChatHistory,
  loadChatHistory,
  saveChatHistory,
  MAX_STORED_PER_CHANNEL,
  type ChatEntry,
} from "../lib/chatHistory";
import { ControlBar } from "./ControlBar";
import { Sidebar } from "./Sidebar";
import { PresenceObserver } from "./PresenceObserver";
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

const MIC_DEVICES_KEY = "crew.audioDevices.v1";
const MIC_SELECTION_KEY = "crew.micDeviceId.v1";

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

function loadAudioFilters(): AudioFilters {
  try {
    const raw = localStorage.getItem(AUDIO_FILTERS_KEY);
    if (!raw) return DEFAULT_AUDIO_FILTERS;
    return { ...DEFAULT_AUDIO_FILTERS, ...(JSON.parse(raw) as Partial<AudioFilters>) };
  } catch {
    return DEFAULT_AUDIO_FILTERS;
  }
}


export function AppShell({ session, crew, crews, onRename, onSignOut, onSwitchCrew, onCreateCrew, onJoinCrew, onLeaveCrew, onRotateCrew, onUpdateCrew }: Props) {
  const desktop = useMemo(() => getDesktop(), []);
  // Accent color + light/dark mode (auto follows the OS preference).
  const [accent, setAccent] = useState<string>(loadAccent);
  const [layoutPreset, setLayoutPreset] = useState<string>(loadLayoutPreset);
  useEffect(() => {
    saveLayoutPreset(layoutPreset);
  }, [layoutPreset]);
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
  const selfLevelStreamIdRef = useRef<string | null>(null);

  const [channel, setChannel] = useState<Channel | null>(null);
  // Mic starts muted on every fresh join; the user unmutes explicitly.
  const [micMuted, setMicMuted] = useState(true);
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
  const [levels, setLevels] = useState<Record<string, number>>({});
  const [chatMessages, setChatMessages] = useState<ChatEntry[]>([]);
  const [roomCounts, setRoomCounts] = useState<Record<string, number> | null>(null);
  const [customChannels, setCustomChannels] = useState<Channel[]>(crew.customChannels);
  const [micDevices, setMicDevices] = useState<VdoDevice[]>(loadCachedMicDevices);
  const [micSelection, setMicSelection] = useState<MicSelection | null>(loadMicSelection);
  const [videoDevices, setVideoDevices] = useState<VdoDevice[]>(loadCachedVideoDevices);
  const [camSelection, setCamSelection] = useState<MicSelection | null>(loadCamSelection);
  const [typingUsers, setTypingUsers] = useState<Record<string, number>>({});
  const [audioFilters, setAudioFilters] = useState<AudioFilters>(loadAudioFilters);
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
  // Bumped when a pop-out fails after the inline guest was hung up, to
  // force a fresh inline iframe (see toggleStage).
  const [inlineReloadNonce, setInlineReloadNonce] = useState(0);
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
  const prefsRef = useRef({ micMuted: true, camEnabled: false });
  const autoJoinedRef = useRef(false);
  const autoJoinScheduledRef = useRef(false);
  const crewRef = useRef(crew);
  crewRef.current = crew;
  const roomCountsRef = useRef(roomCounts);
  useEffect(() => {
    roomCountsRef.current = roomCounts;
  }, [roomCounts]);
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!mediaNotice) return;
    const timer = setTimeout(() => setMediaNotice(null), 8000);
    return () => clearTimeout(timer);
  }, [mediaNotice]);

  // Whisper playback (opt-in, device-global): poller state machine in
  // src/lib/whisper.ts; transcripts here are session-only and never
  // enter persisted channel history.
  const [whisperSettings, setWhisperSettings] = useState<WhisperSettings>(() =>
    loadWhisperSettings(),
  );
  const [whisperToken, setWhisperToken] = useState(() => loadWhisperToken());
  const [whisperLines, setWhisperLines] = useState<ChatEntry[]>([]);
  // Pill lifecycle: idle → playing (animated bars) → done (persists
  // until dismissed, so a short whisper isn't missed).
  const [whisperUi, setWhisperUi] = useState<"idle" | "playing" | "done">(
    "idle",
  );
  const whisperAudioRef = useRef<HTMLAudioElement | null>(null);
  const whisperUrlRef = useRef<string | null>(null);
  const whisperSeqRef = useRef(0);

  const saveWhisper = useCallback(
    (settings: WhisperSettings, token: string): string | null => {
      const saved = saveWhisperSettings(settings);
      if (!saved.ok) return saved.error;
      saveWhisperToken(token);
      setWhisperSettings(saved.value);
      setWhisperToken(token.trim());
      return null;
    },
    [],
  );

  const stopWhisperPlayback = useCallback(() => {
    const audio = whisperAudioRef.current;
    whisperAudioRef.current = null;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
    }
    if (whisperUrlRef.current) {
      URL.revokeObjectURL(whisperUrlRef.current);
      whisperUrlRef.current = null;
    }
    setWhisperUi("idle");
  }, []);

  const playWhisper = useCallback(async (job: {
    whisperId: string;
    text: string;
    audioBase64: string;
  }) => {
    const blob = decodeWhisperAudio(job.audioBase64);
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    whisperAudioRef.current = audio;
    whisperUrlRef.current = url;
    whisperSeqRef.current += 1;
    const lineId = -whisperSeqRef.current;
    setWhisperLines((prev) => [
      ...prev.slice(-49),
      {
        id: lineId,
        text: job.text,
        from: "Whisper",
        self: false,
        time: Date.now(),
        whisper: true,
      },
    ]);
    setWhisperUi("playing");
    const cleanup = () => {
      URL.revokeObjectURL(url);
      if (whisperUrlRef.current === url) whisperUrlRef.current = null;
      if (whisperAudioRef.current === audio) {
        whisperAudioRef.current = null;
        setWhisperUi("done");
      }
    };
    audio.onended = cleanup;
    audio.onerror = cleanup;
    await audio.play();
  }, []);

  useEffect(() => {
    if (!whisperSettings.enabled || !whisperToken) return;
    const poller = createWhisperPoller({
      fetchFn: (url, init) => window.fetch(url, init),
      getConfig: () => ({
        endpoint: whisperSettings.endpoint,
        token: whisperToken,
      }),
      onJob: playWhisper,
      onError: () => {},
    });
    void poller.start();
    return () => {
      poller.stop();
      stopWhisperPlayback();
    };
  }, [whisperSettings.enabled, whisperSettings.endpoint, whisperToken, playWhisper, stopWhisperPlayback]);

  const stopWhisper = useCallback(() => {
    stopWhisperPlayback();
    saveWhisper({ ...whisperSettings, enabled: false }, whisperToken);
  }, [saveWhisper, stopWhisperPlayback, whisperSettings, whisperToken]);
  const channels = useMemo<Channel[]>(
    () => [
      ...crew.channels,
      ...customChannels.filter(
        (c) => !crew.channels.some((cfg) => cfg.id === c.id),
      ),
    ],
    [crew, customChannels],
  );
  const sessionRef = useRef(session);
  useEffect(() => {
    sessionRef.current = session;
  }, [session]);
  const chatIdRef = useRef(0);
  const lastSentChatRef = useRef<{ text: string; ts: number } | null>(null);

  const appendChat = useCallback(
    (entry: Omit<ChatEntry, "id">, channelId: string) => {
      chatIdRef.current += 1;
      const full: ChatEntry = { ...entry, id: chatIdRef.current };
      setChatMessages((prev) => {
        // Same cap as persistence (100/channel): the live list must not
        // hold messages a reload would drop, and each image entry can be
        // up to ~256k chars of data URL held in the DOM.
        const next = [...prev.slice(-(MAX_STORED_PER_CHANNEL - 1)), full];
        saveChatHistory(`${crewRef.current.id}:${channelId}`, next);
        return next;
      });
    },
    [],
  );

  const sendChat = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || !channel) return;
      appendChat(
        {
          text: trimmed,
          from: sessionRef.current.displayName,
          self: true,
          time: Date.now(),
        },
        channel.id,
      );
      lastSentChatRef.current = { text: trimmed, ts: Date.now() };
      // Legacy action format: the modern {sendChat} form is suppressed
      // by VDO when the receiving page uses &hidechat (verified live);
      // {action:"sendChat", value} delivers to hidechat guests.
      bridgeRef.current?.send({ action: "sendChat", value: trimmed });
    },
    [appendChat, channel],
  );

  const sendChatImage = useCallback(
    (dataUrl: string, name: string) => {
      if (!channel) return;
      appendChat(
        {
          text: "",
          from: sessionRef.current.displayName,
          self: true,
          time: Date.now(),
          image: dataUrl,
          imageName: name,
        },
        channel.id,
      );
      bridgeRef.current?.send({
        sendData: {
          crewChatImage: {
            dataUrl,
            from: sessionRef.current.displayName,
            name,
          },
        },
      });
    },
    [appendChat, channel],
  );
  const selectedMicRef = useRef<MicSelection | null>(micSelection);
  const appliedMicRef = useRef<string | null>(null);
  const selectedCamRef = useRef<MicSelection | null>(camSelection);
  const appliedCamRef = useRef<string | null>(null);
  const lastTypingSentRef = useRef(0);

  const selectMic = useCallback((deviceId: string | null, label: string | null) => {
    const sel: MicSelection | null = deviceId
      ? { deviceId, label: label ?? "" }
      : null;
    setMicSelection(sel);
    selectedMicRef.current = sel;
    appliedMicRef.current = null;
    persistMicSelection(sel);
    // Live-switch attempt; the iframe URL also carries audiodevice= on
    // (re)join, so the choice sticks either way.
    if (deviceId && deviceId !== "default") {
      bridgeRef.current?.send({ changeAudioDevice: deviceId });
      appliedMicRef.current = deviceId;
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
    const sel: MicSelection | null = deviceId
      ? { deviceId, label: label ?? "" }
      : null;
    setCamSelection(sel);
    selectedCamRef.current = sel;
    appliedCamRef.current = null;
    persistCamSelection(sel);
    if (deviceId && deviceId !== "default") {
      bridgeRef.current?.send({ changeVideoDevice: deviceId });
      appliedCamRef.current = deviceId;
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
    setLevels({});
    peerStreamIdsRef.current = new Set();
    selfLevelStreamIdRef.current = null;
    // Drop the left channel's chat/typing from view: the idle screen has
    // no channel, so showing its history (or a stale "typing…") is wrong.
    setChatMessages([]);
    setTypingUsers({});
    lastSentChatRef.current = null;
    lastTypingSentRef.current = 0;
    setMicMuted(true);
    prefsRef.current.micMuted = true;
    setMicEnabled(false);
    setCamEnabled(false);
    prefsRef.current.camEnabled = false;
  }, [desktop, stagePopped, teardownBridge]);

  function mediaNoticeFor(reason: MediaCapReason): string {
    switch (reason) {
      case "video-cam-cap":
        return "4-camera limit — you're audio-only here.";
      case "video-publisher-cap":
        return "6-publisher limit reached — mic stays off.";
      case "voice-cam-cap":
        return "12-camera limit — you're audio-only here.";
      case "voice-publisher-cap":
        return "24-publisher limit reached — mic stays off.";
      default:
        return "Media limit reached — you stay audio-only here.";
    }
  }

  const joinChannel = useCallback(
    (next: Channel) => {
      teardownBridge();
      if (desktop && stagePopped) {
        void desktop.closeStage();
        setStagePopped(false);
      }
      setConnected(false);
      setPeers([]);
      setLevels({});
      peerStreamIdsRef.current = new Set();
      selfLevelStreamIdRef.current = null;
      setTypingUsers({});
      const history = loadChatHistory(`${crew.id}:${next.id}`);
      chatIdRef.current = history.reduce((max, e) => Math.max(max, e.id), 0);
      setChatMessages(history);
      lastSentChatRef.current = null;
      lastTypingSentRef.current = 0;
      // Every join starts media-off (chat first); enable via toggles.
      setMicEnabled(false);
      setCamEnabled(false);
      setMicMuted(true);
      prefsRef.current.micMuted = true;
      prefsRef.current.camEnabled = false;
      setChannel(next);
      saveLastChannelId(crew.id, next.id);
      // Per-channel media caps: if this channel is already at its
      // camera cap, say so now (joins always start audio-only anyway).
      const joinDecision = decideMediaPublish({
        mode: next.mode,
        presenceCount: roomCountsRef.current?.[next.id] ?? null,
        selfPublishing: false,
      });
      if (joinDecision.reason === "video-cam-cap") {
        setMediaNotice("4-camera limit — you joined audio-only.");
      } else if (!joinDecision.allowMic) {
        setMediaNotice(mediaNoticeFor(joinDecision.reason));
      }
    },
    [crew.id, desktop, stagePopped, teardownBridge],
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
      setCustomChannels(next);
      onUpdateCrew({ ...crewRef.current, customChannels: next });
    },
    [onUpdateCrew],
  );

  const createRoom = useCallback(
    (name: string, mode: ChannelMode) => {
      const trimmed = name.trim().slice(0, 40);
      if (!trimmed) return;
      const all = [
        ...crewRef.current.channels,
        ...customChannels.filter(
          (c) => !crewRef.current.channels.some((cfg) => cfg.id === c.id),
        ),
      ];
      const channel: Channel = {
        id: uniqueRoomId(trimmed, all.map((c) => c.id)),
        name: trimmed,
        mode,
      };
      persistCustomChannels([...customChannels, channel]);
      joinChannel(channel);
    },
    [customChannels, joinChannel, persistCustomChannels],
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
      persistCustomChannels(customChannels.filter((c) => c.id !== id));
    },
    [channel, crew.id, customChannels, leaveChannel, persistCustomChannels],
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
      audioDevice: micSelection?.deviceId ?? undefined,
      videoDevice: camSelection?.deviceId ?? undefined,
      micEnabled,
      camEnabled,
      audioFilters,
      aspectRatio: videoAspect ?? undefined,
      faceCrop,
    });
    void desktop.openStage({ url, title: channel.name }).then((opened) => {
      if (opened) {
        setConnected(false);
        setPeers([]);
        setLevels({});
        peerStreamIdsRef.current = new Set();
        selfLevelStreamIdRef.current = null;
        setStagePopped(true);
      } else {
        // The inline guest was already hung up above; without a pop-out
        // the user would be stranded on a dead page. Force a fresh inline
        // iframe (frameKey bump) so the guest rejoins inline.
        setInlineReloadNonce((n) => n + 1);
      }
    });
  }, [accent, audioFilters, camEnabled, camSelection, channel, crew.password, crew.room, desktop, faceCrop, layoutPreset, micEnabled, micSelection, resolvedTheme, session.displayName, stagePopped, videoAspect]);

  // Rebuild the popped-out stage with a fresh URL (mic first-enable /
  // camera toggle change publish params the popped page can't apply live).
  const repopStage = useCallback(
    async (overrides: { micEnabled?: boolean; camEnabled?: boolean }) => {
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
        audioDevice: micSelection?.deviceId ?? undefined,
        videoDevice: camSelection?.deviceId ?? undefined,
        micEnabled: overrides.micEnabled ?? micEnabled,
        camEnabled: overrides.camEnabled ?? camEnabled,
        audioFilters,
        aspectRatio: videoAspect ?? undefined,
        faceCrop,
      });
      await desktop.closeStage();
      const opened = await desktop.openStage({ url, title: channel.name });
      if (opened) {
        setConnected(false);
        setPeers([]);
        setLevels({});
        peerStreamIdsRef.current = new Set();
        selfLevelStreamIdRef.current = null;
        setStagePopped(true);
      }
    },
    [accent,
      layoutPreset,
      resolvedTheme,
      audioFilters,
      camEnabled,
      camSelection,
      channel,
      crew.password,
      crew.room,
      desktop,
      faceCrop,
      micEnabled,
      micSelection,
      session.displayName,
      stagePopped,
      videoAspect],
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
  const announcedPeerIdsRef = useRef<Set<string>>(new Set());
  const peerBaselineRef = useRef(false);
  const announcedChannelIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!channel) {
      peerBaselineRef.current = false;
      announcedPeerIdsRef.current.clear();
      announcedChannelIdRef.current = null;
      return;
    }
    // Switching straight from channel A to B (no null in between) must not
    // carry A's announced set/baseline over: a peer already announced in A
    // would never be announced joining B. Within one channel the set is
    // deliberately kept across iframe reloads (mic/cam toggles) so peers
    // are not re-announced after every reload.
    if (announcedChannelIdRef.current !== channel.id) {
      announcedChannelIdRef.current = channel.id;
      announcedPeerIdsRef.current.clear();
      peerBaselineRef.current = false;
    }
    if (!peerBaselineRef.current) {
      peers.forEach((p) => announcedPeerIdsRef.current.add(p.uuid));
      peerBaselineRef.current = true;
      return;
    }
    const fresh = peers.filter(
      (p) => p.connected && p.label && !announcedPeerIdsRef.current.has(p.uuid),
    );
    if (fresh.length === 0) return;
    fresh.forEach((p) => announcedPeerIdsRef.current.add(p.uuid));
    const announced = fresh;
    if (announced.length > 0) {
      appendChat(
        {
          text: `${announced.map((p) => p.label).join(", ")} joined ${channel.name}`,
          from: "Crew",
          self: false,
          time: Date.now(),
        },
        channel.id,
      );
    }
    if (document.hasFocus()) return;
    notify(
      `${fresh[0]?.label} joined ${channel.name}`,
      fresh.length > 1 ? `+${fresh.length - 1} more` : undefined,
    );
  }, [appendChat, peers, channel, notify]);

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

  // Attach bridge whenever the channel or stage location changes.
  useEffect(() => {
    if (!channel) return;

    appliedMicRef.current = null;
    appliedCamRef.current = null;
    const handlers = {
      onPeers: (next: VdoPeer[]) => {
        if (next.length > 0) setConnected(true);
        // Hide our own presence-director observer from the member list.
        const visible = next.filter((p) => p.label !== "CrewPresence");
        const nextIds = new Set<string>();
        for (const p of visible) {
          if (p.streamID) nextIds.add(p.streamID);
        }
        peerStreamIdsRef.current = nextIds;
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
            if (nextIds.has(id) || id === selfId) {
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
        // Remember the self streamID when unambiguous (exactly one key
        // matching no visible peer), so onPeers pruning can keep it while
        // dropping pre-reload stale keys once the ID rotates.
        const unmatched = Object.keys(next).filter(
          (id) => !peerStreamIdsRef.current.has(id),
        );
        if (unmatched.length === 1) {
          selfLevelStreamIdRef.current = unmatched[0] ?? null;
        }
        setLevels((prev) => ({ ...prev, ...next }));
      },
      onChat: (msg: VdoChatMessage) => {
        const selfName = sessionRef.current.displayName;
        const last = lastSentChatRef.current;
        // Swallow a possible self-echo of just-sent text.
        if (
          msg.from === selfName &&
          last &&
          msg.text === last.text &&
          Date.now() - last.ts < 3000
        ) {
          return;
        }
        appendChat(
          {
            text: msg.text,
            from: msg.from || "Peer",
            self: msg.from === selfName,
            time: msg.time,
            image: msg.image,
            imageName: msg.imageName,
          },
          channel.id,
        );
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
          if (applied.current !== effective.deviceId) {
            bridgeRef.current?.send({ [command]: effective.deviceId });
            applied.current = effective.deviceId;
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
          applySelection(
            selectedCamRef.current,
            cams,
            appliedCamRef,
            "changeVideoDevice",
            (adopted) => {
              selectedCamRef.current = adopted;
              setCamSelection(adopted);
              persistCamSelection(adopted);
            },
            () => {
              selectedCamRef.current = null;
              setCamSelection(null);
              persistCamSelection(null);
            },
          );
        }
      },
      onTyping: (from: string) => {
        if (from === sessionRef.current.displayName) return;
        setTypingUsers((prev) => ({ ...prev, [from]: Date.now() + 3000 }));
      },
      onJoinedRoom: () => {
        setConnected(true);
        bridgeRef.current?.send({ getLoudness: true });
        bridgeRef.current?.send({ getDeviceList: true, cib: "crew-devices" });
        // Re-apply preferences in case the connection reloaded internally.
        bridgeRef.current?.setMicMuted(prefsRef.current.micMuted);
        if (channel.mode === "video" && !prefsRef.current.camEnabled) {
          bridgeRef.current?.setCamera(false);
        }
      },
    };

    let bridge: VdoBridge | null = null;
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
    }
    if (!bridge) return;
    bridgeRef.current = bridge;

    return () => {
      bridge?.destroy();
      if (bridgeRef.current === bridge) {
        bridgeRef.current = null;
      }
    };
    // inlineReloadNonce: a forced iframe remount (pop-out failure recovery)
    // must rebind the bridge to the new iframe element.
  }, [appendChat, channel, notify, stagePopped, desktop, inlineReloadNonce]);

  const toggleMic = () => {
    if (!micEnabled) {
      // Per-channel publisher cap (see mediaCaps): never become the
      // publisher that exceeds the channel's hard bound.
      if (channel) {
        const decision = decideMediaPublish({
          mode: channel.mode,
          presenceCount: roomCountsRef.current?.[channel.id] ?? null,
          selfPublishing: micEnabled || camEnabled,
        });
        if (!decision.allowMic) {
          setMediaNotice(mediaNoticeFor(decision.reason));
          return;
        }
      }
      // First enable publishes the mic (iframe reloads via derived src,
      // or the popped stage is rebuilt with the new URL).
      setMicEnabled(true);
      setMicMuted(false);
      prefsRef.current.micMuted = false;
      if (stagePopped) void repopStage({ micEnabled: true });
      return;
    }
    const next = !micMuted;
    setMicMuted(next);
    prefsRef.current.micMuted = next;
    bridgeRef.current?.setMicMuted(next);
  };

  const toggleCam = () => {
    // Camera can be toggled in video and voice channels; idle stays off.
    if (!channel || channel.mode === "idle") return;
    const next = !camEnabled;
    if (next) {
      // Per-channel camera cap: at the cap, stay audio-only (the
      // existing videodevice=0 path) with a clear notice.
      const decision = decideMediaPublish({
        mode: channel.mode,
        presenceCount: roomCountsRef.current?.[channel.id] ?? null,
        selfPublishing: micEnabled || camEnabled,
      });
      if (!decision.allowCam) {
        setMediaNotice(mediaNoticeFor(decision.reason));
        return;
      }
    }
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
          audioDevice: micSelection?.deviceId ?? undefined,
          videoDevice: camSelection?.deviceId ?? undefined,
          micEnabled,
          camEnabled,
          audioFilters,
          aspectRatio: videoAspect ?? undefined,
          faceCrop,
        })
      : null;

  // Self is the one loudness streamID that matches no peer (when unambiguous).
  const unmatchedLevels = Object.keys(levels).filter(
    (id) => !peers.some((p) => p.streamID === id),
  );
  const selfLevel =
    unmatchedLevels.length === 1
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

  return (
    <div className={`shell${sidebarCollapsed ? " shell--collapsed" : ""}`}>
      <PresenceObserver
        key={crew.id}
        url={buildPresenceUrl({ room: crew.room, password: crew.password })}
        onCounts={setRoomCounts}
      />
      {updateInfo ? (
        <div className="update-banner" role="status">
          <span>
            Crew Crow’s v{updateInfo.version}{" "}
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
        peers={peers}
        levels={levels}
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
        selfName={session.displayName}
        onSelectChannel={joinChannel}
        onSignOut={handleSignOut}
        whisperSettings={whisperSettings}
        whisperToken={whisperToken}
        onSaveWhisper={saveWhisper}
      />
      <div className="shell__main">
        <div
          className="stage-row"
          style={{ "--chat-w": `${chatWidth}px` } as CSSProperties}
        >
          <ChatPanel
            channelName={channel?.name ?? null}
            channelKey={channel ? `${crew.id}:${channel.id}` : null}
            messages={
              whisperLines.length > 0
                ? [...chatMessages, ...whisperLines].sort(
                    (a, b) => a.time - b.time,
                  )
                : chatMessages
            }
            mentionNames={peers
              .map((p) => p.label)
              .filter((label): label is string => Boolean(label))}
            typingLabel={typingLabel}
            onTyping={onTypingActivity}
            onChatWidthChange={handleChatWidthChange}
            onChatWidthCommit={handleChatWidthCommit}
            onSend={sendChat}
            onSendImage={sendChatImage}
          />
          <div className="stage-wrap">
            <Stage
              ref={iframeRef}
              channel={channel}
              iframeSrc={iframeSrc}
              popped={stagePopped}
              frameKey={inlineReloadNonce}
              showSlotsBg={Boolean(
                channel &&
                  !camEnabled &&
                  (roomCounts?.[channel.id] ?? 1) <= 1,
              )}
            />
          </div>
        </div>
        {whisperUi !== "idle" ? (
          <div
            className={`whisper-pill${
              whisperUi === "playing" ? " whisper-pill--playing" : ""
            }`}
            role="status"
          >
            <span className="whisper-pill__bars" aria-hidden>
              <span />
              <span />
              <span />
            </span>
            <span>
              {whisperUi === "playing"
                ? "Whisper playing"
                : "Whisper finished"}
            </span>
            {whisperUi === "playing" ? (
              <button
                type="button"
                className="btn btn--ghost media-notice__close"
                onClick={stopWhisper}
              >
                Stop
              </button>
            ) : (
              <button
                type="button"
                className="btn btn--ghost media-notice__close"
                aria-label="Dismiss whisper notice"
                onClick={() => setWhisperUi("idle")}
              >
                Dismiss
              </button>
            )}
          </div>
        ) : null}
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
        <ControlBar
          channel={channel}
          micMuted={micMuted}
          camEnabled={camEnabled}
          connected={connected}
          micEnabled={micEnabled}
          selfLevel={selfLevel}
          onToggleMic={toggleMic}
          onToggleCam={toggleCam}
          onLeaveChannel={handleExplicitLeave}
          pinned={desktop ? pinned : null}
          onTogglePin={desktop ? togglePin : null}
          stagePopped={desktop ? stagePopped : null}
          onToggleStage={desktop ? toggleStage : null}
        />
      </div>
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  config,
  uniqueRoomId,
  type Channel,
  type ChannelMode,
} from "../config";
import { getDesktop } from "../lib/desktop";
import type { Session } from "../lib/invite";
import { clearSession, updateDisplayName } from "../lib/invite";
import {
  DEFAULT_AUDIO_FILTERS,
  buildPresenceUrl,
  buildStandaloneVdoLink,
  buildVdoUrl,
  createVdoBridge,
  createVdoBridgeForTransport,
  type AudioFilters,
  type VdoBridge,
  type VdoChatMessage,
  type VdoDevice,
  type VdoPeer,
} from "../lib/vdo";
import { ChatPanel } from "./ChatPanel";
import {
  loadChatHistory,
  saveChatHistory,
  type ChatEntry,
} from "../lib/chatHistory";
import { ControlBar } from "./ControlBar";
import { Sidebar } from "./Sidebar";
import { PresenceObserver } from "./PresenceObserver";
import { Stage } from "./Stage";

type Props = {
  session: Session;
  onRename: (session: Session) => void;
  onSignOut: () => void;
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

const AUDIO_FILTERS_KEY = "crew.audioFilters.v1";

const CUSTOM_CHANNELS_KEY = "crew.customChannels.v1";

function loadCustomChannels(): Channel[] {
  try {
    const raw = localStorage.getItem(CUSTOM_CHANNELS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Channel[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (c) =>
        c &&
        typeof c.id === "string" &&
        c.id &&
        typeof c.name === "string" &&
        (c.mode === "video" || c.mode === "voice"),
    );
  } catch {
    return [];
  }
}

function loadAudioFilters(): AudioFilters {
  try {
    const raw = localStorage.getItem(AUDIO_FILTERS_KEY);
    if (!raw) return DEFAULT_AUDIO_FILTERS;
    return { ...DEFAULT_AUDIO_FILTERS, ...(JSON.parse(raw) as Partial<AudioFilters>) };
  } catch {
    return DEFAULT_AUDIO_FILTERS;
  }
}

export function AppShell({ session, onRename, onSignOut }: Props) {
  const desktop = useMemo(() => getDesktop(), []);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const bridgeRef = useRef<VdoBridge | null>(null);

  const [channel, setChannel] = useState<Channel | null>(null);
  // Mic starts muted on every fresh join; the user unmutes explicitly.
  const [micMuted, setMicMuted] = useState(true);
  const [camEnabled, setCamEnabled] = useState(true);
  const [connected, setConnected] = useState(false);
  const [peers, setPeers] = useState<VdoPeer[]>([]);
  const [levels, setLevels] = useState<Record<string, number>>({});
  const [chatMessages, setChatMessages] = useState<ChatEntry[]>([]);
  const [roomCounts, setRoomCounts] = useState<Record<string, number> | null>(null);
  const [customChannels, setCustomChannels] = useState<Channel[]>(loadCustomChannels);
  const [micDevices, setMicDevices] = useState<VdoDevice[]>(loadCachedMicDevices);
  const [micSelection, setMicSelection] = useState<MicSelection | null>(loadMicSelection);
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
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem("crew.sidebarCollapsed.v1") === "1";
    } catch {
      return false;
    }
  });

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
  const prefsRef = useRef({ micMuted: true, camEnabled: true });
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
        const next = [...prev.slice(-199), full];
        saveChatHistory(channelId, next);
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
    lastSentChatRef.current = null;
    setMicMuted(true);
    prefsRef.current.micMuted = true;
  }, [desktop, stagePopped, teardownBridge]);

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
      const history = loadChatHistory(next.id);
      chatIdRef.current = history.reduce((max, e) => Math.max(max, e.id), 0);
      setChatMessages(history);
      lastSentChatRef.current = null;
      setChannel(next);
    },
    [desktop, stagePopped, teardownBridge],
  );

  const persistCustomChannels = useCallback((next: Channel[]) => {
    setCustomChannels(next);
    try {
      localStorage.setItem(CUSTOM_CHANNELS_KEY, JSON.stringify(next));
    } catch {
      // Persistence is best-effort.
    }
  }, []);

  const createRoom = useCallback(
    (name: string, mode: ChannelMode) => {
      const trimmed = name.trim().slice(0, 40);
      if (!trimmed) return;
      const all = [
        ...config.channels,
        ...customChannels.filter(
          (c) => !config.channels.some((cfg) => cfg.id === c.id),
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
        leaveChannel();
      }
      persistCustomChannels(customChannels.filter((c) => c.id !== id));
    },
    [channel, customChannels, leaveChannel, persistCustomChannels],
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
      audioDevice: micSelection?.deviceId ?? undefined,
      audioFilters,
      aspectRatio: videoAspect ?? undefined,
      faceCrop,
    });
    void desktop.openStage({ url, title: channel.name }).then((opened) => {
      if (opened) {
        setConnected(false);
        setPeers([]);
        setLevels({});
        setStagePopped(true);
      }
    });
  }, [audioFilters, channel, desktop, faceCrop, micSelection, session.displayName, stagePopped, videoAspect]);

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

  // Attach bridge whenever the channel or stage location changes.
  useEffect(() => {
    if (!channel) return;

    appliedMicRef.current = null;
    const handlers = {
      onPeers: (next: VdoPeer[]) => {
        if (next.length > 0) setConnected(true);
        // Hide our own presence-director observer from the member list.
        setPeers(next.filter((p) => p.label !== "CrewPresence"));
      },
      onLevels: (next: Record<string, number>) => {
        // Loudness only flows after room join — also a join signal if
        // joined-room-complete was missed (fast cache load race).
        setConnected(true);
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
      },
      onDevices: (all: VdoDevice[]) => {
        const mics = all.filter((d) => d.kind === "audioinput");
        if (mics.length === 0) return;
        setMicDevices(mics);
        try {
          localStorage.setItem(MIC_DEVICES_KEY, JSON.stringify(mics));
        } catch {
          // Cache is best-effort.
        }
        const sel = selectedMicRef.current;
        if (!sel || sel.deviceId === "default") return;
        const exact = mics.find((d) => d.deviceId === sel.deviceId);
        const byLabel = sel.label
          ? mics.find((d) => d.label === sel.label)
          : undefined;
        const effective = exact ?? byLabel;
        if (!effective) {
          // Stored device isn't in this session's list (other profile /
          // unplugged): fall back to system default honestly.
          selectedMicRef.current = null;
          setMicSelection(null);
          persistMicSelection(null);
          return;
        }
        if (!exact) {
          // Same device, rotated deviceId: adopt the new id by label.
          const adopted: MicSelection = {
            deviceId: effective.deviceId,
            label: effective.label,
          };
          selectedMicRef.current = adopted;
          setMicSelection(adopted);
          persistMicSelection(adopted);
        }
        if (appliedMicRef.current !== effective.deviceId) {
          bridgeRef.current?.send({ changeAudioDevice: effective.deviceId });
          appliedMicRef.current = effective.deviceId;
        }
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
  }, [appendChat, channel, stagePopped, desktop]);

  const toggleMic = () => {
    const next = !micMuted;
    setMicMuted(next);
    prefsRef.current.micMuted = next;
    bridgeRef.current?.setMicMuted(next);
  };

  const toggleCam = () => {
    if (!channel || channel.mode !== "video") return;
    const next = !camEnabled;
    setCamEnabled(next);
    prefsRef.current.camEnabled = next;
    bridgeRef.current?.setCamera(next);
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
          audioDevice: micSelection?.deviceId ?? undefined,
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

  const channels = [
    ...config.channels,
    ...customChannels.filter(
      (c) => !config.channels.some((cfg) => cfg.id === c.id),
    ),
  ];

  return (
    <div className={`shell${sidebarCollapsed ? " shell--collapsed" : ""}`}>
      <PresenceObserver url={buildPresenceUrl()} onCounts={setRoomCounts} />
      <Sidebar
        collapsed={sidebarCollapsed}
        onToggleSidebar={toggleSidebar}
        roomCounts={roomCounts}
        channels={channels}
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
        onRenameName={renameName}
        copyLink={buildStandaloneVdoLink({
          channel: channel ?? config.channels[0],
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
      />
      <div className="shell__main">
        <div className="stage-row">
          <ChatPanel
            channelName={channel?.name ?? null}
            messages={chatMessages}
            onSend={sendChat}
            onSendImage={sendChatImage}
          />
          <Stage
            ref={iframeRef}
            channel={channel}
            iframeSrc={iframeSrc}
            popped={stagePopped}
          />
        </div>
        <ControlBar
          channel={channel}
          micMuted={micMuted}
          camEnabled={camEnabled}
          connected={connected}
          selfLevel={selfLevel}
          onToggleMic={toggleMic}
          onToggleCam={toggleCam}
          onLeaveChannel={leaveChannel}
          pinned={desktop ? pinned : null}
          onTogglePin={desktop ? togglePin : null}
          stagePopped={desktop ? stagePopped : null}
          onToggleStage={desktop ? toggleStage : null}
        />
      </div>
    </div>
  );
}

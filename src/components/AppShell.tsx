import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  config,
  uniqueRoomId,
  type Channel,
  type ChannelMode,
} from "../config";
import { getDesktop } from "../lib/desktop";
import type { Session } from "../lib/invite";
import { clearSession, sha256Hex, updateDisplayName } from "../lib/invite";
import {
  DEFAULT_AUDIO_FILTERS,
  buildPresenceUrl,
  buildStandaloneVdoLink,
  buildVdoUrl,
  createVdoBridge,
  createVdoBridgeForTransport,
  type AudioFilters,
  type PresenceGuest,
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

function loadRoomCodeHash(): string {
  try {
    const local = localStorage.getItem("crew.roomCodeHash.v1");
    if (local && /^[a-f0-9]{64}$/i.test(local)) return local.toLowerCase();
  } catch {
    // Fall through to build-configured hash.
  }
  return config.guestPasswordHash;
}

function persistRoomCodeHash(hash: string): void {
  try {
    localStorage.setItem("crew.roomCodeHash.v1", hash);
  } catch {
    // Persistence is best-effort.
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

function WaitingGate({
  channelName,
  onUnlock,
  notice,
}: {
  channelName: string;
  onUnlock: (code: string) => Promise<boolean>;
  notice: string | null;
}) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (notice) {
      setError(notice);
      setPending(false);
      setCode("");
    }
  }, [notice]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!code || busy || pending) return;
    setBusy(true);
    setError(null);
    const ok = await onUnlock(code);
    setBusy(false);
    if (!ok) {
      setError("Incorrect room code.");
      setCode("");
    } else {
      // Local unlock unmounts via admitted; host-checked attempts stay
      // pending until the director reply arrives (admitted or denied).
      setPending(true);
    }
  }

  return (
    <div className="stage-waiting">
      <form className="stage-waiting__panel" onSubmit={submit}>
        <h3>Waiting room</h3>
        <p>
          You're in the lobby for {channelName}. Enter the room code to come
          in — you can chat right away, and turn on mic/camera whenever
          you're ready.
        </p>
        <input
          type="password"
          className="mic-select"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="Room code"
          autoComplete="off"
          autoFocus
          disabled={pending}
          aria-label="Room code"
        />
        {error ? (
          <p className="gate__error" role="alert">
            {error}
          </p>
        ) : null}
        <button
          type="submit"
          className="btn btn--primary"
          disabled={busy || pending || !code}
        >
          {pending ? "Checking with host…" : busy ? "Checking…" : "Enter room"}
        </button>
      </form>
    </div>
  );
}

export function AppShell({ session, onRename, onSignOut }: Props) {
  const desktop = useMemo(() => getDesktop(), []);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const bridgeRef = useRef<VdoBridge | null>(null);

  const [channel, setChannel] = useState<Channel | null>(null);
  // Mic starts muted on every fresh join; the user unmutes explicitly.
  const [micMuted, setMicMuted] = useState(true);
  // Chat-first joins: no mic/camera is published until the user enables it.
  const [micEnabled, setMicEnabled] = useState(false);
  const [camEnabled, setCamEnabled] = useState(false);
  const [connected, setConnected] = useState(false);
  const [peers, setPeers] = useState<VdoPeer[]>([]);
  const [levels, setLevels] = useState<Record<string, number>>({});
  const [chatMessages, setChatMessages] = useState<ChatEntry[]>([]);
  const [roomCounts, setRoomCounts] = useState<Record<string, number> | null>(null);
  const [customChannels, setCustomChannels] = useState<Channel[]>(loadCustomChannels);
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
  // Waiting room: media channels start locked (chat disabled) until a
  // peer already inside admits you — or immediately if you're first in.
  const [admitted, setAdmitted] = useState(false);
  const [lobbyMode, setLobbyMode] = useState(false);
  const [waitingNotice, setWaitingNotice] = useState<string | null>(null);
  const [roomCodeHash, setRoomCodeHash] = useState<string>(loadRoomCodeHash);
  const [roomCodePlain, setRoomCodePlain] = useState<string>(() => {
    try {
      return localStorage.getItem("crew.roomCode.plain.v1") || "";
    } catch {
      return "";
    }
  });
  const [presenceGuests, setPresenceGuests] = useState<PresenceGuest[]>([]);
  const presenceGuestsRef = useRef<PresenceGuest[]>([]);
  useEffect(() => {
    presenceGuestsRef.current = presenceGuests;
  }, [presenceGuests]);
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
  const prefsRef = useRef({ micMuted: true, camEnabled: false });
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
      if (channel.mode !== "idle" && !admittedRef.current) return;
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
      if (channel.mode !== "idle" && !admittedRef.current) return;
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
  const admittedRef = useRef(false);
  const lastTypingSentRef = useRef(0);
  const lastCodeJoinRef = useRef<{ label: string; ts: number } | null>(null);
  const pendingNonceRef = useRef<string | null>(null);
  const presenceControlRef = useRef<((msg: Record<string, unknown>) => void) | null>(null);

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
    lastSentChatRef.current = null;
    setMicMuted(true);
    prefsRef.current.micMuted = true;
    setMicEnabled(false);
    setCamEnabled(false);
    prefsRef.current.camEnabled = false;
    admittedRef.current = false;
    setAdmitted(false);
    setLobbyMode(false);
    setWaitingNotice(null);
    pendingNonceRef.current = null;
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
      // Every join starts media-off (chat first); enable via toggles.
      setMicEnabled(false);
      setCamEnabled(false);
      setMicMuted(true);
      prefsRef.current.micMuted = true;
      prefsRef.current.camEnabled = false;
      // Waiting room: joining a room with people in it lands in the
      // lobby (no group/no chat/no media) until the code checks out —
      // locally against a set hash, or via the host over the director
      // connection. First in (or presence unknown / idle room) skips it.
      const soloOrUnknown =
        roomCounts === null || (roomCounts[next.id] ?? 0) === 0;
      const passwordSessionOk =
        Boolean(session.passwordHash) &&
        session.passwordHash === roomCodeHash;
      const autoAdmit =
        next.mode === "idle" || soloOrUnknown || passwordSessionOk;
      admittedRef.current = autoAdmit;
      setAdmitted(autoAdmit);
      setWaitingNotice(null);
      pendingNonceRef.current = null;
      setLobbyMode(!autoAdmit);
      setChannel(next);
    },
    [desktop, roomCodeHash, roomCounts, session, stagePopped, teardownBridge],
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

  const doUnlock = useCallback(
    (plainForStore?: string) => {
      if (!channel || admittedRef.current) return;
      admittedRef.current = true;
      setAdmitted(true);
      setWaitingNotice(null);
      pendingNonceRef.current = null;
      if (plainForStore) {
        setRoomCodePlain(plainForStore);
        try {
          localStorage.setItem("crew.roomCode.plain.v1", plainForStore);
        } catch {
          // Persistence is best-effort.
        }
      }
      // Release from the lobby into the group (self joinGroup command);
      // lobbyMode stays as-is until a media toggle reloads with group=.
      bridgeRef.current?.send({ action: "joinGroup", value: channel.id });
      appendChat(
        {
          text: "You entered the room — say hello, enable mic/camera when ready",
          from: "Crew",
          self: false,
          time: Date.now(),
        },
        channel.id,
      );
    },
    [appendChat, channel],
  );

  const unlockWithCode = useCallback(
    async (code: string): Promise<boolean> => {
      if (!channel) return false;
      if (roomCodeHash && (await sha256Hex(code)) === roomCodeHash) {
        doUnlock(code);
        return true;
      }
      // No local match: ask the room over the existing connection. Any
      // admitted member whose app has the code set validates it via
      // their director observer and replies targeted.
      const nonce = Math.random().toString(36).slice(2, 10);
      pendingNonceRef.current = nonce;
      setWaitingNotice(null);
      bridgeRef.current?.send({ sendChat: `crew-code:${nonce}:${code}` });
      return true; // dispatched; resolution arrives via director reply
    },
    [channel, doUnlock, roomCodeHash],
  );

  // Host side: lobby guests' code attempts arrive via our director.
  const handleDirectorChat = useCallback(
    async (msg: { text: string; from: string }) => {
      if (!msg.text.startsWith("crew-code:")) return;
      if (!channel || channel.mode === "idle") return;
      const rest = msg.text.slice("crew-code:".length);
      const sep = rest.indexOf(":");
      if (sep < 0) return;
      const nonce = rest.slice(0, sep);
      const attempt = rest.slice(sep + 1);
      const guest =
        presenceGuestsRef.current.find(
          (g) => g.label === msg.from && g.groups.length === 0,
        ) ?? presenceGuestsRef.current.find((g) => g.label === msg.from);
      if (!guest) return;
      const valid =
        !roomCodeHash || (await sha256Hex(attempt)) === roomCodeHash;
      presenceControlRef.current?.({
        action: "sendChat",
        target: guest.streamID,
        value: `${valid ? "crew-admitted" : "crew-denied"}:${nonce}`,
      });
      if (valid) lastCodeJoinRef.current = { label: msg.from, ts: Date.now() };
      appendChat(
        {
          text: valid
            ? `${msg.from} entered the room`
            : `${msg.from} tried to enter — wrong code`,
          from: "Crew",
          self: false,
          time: Date.now(),
        },
        channel.id,
      );
    },
    [appendChat, channel, roomCodeHash],
  );

  const setRoomCode = useCallback(async (plain: string) => {
    const hash = await sha256Hex(plain);
    setRoomCodeHash(hash);
    persistRoomCodeHash(hash);
    setRoomCodePlain(plain);
    try {
      localStorage.setItem("crew.roomCode.plain.v1", plain);
    } catch {
      // Persistence is best-effort.
    }
  }, []);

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
      videoDevice: camSelection?.deviceId ?? undefined,
      micEnabled,
      camEnabled,
      groupJoin: !lobbyMode,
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
  }, [audioFilters, camEnabled, camSelection, channel, desktop, faceCrop, lobbyMode, micEnabled, micSelection, session.displayName, stagePopped, videoAspect]);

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
  useEffect(() => {
    if (!channel) {
      peerBaselineRef.current = false;
      announcedPeerIdsRef.current.clear();
      return;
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
    const last = lastCodeJoinRef.current;
    const announced = fresh.filter(
      (p) =>
        !(last && p.label === last.label && Date.now() - last.ts < 15000),
    );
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
          [...config.channels, ...customChannels].find((c) => c.id === id)?.name ??
          id;
        notify(`${name} — ${count} ${count === 1 ? "person" : "people"}`, "Someone joined");
        break;
      }
    }
  }, [roomCounts, channel, customChannels, notify]);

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
        setPeers(next.filter((p) => p.label !== "CrewPresence"));
      },
      onLevels: (next: Record<string, number>) => {
        // Loudness only flows after room join — also a join signal if
        // joined-room-complete was missed (fast cache load race).
        setConnected(true);
        setLevels((prev) => ({ ...prev, ...next }));
      },
      onAdmit: (from: string) => {
        if (channel.mode === "idle" || admittedRef.current) return;
        admittedRef.current = true;
        setAdmitted(true);
        bridgeRef.current?.send({
          sendData: { crewAdmitted: { from: sessionRef.current.displayName } },
        });
        appendChat(
          {
            text: `${from} let you in`,
            from: "Crew",
            self: false,
            time: Date.now(),
          },
          channel.id,
        );
      },
      onChat: (msg: VdoChatMessage) => {
        const selfName = sessionRef.current.displayName;
        const marker = msg.text.trim();
        if (marker.startsWith("crew-admitted:")) {
          const nonce = marker.slice("crew-admitted:".length);
          if (pendingNonceRef.current && nonce === pendingNonceRef.current) {
            doUnlock();
          }
          return;
        }
        if (marker.startsWith("crew-denied:")) {
          const nonce = marker.slice("crew-denied:".length);
          if (pendingNonceRef.current && nonce === pendingNonceRef.current) {
            pendingNonceRef.current = null;
            setWaitingNotice("Incorrect room code.");
          }
          return;
        }
        // Code attempts are transport, not chat — never render/persist them.
        if (msg.text.startsWith("crew-code:")) return;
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
  }, [appendChat, channel, doUnlock, notify, stagePopped, desktop]);

  const toggleMic = () => {
    if (channel && channel.mode !== "idle" && !admittedRef.current) return;
    if (!micEnabled) {
      // First enable publishes the mic (iframe reloads via derived src).
      setLobbyMode(false);
      setMicEnabled(true);
      setMicMuted(false);
      prefsRef.current.micMuted = false;
      return;
    }
    const next = !micMuted;
    setMicMuted(next);
    prefsRef.current.micMuted = next;
    bridgeRef.current?.setMicMuted(next);
  };

  const toggleCam = () => {
    if (!channel || channel.mode !== "video") return;
    if (!admittedRef.current) return;
    const next = !camEnabled;
    setCamEnabled(next);
    prefsRef.current.camEnabled = next;
    if (next) setLobbyMode(false);
    // Reload via derived iframeSrc applies videodevice on/off.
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
          videoDevice: camSelection?.deviceId ?? undefined,
          micEnabled,
          camEnabled,
          groupJoin: !lobbyMode,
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

  const waitingGuests = presenceGuests.filter(
    (g) =>
      g.groups.length === 0 &&
      g.label !== session.displayName &&
      g.label !== "CrewPresence",
  );

  const typingNames = Object.keys(typingUsers).filter(
    (n) => n !== session.displayName,
  );
  const typingLabel =
    typingNames.length === 0
      ? null
      : typingNames.length === 1
        ? `${typingNames[0]} is typing…`
        : `${typingNames[0]} and ${typingNames.length - 1} more typing…`;

  const channels = [
    ...config.channels,
    ...customChannels.filter(
      (c) => !config.channels.some((cfg) => cfg.id === c.id),
    ),
  ];

  return (
    <div className={`shell${sidebarCollapsed ? " shell--collapsed" : ""}`}>
      <PresenceObserver
        url={buildPresenceUrl()}
        onCounts={setRoomCounts}
        onGuests={setPresenceGuests}
        onDirectorChat={handleDirectorChat}
        controlRef={presenceControlRef}
      />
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
        videoDevices={videoDevices}
        selectedCamId={camSelection?.deviceId ?? null}
        onSelectCam={selectCam}
        onRenameName={renameName}
        waitingGuests={waitingGuests}
        roomCodePlain={roomCodePlain}
        onSetRoomCode={setRoomCode}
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
            typingLabel={typingLabel}
            onTyping={onTypingActivity}
            admitted={admitted}
            onSend={sendChat}
            onSendImage={sendChatImage}
          />
          <div className="stage-wrap">
            <Stage
              ref={iframeRef}
              channel={channel}
              iframeSrc={iframeSrc}
              popped={stagePopped}
            />
            {channel && !admitted && channel.mode !== "idle" ? (
              <WaitingGate
                channelName={channel.name}
                onUnlock={unlockWithCode}
                notice={waitingNotice}
              />
            ) : null}
          </div>
        </div>
        <ControlBar
          channel={channel}
          micMuted={micMuted}
          camEnabled={camEnabled}
          connected={connected}
          micEnabled={micEnabled}
          admitted={admitted}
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

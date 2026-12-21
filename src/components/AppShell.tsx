import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { config, type Channel } from "../config";
import { getDesktop } from "../lib/desktop";
import type { Session } from "../lib/invite";
import { clearSession } from "../lib/invite";
import {
  buildVdoUrl,
  createVdoBridge,
  createVdoBridgeForTransport,
  type VdoBridge,
  type VdoDevice,
  type VdoPeer,
} from "../lib/vdo";
import { ControlBar } from "./ControlBar";
import { Sidebar } from "./Sidebar";
import { Stage } from "./Stage";

type Props = {
  session: Session;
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

function loadMicSelection(): string | null {
  try {
    return localStorage.getItem(MIC_SELECTION_KEY) || null;
  } catch {
    return null;
  }
}

export function AppShell({ session, onSignOut }: Props) {
  const desktop = useMemo(() => getDesktop(), []);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const bridgeRef = useRef<VdoBridge | null>(null);

  const [channel, setChannel] = useState<Channel | null>(null);
  const [micMuted, setMicMuted] = useState(false);
  const [camEnabled, setCamEnabled] = useState(true);
  const [connected, setConnected] = useState(false);
  const [peers, setPeers] = useState<VdoPeer[]>([]);
  const [levels, setLevels] = useState<Record<string, number>>({});
  const [micDevices, setMicDevices] = useState<VdoDevice[]>(loadCachedMicDevices);
  const [selectedMicId, setSelectedMicId] = useState<string | null>(loadMicSelection);
  const [pinned, setPinned] = useState(false);
  const [stagePopped, setStagePopped] = useState(false);

  // Latest control preferences for the bridge's joined-room callback,
  // which is attached once per connection.
  const prefsRef = useRef({ micMuted: false, camEnabled: true });
  const selectedMicRef = useRef<string | null>(selectedMicId);
  const appliedMicRef = useRef<string | null>(null);

  const selectMic = useCallback((id: string | null) => {
    setSelectedMicId(id);
    selectedMicRef.current = id;
    appliedMicRef.current = null;
    try {
      if (id) localStorage.setItem(MIC_SELECTION_KEY, id);
      else localStorage.removeItem(MIC_SELECTION_KEY);
    } catch {
      // Persistence is best-effort.
    }
    // Live-switch attempt; the iframe URL also carries audiodevice= on
    // (re)join, so the choice sticks either way.
    if (id && id !== "default") {
      bridgeRef.current?.send({ changeAudioDevice: id });
      appliedMicRef.current = id;
    }
  }, []);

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
    setMicMuted(false);
    prefsRef.current.micMuted = false;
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
      setChannel(next);
    },
    [desktop, stagePopped, teardownBridge],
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
      audioDevice: selectedMicRef.current ?? undefined,
    });
    void desktop.openStage({ url, title: channel.name }).then((opened) => {
      if (opened) {
        setConnected(false);
        setPeers([]);
        setLevels({});
        setStagePopped(true);
      }
    });
  }, [channel, desktop, session.displayName, stagePopped]);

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
      onPeers: setPeers,
      onLevels: (next: Record<string, number>) => {
        setLevels((prev) => ({ ...prev, ...next }));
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
        const selected = selectedMicRef.current;
        if (
          selected &&
          selected !== "default" &&
          appliedMicRef.current !== selected &&
          mics.some((d) => d.deviceId === selected)
        ) {
          bridgeRef.current?.send({ changeAudioDevice: selected });
          appliedMicRef.current = selected;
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
  }, [channel, stagePopped, desktop]);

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
          audioDevice: selectedMicId ?? undefined,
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

  return (
    <div className="shell">
      <Sidebar
        channels={config.channels}
        activeChannelId={channel?.id ?? null}
        peers={peers}
        levels={levels}
        selfLevel={selfLevel}
        micDevices={micDevices}
        selectedMicId={selectedMicId}
        onSelectMic={selectMic}
        selfName={session.displayName}
        onSelectChannel={joinChannel}
        onSignOut={handleSignOut}
      />
      <div className="shell__main">
        <Stage
          ref={iframeRef}
          channel={channel}
          iframeSrc={iframeSrc}
          popped={stagePopped}
        />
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

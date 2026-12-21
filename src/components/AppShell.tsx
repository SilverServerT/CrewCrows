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
  type VdoPeer,
} from "../lib/vdo";
import { ControlBar } from "./ControlBar";
import { Sidebar } from "./Sidebar";
import { Stage } from "./Stage";

type Props = {
  session: Session;
  onSignOut: () => void;
};

export function AppShell({ session, onSignOut }: Props) {
  const desktop = useMemo(() => getDesktop(), []);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const bridgeRef = useRef<VdoBridge | null>(null);

  const [channel, setChannel] = useState<Channel | null>(null);
  const [micMuted, setMicMuted] = useState(false);
  const [camEnabled, setCamEnabled] = useState(true);
  const [connected, setConnected] = useState(false);
  const [peers, setPeers] = useState<VdoPeer[]>([]);
  const [pinned, setPinned] = useState(false);
  const [stagePopped, setStagePopped] = useState(false);

  // Latest control preferences for the bridge's joined-room callback,
  // which is attached once per connection.
  const prefsRef = useRef({ micMuted: false, camEnabled: true });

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
    });
    void desktop.openStage({ url, title: channel.name }).then((opened) => {
      if (opened) {
        setConnected(false);
        setPeers([]);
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

    const handlers = {
      onPeers: setPeers,
      onJoinedRoom: () => {
        setConnected(true);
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
      ? buildVdoUrl({ displayName: session.displayName, channel })
      : null;

  return (
    <div className="shell">
      <Sidebar
        channels={config.channels}
        activeChannelId={channel?.id ?? null}
        peers={peers}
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

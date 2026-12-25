import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Channel } from "../config";
import type { Crew } from "../lib/crews";
import type { CrewDesktop } from "../lib/desktop";
import { isObsVirtualCamera } from "../lib/obsCamera";
import {
  isLegacyScreenShareInGroup,
  isScreenShareLabel,
  isScreenStreamActive,
  screenGroupFor,
  screenShareLabel,
  type PresenceScreenStream,
  type VdoDevice,
  type VdoPeer,
} from "../lib/vdo";
import { buildScreenFeedUrl } from "../lib/viewTiles";

export type ScreenShareMode = "native" | "obs";

export type ActiveScreenShare = {
  streamID: string;
  label: string;
  own: boolean;
};

export type ScreenSharePreviewInfo = {
  label: string;
  url: string;
  own: boolean;
};

/** Picker-cancel/no-track grace before auto-resetting an inactive share. */
export const SCREEN_SHARE_CANCEL_GRACE_MS = 15_000;

type Args = {
  channel: Channel | null;
  crew: Crew;
  displayName: string;
  desktop: CrewDesktop | null;
  presenceScreenStreams: Record<string, PresenceScreenStream>;
  presenceStreamVideo?: Record<string, boolean> | null;
  visiblePeers: VdoPeer[];
  videoDevices: VdoDevice[];
  setMediaNotice: (notice: string | null) => void;
};

export function useScreenShare({
  channel,
  crew,
  displayName,
  desktop,
  presenceScreenStreams,
  presenceStreamVideo,
  visiblePeers,
  videoDevices,
  setMediaNotice,
}: Args) {
  // Screen/window live share + watching a peer's share inside a code
  // channel. `screenSharing` is what we announce in presence; the
  // dedicated hidden screen guest (&screenshare) opens the OS/browser
  // picker on load, so sharing is only ever started by the explicit
  // ControlBar click.
  const [screenSharing, setScreenSharing] = useState(false);
  const screenSharingRef = useRef(false);
  const screenModeRef = useRef<ScreenShareMode | null>(null);
  // Hidden dedicated screen publisher guest: "native" = VDO &screenshare
  // display capture; "obs" = OBS Virtual Camera published as a second
  // camera stream. The main webcam/chat guest is never reloaded or changed.
  const [screenMode, setScreenMode] = useState<ScreenShareMode | null>(null);
  const [screenObsDeviceId, setScreenObsDeviceId] = useState<string | null>(
    null,
  );
  const [screenSession, setScreenSession] = useState(0);
  // The session whose source was chosen; choosing may take a while.
  const [pickedSession, setPickedSession] = useState<number | null>(null);
  const presenceScreenStreamsRef = useRef(presenceScreenStreams);
  useEffect(() => {
    presenceScreenStreamsRef.current = presenceScreenStreams;
  }, [presenceScreenStreams]);
  const screenPopoutOpenRef = useRef(false);
  const screenPopoutUrlRef = useRef<string | null>(null);

  const resetScreenShare = useCallback(() => {
    screenSharingRef.current = false;
    screenModeRef.current = null;
    setScreenSharing(false);
    setScreenMode(null);
    setScreenObsDeviceId(null);
    screenPopoutOpenRef.current = false;
    screenPopoutUrlRef.current = null;
    if (desktop) {
      void desktop.closeScreenWindow().catch(() => {});
      void desktop.disarmScreenShare().catch(() => {});
    }
  }, [desktop]);

  useEffect(() => {
    if (!desktop) return;
    return desktop.onScreenShareResult(({ purpose, status }) => {
      if (purpose !== "share") return;
      if (!screenSharingRef.current || screenModeRef.current !== "native") return;
      if (status === "started") {
        setPickedSession(screenSession);
        return;
      }
      resetScreenShare();
      setMediaNotice(
        status === "cancelled"
          ? "Screen share cancelled — no screen selected."
          : status === "misused"
            ? "Sharing was stopped: the call page asked in an unexpected way."
            : "Screen share didn't start. Try again.",
      );
    });
  }, [desktop, screenSession, resetScreenShare, setMediaNotice]);

  // Picker-cancel / no-track fallback: the hidden screen guest can join
  // the room in screenshare URL mode without ever producing a track
  // (user cancelled the OS/browser picker, or stopped capture without a
  // VDO event). If its presence stays inactive after a grace window,
  // stop claiming we are sharing and tell the user.
  useEffect(() => {
    if (!screenSharing || !channel || channel.mode === "idle") return;
    if (desktop && screenMode === "native" && pickedSession !== screenSession) {
      return;
    }
    const timer = window.setTimeout(() => {
      if (!screenSharingRef.current) return;
      const ownLower = screenShareLabel(displayName).toLowerCase();
      const screenGroup = screenGroupFor(channel.id);
      const ownPresence = Object.values(
        presenceScreenStreamsRef.current,
      ).find(
        (s) =>
          (s.label ?? "").toLowerCase() === ownLower &&
          (s.groups.includes(channel.id) || s.groups.includes(screenGroup)),
      );
      if (!ownPresence) return;
      if (!isScreenStreamActive(ownPresence)) {
        resetScreenShare();
        setMediaNotice("Screen share cancelled — no screen selected.");
      }
    }, SCREEN_SHARE_CANCEL_GRACE_MS);
    return () => window.clearTimeout(timer);
  }, [
    screenSharing,
    screenMode,
    screenSession,
    pickedSession,
    desktop,
    channel,
    displayName,
    resetScreenShare,
    setMediaNotice,
  ]);

  const toggleShareWindow = useCallback(() => {
    if (!channel) return;
    if (channel.mode === "idle") {
      setMediaNotice("Screen sharing needs a voice or video channel.");
      return;
    }
    if (screenSharingRef.current && screenModeRef.current === "native") {
      // Unmount the dedicated screen-share guest; the main camera/chat
      // guest is never reloaded. Also closes the screen pop-out window.
      resetScreenShare();
      return;
    }
    if (screenSharingRef.current) {
      // Switching from OBS share to native screenshare: replace guest.
      screenSharingRef.current = false;
      setScreenSharing(false);
    }
    screenSharingRef.current = true;
    screenModeRef.current = "native";
    const open = () => {
      // Clicked again while arming: the owner took it back.
      if (!screenSharingRef.current || screenModeRef.current !== "native") return;
      setScreenSharing(true);
      setScreenMode("native");
      setScreenObsDeviceId(null);
      setScreenSession((n) => n + 1);
    };
    if (!desktop) {
      open();
      return;
    }
    // The hidden guest asks as soon as it loads, so arm first.
    const notStarted = () => {
      resetScreenShare();
      setMediaNotice("Screen share didn't start. Try again.");
    };
    void desktop
      .armScreenShare("share")
      .then((armed) => (armed ? open() : notStarted()), notStarted);
  }, [channel, desktop, resetScreenShare, setMediaNotice]);

  // Active screen share (own or remote) → label + stream ID for the
  // compact chat preview and the dedicated pop-out feed window.
  const activeScreenShare = useMemo(() => {
    if (!channel) return null;
    const ownLabel = screenShareLabel(displayName);
    const ownLower = ownLabel.toLowerCase();
    const screenGroup = screenGroupFor(channel.id);
    const inChannel = Object.entries(presenceScreenStreams)
      .filter(
        ([, s]) =>
          s.groups.includes(channel.id) || s.groups.includes(screenGroup),
      )
      .map(([id, s]) => ({ id, ...s }));
    const ownPresence = inChannel.find(
      (s) => (s.label ?? "").toLowerCase() === ownLower,
    );
    const ownPeer = visiblePeers.find(
      (p) => p.streamID && (p.label ?? "").toLowerCase() === ownLower,
    );
    if (screenSharing) {
      if (ownPresence) {
        return isScreenStreamActive(ownPresence)
          ? { streamID: ownPresence.id, label: ownLabel, own: true }
          : null;
      }
      // Own guest hasn't appeared in the director reply yet; only use
      // our peer stream while we are actively sharing.
      return ownPeer?.streamID
        ? { streamID: ownPeer.streamID, label: ownLabel, own: true }
        : null;
    }
    const remotePresence = inChannel.find(
      (s) =>
        (s.label ?? "").toLowerCase() !== ownLower &&
        isScreenStreamActive(s),
    );
    const remotePeer = visiblePeers.find(
      (p) =>
        p.streamID &&
        isScreenShareLabel(p.label) &&
        (p.label ?? "").toLowerCase() !== ownLower &&
        presenceStreamVideo?.[p.streamID] === true,
    );
    const remoteId = remotePresence?.id ?? remotePeer?.streamID ?? null;
    if (!remoteId) return null;
    return {
      streamID: remoteId,
      label: remotePresence?.label ?? remotePeer?.label ?? "Screen",
      own: false,
    };
  }, [
    channel,
    presenceScreenStreams,
    presenceStreamVideo,
    screenSharing,
    visiblePeers,
    displayName,
  ]);

  const legacyScreenShareActive = useMemo(
    () =>
      Boolean(
        channel &&
          isLegacyScreenShareInGroup(presenceScreenStreams, channel.id),
      ),
    [channel, presenceScreenStreams],
  );

  const screenSharePreview = useMemo(() => {
    if (!activeScreenShare) return null;
    return {
      label: activeScreenShare.label,
      own: activeScreenShare.own,
      url: buildScreenFeedUrl({
        room: crew.room,
        password: crew.password,
        streamID: activeScreenShare.streamID,
        preview: true,
      }),
    };
  }, [activeScreenShare, crew.room, crew.password]);

  const openScreenPopout = useCallback(() => {
    if (!desktop || !channel || !activeScreenShare) return;
    const url = buildScreenFeedUrl({
      room: crew.room,
      password: crew.password,
      streamID: activeScreenShare.streamID,
    });
    screenPopoutOpenRef.current = true;
    screenPopoutUrlRef.current = url;
    void desktop
      .openScreenWindow({
        url,
        title: `Crew screen · ${channel.name}`,
      })
      .catch(() => {});
  }, [desktop, channel, activeScreenShare, crew.room, crew.password]);

  // Keep an open screen pop-out in sync: reuse/update it when the active
  // share changes (including switching shares), and close it when the
  // active share clears (remote stop, channel switch, leave).
  useEffect(() => {
    if (!desktop) {
      screenPopoutOpenRef.current = false;
      screenPopoutUrlRef.current = null;
      return;
    }
    if (!activeScreenShare || !channel) {
      screenPopoutOpenRef.current = false;
      if (screenPopoutUrlRef.current !== null) {
        screenPopoutUrlRef.current = null;
        void desktop.closeScreenWindow().catch(() => {});
      }
      return;
    }
    if (!screenPopoutOpenRef.current) return;
    const url = buildScreenFeedUrl({
      room: crew.room,
      password: crew.password,
      streamID: activeScreenShare.streamID,
    });
    if (screenPopoutUrlRef.current === url) return;
    screenPopoutUrlRef.current = url;
    void desktop
      .openScreenWindow({
        url,
        title: `Crew screen · ${channel.name}`,
      })
      .catch(() => {});
  }, [desktop, activeScreenShare, channel, crew.room, crew.password]);

  const obsCamDevice = useMemo(
    () => videoDevices.find((d) => isObsVirtualCamera(d.label)),
    [videoDevices],
  );
  const obsCamSharing = Boolean(screenMode === "obs" && screenSharing);

  // OBS Virtual Camera fallback: publish OBS as a SEPARATE hidden guest
  // (second camera stream) — the main webcam/camera selection is untouched.
  const toggleObsScreenShare = () => {
    if (!channel || channel.mode === "idle") {
      setMediaNotice("OBS screen sharing needs a voice or video channel.");
      return;
    }
    if (screenSharingRef.current && screenModeRef.current === "obs") {
      resetScreenShare();
      setMediaNotice("Stopped OBS screen share.");
      return;
    }
    if (!obsCamDevice) {
      setMediaNotice(
        "OBS Virtual Camera not found — in OBS start Virtual Camera, then try again.",
      );
      return;
    }
    if (screenSharingRef.current) {
      // Replace native screenshare guest with the OBS screen guest.
      screenSharingRef.current = false;
      setScreenSharing(false);
    }
    screenSharingRef.current = true;
    screenModeRef.current = "obs";
    setScreenSharing(true);
    setScreenMode("obs");
    setScreenObsDeviceId(obsCamDevice.deviceId);
    setScreenSession((n) => n + 1);
    setMediaNotice(
      "OBS screen sharing on — capture a window in OBS and start Virtual Camera. Your camera stays separate.",
    );
  };

  return {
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
  };
}

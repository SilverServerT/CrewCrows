import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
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
import type { VdoBridge, VdoPeer } from "../lib/vdo";

export type PeerVolumeMenuState = { name: string; x: number; y: number };

type Options = {
  bridgeRef: RefObject<VdoBridge | null>;
  visibleHumanPeers: VdoPeer[];
  visibleHumanPeersRef: RefObject<VdoPeer[]>;
  connected: boolean;
  stagePopped: boolean;
};

/** Playback volume per person: stored choice, applying it, and its menu. */
export function usePeerVolumes({
  bridgeRef,
  visibleHumanPeers,
  visibleHumanPeersRef,
  connected,
  stagePopped,
}: Options) {
  const [peerVolumes, setPeerVolumes] = useState<PeerVolumesMap>(() =>
    loadPeerVolumes(),
  );
  const peerVolumesRef = useRef(peerVolumes);
  const appliedPeerVolumesRef = useRef<Map<string, number>>(new Map());
  const [peerVolumeMenu, setPeerVolumeMenu] = useState<PeerVolumeMenuState | null>(
    null,
  );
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
    [bridgeRef],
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
    [bridgeRef, visibleHumanPeersRef],
  );
  const togglePeerMute = useCallback(
    (name: string) =>
      updatePeerVolume(name, {
        muted: !peerVolumePrefFor(peerVolumesRef.current, name).muted,
      }),
    [updatePeerVolume],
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
  useEffect(() => {
    if (!connected) return;
    applyPeerVolumes(visibleHumanPeers, peerVolumes);
  }, [connected, stagePopped, visibleHumanPeers, peerVolumes, applyPeerVolumes]);
  // A (re)joined guest starts at full volume: forget what was applied.
  const reapplyPeerVolumes = useCallback(
    () => {
      appliedPeerVolumesRef.current.clear();
      applyPeerVolumes(
        visibleHumanPeersRef.current,
        peerVolumesRef.current,
        true,
      );
    },
    [applyPeerVolumes, visibleHumanPeersRef],
  );
  const closePeerVolumeMenu = useCallback(() => setPeerVolumeMenu(null), []);

  return {
    peerVolumes,
    mutedPeerLabels,
    peerVolumeMenu,
    openPeerVolumeMenu,
    closePeerVolumeMenu,
    updatePeerVolume,
    togglePeerMute,
    reapplyPeerVolumes,
  };
}

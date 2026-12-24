import { useEffect, useMemo, useState } from "react";
import { APP_VERSION } from "../branding";
import { createThrottle } from "../lib/agentJobLimits";
import type { CrewDesktop } from "../lib/desktop";
import {
  CREW_COMPAT,
  PeerVersionTracker,
  createPersonNotices,
  isNewerThanOurs,
  outdatedNotice,
  peerVersionMark,
  type CrewVersion,
  type CrewVersionMessage,
} from "../lib/peerVersion";
import type { VdoPeer } from "../lib/vdo";

const OURS: CrewVersion = { app: APP_VERSION, compat: CREW_COMPAT };
const UPDATE_CHECK_GAP_MS = 10 * 60 * 1000;
const SOURCE_BUILD_NOTICE =
  "Someone here uses a newer CrewCrows version. This build doesn't update itself, so update it by hand.";

// Per app run, not per shell: a crew switch mounts a new shell.
const firstNoticeFor = createPersonNotices();
const allowUpdateCheck = createThrottle(UPDATE_CHECK_GAP_MS);
const allowSourceBuildNotice = createThrottle(Number.POSITIVE_INFINITY);

/**
 * Exchange app versions with the peers of a channel, mark outdated ones and
 * look for an own update when someone runs a newer version.
 */
export function usePeerVersions({
  send,
  channelId,
  peers,
  desktop,
  notify,
}: {
  /** Send to one connection. Must not change: the tracker keeps the first. */
  send: (uuid: string, message: CrewVersionMessage) => void;
  channelId: string | null;
  /** People shown in this channel. */
  peers: VdoPeer[];
  desktop: CrewDesktop | null;
  notify: (text: string) => void;
}) {
  const [change, setChange] = useState(0);
  const [tracker] = useState(
    () =>
      new PeerVersionTracker({
        ours: OURS,
        send,
        onChange: () => setChange((n) => n + 1),
      }),
  );

  // Versions belong to the connections of this channel.
  useEffect(() => () => tracker.reset(), [tracker, channelId]);

  const versionMarks = useMemo(() => {
    void change;
    const marks: Record<string, string> = {};
    for (const { uuid } of peers) {
      const mark = peerVersionMark(tracker.statusOf(uuid), OURS);
      if (mark) marks[uuid] = mark;
    }
    return marks;
  }, [tracker, peers, change]);

  useEffect(() => {
    const names = peers
      .filter((p) => versionMarks[p.uuid] && firstNoticeFor(p.label ?? ""))
      .map((p) => p.label ?? "");
    if (names.length > 0) notify(outdatedNotice(names));
  }, [peers, versionMarks, notify]);

  useEffect(() => {
    if (!desktop) return;
    const newer = peers.some(({ uuid }) => {
      const status = tracker.statusOf(uuid);
      return status.kind === "known" && isNewerThanOurs(status, OURS);
    });
    if (!newer || !allowUpdateCheck()) return;
    // Only a hint to look: the updater decides from its own feed.
    desktop
      .checkForUpdate()
      .then(({ status }) => {
        if (status === "unavailable" && allowSourceBuildNotice()) {
          notify(SOURCE_BUILD_NOTICE);
        }
      })
      .catch(() => {
        // The regular hourly check still runs.
      });
  }, [tracker, peers, change, desktop, notify]);

  return { versionTracker: tracker, versionMarks };
}

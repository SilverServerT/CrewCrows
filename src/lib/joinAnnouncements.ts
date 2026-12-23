/**
 * Dedupe "X joined <channel>" announcements by a stable human identity
 * (normalized display label within a channel) instead of transient VDO
 * peer UUIDs. A reconnect or stream rotation can hand the same person a
 * new UUID; a short grace window keeps that from producing a second line
 * while still announcing genuinely new people.
 */

export const JOIN_ANNOUNCEMENT_GRACE_MS = 60_000;

export type JoinAnnouncementPeer = {
  uuid: string;
  label?: string;
  connected?: boolean;
};

export type AnnouncedPeerRecord = {
  uuid: string;
  label: string;
  lastSeenAt: number;
  /** Set while the label is absent from the connected peer list. */
  absentSince?: number;
};

export type JoinAnnouncementState = {
  channelId: string | null;
  baselined: boolean;
  /** Keyed by normalized label (`trim().toLowerCase()`). */
  peers: Record<string, AnnouncedPeerRecord>;
};

export type ObserveJoinPeersInput = {
  channelId: string | null;
  peers: readonly JoinAnnouncementPeer[];
  /** Our own display name — never announced as a join. */
  selfName?: string | null;
  now: number;
  graceMs?: number;
};

export type ObserveJoinPeersResult = {
  state: JoinAnnouncementState;
  /** Newly joined peers, one per normalized label, safe to announce. */
  fresh: Array<{ uuid: string; label: string }>;
};

export function createJoinAnnouncementState(): JoinAnnouncementState {
  return { channelId: null, baselined: false, peers: {} };
}

export function normalizePeerLabel(label: string | null | undefined): string {
  return (label ?? "").trim().toLowerCase();
}

/**
 * Collapse duplicate entries for the same person (briefly reported as two
 * streams/UUIDs) into one representative, preferring a connected stream.
 */
function currentPeersByLabel(
  peers: readonly JoinAnnouncementPeer[],
): Map<string, { uuid: string; label: string; connected: boolean }> {
  const out = new Map<
    string,
    { uuid: string; label: string; connected: boolean }
  >();
  for (const peer of peers) {
    const label = (peer.label ?? "").trim();
    const key = normalizePeerLabel(label);
    if (!key) continue;
    const connected = peer.connected !== false;
    const existing = out.get(key);
    if (!existing) {
      out.set(key, { uuid: peer.uuid, label, connected });
    } else if (connected && !existing.connected) {
      out.set(key, { uuid: peer.uuid, label, connected });
    }
  }
  return out;
}

export function observeJoinPeers(
  state: JoinAnnouncementState,
  input: ObserveJoinPeersInput,
): ObserveJoinPeersResult {
  const { channelId, now } = input;
  const graceMs = input.graceMs ?? JOIN_ANNOUNCEMENT_GRACE_MS;

  if (!channelId) {
    return { state: createJoinAnnouncementState(), fresh: [] };
  }

  const switchedChannel = state.channelId !== channelId;
  const base = switchedChannel ? createJoinAnnouncementState() : state;
  const selfKey = normalizePeerLabel(input.selfName);
  const current = currentPeersByLabel(input.peers);

  if (!base.baselined) {
    // First snapshot (including after a channel switch): everyone already
    // visible is "existing" and must not announce. Mark all labeled
    // entries (connected or not), matching the original baseline behavior.
    const peers: Record<string, AnnouncedPeerRecord> = {};
    for (const [key, entry] of current) {
      peers[key] = { uuid: entry.uuid, label: entry.label, lastSeenAt: now };
    }
    return {
      state: { channelId, baselined: true, peers },
      fresh: [],
    };
  }

  // Expire records that have been absent longer than the grace window so a
  // genuine return after a long absence announces again.
  const peers: Record<string, AnnouncedPeerRecord> = {};
  for (const [key, record] of Object.entries(base.peers)) {
    const entry = current.get(key);
    if (entry?.connected) {
      peers[key] = record; // checked/refreshed below
      continue;
    }
    const absentSince = record.absentSince ?? now;
    if (now - absentSince > graceMs) continue;
    peers[key] = { ...record, absentSince };
  }

  const fresh: Array<{ uuid: string; label: string }> = [];
  for (const [key, entry] of current) {
    if (!entry.connected) continue;
    if (key === selfKey) continue;
    const known = peers[key];
    if (known) {
      // Known identity re-appearing: same UUID/duplicate stream, or a
      // reconnect within the grace window is suppressed. If it was
      // actually gone past the grace window, treat it as a new join.
      if (
        known.absentSince !== undefined &&
        now - known.absentSince > graceMs
      ) {
        peers[key] = { uuid: entry.uuid, label: entry.label, lastSeenAt: now };
        fresh.push({ uuid: entry.uuid, label: entry.label });
      } else {
        peers[key] = { uuid: entry.uuid, label: entry.label, lastSeenAt: now };
      }
      continue;
    }
    peers[key] = { uuid: entry.uuid, label: entry.label, lastSeenAt: now };
    fresh.push({ uuid: entry.uuid, label: entry.label });
  }

  return {
    state: { channelId, baselined: true, peers },
    fresh,
  };
}

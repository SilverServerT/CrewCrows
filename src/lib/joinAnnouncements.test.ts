import { describe, expect, it } from "vitest";
import {
  createJoinAnnouncementState,
  JOIN_ANNOUNCEMENT_GRACE_MS,
  normalizePeerLabel,
  observeJoinPeers,
} from "./joinAnnouncements";

const T0 = 1_000_000;

describe("joinAnnouncements", () => {
  it("normalizes display labels by trimming and lowercasing", () => {
    expect(normalizePeerLabel("  Bella  ")).toBe("bella");
    expect(normalizePeerLabel(null)).toBe("");
  });

  it("suppresses existing peers on the first baseline snapshot", () => {
    const result = observeJoinPeers(createJoinAnnouncementState(), {
      channelId: "general",
      peers: [{ uuid: "u1", label: "Bella", connected: true }],
      now: T0,
    });
    expect(result.fresh).toEqual([]);
    expect(result.state.baselined).toBe(true);
    expect(Object.keys(result.state.peers)).toEqual(["bella"]);
  });

  it("announces a genuinely new peer once", () => {
    const first = observeJoinPeers(createJoinAnnouncementState(), {
      channelId: "general",
      peers: [{ uuid: "u1", label: "Bella", connected: true }],
      now: T0,
    });
    const second = observeJoinPeers(first.state, {
      channelId: "general",
      peers: [
        { uuid: "u1", label: "Bella", connected: true },
        { uuid: "u2", label: "Maya", connected: true },
      ],
      now: T0 + 1000,
    });
    expect(second.fresh).toEqual([{ uuid: "u2", label: "Maya" }]);
    const third = observeJoinPeers(second.state, {
      channelId: "general",
      peers: [
        { uuid: "u1", label: "Bella", connected: true },
        { uuid: "u2", label: "Maya", connected: true },
      ],
      now: T0 + 2000,
    });
    expect(third.fresh).toEqual([]);
  });

  it("suppresses a new UUID for the same label within the grace window", () => {
    const baseline = observeJoinPeers(createJoinAnnouncementState(), {
      channelId: "general",
      peers: [],
      now: T0,
    });
    const joined = observeJoinPeers(baseline.state, {
      channelId: "general",
      peers: [{ uuid: "u1", label: "Bella", connected: true }],
      now: T0 + 1000,
    });
    expect(joined.fresh).toHaveLength(1);

    // Bella's VDO stream rotates → new uuid, same person, still connected.
    const rotated = observeJoinPeers(joined.state, {
      channelId: "general",
      peers: [{ uuid: "u2", label: "Bella", connected: true }],
      now: T0 + 2000,
    });
    expect(rotated.fresh).toEqual([]);

    // She briefly drops out and reconnects with another uuid 10s later.
    const dropped = observeJoinPeers(rotated.state, {
      channelId: "general",
      peers: [],
      now: T0 + 3000,
    });
    const reconnected = observeJoinPeers(dropped.state, {
      channelId: "general",
      peers: [{ uuid: "u3", label: " BELLA ", connected: true }],
      now: T0 + 10_000,
    });
    expect(reconnected.fresh).toEqual([]);
  });

  it("re-announces after a long absence beyond the grace window", () => {
    const baseline = observeJoinPeers(createJoinAnnouncementState(), {
      channelId: "general",
      peers: [],
      now: T0,
    });
    const joined = observeJoinPeers(baseline.state, {
      channelId: "general",
      peers: [{ uuid: "u1", label: "Bella", connected: true }],
      now: T0 + 1000,
    });
    const left = observeJoinPeers(joined.state, {
      channelId: "general",
      peers: [],
      now: T0 + 2000,
    });
    const returned = observeJoinPeers(left.state, {
      channelId: "general",
      peers: [{ uuid: "u2", label: "bella", connected: true }],
      now: T0 + 2000 + JOIN_ANNOUNCEMENT_GRACE_MS + 1,
    });
    expect(returned.fresh).toEqual([{ uuid: "u2", label: "bella" }]);
  });

  it("dedupes multiple stream entries for one person in the same list", () => {
    const baseline = observeJoinPeers(createJoinAnnouncementState(), {
      channelId: "general",
      peers: [],
      now: T0,
    });
    const joined = observeJoinPeers(baseline.state, {
      channelId: "general",
      peers: [
        { uuid: "u1a", label: "Bella", connected: false },
        { uuid: "u1b", label: "bella", connected: true },
        { uuid: "u2", label: "Maya", connected: true },
      ],
      now: T0 + 1000,
    });
    expect(joined.fresh).toEqual([
      { uuid: "u1b", label: "bella" },
      { uuid: "u2", label: "Maya" },
    ]);
    expect(Object.keys(joined.state.peers)).toHaveLength(2);
  });

  it("still announces distinct labels joining at the same time", () => {
    const baseline = observeJoinPeers(createJoinAnnouncementState(), {
      channelId: "general",
      peers: [{ uuid: "u1", label: "Bella", connected: true }],
      now: T0,
    });
    const joined = observeJoinPeers(baseline.state, {
      channelId: "general",
      peers: [
        { uuid: "u1", label: "Bella", connected: true },
        { uuid: "u2", label: "Maya", connected: true },
        { uuid: "u3", label: "Sam", connected: true },
      ],
      now: T0 + 1000,
    });
    expect(joined.fresh.map((p) => p.label)).toEqual(["Maya", "Sam"]);
  });

  it("resets on channel switch and baselines the new channel", () => {
    const general = observeJoinPeers(createJoinAnnouncementState(), {
      channelId: "general",
      peers: [{ uuid: "u1", label: "Bella", connected: true }],
      now: T0,
    });
    const moved = observeJoinPeers(general.state, {
      channelId: "voice",
      peers: [{ uuid: "u1", label: "Bella", connected: true }],
      now: T0 + 1000,
    });
    expect(moved.fresh).toEqual([]);
    expect(moved.state.channelId).toBe("voice");
    expect(moved.state.baselined).toBe(true);

    // A new person in the new channel still announces.
    const voiceJoin = observeJoinPeers(moved.state, {
      channelId: "voice",
      peers: [
        { uuid: "u1", label: "Bella", connected: true },
        { uuid: "u2", label: "Maya", connected: true },
      ],
      now: T0 + 2000,
    });
    expect(voiceJoin.fresh.map((p) => p.label)).toEqual(["Maya"]);
  });

  it("never announces our own display name", () => {
    const baseline = observeJoinPeers(createJoinAnnouncementState(), {
      channelId: "general",
      peers: [],
      selfName: "Silver",
      now: T0,
    });
    const joined = observeJoinPeers(baseline.state, {
      channelId: "general",
      peers: [
        { uuid: "self", label: " silver ", connected: true },
        { uuid: "u2", label: "Maya", connected: true },
      ],
      selfName: "Silver",
      now: T0 + 1000,
    });
    expect(joined.fresh).toEqual([{ uuid: "u2", label: "Maya" }]);
  });

  it("resets cleanly when channel becomes null", () => {
    const baseline = observeJoinPeers(createJoinAnnouncementState(), {
      channelId: "general",
      peers: [{ uuid: "u1", label: "Bella", connected: true }],
      now: T0,
    });
    const reset = observeJoinPeers(baseline.state, {
      channelId: null,
      peers: [],
      now: T0 + 1000,
    });
    expect(reset.fresh).toEqual([]);
    expect(reset.state).toEqual(createJoinAnnouncementState());
  });
});

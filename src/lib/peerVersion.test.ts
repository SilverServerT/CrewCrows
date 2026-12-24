import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_VERSION_WAIT_MS,
  CREW_COMPAT,
  MAX_WAITING_JOBS,
  MIN_AGENT_COMPAT,
  VERSION_GRACE_MS,
  VERSION_SEND_DELAYS_MS,
  PeerVersionTracker,
  compareVersions,
  createPersonNotices,
  isNewerThanOurs,
  isOlderThanOurs,
  isVersionedGuest,
  outdatedNotice,
  parseCrewVersion,
  peerVersionMark,
  type AgentVersionGate,
  type CrewVersion,
} from "./peerVersion";
import { APP_VERSION } from "../branding";
import pkg from "../../package.json";

const OURS: CrewVersion = { app: "1.24.0", compat: 1 };
const peer = (uuid: string, label = uuid, connected = true) => ({
  uuid,
  label,
  connected,
});

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("our own version", () => {
  it("comes from package.json and is valid itself", () => {
    expect(APP_VERSION).toBe(pkg.version);
    expect(parseCrewVersion({ app: APP_VERSION, compat: CREW_COMPAT })).not.toBeNull();
    expect(CREW_COMPAT).toBeGreaterThanOrEqual(MIN_AGENT_COMPAT);
  });
});

describe("parseCrewVersion", () => {
  it("reads a valid message and drops extra fields", () => {
    expect(
      parseCrewVersion({ app: "1.24.0", compat: 1, ask: true, url: "https://x" }),
    ).toEqual({ app: "1.24.0", compat: 1, ask: true });
    expect(parseCrewVersion({ app: "2.0.0-beta.1", compat: 0 })).toEqual({
      app: "2.0.0-beta.1",
      compat: 0,
      ask: false,
    });
  });

  it.each([
    null,
    undefined,
    "1.24.0",
    7,
    [],
    {},
    { app: "1.24.0" },
    { compat: 1 },
    { app: 1.24, compat: 1 },
    { app: "", compat: 1 },
    { app: "1.24", compat: 1 },
    { app: "v1.24.0", compat: 1 },
    { app: " 1.24.0", compat: 1 },
    { app: "1.24.0\n", compat: 1 },
    { app: "1.24.0 https://evil", compat: 1 },
    { app: "99999.0.0", compat: 1 },
    { app: `1.24.0-${"a".repeat(40)}`, compat: 1 },
    { app: "1.24.0", compat: "1" },
    { app: "1.24.0", compat: -1 },
    { app: "1.24.0", compat: 1.5 },
    { app: "1.24.0", compat: Number.NaN },
    { app: "1.24.0", compat: Number.POSITIVE_INFINITY },
    { app: "1.24.0", compat: 10_001 },
    { app: "1.24.0", compat: 1, ask: "yes" },
  ])("rejects %j", (value) => {
    expect(parseCrewVersion(value)).toBeNull();
  });
});

describe("comparing", () => {
  it("orders versions by number, with a pre-release before its release", () => {
    expect(compareVersions("1.9.0", "1.10.0")).toBeLessThan(0);
    expect(compareVersions("2.0.0", "1.99.99")).toBeGreaterThan(0);
    expect(compareVersions("1.24.0", "1.24.0")).toBe(0);
    expect(compareVersions("1.24.0-beta.1", "1.24.0")).toBeLessThan(0);
  });

  it("lets compat decide first who is older", () => {
    expect(isOlderThanOurs({ app: "1.23.0", compat: 1 }, OURS)).toBe(true);
    expect(isOlderThanOurs({ app: "1.24.0", compat: 0 }, OURS)).toBe(true);
    expect(isOlderThanOurs({ app: "1.23.0", compat: 2 }, OURS)).toBe(false);
    expect(isOlderThanOurs(OURS, OURS)).toBe(false);
  });

  it("calls a peer newer on a higher compat or a newer app", () => {
    expect(isNewerThanOurs({ app: "1.24.0", compat: 2 }, OURS)).toBe(true);
    expect(isNewerThanOurs({ app: "1.24.1", compat: 1 }, OURS)).toBe(true);
    expect(isNewerThanOurs(OURS, OURS)).toBe(false);
    expect(isNewerThanOurs({ app: "1.23.0", compat: 1 }, OURS)).toBe(false);
  });
});

describe("isVersionedGuest", () => {
  it("leaves out helper, screen and agent guests, and unnamed pages", () => {
    expect(isVersionedGuest(peer("u", "Ann"))).toBe(true);
    for (const label of ["CrewPresence", "Ann (screen)", "Nova (voice)", "ollama", ""]) {
      expect(isVersionedGuest(peer("u", label)), label).toBe(false);
    }
  });
});

/** Two trackers joined by an in-memory channel that can be closed. */
function pair(theirs: CrewVersion = OURS) {
  const link = { open: true, sent: 0 };
  const a: PeerVersionTracker = new PeerVersionTracker({
    ours: OURS,
    send: (uuid, message) => {
      link.sent += 1;
      expect(uuid).toBe("B");
      if (link.open) queueMicrotask(() => b.receive("A", { crewVersion: message }));
    },
  });
  const b: PeerVersionTracker = new PeerVersionTracker({
    ours: theirs,
    send: (uuid, message) => {
      link.sent += 1;
      expect(uuid).toBe("A");
      if (link.open) queueMicrotask(() => a.receive("B", { crewVersion: message }));
    },
  });
  return { a, b, link };
}

describe("exchange between two apps", () => {
  const settle = () => vi.advanceTimersByTimeAsync(60_000);

  it.each(["a first", "b first"])("both learn it, %s, without a loop", async (order) => {
    const { a, b, link } = pair({ app: "1.25.0", compat: 2 });
    const joins = [() => a.setPeers([peer("B")]), () => b.setPeers([peer("A")])];
    if (order === "b first") joins.reverse();
    joins[0]();
    await vi.advanceTimersByTimeAsync(3_000);
    joins[1]();
    await settle();
    expect(a.statusOf("B")).toEqual({ kind: "known", app: "1.25.0", compat: 2 });
    expect(b.statusOf("A")).toEqual({ kind: "known", ...OURS });
    expect(link.sent).toBeLessThanOrEqual(4);
    const before = link.sent;
    await vi.advanceTimersByTimeAsync(600_000);
    expect(link.sent).toBe(before);
  });

  it("retries while the channel is closed, then stops", async () => {
    const { a, b, link } = pair();
    link.open = false;
    a.setPeers([peer("B")]);
    b.setPeers([peer("A")]);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(a.statusOf("B").kind).toBe("unknown");
    link.open = true;
    await settle();
    expect(a.statusOf("B").kind).toBe("known");
    expect(b.statusOf("A").kind).toBe("known");
  });

  it("sends a bounded number of messages to a peer that never answers", async () => {
    const send = vi.fn();
    const tracker = new PeerVersionTracker({ ours: OURS, send });
    tracker.setPeers([peer("old", "Bob")]);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(send).toHaveBeenCalledTimes(VERSION_SEND_DELAYS_MS.length);
    expect(send).toHaveBeenCalledWith("old", { ...OURS, ask: true });
    // Its first message shows the channel is open: one more round, no more.
    for (let i = 0; i < 20; i += 1) {
      tracker.receive("old", { crewChat: { text: "hi" } });
      await vi.advanceTimersByTimeAsync(60_000);
    }
    expect(send).toHaveBeenCalledTimes(2 * VERSION_SEND_DELAYS_MS.length);
  });

  it("answers only questions, and a flood of them slowly", () => {
    const send = vi.fn();
    const tracker = new PeerVersionTracker({ ours: OURS, send });
    tracker.receive("B", { crewVersion: { ...OURS } });
    expect(send).not.toHaveBeenCalled();
    for (let i = 0; i < 50; i += 1) {
      tracker.receive("B", { crewVersion: { ...OURS, ask: true } });
    }
    expect(send).toHaveBeenCalledTimes(1);
    // The answer is no question, so two apps cannot keep each other busy.
    expect(send).toHaveBeenCalledWith("B", OURS);
  });

  it("survives a transport that throws", () => {
    const tracker = new PeerVersionTracker({
      ours: OURS,
      send: () => {
        throw new Error("closed");
      },
    });
    expect(() => tracker.setPeers([peer("B")])).not.toThrow();
  });

  it("asks again after our own guest rejoined", async () => {
    const send = vi.fn();
    const tracker = new PeerVersionTracker({ ours: OURS, send });
    tracker.setPeers([peer("B")]);
    tracker.receive("B", { crewVersion: OURS });
    send.mockClear();
    tracker.rejoined();
    expect(send).toHaveBeenCalledWith("B", { ...OURS, ask: true });
    // Known already: one message tells the new connection, no retries.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(tracker.statusOf("B").kind).toBe("known");
  });

  it("does not write to helper guests, nor to one whose name is not known yet", () => {
    const send = vi.fn();
    const tracker = new PeerVersionTracker({ ours: OURS, send });
    tracker.setPeers([
      peer("p", "CrewPresence"),
      peer("s", "Ann (screen)"),
      { uuid: "n", connected: true },
      peer("c", "Ann", false),
    ]);
    expect(send).not.toHaveBeenCalled();
    tracker.setPeers([peer("n", "Ann")]);
    expect(send.mock.calls.map(([uuid]) => uuid)).toEqual(["n"]);
  });
});

describe("what is known about a connection", () => {
  const make = () => {
    const onChange = vi.fn();
    const tracker = new PeerVersionTracker({ ours: OURS, send: () => {}, onChange });
    return { tracker, onChange };
  };

  it("is bound to the connection, not to a name in the message", () => {
    const { tracker } = make();
    tracker.setPeers([peer("u1", "Ann"), peer("u2", "Bob")]);
    tracker.receive("u1", { crewVersion: { ...OURS, from: "Bob", uuid: "u2" } });
    expect(tracker.statusOf("u1").kind).toBe("known");
    expect(tracker.statusOf("u2").kind).toBe("unknown");
  });

  it("is dropped when the peer leaves or reconnects", () => {
    const { tracker } = make();
    tracker.setPeers([peer("u1")]);
    tracker.receive("u1", { crewVersion: OURS });
    tracker.setPeers([]);
    expect(tracker.statusOf("u1").kind).toBe("unknown");
    tracker.setPeers([peer("u1")]);
    expect(tracker.statusOf("u1").kind).toBe("unknown");
  });

  it("keeps a version that arrives before the peer is listed", () => {
    const { tracker } = make();
    tracker.receive("u1", { crewVersion: OURS });
    tracker.setPeers([]);
    tracker.setPeers([peer("u1")]);
    expect(tracker.statusOf("u1").kind).toBe("known");
  });

  it("calls a Crew peer old only after the grace time", async () => {
    const { tracker, onChange } = make();
    tracker.setPeers([peer("u1")]);
    await vi.advanceTimersByTimeAsync(5_000);
    tracker.receive("u1", { crewRooms: {} });
    await vi.advanceTimersByTimeAsync(VERSION_GRACE_MS - 1);
    expect(tracker.statusOf("u1").kind).toBe("unknown");
    onChange.mockClear();
    await vi.advanceTimersByTimeAsync(1);
    expect(tracker.statusOf("u1").kind).toBe("old");
    expect(onChange).toHaveBeenCalledTimes(1);
    tracker.receive("u1", { crewVersion: OURS });
    expect(tracker.statusOf("u1").kind).toBe("known");
  });

  it("never calls a silent browser guest old", async () => {
    const { tracker } = make();
    tracker.setPeers([peer("web", "Carl")]);
    tracker.receive("web", { somethingElse: 1 });
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(tracker.statusOf("web").kind).toBe("unknown");
  });

  it("treats a malformed version as none", async () => {
    const { tracker } = make();
    tracker.receive("u1", { crewVersion: { app: "9", compat: "9" } });
    expect(tracker.statusOf("u1").kind).toBe("unknown");
    await vi.advanceTimersByTimeAsync(VERSION_GRACE_MS);
    expect(tracker.statusOf("u1").kind).toBe("old");
  });

  it("forgets everything on reset", async () => {
    const { tracker, onChange } = make();
    tracker.setPeers([peer("u1")]);
    tracker.receive("u1", { crewChat: {} });
    tracker.reset();
    onChange.mockClear();
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(onChange).not.toHaveBeenCalled();
    expect(tracker.statusOf("u1").kind).toBe("unknown");
  });
});

describe("gate for agent jobs from peers", () => {
  const make = () => {
    const tracker = new PeerVersionTracker({ ours: OURS, send: () => {} });
    const seen: AgentVersionGate[] = [];
    return { tracker, seen, answer: (gate: AgentVersionGate) => void seen.push(gate) };
  };

  it("lets a compatible connection through at once", () => {
    const { tracker, seen, answer } = make();
    tracker.receive("u1", { crewVersion: { app: "1.0.0", compat: MIN_AGENT_COMPAT } });
    tracker.gateAgentJob("u1", answer);
    expect(seen).toEqual(["run"]);
  });

  it("refuses a connection below the minimum, whatever its app version", () => {
    const { tracker, seen, answer } = make();
    tracker.receive("u1", { crewVersion: { app: "9.0.0", compat: MIN_AGENT_COMPAT - 1 } });
    tracker.gateAgentJob("u1", answer);
    expect(seen).toEqual(["update"]);
  });

  it("waits briefly for a peer that just joined", async () => {
    const { tracker, seen, answer } = make();
    tracker.receive("u1", { crewAgentJob: {} });
    tracker.gateAgentJob("u1", answer);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(seen).toEqual([]);
    tracker.receive("u1", { crewVersion: OURS });
    expect(seen).toEqual(["run"]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(seen).toEqual(["run"]);
  });

  it("asks to retry while unknown and to update once known to be old", async () => {
    const { tracker, seen, answer } = make();
    tracker.receive("u1", { crewAgentJob: {} });
    tracker.gateAgentJob("u1", answer);
    await vi.advanceTimersByTimeAsync(AGENT_VERSION_WAIT_MS);
    expect(seen).toEqual(["retry"]);
    await vi.advanceTimersByTimeAsync(VERSION_GRACE_MS);
    tracker.gateAgentJob("u1", answer);
    expect(seen).toEqual(["retry", "update"]);
  });

  it("uses the relaying connection, not the original asker", () => {
    const { tracker, seen, answer } = make();
    tracker.receive("relay", { crewVersion: OURS });
    tracker.receive("asker", { crewVersion: { app: "1.24.0", compat: 0 } });
    tracker.gateAgentJob("relay", answer);
    tracker.gateAgentJob("asker", answer);
    expect(seen).toEqual(["run", "update"]);
  });

  it("does not run a job without a connection id", () => {
    const { tracker, seen, answer } = make();
    tracker.gateAgentJob(null, answer);
    expect(seen).toEqual(["retry"]);
  });

  it("drops waiting jobs when the peer leaves or we leave", async () => {
    const { tracker, seen, answer } = make();
    tracker.setPeers([peer("u1"), peer("u2")]);
    tracker.gateAgentJob("u1", answer);
    tracker.gateAgentJob("u2", answer);
    tracker.setPeers([peer("u2")]);
    tracker.reset();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(seen).toEqual([]);
  });

  it("limits how many jobs wait", () => {
    const { tracker, seen, answer } = make();
    for (let i = 0; i < MAX_WAITING_JOBS + 1; i += 1) tracker.gateAgentJob("u1", answer);
    expect(seen).toEqual(["retry"]);
  });
});

describe("marks and notices", () => {
  it("marks old and older peers in plain words", () => {
    expect(peerVersionMark({ kind: "unknown" }, OURS)).toBeNull();
    expect(peerVersionMark({ kind: "known", ...OURS }, OURS)).toBeNull();
    expect(peerVersionMark({ kind: "known", app: "1.25.0", compat: 2 }, OURS)).toBeNull();
    expect(peerVersionMark({ kind: "old" }, OURS)).toContain("older CrewCrows version");
    expect(peerVersionMark({ kind: "old" }, OURS)).toContain("agents");
    const mark = peerVersionMark({ kind: "known", app: "1.23.0", compat: 1 }, OURS);
    expect(mark).toContain("1.23.0");
    expect(mark).not.toContain("agents");
  });

  it("names who is outdated in one short notice", () => {
    expect(outdatedNotice(["Bob"])).toMatch(/^Bob uses an older CrewCrows version\./);
    expect(outdatedNotice(["Bob", "Ann"])).toMatch(/^Bob and 1 other person use /);
    expect(outdatedNotice(["Bob", "Ann", "Cy"])).toMatch(/^Bob and 2 others use /);
  });

  it("allows one notice per person per session, across reconnects", () => {
    const first = createPersonNotices();
    expect(first(" Bob ")).toBe(true);
    expect(first("bob")).toBe(false);
    expect(first("Ann")).toBe(true);
    expect(first("")).toBe(false);
  });

  it("stops giving notices when a peer keeps inventing names", () => {
    const first = createPersonNotices(3);
    expect(["a", "b", "c", "d", "a"].map(first)).toEqual([true, true, true, false, false]);
  });
});

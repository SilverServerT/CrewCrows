import { describe, expect, it } from "vitest";
import type { Channel } from "../config";
import { parseCrewAgentResult } from "./agentJobs";
import { parseCrewAgentStatus } from "./agentStatus";
import type { ChatEntry } from "./chatHistory";
import { unreadInfoForEntries } from "./chatRead";
import { mergeChatCatchup } from "./chatSync";
import { parseCrewHotBuild } from "./hotload";
import { PEER_CLOCK_SLACK_MS, peerTime } from "./peerTime";
import { mergeRoomCatalog } from "./roomCatalog";
import { VdoPeerTracker, type VdoChatMessage } from "./vdo";

const YEAR = 365 * 86_400_000;
const later = () => Date.now() + YEAR;

describe("peerTime", () => {
  it("takes the past and a clock that is slightly ahead, nothing else", () => {
    expect(peerTime(5, 100)).toBe(5);
    expect(peerTime(100 + PEER_CLOCK_SLACK_MS, 100)).toBe(100 + PEER_CLOCK_SLACK_MS);
    expect(peerTime(101 + PEER_CLOCK_SLACK_MS, 100)).toBeUndefined();
    for (const bad of [0, -1, NaN, Infinity, "5", null]) {
      expect(peerTime(bad, 100)).toBeUndefined();
    }
  });
});

describe("times from the future", () => {
  it("push no real chat messages out during catch-up", () => {
    const now = Date.now();
    const local: ChatEntry[] = Array.from({ length: 100 }, (_, i) => ({
      id: i + 1,
      uid: `real-${i}`,
      text: `real ${i}`,
      from: "Maya",
      self: false,
      time: now - 1000 * (100 - i),
    }));
    const incoming = Array.from({ length: 40 }, (_, i) => ({
      uid: `later-${i}`,
      text: `later ${i}`,
      from: "Sam",
      time: later(),
    }));
    const merged = mergeChatCatchup(local, incoming);
    expect(merged.added).toBe(0);
    expect(merged.entries.map((e) => e.text)).toEqual(local.map((e) => e.text));
  });

  it("become the time of arrival for live messages, answers, status and builds", () => {
    const seen: VdoChatMessage[] = [];
    new VdoPeerTracker({ onChat: (m) => seen.push(m) }).handle({
      chat: { msg: "hi", label: "Sam", time: later() },
    });
    const times = [
      seen[0]?.time,
      parseCrewAgentResult({ jobId: "job-aaaa1111", from: "Bot", owner: "Sam", text: "x", ts: later() })?.ts,
      parseCrewAgentStatus({ from: "Sam", kind: "thinking", detail: "", ts: later() })?.ts,
      parseCrewHotBuild({ from: "Sam", topic: "x", buildId: "a".repeat(16), action: "publish", ts: later() })?.ts,
    ];
    for (const time of times) {
      expect(time).toBeGreaterThan(0);
      expect(time).toBeLessThanOrEqual(Date.now());
    }
  });

  const room = (repo: string, updatedAt: number): Channel => ({
    id: "site",
    name: "Site",
    mode: "code",
    project: { repoUrl: `https://example.com/${repo}.git`, defaultBranch: "main", updatedAt },
  });
  const merge = (channels: Channel[], theirs: Channel) =>
    mergeRoomCatalog(
      { channels, customChannels: [] },
      { from: "Sam", ts: Date.now(), rooms: [theirs] },
    );

  it("do not replace a room's project", () => {
    const merged = merge([room("mine", Date.now())], room("theirs", later()));
    expect(merged.channels[0]?.project?.repoUrl).toBe("https://example.com/mine.git");
  });

  it("do not stay in a new room, nor block later changes where already stored", () => {
    expect(merge([], room("theirs", later())).customChannels[0]?.project?.updatedAt).toBeUndefined();
    const repaired = merge([room("stuck", later())], room("fixed", Date.now()));
    // Not blocked: the owner is asked about it.
    expect(repaired.projectChanges[0]?.next.repoUrl).toBe("https://example.com/fixed.git");
  });
});

describe("a wrong time that was stored before", () => {
  const now = Date.now();
  const line = (id: number, text: string, time: number): ChatEntry => ({
    id,
    text,
    time,
    from: "Sam",
    self: false,
  });
  const stored = [
    line(1, "one", now - 5000),
    line(2, "ahead", now + 400 * 86_400_000),
    line(3, "two", now - 3000),
  ];

  it("no longer keeps that message below newer ones", () => {
    const merged = mergeChatCatchup(stored, [{ from: "Kim", text: "three", time: now - 1000 }]);
    expect(merged.entries.map((e) => e.text)).toEqual(["one", "ahead", "two", "three"]);
    // The stored time stays: this computer's own clock may be the wrong one.
    expect(merged.entries[1].time).toBe(stored[1].time);
  });

  it("puts one that was already sorted last back after its neighbour", () => {
    const merged = mergeChatCatchup(
      [stored[0], stored[2], stored[1]],
      [{ from: "Kim", text: "three", time: now - 1000 }],
    );
    expect(merged.entries.map((e) => e.text)).toEqual(["one", "two", "ahead", "three"]);
  });

  it("keeps that place whatever the messages say", () => {
    for (let i = 0; i < 40; i += 1) {
      const lines = [line(1, `first ${i}`, now - 5000), line(2, `ahead ${i}`, now + 400 * 86_400_000)];
      const merged = mergeChatCatchup(lines, [{ from: "Kim", text: "last", time: now - 1000 }]);
      expect(merged.entries.map((e) => e.text)).toEqual([`first ${i}`, `ahead ${i}`, "last"]);
    }
  });

  it("is not unread for ever", () => {
    expect(unreadInfoForEntries(stored, now, "Alex").count).toBe(0);
    expect(unreadInfoForEntries(stored, now - 4000, "Alex").count).toBe(1);
  });
});

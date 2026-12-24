import { describe, expect, it } from "vitest";
import { withAgentStatus, withPeerAnnouncement } from "./agentPresence";
import { buildAgentRoster } from "./agentRoster";
import type { ConnectionEntry } from "./connections";
import { buildSharedAgentDetail } from "./sharedAgents";

const connection = (id: string, shared: boolean) =>
  ({
    id,
    name: id,
    agentName: id,
    kind: "llm",
    url: "http://127.0.0.1:1/",
    templateId: "ollama",
    model: "m",
    enabled: true,
    shared,
  }) as ConnectionEntry;

const status = (detail: string, ts: number) => ({
  from: "Bella",
  kind: "thinking" as const,
  detail,
  ts,
});

const detail = (name: string) =>
  buildSharedAgentDetail({ name, model: "m", agentId: "conn-1" });

describe("peer announcements", () => {
  it("replaces a renamed agent and keeps the newer of two", () => {
    const first = withPeerAnnouncement({}, status(detail("Old"), 10));
    const renamed = withPeerAnnouncement(first, status(detail("New"), 20));
    expect(Object.values(renamed).map((e) => e.detail)).toEqual([detail("New")]);
    expect(withPeerAnnouncement(renamed, status(detail("Old"), 15))).toBe(renamed);
  });

  it("drops stale activity badges when one arrives", () => {
    const stale = { Carl: { ...status("working", 0), from: "Carl" } };
    const next = withAgentStatus(stale, status("working", Date.now()));
    expect(Object.keys(next)).toEqual(["Bella"]);
  });
});

describe("agent roster", () => {
  it("lists only shared own agents as shared, and peers beside them", () => {
    const roster = buildAgentRoster({
      connections: [connection("Open", true), connection("Private", false)],
      idsWithSecret: new Set(),
      crewId: "crew",
      displayName: "Me",
      agentShare: { enabled: false, connectionId: "", crewId: "" },
      ownSharedLabel: null,
      peerSharedAnnouncements: withPeerAnnouncement(
        {},
        status(detail("Theirs"), Date.now()),
      ),
    });
    expect(roster.sharedAgents.map((a) => a.agent).sort()).toEqual(["Open", "Theirs"]);
    expect(roster.peerSharedAgentsForRoom.map((a) => a.agent)).toEqual(["Theirs"]);
    expect(roster.localMentionAgents.map((a) => a.name)).toEqual(["Open", "Private"]);
    expect(roster.sidebarAgents.map((a) => [a.name, a.shared])).toEqual([
      ["Open", true],
      ["Private", false],
      ["Theirs", true],
    ]);
  });
});

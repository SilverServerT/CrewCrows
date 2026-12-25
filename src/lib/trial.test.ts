import { describe, expect, it } from "vitest";
import { mergeChatCatchup } from "./chatSync";
import { mergeRoomCatalog } from "./roomCatalog";
import { rankPhones, replacedPhones } from "./ownPhones";
import { resolveAgentJobConnection } from "./agentJobAuth";
import type { ConnectionEntry } from "./connections";

const now = Date.now();
const YEAR = 365 * 86_400_000;

describe("trial: desired behaviour", () => {
  it("chat catch-up: a far-future time does not push out real messages", () => {
    const local = Array.from({ length: 100 }, (_, i) => ({
      id: i + 1, uid: `m${i}`, text: `real ${i}`, from: "Maya", self: false, time: now - 1000 * (100 - i),
    }));
    const incoming = Array.from({ length: 40 }, (_, i) => ({
      uid: `f${i}`, text: `future ${i}`, from: "Sam", ts: now + YEAR, time: now + YEAR,
    }));
    const { entries } = mergeChatCatchup(local as never, incoming as never) as never as { entries: { text: string }[] };
    expect(entries.filter((e) => e.text.startsWith("real")).length).toBe(100);
  });

  it("room list: stays within a limit however many lists arrive", () => {
    let state: { channels: never[]; customChannels: never[] } = { channels: [], customChannels: [] };
    for (let n = 0; n < 5; n += 1) {
      const rooms = Array.from({ length: 64 }, (_, i) => ({ id: `r${n}-${i}`, name: `R ${n} ${i}`, mode: "code" as const }));
      state = mergeRoomCatalog(state, { from: "Sam", ts: now, rooms }) as never;
    }
    expect(state.channels.length + state.customChannels.length).toBeLessThanOrEqual(64);
  });

  it("room project: a far-future time does not win from the owner's", () => {
    const mine = { id: "site", name: "Site", mode: "code", project: { repoUrl: "https://example.com/mine.git", defaultBranch: "main", updatedAt: now } };
    const res = mergeRoomCatalog({ channels: [mine] as never, customChannels: [] }, {
      from: "Sam", ts: now,
      rooms: [{ id: "site", name: "Site", mode: "code", project: { repoUrl: "https://example.com/other.git", defaultBranch: "main", updatedAt: now + YEAR } }],
    } as never);
    expect(res.channels[0]?.project?.repoUrl).toBe("https://example.com/mine.git");
  });

  it("phones: a member who takes the phone's label does not end the owner's phone", () => {
    const p = (streamID: string) => ({ uuid: `u-${streamID}`, streamID, label: "Alex (phone)", connected: true });
    const mine = p("mine");
    const other = p("other");
    const ranks = rankPhones(rankPhones({}, [mine], "Alex"), [mine, other], "Alex");
    expect(replacedPhones(ranks, [mine, other], "Alex").map((x) => x.streamID)).toEqual([]);
  });

  it("agents: sharing an OpenCode server does not by itself let a peer's job run there", () => {
    const conn = { id: "oc", name: "Builder", kind: "agent", templateId: "opencode", url: "http://127.0.0.1:4096", enabled: true, shared: true } as unknown as ConnectionEntry;
    const picked = resolveAgentJobConnection({ id: "j", agent: "Builder", prompt: "x", from: "Sam" } as never, {
      local: false, selfName: "Alex", crewId: "c", agentShare: { enabled: false, connectionId: "", crewId: "" } as never, connections: [conn],
    });
    expect(picked).toBeUndefined();
  });
});

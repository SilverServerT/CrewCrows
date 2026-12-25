import { describe, expect, it } from "vitest";
import { isOwnMessage, speakerName } from "./speakerName";
import { VdoPeerTracker } from "./vdo";

describe("speakerName", () => {
  it("keeps the name in the message when it fits the connection", () => {
    expect(speakerName("My_Name", "My Name")).toBe("My_Name");
    expect(speakerName("Zoë", " zoë ")).toBe("Zoë");
    expect(speakerName("🐦", "🐦")).toBe("🐦");
  });

  it("knows a name again after VDO.Ninja rewrote its signs", () => {
    expect(speakerName("<3 Kim", "&lt;3 Kim")).toBe("<3 Kim");
    expect(speakerName("&lt;3 Kim", "&lt;3 Kim")).toBe("<3 Kim");
    expect(speakerName('Kim "K" Lee', "Kim &quot;K&quot; Lee")).toBe('Kim "K" Lee');
    expect(speakerName("Alex", "&lt;3 Kim")).toBe("<3 Kim");
  });

  it("shows the connection's name when the message says another one", () => {
    expect(speakerName("Alex", "Sam")).toBe("Sam");
    expect(speakerName("", "Sam (phone)")).toBe("Sam (phone)");
    expect(speakerName("🐦", "🦊")).toBe("🦊");
  });

  it("keeps the message's name while the connection has none", () => {
    expect(speakerName("Alex", undefined)).toBe("Alex");
    expect(speakerName("Alex", "  ")).toBe("Alex");
  });
});

describe("isOwnMessage", () => {
  it("is never true for something that came on a connection", () => {
    expect(isOwnMessage({ from: "Alex" }, "Alex")).toBe(true);
    expect(isOwnMessage({ from: "Alex", sender: "u1" }, "Alex")).toBe(false);
    expect(isOwnMessage({ from: "Sam" }, "Alex")).toBe(false);
  });
});

describe("names on incoming messages", () => {
  const ts = Date.now();
  const sent: Record<string, Record<string, unknown>> = {
    chat: { crewChat: { text: "hi", from: "Alex" } },
    image: { crewChatImage: { dataUrl: "data:image/png;base64,AAAA", from: "Alex" } },
    typing: { crewTyping: { from: "Alex" } },
    presence: { crewLivePresence: { from: "Alex", topic: "main", head: "", state: "current" } },
    status: { crewAgentStatus: { from: "Alex", kind: "thinking", detail: "", ts } },
    build: { crewHotBuild: { from: "Alex", topic: "x", buildId: "a".repeat(16), action: "publish", ts } },
    viewing: { crewHotViewing: { from: "Alex", builder: "Kim", topic: "x", buildId: "a".repeat(16) } },
    rooms: { crewRooms: { from: "Alex", ts, rooms: [{ id: "r", name: "R", mode: "voice" }] } },
    sync: { crewChatSync: { v: 1, kind: "request", from: "Alex", channelId: "r", requestId: "q", ts } },
    result: { crewAgentResult: { jobId: "job-aaaa1111", from: "Bot", owner: "Alex", text: "x", ts } },
  };

  const receive = (label: string | null, data: Record<string, unknown>) => {
    const names: string[] = [];
    const from = (m: { from: string }) => names.push(m.from);
    const tracker = new VdoPeerTracker({
      onChat: from,
      onTyping: from,
      onLivePresence: from,
      onAgentStatus: from,
      onHotBuild: from,
      onHotViewing: from,
      onCrewRooms: from,
      onChatSync: from,
      onAgentResult: (r) => names.push(r.owner),
    });
    tracker.handle({ action: "view-connection", UUID: "u1", value: true, streamID: "s1" });
    if (label) {
      tracker.handle({ action: "view-connection-info", UUID: "u1", value: { label } });
    }
    tracker.handle({ dataReceived: data, UUID: "u1" });
    return names;
  };

  for (const [kind, data] of Object.entries(sent)) {
    it(`${kind}: someone else's name becomes the member's own`, () => {
      expect(receive("Sam", data)).toEqual(["Sam"]);
      expect(receive("alex", data)).toEqual(["Alex"]);
      expect(receive(null, data)).toEqual(["Alex"]);
    });
  }

  it("plain chat of a browser guest: the same", () => {
    const names: string[] = [];
    const tracker = new VdoPeerTracker({ onChat: (m) => names.push(m.from) });
    tracker.handle({ action: "view-connection-info", UUID: "u1", value: { label: "Guest" } });
    tracker.handle({ chat: { msg: "hi", label: "Alex" }, UUID: "u1" });
    tracker.handle({ chat: { msg: "hi", label: "Alex" } });
    expect(names).toEqual(["Guest", "Alex"]);
  });
});

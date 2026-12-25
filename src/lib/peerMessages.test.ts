import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RemoteJobLimiter } from "./agentJobLimits";
import type { CrewAgentJob, CrewAgentResult } from "./agentJobs";
import type { PeerSharedAnnouncements } from "./agentPresence";
import { AgentJobLedger } from "./agentResults";
import type { CrewAgentStatus } from "./agentStatus";
import { createChatEcho } from "./chatEcho";
import type { CrewLivePresence } from "./livePreview";
import { CATCH_UP_LIMIT, CHAT_LIMIT, createChatLimits, MAX_NAMED_ENTRIES } from "./peerLimits";
import { createPeerMessageHandlers, type PeerMessageDeps } from "./peerMessages";
import type { AgentVersionGate } from "./peerVersion";
import type { TypingUsers } from "./typing";
import type { VdoChatMessage, VdoPeer } from "./vdo";

const ROOM = "general";
const NOW = 1_800_000_000_000;

const peer = (uuid: string, label: string, streamID: string) =>
  ({ uuid, label, streamID, connected: true }) as VdoPeer;

/** A value with a React-like setter. */
function state<T>(initial: T) {
  const held = { value: initial };
  return {
    held,
    set: (next: (prev: T) => T) => {
      held.value = next(held.value);
    },
  };
}

function rig(over: Partial<PeerMessageDeps> = {}) {
  const typing = state<TypingUsers>({});
  const shared = state<PeerSharedAnnouncements>({});
  const status = state<Record<string, CrewAgentStatus>>({});
  const presence = state<CrewLivePresence[]>([]);
  const ledger = new AgentJobLedger();
  const limiter = new RemoteJobLimiter();
  let nextId = 0;
  const calls = {
    appendChat: vi.fn<PeerMessageDeps["appendChat"]>(() => ++nextId),
    upgradeChatUid: vi.fn<PeerMessageDeps["upgradeChatUid"]>(),
    replaceChatImage: vi.fn<PeerMessageDeps["replaceChatImage"]>(),
    persistChatImage: vi.fn(async (dataUrl: string) => dataUrl),
    notify: vi.fn<PeerMessageDeps["notify"]>(),
    receiveChatSync: vi.fn<PeerMessageDeps["receiveChatSync"]>(),
    receiveAgentJob: vi.fn<PeerMessageDeps["receiveAgentJob"]>(() => true),
    receiveAgentResult: vi.fn<PeerMessageDeps["receiveAgentResult"]>(),
    receiveHotBuild: vi.fn<PeerMessageDeps["receiveHotBuild"]>(),
    receiveHotViewing: vi.fn<PeerMessageDeps["receiveHotViewing"]>(),
    receiveRoomCatalog: vi.fn<PeerMessageDeps["receiveRoomCatalog"]>(),
  };
  const versionTracker = {
    receive: vi.fn<(uuid: string, data: Record<string, unknown>) => void>(),
    gateAgentJob: vi.fn(
      (_uuid: string | null, answer: (gate: AgentVersionGate) => void) =>
        answer("run"),
    ),
  };
  const openRoot = vi.spyOn(limiter, "openRoot");
  const closeRoot = vi.spyOn(limiter, "closeRoot");
  const handlers = createPeerMessageHandlers({
    channelId: ROOM,
    selfName: () => "Alex",
    crewId: () => "crew-1",
    roomMembers: () => ({
      peers: [peer("u-bella", "Bella", "s-bella"), peer("u-chris", "Chris", "s-chris")],
      groups: {
        byStream: { "s-bella": [ROOM], "s-chris": ["other"] },
        byLabel: {},
      },
    }),
    chatEcho: createChatEcho(),
    chatLimits: createChatLimits(),
    hasFocus: () => false,
    setTypingUsers: typing.set,
    setPeerSharedAnnouncements: shared.set,
    setAgentStatusByFrom: status.set,
    setCrewLivePresence: presence.set,
    versionTracker,
    jobLedger: () => ledger,
    remoteJobLimiter: limiter,
    ...calls,
    ...over,
  });
  return { handlers, calls, versionTracker, ledger, openRoot, closeRoot, typing: typing.held, shared: shared.held, status: status.held, presence: presence.held };
}

const chat = (over: Partial<VdoChatMessage> = {}): VdoChatMessage => ({
  text: "hello",
  from: "Bella",
  sender: "u-bella",
  time: NOW,
  ...over,
});

const job = (over: Partial<CrewAgentJob> = {}): CrewAgentJob => ({
  jobId: "job-1",
  from: "Bella",
  origin: "Bella",
  agent: "helper",
  prompt: "hi",
  hops: 0,
  ts: NOW,
  ...over,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe("chat from others", () => {
  it("shows a message from this room, under this crew", () => {
    const { handlers, calls } = rig();
    handlers.onChat(chat());
    expect(calls.appendChat).toHaveBeenCalledExactlyOnceWith(
      { text: "hello", from: "Bella", self: false, time: NOW },
      ROOM,
      "crew-1",
    );
  });

  it("drops a message for another room, or from someone in another room", () => {
    const { handlers, calls } = rig();
    handlers.onChat(chat({ channelId: "other" }));
    handlers.onChat(chat({ from: "Chris", sender: "u-chris" }));
    expect(calls.appendChat).not.toHaveBeenCalled();
    expect(calls.notify).not.toHaveBeenCalled();
  });

  it("never marks a message as ours because it carries our name", () => {
    const { handlers, calls } = rig();
    handlers.onChat(chat({ from: "Alex", text: "not me" }));
    expect(calls.appendChat.mock.calls[0]?.[0].self).toBe(false);
  });

  it("copies known fields only", () => {
    const { handlers, calls } = rig();
    const extra = { self: true, id: 99, html: "<b>x</b>" } as Partial<VdoChatMessage>;
    handlers.onChat(chat({ ...extra, uid: "u1", agent: { name: "Bot", model: "m" } }));
    expect(calls.appendChat.mock.calls[0]?.[0]).toEqual({
      text: "hello",
      from: "Bella",
      self: false,
      time: NOW,
      uid: "u1",
      agent: { name: "Bot", model: "m" },
    });
  });

  it("shows two copies of one message once and keeps the uid", () => {
    const { handlers, calls } = rig();
    handlers.onChat(chat());
    handlers.onChat(chat({ uid: "u1" }));
    expect(calls.appendChat).toHaveBeenCalledTimes(1);
    expect(calls.upgradeChatUid).toHaveBeenCalledExactlyOnceWith(1, "u1", ROOM, "crew-1");
  });

  it("stops a flood per connection, whatever name it uses", () => {
    const { handlers, calls } = rig();
    for (let i = 0; i < CHAT_LIMIT.max + 20; i += 1) {
      handlers.onChat(chat({ text: `m${i}`, from: `Name ${i}`, channelId: ROOM }));
    }
    expect(calls.appendChat).toHaveBeenCalledTimes(CHAT_LIMIT.max);
  });

  it("swaps a picture for its stored copy, and keeps it when storing gave nothing new", async () => {
    const persistChatImage = vi.fn(async (url: string) => (url.endsWith("A") ? "crew-image://1" : url));
    const { handlers, calls } = rig({ persistChatImage });
    handlers.onChat(chat({ image: "data:image/jpeg;base64,A", text: "" }));
    handlers.onChat(chat({ image: "data:image/jpeg;base64,B", text: "" }));
    await vi.runAllTimersAsync();
    expect(calls.replaceChatImage).toHaveBeenCalledTimes(1);
    expect(calls.replaceChatImage.mock.calls[0]?.slice(0, 4)).toEqual([1, "crew-image://1", ROOM, "crew-1"]);
  });

  it("notifies for a mention, only when the app is in the background, and not without end", () => {
    const { handlers, calls } = rig();
    for (let i = 0; i < 10; i += 1) handlers.onChat(chat({ text: `alex ${i}` }));
    expect(calls.notify).toHaveBeenCalledTimes(3);
    expect(calls.notify).toHaveBeenCalledWith("Bella mentioned you", "alex 0");

    const looking = rig({ hasFocus: () => true });
    looking.handlers.onChat(chat({ text: "alex?" }));
    expect(looking.calls.notify).not.toHaveBeenCalled();
  });

  it("passes catch-up on with the connection it came on", () => {
    const { handlers, calls } = rig();
    const sync = {} as Parameters<typeof handlers.onChatSync>[0];
    handlers.onChatSync(sync, "u-bella");
    expect(calls.receiveChatSync).toHaveBeenCalledExactlyOnceWith(sync, "u-bella");
  });
});

describe("typing notices", () => {
  it("shows someone in this room for three seconds", () => {
    const { handlers, typing } = rig();
    handlers.onTyping({ from: "Bella", sender: "u-bella" });
    expect(typing.value).toEqual({ Bella: NOW + 3000 });
  });

  it("ignores our own name and other rooms, and stays limited", () => {
    const { handlers, typing } = rig();
    handlers.onTyping({ from: "Alex", channelId: ROOM });
    handlers.onTyping({ from: "Bella", channelId: "other" });
    handlers.onTyping({ from: "Chris", sender: "u-chris" });
    expect(typing.value).toEqual({});
    for (let i = 0; i < MAX_NAMED_ENTRIES + 20; i += 1) {
      handlers.onTyping({ from: `n${i}`, channelId: ROOM });
    }
    expect(Object.keys(typing.value)).toHaveLength(MAX_NAMED_ENTRIES);
  });
});

describe("agent requests from others", () => {
  it("are always remote, in this room, with a root made here", () => {
    const { handlers, calls, versionTracker } = rig();
    const claims = { provenance: "local", rootId: "mine" } as Partial<CrewAgentJob>;
    handlers.onAgentJob(job({ ...claims, from: "Alex", origin: "Alex" }), "u-bella");
    expect(versionTracker.gateAgentJob.mock.calls[0]?.[0]).toBe("u-bella");
    const [accepted, lineage, gate, connection] = calls.receiveAgentJob.mock.calls[0] ?? [];
    expect(accepted?.channelId).toBe(ROOM);
    expect(lineage).toEqual({ provenance: "remote", rootId: expect.any(String) });
    expect(lineage).not.toMatchObject({ rootId: "mine" });
    expect(gate).toBe("run");
    expect(connection).toBe("u-bella");
  });

  it("are ignored for another room or when they are our own coming back", () => {
    const { handlers, calls, ledger, openRoot } = rig();
    handlers.onAgentJob(job({ channelId: "other" }), "u-bella");
    ledger.rememberOwn(job({ jobId: "own", channelId: ROOM }), "local");
    handlers.onAgentJob(job({ jobId: "own" }), "u-bella");
    expect(calls.receiveAgentJob).not.toHaveBeenCalled();
    expect(openRoot).not.toHaveBeenCalled();
  });

  it("give their root back when refused, and keep it when accepted", () => {
    const refused = rig({ receiveAgentJob: () => false });
    refused.handlers.onAgentJob(job(), "u-bella");
    expect(refused.closeRoot).toHaveBeenCalledExactlyOnceWith(refused.openRoot.mock.results[0]?.value);

    const accepted = rig();
    accepted.handlers.onAgentJob(job(), "u-bella");
    expect(accepted.closeRoot).not.toHaveBeenCalled();
  });

  it("wait for the version check before anything runs", () => {
    const gateAgentJob = vi.fn();
    const { handlers, calls, openRoot } = rig({ versionTracker: { receive: vi.fn(), gateAgentJob } });
    handlers.onAgentJob(job(), null);
    expect(gateAgentJob).toHaveBeenCalledTimes(1);
    expect(openRoot).not.toHaveBeenCalled();
    expect(calls.receiveAgentJob).not.toHaveBeenCalled();
  });
});

describe("agent answers and status from others", () => {
  it("passes an answer on with this room and the owner its connection stands for", () => {
    const { handlers, calls } = rig();
    const result = { jobId: "job-1", from: "helper", owner: "Alex" } as CrewAgentResult;
    handlers.onAgentResult(result, "Bella");
    expect(calls.receiveAgentResult).toHaveBeenCalledExactlyOnceWith(result, ROOM, "Bella");
  });

  it("keeps shared-agent notices apart from visible status, and ignores our own name", () => {
    const { handlers, shared, status } = rig();
    const say = (from: string, detail: string) =>
      handlers.onAgentStatus({ from, detail, kind: "idle" as CrewAgentStatus["kind"], ts: NOW });
    say("Bella", "shared:helper");
    expect(Object.values(shared.value)).toMatchObject([{ owner: "Bella", detail: "shared:helper" }]);
    expect(status.value).toEqual({});
    say("Bella", "reading");
    say("Alex", "shared:fake");
    say("Alex", "fake");
    expect(Object.keys(status.value)).toEqual(["Bella"]);
    expect(Object.values(shared.value)).toHaveLength(1);
  });
});

describe("presence, builds and rooms from others", () => {
  it("keeps one presence row per name, limited, never ours", () => {
    const { handlers, presence } = rig();
    const row = (from: string, topic = "t"): CrewLivePresence => ({ from, topic, head: "", state: "current" });
    handlers.onLivePresence(row("Alex"));
    handlers.onLivePresence(row("Bella", "old"));
    handlers.onLivePresence(row("Bella", "new"));
    expect(presence.value).toEqual([row("Bella", "new")]);
    for (let i = 0; i < MAX_NAMED_ENTRIES + 20; i += 1) handlers.onLivePresence(row(`n${i}`));
    expect(presence.value).toHaveLength(MAX_NAMED_ENTRIES);
  });

  it("hands the rest to the code that checks it", () => {
    const { handlers, calls, versionTracker } = rig();
    const build = {} as Parameters<typeof handlers.onHotBuild>[0];
    const viewing = {} as Parameters<typeof handlers.onHotViewing>[0];
    const rooms = {} as Parameters<typeof handlers.onCrewRooms>[0];
    handlers.onHotBuild(build);
    handlers.onHotViewing(viewing);
    handlers.onCrewRooms(rooms);
    handlers.onPeerData("u-bella", { crewVersion: {} });
    expect(calls.receiveHotBuild).toHaveBeenCalledExactlyOnceWith(build);
    expect(calls.receiveHotViewing).toHaveBeenCalledExactlyOnceWith(viewing);
    expect(calls.receiveRoomCatalog).toHaveBeenCalledExactlyOnceWith(rooms);
    expect(versionTracker.receive).toHaveBeenCalledExactlyOnceWith("u-bella", { crewVersion: {} });
  });
});

describe("a flood from one member", () => {
  const times = (count: number, send: (i: number) => void) => {
    for (let i = 0; i < count; i += 1) send(i);
  };

  it("gets no further with agent answers and builds than with chat", () => {
    const { handlers, calls } = rig();
    const build = { from: "Bella" } as Parameters<typeof handlers.onHotBuild>[0];
    const result = (i: number) =>
      ({ jobId: `job-${i}`, from: "helper", owner: "Bella" }) as CrewAgentResult;
    times(CHAT_LIMIT.max + 20, (i) => handlers.onAgentResult(result(i), "Bella", "u-bella"));
    expect(calls.receiveAgentResult).toHaveBeenCalledTimes(CHAT_LIMIT.max);
    handlers.onHotBuild(build, "u-bella");
    expect(calls.receiveHotBuild).not.toHaveBeenCalled();
    // Someone else is not held up.
    handlers.onAgentResult(result(999), "Chris", "u-chris");
    expect(calls.receiveAgentResult).toHaveBeenCalledTimes(CHAT_LIMIT.max + 1);
    handlers.onHotBuild(build, "u-chris");
    expect(calls.receiveHotBuild).toHaveBeenCalledTimes(1);
  });

  it("gets a limited number of history copies, whatever name it uses", () => {
    const { handlers, calls } = rig();
    type Sync = Parameters<typeof handlers.onChatSync>[0];
    const ask = (i: number) => ({ kind: "request", from: `n${i}` }) as Sync;
    times(CATCH_UP_LIMIT.max + 20, (i) => handlers.onChatSync(ask(i), "u-bella"));
    expect(calls.receiveChatSync).toHaveBeenCalledTimes(CATCH_UP_LIMIT.max);
    // Replies are matched to our own question instead.
    handlers.onChatSync({ kind: "reply", from: "Bella" } as Sync, "u-bella");
    expect(calls.receiveChatSync).toHaveBeenCalledTimes(CATCH_UP_LIMIT.max + 1);
  });
});

import { describe, expect, it } from "vitest";
import { belongsInRoom, crewTargets, guestChatRoute, isPeerInRoom, roomTargets } from "./channelScope";
import type { VdoPeer } from "./vdo";

const peer = (uuid: string, label: string, streamID?: string): VdoPeer => ({
  uuid,
  label,
  streamID,
  connected: true,
});
const peers = [
  peer("u-gen", "Gina", "s-gen"),
  peer("u-hang", "Hank", "s-hang"),
  peer("u-new", "Nina", "s-new"),
  peer("u-screen", "Gina (screen)", "s-screen"),
];
const groups = {
  byStream: {
    "s-gen": ["general"],
    "s-hang": ["hangout"],
    "s-screen": ["general:screen"],
  },
  byLabel: { hank: ["hangout"] },
};
const inGeneral = (source: Parameters<typeof belongsInRoom>[0]) =>
  belongsInRoom(source, peers, groups, "general");

describe("isPeerInRoom", () => {
  it("knows the room, another room, a shared screen and an unmapped peer", () => {
    expect(peers.map((p) => isPeerInRoom(p, groups, "general"))).toEqual([
      true,
      false,
      null,
      true,
    ]);
  });
});

describe("belongsInRoom", () => {
  it("goes by the room the sender names, also while presence is behind", () => {
    expect(inGeneral({ channelId: "general", sender: "u-hang", from: "Hank" })).toBe(true);
    expect(inGeneral({ channelId: "hangout", sender: "u-gen", from: "Gina" })).toBe(false);
  });

  it("goes by the connection when no room is named", () => {
    expect(inGeneral({ sender: "u-gen", from: "Gina" })).toBe(true);
    expect(inGeneral({ sender: "u-hang", from: "Hank" })).toBe(false);
    // The name in the message can't move it to another room.
    expect(inGeneral({ sender: "u-hang", from: "Gina" })).toBe(false);
  });

  it("goes by the name when VDO names no connection", () => {
    expect(inGeneral({ sender: null, from: "hank " })).toBe(false);
    expect(inGeneral({ from: "Gina" })).toBe(true);
  });

  it("lets someone through who is not mapped yet or not known", () => {
    expect(inGeneral({ sender: "u-new", from: "Nina" })).toBe(true);
    expect(inGeneral({ sender: "u-else", from: "Guest" })).toBe(true);
    expect(inGeneral({ from: "" })).toBe(true);
  });
});

describe("guestChatRoute", () => {
  const route = (...guests: string[]) =>
    guestChatRoute(peers, groups, "general", (uuid) => guests.includes(uuid));

  it("sends nothing extra when everyone here runs Crew", () => {
    expect(route()).toBe("none");
    expect(route("u-hang")).toBe("none");
    expect(route("u-screen")).toBe("none");
  });

  it("sends when all browser guests are in this room", () => {
    expect(route("u-gen")).toBe("send");
    expect(route("u-gen", "u-screen")).toBe("send");
  });

  it("holds it back when a browser guest is in another room, or may be", () => {
    expect(route("u-gen", "u-hang")).toBe("hold");
    expect(route("u-gen", "u-new")).toBe("hold");
    expect(route("u-new")).toBe("hold");
  });
});

describe("roomTargets", () => {
  const alex = { uuid: "a", label: "Alex", connected: true };
  const bella = { uuid: "b", label: "Bella", connected: true };
  const at = 1_000_000;

  it("sends to the people shown in the room", () => {
    expect(roomTargets([alex], [alex, bella], {}, "general", at)).toEqual(["a"]);
  });

  it("includes someone who just said they are here, before presence knows", () => {
    const heard = { b: { channelId: "general", at: at - 4000 } };
    expect(roomTargets([alex], [alex, bella], heard, "general", at)).toEqual(["a", "b"]);
  });

  it("sends once to someone who is both shown and heard", () => {
    const heard = { a: { channelId: "general", at } };
    expect(roomTargets([alex], [alex], heard, "general", at)).toEqual(["a"]);
  });

  it("ignores another room, an old word and someone who left the crew", () => {
    const heard = {
      b: { channelId: "hangout", at },
      a: { channelId: "general", at: at - 31_000 },
      gone: { channelId: "general", at },
    };
    expect(roomTargets([], [alex, bella], heard, "general", at)).toEqual([]);
  });
});

describe("a peer with the name of a built-in property", () => {
  it("is not mapped yet, like anyone else", () => {
    for (const name of ["constructor", "__proto__", "Constructor"]) {
      expect(isPeerInRoom(peer("u", name, name), groups, "general")).toBeNull();
      expect(
        belongsInRoom({ sender: "u", from: "x" }, [peer("u", name, name)], groups, "general"),
      ).toBe(true);
    }
  });
});

describe("crewTargets", () => {
  const crew = [
    peer("u-here", "Hana", "s1"),
    peer("u-away", "Ari", "s2"),
    peer("u-old", "Otto", "s3"),
    peer("u-screen", "Ari (screen)", "s4"),
    { uuid: "u-watch", label: "CrewPresence", connected: true },
  ];
  const versions: Record<string, string> = { "u-away": "1.26.0", "u-old": "1.25.0", "u-screen": "1.28.0", "u-watch": "1.28.0" };
  const targets = (room: string[]) => crewTargets(room, crew, (uuid) => versions[uuid] ?? null);

  it("adds people in other rooms whose app keeps rooms apart", () => {
    expect(targets(["u-here"])).toEqual(["u-here", "u-away"]);
  });

  it("still sends to everyone in the room, whatever their version", () => {
    expect(targets(["u-here", "u-old"])).toEqual(["u-here", "u-old", "u-away"]);
  });
});

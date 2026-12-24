import { describe, expect, it } from "vitest";
import { belongsInRoom, isPeerInRoom } from "./channelScope";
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

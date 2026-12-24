import { describe, expect, it } from "vitest";
import { rankPhones, replacedPhones } from "./ownPhones";
import type { VdoPeer } from "./vdo";

const peer = (streamID: string, label = "Alex (phone)", connected = true): VdoPeer => ({
  uuid: `uuid-${streamID}`,
  streamID,
  label,
  connected,
});
const see = (...rounds: VdoPeer[][]) => {
  const ranks = rounds.reduce((seen, peers) => rankPhones(seen, peers, "Alex"), {});
  return replacedPhones(ranks, rounds[rounds.length - 1], "Alex").map((p) => p.streamID);
};

describe("replacedPhones", () => {
  it("leaves a single phone alone", () => {
    expect(see([peer("a")])).toEqual([]);
  });

  it("ends the old tab when the owner scans again", () => {
    expect(see([peer("a")], [peer("a"), peer("b")])).toEqual(["a"]);
  });

  it("ends an old tab that wakes up later, not the new one", () => {
    expect(see([peer("a")], [peer("b")], [peer("b"), peer("a")])).toEqual(["a"]);
  });

  it("ends nobody when it cannot tell which one is newer", () => {
    expect(see([peer("a"), peer("b")])).toEqual([]);
  });

  it("never touches other people, the owner's own app, or a phone that is not connected yet", () => {
    const others = [peer("maya", "Maya (phone)"), peer("desk", "Alex"), peer("c", "Alex (phone)", false)];
    expect(see([...others], [...others, peer("b")])).toEqual([]);
  });

  it("keeps the ranks object when nothing changed", () => {
    const ranks = rankPhones({}, [peer("a")], "Alex");
    expect(rankPhones(ranks, [peer("a")], "Alex")).toBe(ranks);
  });
});

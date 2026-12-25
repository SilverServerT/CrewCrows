import { expect, it } from "vitest";
import type { CrewLivePresence } from "./livePreview";
import { withOwnPresence } from "./ownPresence";

const row = (from: string, topic: string) =>
  ({ v: 1, from, topic, state: "current" }) as unknown as CrewLivePresence;

it("puts your own line first and drops an older copy of it", () => {
  const own = row("Ann", "demo");
  const others = [row("Bella", "demo"), row("Ann", "demo"), row("Ann", "old")];
  expect(withOwnPresence(own, others)).toEqual([own, others[0], others[2]]);
});

it("gives the others as they are without a line of your own", () => {
  const others = [row("Bella", "demo")];
  expect(withOwnPresence(null, others)).toBe(others);
});

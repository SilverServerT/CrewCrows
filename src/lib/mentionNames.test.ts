import { expect, it } from "vitest";
import { mentionNames } from "./mentionNames";

it("offers people and agents, and a shared name also with its owner", () => {
  expect(
    mentionNames({
      people: [{ label: "Bella" }, {}, { label: "bella" }],
      ownAgents: [{ handle: "helper" }, { handle: "coder" }],
      sharedAgents: [{ handle: "Helper", owner: "Bella" }],
      selfName: "Ann",
    }),
  ).toEqual(["crows", "Bella", "helper", "helper@Ann", "coder", "Helper@Bella"]);
});

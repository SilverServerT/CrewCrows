import { describe, expect, it } from "vitest";
import { findOwnSharedConnection, ownShareLabel } from "./agentPresence";
import type { ConnectionEntry } from "./connections";

const connection = (id: string, agentName: string) =>
  ({ id, name: id, agentName, kind: "llm" }) as ConnectionEntry;

const connections = [connection("a", "Bot"), connection("b", "Other")];
const share = (crewId: string, connectionId = "a", enabled = true) => ({
  enabled,
  connectionId,
  crewId,
});

describe("ownShareLabel", () => {
  it("names the shared agent in the chosen crew, or in all without a choice", () => {
    expect(ownShareLabel(share("here"), "here", connections)).toBe("Bot");
    expect(ownShareLabel(share(""), "here", connections)).toBe("Bot");
  });

  it("names nothing in another crew", () => {
    expect(ownShareLabel(share("there"), "here", connections)).toBeNull();
  });

  it("names nothing when off or the connection is gone", () => {
    expect(ownShareLabel(share("", "a", false), "here", connections)).toBeNull();
    expect(ownShareLabel(share("", "gone"), "here", connections)).toBeNull();
  });
});

describe("findOwnSharedConnection", () => {
  it("never picks another connection that has the same name", () => {
    const namesake = [connection("private", "Bot")];
    const gone = share("", "gone");
    expect(findOwnSharedConnection(namesake, gone)).toBeUndefined();
    expect(
      findOwnSharedConnection(namesake, share("", "private", false)),
    ).toBeUndefined();
  });
});

import { describe, expect, it, vi } from "vitest";
import { buildAgentRepoCallbacks } from "./agentRepoCallbacks";

/** Callbacks of one job, over a desktop that only records what it was asked. */
function setup(local: boolean) {
  const calls: string[] = [];
  const desktop = new Proxy(
    {},
    {
      get: (_target, name) => async () => {
        calls.push(String(name));
        return { ok: true };
      },
    },
  );
  const inCrewRef = { current: true };
  const appendChat = vi.fn();
  const send = vi.fn();
  const callbacks = buildAgentRepoCallbacks({
    desktop: desktop as never,
    crewIdNow: "crew",
    jobChannelId: "code",
    job: { jobId: "j", hops: 0, origin: "Peer" } as never,
    lineage: local
      ? { provenance: "local" }
      : { provenance: "remote", rootId: "root-1" },
    local,
    notesRoom: { crewId: "crew", channelId: "code" },
    project: { buildCommand: "npm test" } as never,
    agentNameNow: "Open",
    agentHandleNow: "open",
    agentModelNow: undefined,
    skillLibraryOn: false,
    canWriteTools: true,
    appendChat,
    bridgeRef: { current: { send } as never },
    channelIdRef: { current: "code" },
    sessionRef: { current: { displayName: "Me" } as never },
    routeAgentChatRef: { current: null },
    inCrewRef,
  });
  const actAll = () =>
    Promise.all([
      callbacks.writeFile?.("a.txt", "x"),
      callbacks.runBuild?.(),
      callbacks.commit?.("m"),
      callbacks.push?.(),
      callbacks.pull?.(),
      callbacks.branch?.("b"),
      callbacks.chat?.("hello"),
    ]);
  return { calls, actAll, inCrewRef, appendChat, send };
}

describe("repo tools after the owner left the crew", () => {
  it("lets a peer's job change and post nothing", async () => {
    const r = setup(false);
    r.inCrewRef.current = false;
    const answers = await r.actAll();
    expect(answers.map((a) => a?.ok)).toEqual(Array(7).fill(false));
    expect(r.calls).toEqual([]);
    expect(r.appendChat).not.toHaveBeenCalled();
    expect(r.send).not.toHaveBeenCalled();
  });

  it.each([
    ["a peer's job while the owner is in the crew", false, true],
    ["the owner's own job after leaving", true, false],
  ])("still works for %s", async (_name, local, inCrew) => {
    const r = setup(local);
    r.inCrewRef.current = inCrew;
    await r.actAll();
    expect(r.calls).toContain("writeProjectFile");
    expect(r.calls).toContain("pushProjectBranch");
    expect(r.appendChat).toHaveBeenCalledTimes(1);
  });
});

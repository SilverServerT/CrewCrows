import { describe, expect, it, vi } from "vitest";
import { buildAgentRepoCallbacks } from "./agentRepoCallbacks";
import { approvedKnowledge, approveKnowledge } from "./knowledgeApproval";
import { KNOWLEDGE_FILE } from "./sharedKnowledge";

/** Callbacks of one job, over a desktop that only records what it was asked. */
function setup(local: boolean) {
  const calls: string[] = [];
  const args: Record<string, unknown[]> = {};
  const desktop = new Proxy(
    {},
    {
      get: (_target, name) => async (...given: unknown[]) => {
        calls.push(String(name));
        args[String(name)] = given;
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
    project: { buildCommand: "npm test" } as never,
    agentNameNow: "Open",
    agentHandleNow: "open",
    agentModelNow: "gpt-x",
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
  return { calls, args, callbacks, actAll, inCrewRef, appendChat, send };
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

describe("a commit by an agent", () => {
  it.each([true, false])("names the agent and its model (local: %s)", async (local) => {
    const r = setup(local);
    await r.callbacks.commit?.("fix: door");
    expect(r.args.commitProject).toEqual([
      "crew",
      "code",
      "fix: door\n\nMade-by-AI: Open (gpt-x)",
    ]);
  });
});

describe("project notes written by an agent", () => {
  it("wait for the owner, also in the owner's own job", async () => {
    const room = { crewId: "crew", channelId: "code" };
    const saved = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => void saved.set(key, value),
    });
    try {
      approveKnowledge(room, KNOWLEDGE_FILE, "old notes");
      const r = setup(true);
      await r.callbacks.writeFile?.(KNOWLEDGE_FILE, "new notes");
      expect(r.calls).toContain("writeProjectFile");
      expect(approvedKnowledge(room, KNOWLEDGE_FILE)).toBe("old notes");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

import { describe, expect, it } from "vitest";
import { createResultOutbox } from "./agentResultOutbox";
import type { CrewAgentResult } from "./agentJobs";

const result = { jobId: "job-1", from: "Bot", owner: "Alex", text: "done" } as CrewAgentResult;
const peer = (uuid: string, connected = true) => ({ uuid, connected });

function setup() {
  let time = 1_000_000;
  const outbox = createResultOutbox(() => time);
  const to = (...peers: Array<ReturnType<typeof peer>>) => outbox.peersChanged(peers).map((m) => m.uuid);
  return { outbox, to, wait: (ms: number) => void (time += ms) };
}

describe("createResultOutbox", () => {
  it("hands an answer that nobody got to each one who connects, once", () => {
    const { outbox, to } = setup();
    to();
    outbox.sent(result);
    expect(to(peer("a", false))).toEqual([]);
    expect(to(peer("a"))).toEqual(["a"]);
    expect(to(peer("a"), peer("b"))).toEqual(["b"]);
  });

  it("does not hand an old answer to someone who joins later", () => {
    const { outbox, to, wait } = setup();
    outbox.sent(result);
    wait(31_000);
    expect(to(peer("a"))).toEqual([]);
  });

  it("does not hand it to a newcomer when the others were connected", () => {
    const { outbox, to } = setup();
    to(peer("a"));
    outbox.sent(result);
    expect(to(peer("a"), peer("new"))).toEqual([]);
  });
});

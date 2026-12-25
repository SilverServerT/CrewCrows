import type { CrewAgentResult } from "./agentJobs";
import type { VdoPeer } from "./vdo";

/** By then the call page is connected again after a room switch. */
const RESEND_MS = 30_000;

/**
 * Remembers agent answers nobody got. A room switch reloads the call page, and an answer that
 * is ready before the others are connected again would reach nobody. Such an
 * answer goes to each of them as they connect; receivers drop second copies.
 */
export function createResultOutbox(now: () => number = Date.now) {
  let connected: ReadonlySet<string> = new Set();
  let missed: Array<{ result: CrewAgentResult; at: number }> = [];
  return {
    /** Call for every answer that goes out. */
    sent: (result: CrewAgentResult) => {
      if (connected.size === 0) missed = [...missed, { result, at: now() }];
    },
    /** The answers that someone who just connected still has to get. */
    peersChanged: (
      peers: ReadonlyArray<Pick<VdoPeer, "uuid" | "connected">>,
    ): Array<{ result: CrewAgentResult; uuid: string }> => {
      const current = new Set(peers.filter((p) => p.connected).map((p) => p.uuid));
      const arrived = [...current].filter((uuid) => !connected.has(uuid));
      connected = current;
      missed = missed.filter((m) => now() - m.at < RESEND_MS);
      return arrived.flatMap((uuid) => missed.map(({ result }) => ({ result, uuid })));
    },
  };
}

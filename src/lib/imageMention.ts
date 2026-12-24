/**
 * `@name-img <prompt>`: a picture asked for in chat. Picture bots are owner
 * only. They are not agents: no job is sent, shared or relayed for them, and
 * only a message typed on this device (`isOwnerTyped`) starts one.
 */

import { abortable } from "./abortable";
import { agentHandleFor } from "./agentHandles";
import { ANY_PICTURE_NAME, startAnyPicture } from "./anyPicture";
import { isOwnerTyped, type AgentJobLineage } from "./agentJobAuth";
import type { createJobQueue } from "./agentJobLimits";
import { agentDisplayName, buildCrewAgentJob, newAgentJobId, normalizeAgentHandle } from "./agentJobs";
import type { createAgentWork } from "./agentWork";
import type { ConnectionEntry } from "./connections";
import { effectivePictureModel, pictureConnections } from "./pictureBots";

export type ImageMention =
  | { kind: "picture"; conn: ConnectionEntry; handle: string; prompt: string }
  /** `@img`: any picture bot. */
  | { kind: "any"; prompt: string }
  /** `@name use <model>`: changes the picture bot's model only. */
  | { kind: "model"; conn: ConnectionEntry; handle: string; model: string }
  /** Nothing to make yet; `message` says what is missing. */
  | { kind: "hint"; message: string }
  /** Named mid-message: nothing is made, the rest is routed as usual. */
  | { kind: "elsewhere"; message: string };

const AFTER_NAME = /^(?=$|[\s,.;:!?])/;
const MODEL_CHANGE =
  /^(?:please\s+)?(?:use|load|model|switch(?:\s+model)?\s+to)\s+([\w@./:-]+)$/i;

const askForPrompt = (handle: string) =>
  `Describe the picture after @${handle}, for example @${handle} a crow on a branch.`;

/**
 * The picture bot a typed line names, if any. `otherNames` are the other
 * bots' names, so that a longer one is not mistaken for a picture bot.
 */
export function parseImageMention(
  text: string,
  connections: ConnectionEntry[],
  selfName: string,
  otherNames: readonly string[] = [],
): ImageMention | null {
  const line = text.trim();
  const lower = line.toLowerCase();
  const self = selfName.trim().toLowerCase();
  const aliases = pictureConnections(connections)
    .flatMap((conn) => {
      const handle = agentHandleFor(conn, connections);
      // A second bot's connection name belongs to the text bot.
      const names = conn.twin
        ? [handle]
        : [handle, conn.name, agentDisplayName(conn)];
      return names.flatMap((name) => {
        const alias = `@${name.trim().toLowerCase()}`;
        return [alias, `${alias}@${self}`].map((a) => ({ alias: a, conn, handle }));
      });
    })
    .sort((a, b) => b.alias.length - a.alias.length);
  const named = (at: string, alias: string) =>
    at.startsWith(alias) && AFTER_NAME.test(at.slice(alias.length));

  // The owner's own "img" wins over the reserved name; a peer's does not.
  const taken = connections.some(
    (c) =>
      normalizeAgentHandle(c.agentHandle) === ANY_PICTURE_NAME ||
      [c.name, agentDisplayName(c)].some(
        (n) => n.trim().toLowerCase() === ANY_PICTURE_NAME,
      ),
  );
  const any = taken
    ? []
    : [`@${ANY_PICTURE_NAME}@${self}`, `@${ANY_PICTURE_NAME}`];
  const anyHit = any.find((a) => named(lower, a));
  if (anyHit) {
    const prompt = line.slice(anyHit.length).replace(/^[\s,.;:!?]+/, "").trim();
    return prompt
      ? { kind: "any", prompt }
      : { kind: "hint", message: askForPrompt(ANY_PICTURE_NAME) };
  }

  const hit = aliases.find((a) => named(lower, a.alias));
  if (hit) {
    const longer = otherNames.some((name) => {
      const alias = `@${name.trim().toLowerCase()}`;
      return alias.length > hit.alias.length && named(lower, alias);
    });
    if (longer) return null;
    const prompt = line.slice(hit.alias.length).replace(/^[\s,.;:!?]+/, "").trim();
    if (!prompt) {
      return { kind: "hint", message: askForPrompt(hit.handle) };
    }
    // Only something shaped like a model id: "switch to night" is a picture.
    const model = MODEL_CHANGE.exec(prompt)?.[1] ?? "";
    if (/[/\d]/.test(model) && /[-/]/.test(model)) {
      return { kind: "model", conn: hit.conn, handle: hit.handle, model };
    }
    return { kind: "picture", conn: hit.conn, handle: hit.handle, prompt };
  }
  const later = aliases.find((a) =>
    [...lower.matchAll(/\s@/g)].some((m) =>
      named(lower.slice((m.index ?? 0) + 1), a.alias),
    ),
  );
  const elsewhere = later?.handle ?? (any.some((a) => lower.includes(` ${a} `)) ? ANY_PICTURE_NAME : "");
  return elsewhere
    ? {
        kind: "elsewhere",
        message: `Start your message with @${elsewhere} to make a picture.`,
      }
    : null;
}

export type ImageMentionDeps = {
  selfName: string;
  /** The room that asked. */
  channelId: string;
  /** Every picture bot that could be used now, for `@img`. */
  usable: () => ConnectionEntry[];
  handleOf: (conn: ConnectionEntry) => string;
  /** A quick check that a ComfyUI server answers. */
  reachable: (conn: ConnectionEntry) => Promise<boolean>;
  /** Whether this picture may be made now; `signal` closes an open question. */
  consent: (
    conn: ConnectionEntry,
    handle: string,
    signal: AbortSignal,
  ) => Promise<boolean>;
  /** Makes the picture and posts it in the room that asked. */
  generate: (
    prompt: string,
    connectionId: string,
    signal: AbortSignal,
    approvedModel: string,
  ) => Promise<{ ok: boolean; error?: string }>;
  queueFor: (conn: ConnectionEntry) => ReturnType<typeof createJobQueue>;
  setModel: (connectionId: string, handle: string, model: string) => void;
  work: ReturnType<typeof createAgentWork>;
  notice: (message: string) => void;
};

/**
 * Make the picture as agent work of the owner: one at a time, stopped by End
 * now, kept when the owner switches rooms or crews. True when the line was
 * for a picture bot and must go nowhere else.
 */
export function startImageMention(
  lineage: AgentJobLineage,
  mention: ImageMention | null,
  deps: ImageMentionDeps,
): boolean {
  if (!mention || mention.kind === "elsewhere") return false;
  if (!isOwnerTyped(lineage)) return false;
  if (mention.kind === "hint") {
    deps.notice(mention.message);
    return true;
  }
  if (mention.kind === "any") {
    startAnyPicture(mention.prompt, deps);
    return true;
  }
  if (mention.kind === "model") {
    deps.setModel(mention.conn.id, mention.handle, mention.model);
    return true;
  }
  const { conn, prompt } = mention;
  const job = buildCrewAgentJob({
    jobId: newAgentJobId(),
    from: deps.selfName,
    agent: agentDisplayName(conn),
    channelId: deps.channelId,
    prompt,
  });
  if (!job) return true;
  const work = deps.work.add({
    job,
    conn,
    askedBy: null,
    rootId: null,
    gone: () => false,
    onDropped: () => {},
    onEnded: () => {},
  });
  // What the question names is what gets made.
  const model = effectivePictureModel(conn);
  void (async () => {
    const agreed = await abortable(
      deps.consent(conn, mention.handle, work.signal),
      work.signal,
    ).catch(() => false);
    if (!agreed) return work.done();
    deps.queueFor(conn).add(true, async () => {
      // Ended while it waited.
      if (!work.start()) return;
      try {
        const result = await abortable(
          deps.generate(job.prompt, conn.id, work.signal, model),
          work.signal,
        );
        if (!result.ok && !work.signal.aborted) {
          deps.notice(result.error || "Image generation failed.");
        }
      } catch {
        if (!work.signal.aborted) deps.notice("Image generation failed.");
      } finally {
        work.done();
      }
    });
  })();
  return true;
}

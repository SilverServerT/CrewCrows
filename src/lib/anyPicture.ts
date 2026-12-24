/**
 * `@img <prompt>`: whichever picture bot fits, picked by fixed rules
 * (`pictureRouter.ts`), as one piece of the owner's agent work.
 */

import { abortable } from "./abortable";
import { agentDisplayName, buildCrewAgentJob, newAgentJobId } from "./agentJobs";
import type { ConnectionEntry } from "./connections";
import type { ImageMentionDeps } from "./imageMention";
import { effectivePictureModel } from "./pictureBots";
import { pictureCost } from "./pictureCost";
import { classifyPictureFailure, runPictureRouter } from "./pictureRouter";

export const ANY_PICTURE_NAME = "img";

/** Run `task` in the connection's queue; not at all once ended. */
export function queued<T>(
  queue: ReturnType<ImageMentionDeps["queueFor"]>,
  signal: AbortSignal,
  task: () => Promise<T>,
): Promise<T> {
  const done = new Promise<T>((resolve, reject) => {
    queue.add(true, async () => {
      if (signal.aborted) return reject(signal.reason);
      try {
        resolve(await abortable(task(), signal));
      } catch (err) {
        reject(err);
      }
    });
  });
  return done;
}

export function startAnyPicture(prompt: string, deps: ImageMentionDeps): void {
  const conns = new Map(deps.usable().map((c) => [c.id, c]));
  const stand: ConnectionEntry = {
    id: ANY_PICTURE_NAME,
    name: `@${ANY_PICTURE_NAME}`,
    kind: "image",
    url: "",
  };
  const job = buildCrewAgentJob({
    jobId: newAgentJobId(),
    from: deps.selfName,
    agent: stand.name,
    channelId: deps.channelId,
    prompt,
  });
  if (!job) return;
  const work = deps.work.add({
    job,
    conn: stand,
    askedBy: null,
    rootId: null,
    gone: () => false,
    onDropped: () => {},
    onEnded: () => {},
  });
  const connOf = (id: string) => conns.get(id) ?? stand;
  work.start();
  void runPictureRouter({
    bots: [...conns.values()].map((c) => {
      const model = effectivePictureModel(c);
      return {
        connectionId: c.id,
        templateId: c.templateId ?? "",
        handle: deps.handleOf(c),
        model,
        costKind: pictureCost(c.templateId, model).kind,
      };
    }),
    isReachable: (bot) => deps.reachable(connOf(bot.connectionId)),
    askConsent: (bot) =>
      deps.consent(connOf(bot.connectionId), bot.handle, work.signal),
    attempt: async (bot) => {
      const conn = connOf(bot.connectionId);
      work.step({ job: { ...job, agent: agentDisplayName(conn) }, conn });
      const result = await queued(deps.queueFor(conn), work.signal, () =>
        deps.generate(job.prompt, conn.id, work.signal, bot.model),
      );
      if (result.ok) return { ok: true };
      const error = result.error ?? "";
      return {
        ok: false,
        error,
        failure: classifyPictureFailure(bot.templateId, error),
      };
    },
    isCancelled: () => work.signal.aborted,
  })
    .then((result) => {
      if (!result.ok && !work.signal.aborted) deps.notice(result.message);
    })
    .finally(() => work.done());
}

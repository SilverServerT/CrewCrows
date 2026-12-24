/**
 * Asked before a picture that costs money, or may. One question is open at a
 * time; nothing is requested until it is answered with yes.
 */

import type { ConnectionEntry } from "./connections";
import { effectivePictureModel } from "./pictureBots";
import {
  hasPictureConsent,
  needsPictureConsent,
  pictureCost,
  savePictureConsent,
  type PictureCost,
} from "./pictureCost";

export type PictureQuestion = {
  botName: string;
  model: string;
  cost: PictureCost;
};

type Pending = {
  question: PictureQuestion;
  connectionId: string;
  resolve: (agreed: boolean) => void;
};

export function createPictureQuestions() {
  let pending: readonly Pending[] = [];
  const listeners = new Set<() => void>();
  // False once the crew was left: nobody is there to be asked.
  let open = true;
  const emit = () => listeners.forEach((l) => l());

  const settle = (item: Pending, agreed: boolean) => {
    if (!pending.includes(item)) return;
    pending = pending.filter((p) => p !== item);
    item.resolve(agreed);
    emit();
  };

  return {
    /** True when the picture may be made now. */
    ask(
      conn: ConnectionEntry,
      botName: string,
      signal?: AbortSignal,
    ): Promise<boolean> {
      const model = effectivePictureModel(conn);
      const cost = pictureCost(conn.templateId, model);
      if (signal?.aborted || !open) return Promise.resolve(false);
      if (!needsPictureConsent(cost) || hasPictureConsent(conn.id, model)) {
        return Promise.resolve(true);
      }
      return new Promise((resolve) => {
        const item: Pending = {
          question: { botName, model, cost },
          connectionId: conn.id,
          resolve,
        };
        pending = [...pending, item];
        signal?.addEventListener("abort", () => settle(item, false), {
          once: true,
        });
        emit();
      });
    },
    /** The open question, if any. */
    current: (): PictureQuestion | null => pending[0]?.question ?? null,
    answer(agreed: boolean, alwaysOk: boolean) {
      const item = pending[0];
      if (!item) return;
      if (agreed && alwaysOk) {
        savePictureConsent(item.connectionId, item.question.model);
      }
      settle(item, agreed);
    },
    /** Answer every question with no, and ask no more until `reopen`. */
    close() {
      open = false;
      for (const item of pending) settle(item, false);
    },
    reopen() {
      open = true;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

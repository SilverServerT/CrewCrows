import { showHiddenCharacters } from "./knowledgeApproval";

/**
 * Asked before an agent uses a tool of a server the owner set to "ask me
 * first". One question is open at a time; no answer means no.
 */

export type ToolQuestion = {
  agent: string;
  server: string;
  tool: string;
  args: unknown;
};

/** `answer`: this call and the later ones to this server in the same answer. */
export type ToolConsent = "no" | "once" | "answer";

export const TOOL_QUESTION_LIMIT_MS = 120_000;
/** A second click meant for the question before must not answer the next. */
const MIN_SHOWN_MS = 500;

type Pending = {
  question: ToolQuestion;
  settle: (consent: ToolConsent) => void;
};

export function createToolQuestions() {
  let pending: readonly Pending[] = [];
  let shownAt = 0;
  // False once the crew was left: nobody is there to be asked.
  let open = true;
  const listeners = new Set<() => void>();
  const change = (next: readonly Pending[]) => {
    if (next[0] !== pending[0]) shownAt = Date.now();
    pending = next;
    listeners.forEach((l) => l());
  };

  return {
    ask(question: ToolQuestion, signal?: AbortSignal): Promise<ToolConsent> {
      if (!open || signal?.aborted) return Promise.resolve("no");
      return new Promise((resolve) => {
        const refuse = () => item.settle("no");
        const timer = setTimeout(refuse, TOOL_QUESTION_LIMIT_MS);
        const item: Pending = {
          question,
          settle: (consent) => {
            if (!pending.includes(item)) return;
            clearTimeout(timer);
            signal?.removeEventListener("abort", refuse);
            change(pending.filter((p) => p !== item));
            resolve(consent);
          },
        };
        signal?.addEventListener("abort", refuse, { once: true });
        change([...pending, item]);
      });
    },
    current: (): ToolQuestion | null => pending[0]?.question ?? null,
    answer(consent: ToolConsent) {
      if (consent !== "no" && Date.now() - shownAt < MIN_SHOWN_MS) return;
      pending[0]?.settle(consent);
    },
    /** Answer every question with no, and ask no more until `reopen`. */
    close() {
      open = false;
      for (const item of pending) item.settle("no");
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

export type AskTool = ReturnType<typeof createToolQuestions>["ask"];

const MAX_SHOWN = 4000;

/** What the agent sends along, in full or with a word about the rest. */
export function describeToolArgs(args: unknown): string {
  const text = showHiddenCharacters(JSON.stringify(args ?? {}, null, 2) ?? "{}");
  if (text === "{}") return "Nothing is sent along.";
  if (text.length <= MAX_SHOWN) return text;
  return `${text.slice(0, MAX_SHOWN)}\n… and ${text.length - MAX_SHOWN} more characters, not shown.`;
}

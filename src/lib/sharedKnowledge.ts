/**
 * Git-backed shared workspace knowledge for build-room agents.
 *
 * The bound repo's `.crewcrows/KNOWLEDGE.md` (primary) and `AGENTS.md`
 * (fallback/conventions) are read on the owner's device and injected
 * (bounded) into every agent system prompt for that room. Agents update
 * the primary file with `knowledge_write`, then commit + push it so other
 * devices receive it via their normal `repo_pull`.
 */

export const KNOWLEDGE_FILE = ".crewcrows/KNOWLEDGE.md";
export const KNOWLEDGE_AGENTS_FILE = "AGENTS.md";
/** Max chars injected into the system prompt (bounded context budget). */
export const MAX_KNOWLEDGE_PROMPT_CHARS = 8000;
/** Max chars stored in `.crewcrows/KNOWLEDGE.md`. */
export const MAX_KNOWLEDGE_FILE_CHARS = 32000;
/** Max chars accepted by one knowledge_write call. */
export const MAX_KNOWLEDGE_WRITE_CHARS = 8000;

const TRUNCATED = "\n…[truncated]";

function stripControl(value: string): string {
  return [...value]
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code === 9 || code === 10 || code === 13 || code >= 32
        ? code !== 127
        : false;
    })
    .join("");
}

/** Clean a raw knowledge file/string, capped to maxChars. */
export function cleanKnowledgeText(
  raw: unknown,
  maxChars: number = MAX_KNOWLEDGE_FILE_CHARS,
): string {
  if (typeof raw !== "string") return "";
  const cleaned = stripControl(raw.replace(/\r\n/g, "\n")).trim();
  if (!cleaned) return "";
  const max = Math.max(1, Math.floor(maxChars));
  if (cleaned.length <= max) return cleaned;
  if (max <= TRUNCATED.length) return cleaned.slice(0, max);
  return `${cleaned.slice(0, max - TRUNCATED.length).trimEnd()}${TRUNCATED}`;
}

/**
 * Build the bounded system-prompt context from the repo's knowledge files.
 * Returns undefined when both are missing/empty. Primary file comes first;
 * AGENTS.md is included with whatever budget remains.
 */
export function buildSharedKnowledgePrompt(input: {
  primary?: string | null;
  agents?: string | null;
  maxChars?: number;
}): string | undefined {
  const max = Math.max(
    200,
    Math.min(
      MAX_KNOWLEDGE_PROMPT_CHARS,
      Math.floor(input?.maxChars ?? MAX_KNOWLEDGE_PROMPT_CHARS),
    ),
  );
  const header =
    "Shared workspace knowledge (from the bound repo on this device; " +
    "use knowledge_read to re-read it and knowledge_write to update it, " +
    "then repo_commit + repo_push so teammates get it; repo_pull before " +
    "assuming a teammate's update has arrived):";
  const primary = cleanKnowledgeText(input?.primary, max);
  const agents = cleanKnowledgeText(input?.agents, max);
  const sections: string[] = [];
  if (primary) sections.push(`### ${KNOWLEDGE_FILE}\n${primary}`);
  if (agents) sections.push(`### ${KNOWLEDGE_AGENTS_FILE}\n${agents}`);
  if (sections.length === 0) return undefined;

  const full = `${header}\n\n${sections.join("\n\n")}`;
  if (full.length <= max) return full;
  if (max <= header.length + TRUNCATED.length + 1) {
    return `${header.slice(0, Math.max(0, max - TRUNCATED.length))}${TRUNCATED}`;
  }
  const budget = max - header.length - 2 - TRUNCATED.length;
  let body = "";
  for (const section of sections) {
    if (!section) continue;
    const sep = body ? "\n\n" : "";
    if (body.length + sep.length + section.length <= budget) {
      body += sep + section;
      continue;
    }
    const room = budget - body.length - sep.length;
    if (room > 40) {
      body += sep + section.slice(0, room).trimEnd();
    }
    break;
  }
  return `${header}\n\n${body}${TRUNCATED}`.slice(0, max);
}

/**
 * Compute the next `.crewcrows/KNOWLEDGE.md` contents. Append preserves
 * prior knowledge; replace overwrites it. Bounded both per call and total.
 */
export function nextKnowledgeText(
  current: unknown,
  addition: unknown,
  mode: unknown = "append",
): { ok: true; text: string; mode: "append" | "replace" } | { ok: false; error: string } {
  const normalizedMode = mode === "replace" ? "replace" : "append";
  if (mode !== undefined && mode !== "append" && mode !== "replace") {
    return { ok: false, error: '"mode" must be "append" or "replace".' };
  }
  if (typeof addition !== "string") {
    return { ok: false, error: '"content" must be a string.' };
  }
  const clean = cleanKnowledgeText(addition, MAX_KNOWLEDGE_WRITE_CHARS + 1);
  if (!clean) return { ok: false, error: '"content" must be non-empty.' };
  if (clean.length > MAX_KNOWLEDGE_WRITE_CHARS) {
    return {
      ok: false,
      error: `"content" exceeds ${MAX_KNOWLEDGE_WRITE_CHARS} chars.`,
    };
  }
  let text: string;
  if (normalizedMode === "replace") {
    text = `${clean}\n`;
  } else {
    const existing = cleanKnowledgeText(current, MAX_KNOWLEDGE_FILE_CHARS);
    text = existing ? `${existing}\n\n${clean}\n` : `${clean}\n`;
  }
  if (text.trim().length > MAX_KNOWLEDGE_FILE_CHARS) {
    return {
      ok: false,
      error: `Shared knowledge would exceed ${MAX_KNOWLEDGE_FILE_CHARS} chars — use mode "replace" to trim it.`,
    };
  }
  return { ok: true, text, mode: normalizedMode };
}

/** Longest commit message an agent may write; leaves room for the mark. */
export const MAX_AGENT_COMMIT_CHARS = 1700;

const oneLine = (value: string, max: number) =>
  value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, " ").trim().slice(0, max);

/**
 * The commit has the owner's name as author, so its last line says which
 * agent and model made it.
 */
export function markAiCommit(
  message: string,
  agent: { name: string; model?: string },
): string {
  const name = oneLine(agent.name, 80) || "agent";
  const model = oneLine(agent.model ?? "", 120);
  return `${message.trim()}\n\nMade-by-AI: ${name}${model ? ` (${model})` : ""}`;
}

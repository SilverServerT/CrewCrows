import type { ChatEntry } from "./chatHistory";

/**
 * Build the short agent-prompt context listing chat images pushed to the
 * Build Room repo so any tagged agent can fetch/pull and use them. A
 * picture's own name is left out: its sender chose it, and this text is part
 * of the agent's instructions.
 */
export function buildPushedImagesPrompt(
  entries: ChatEntry[],
  repoUrl?: string,
  max = 6,
): string | undefined {
  const pushed = (entries ?? [])
    .filter((entry) => entry && entry.imageRepo)
    .slice(-Math.max(1, max));
  if (pushed.length === 0) return undefined;
  const lines = pushed.map((entry) => {
    const meta = entry.imageRepo!;
    const commit = meta.commit ? `, commit ${meta.commit}` : "";
    return `- ${meta.path} (branch ${meta.branch}${commit})`;
  });
  const repo = typeof repoUrl === "string" && repoUrl.trim()
    ? [`Project repo: ${repoUrl.trim()}`]
    : [];
  return [
    "Chat images pushed to git for this room:",
    ...lines,
    ...repo,
    "When the user asks you to use a pushed image, note that it is not in the working tree: fetch/pull that branch or commit, take the image file from it (for example `git checkout <commit> -- <path>`), then copy/commit it where it belongs. If your tools cannot do that, say so.",
  ].join("\n");
}

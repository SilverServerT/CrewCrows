import type { ProjectBranch, ProjectStatus } from "./desktop";

/**
 * Renderer-side presentation helpers for the per-device project bind
 * (docs/git-sync-design.md P1). The repo path itself never enters the
 * renderer: main process holds it and returns display status only.
 */

/** One-line local-repo summary for the CodePanel row. */
export function projectStatusSummary(status: ProjectStatus): string {
  const parts: string[] = [
    status.name,
    status.branch ?? "detached",
    status.head,
    status.dirty ? "dirty" : "clean",
  ];
  if (status.untracked > 0) parts.push(`${status.untracked} untracked`);
  if (status.ahead !== null && status.ahead > 0) {
    parts.push(`↑${status.ahead}`);
  }
  if (status.behind !== null && status.behind > 0) {
    parts.push(`↓${status.behind} behind`);
  }
  return parts.join(" · ");
}

/**
 * Which head label presence should announce: the bound repo's real HEAD
 * wins; the manual settings label is the fallback for unbound devices.
 */
export function presenceHeadFor(
  bound: ProjectStatus | null,
  manualHead: string,
): string {
  return bound?.head || manualHead || "";
}

/**
 * Suggest an existing local branch for a presence topic slug: exact
 * match first, then a branch ending in `/<topic>`, then a branch with
 * `<topic>` as a path segment. Suggestion only — switching always
 * requires the user's explicit click and main-side membership checks.
 */
export function suggestBranchForTopic(
  topic: string,
  branches: ProjectBranch[],
): string | null {
  const slug = (topic || "").trim();
  if (!slug) return null;
  const exact = branches.find((b) => b.name === slug);
  if (exact) return exact.name;
  const suffix = branches.find((b) => b.name.endsWith(`/${slug}`));
  if (suffix) return suffix.name;
  const segment = branches.find((b) => b.name.split("/").includes(slug));
  return segment?.name ?? null;
}

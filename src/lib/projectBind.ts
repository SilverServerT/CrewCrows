import type { ProjectStatus } from "./desktop";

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

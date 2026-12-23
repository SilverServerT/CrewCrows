export type RepoProvider = "github" | "gitea" | "generic";

export type RepoHostInfo = {
  provider: RepoProvider;
  /** Human-facing provider name ("GitHub", "Gitea", "Git host"). */
  providerLabel: string;
  /** hostname[:port] as written in the repo URL. */
  host: string;
  owner?: string;
  repo?: string;
  /** Sanitized http(s) page for the repo (https assumed for git@ scp URLs). */
  webUrl?: string;
  /** Provider access/collaborator settings page when known. */
  collaboratorUrl?: string;
  /** Provider "new repository" page when known. */
  newRepoUrl?: string;
};

const OWNER_REPO_RE = /^[A-Za-z0-9_.-]+$/;
const SCP_RE = /^git@([A-Za-z0-9.-]+):([A-Za-z0-9._/-]+)$/i;

function validPart(value: string): boolean {
  return (
    OWNER_REPO_RE.test(value) &&
    value !== "." &&
    value !== ".." &&
    value.length <= 128
  );
}

function cleanRepoName(raw: string): string {
  return raw.replace(/\.git$/i, "");
}

function detectProvider(hostname: string, port: string): RepoProvider {
  const h = hostname.toLowerCase();
  if (h === "github.com" || h === "www.github.com") return "github";
  if (h.includes("gitea") || port === "3000") return "gitea";
  return "generic";
}

/**
 * Parse a repo URL (http/https or git@host:path) into provider-aware links.
 * Non-GitHub hosts are treated as generic Git hosts unless they look like
 * Gitea (hostname contains "gitea" or default :3000 port); GitHub-only
 * labels/links are never shown for generic/Gitea hosts.
 */
export function repoHostInfo(repoUrl: unknown): RepoHostInfo | null {
  if (typeof repoUrl !== "string") return null;
  const raw = repoUrl.trim();
  if (!raw || raw.length > 512 || /\s/.test(raw)) return null;

  let host = "";
  let origin = "";
  let pathPart = "";
  const scp = SCP_RE.exec(raw);
  if (scp) {
    host = scp[1]!;
    origin = `https://${host}`;
    pathPart = scp[2]!;
  } else {
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      return null;
    }
    if (
      (parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
      !parsed.hostname ||
      parsed.username ||
      parsed.password
    ) {
      return null;
    }
    host = parsed.host;
    origin = parsed.origin;
    pathPart = parsed.pathname;
  }
  const parts = pathPart.split("/").filter(Boolean);
  const owner = parts[0] ?? "";
  const repo = cleanRepoName(parts[1] ?? "");
  const provider = detectProvider(host.split(":")[0] ?? host, host.includes(":") ? host.split(":").pop() ?? "" : "");
  if (provider === "github") host = "github.com";
  const providerLabel =
    provider === "github" ? "GitHub" : provider === "gitea" ? "Gitea" : "Git host";
  const validNames = Boolean(owner && repo && validPart(owner) && validPart(repo));
  const webUrl = validNames ? `${origin}/${owner}/${repo}` : undefined;
  let collaboratorUrl: string | undefined;
  let newRepoUrl: string | undefined;
  if (provider === "github") {
    newRepoUrl = "https://github.com/new";
    if (validNames) {
      collaboratorUrl = `https://github.com/${owner}/${repo}/settings/access`;
    }
  } else if (provider === "gitea") {
    newRepoUrl = `${origin}/repo/create`;
    if (validNames) {
      collaboratorUrl = `${origin}/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/settings/collaboration`;
    }
  }
  return {
    provider,
    providerLabel,
    host,
    ...(validNames ? { owner, repo } : {}),
    ...(webUrl ? { webUrl } : {}),
    ...(collaboratorUrl ? { collaboratorUrl } : {}),
    ...(newRepoUrl ? { newRepoUrl } : {}),
  };
}

export function externalRepoLink(
  repoUrl: unknown,
): { href: string; label: string } | null {
  const info = repoHostInfo(repoUrl);
  if (!info?.webUrl) return null;
  return {
    href: info.webUrl,
    label: info.provider === "github" ? "Open on GitHub ↗" : "Open repo ↗",
  };
}

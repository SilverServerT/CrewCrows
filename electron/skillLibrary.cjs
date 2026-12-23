/**
 * Safe read-only AnySkill-compatible GitHub skill library backend.
 *
 * Pure Node (no Electron imports): all network access goes to the fixed host
 * api.github.com, response sizes and timeouts are bounded, and every failure
 * maps to fixed user-safe copy (never raw bodies, tokens, or local paths).
 */

const MAX_INDEX_BYTES = 262144;
const MAX_SKILLS = 200;
const MAX_SKILL_FILE_CHARS = 16000;
const MAX_SKILL_FETCH_BYTES = 65536;
const MAX_TOKEN_LENGTH = 500;
const MAX_REPO_LENGTH = 201;
const MAX_BRANCH_LENGTH = 128;

const GITHUB_API_BASE = "https://api.github.com";
const GITHUB_HOST = "api.github.com";
const GITHUB_API_VERSION = "2022-11-28";
const USER_AGENT = "CrewCrows";
const FETCH_TIMEOUT_MS = 15000;

const REPO_ERROR = "Enter a GitHub repo like owner/my-skills.";
const BRANCH_ERROR = "Enter a branch name like main.";
const TOKEN_ERROR =
  "That token doesn't look right — paste a GitHub fine-grained token without spaces.";
const FORMAT_ERROR = "The skill index isn't in the expected AnySkill format.";
const AUTH_ERROR =
  "GitHub refused access — check the token has Contents: Read-only for this repo.";
const RATE_LIMIT_ERROR =
  "GitHub rate limit reached — wait a bit and try again.";
const NETWORK_ERROR =
  "Couldn't reach GitHub — check the connection and try again.";
const TIMEOUT_ERROR = "GitHub took too long to answer — try again.";
const GITHUB_ERROR =
  "GitHub couldn't answer that request — try again.";
const COMMIT_NOT_FOUND_ERROR =
  "Couldn't find that repo or branch — check the repo name, branch and token.";
const NO_COMMITS_ERROR =
  "That repo has no commits on that branch yet — push a skill first.";
const NO_INDEX_ERROR =
  "No index.json found in that repo yet — push a skill so AnySkill's GitHub Action can build the index, then Refresh.";
const SKILL_FILE_NOT_FOUND_ERROR =
  "That skill file wasn't found in the repo — try refreshing the skill library.";

function hasControlChar(value) {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

function stripControlChars(value, keepWhitespace) {
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (keepWhitespace && (code === 9 || code === 10 || code === 13)) {
      out += value[i];
      continue;
    }
    if (code < 32 || code === 127) continue;
    out += value[i];
  }
  return out;
}

function validateSkillRepo(value) {
  if (typeof value !== "string") return { ok: false, error: REPO_ERROR };
  const repo = value.trim();
  if (!repo || repo.length > MAX_REPO_LENGTH) {
    return { ok: false, error: REPO_ERROR };
  }
  if (!/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(repo)) {
    return { ok: false, error: REPO_ERROR };
  }
  const parts = repo.split("/");
  for (const part of parts) {
    if (!part || part === "." || part === ".." || part.includes("..")) {
      return { ok: false, error: REPO_ERROR };
    }
  }
  return { ok: true, repo };
}

function validateSkillBranch(value) {
  if (typeof value !== "string") return { ok: false, error: BRANCH_ERROR };
  const branch = value.trim();
  if (!branch || branch.length > MAX_BRANCH_LENGTH) {
    return { ok: false, error: BRANCH_ERROR };
  }
  if (!/^[A-Za-z0-9._/-]+$/.test(branch)) {
    return { ok: false, error: BRANCH_ERROR };
  }
  if (
    branch.includes("..") ||
    branch.startsWith("/") ||
    branch.endsWith("/") ||
    branch.includes("//")
  ) {
    return { ok: false, error: BRANCH_ERROR };
  }
  return { ok: true, branch };
}

function validateSkillToken(value) {
  if (typeof value !== "string") return { ok: false, error: TOKEN_ERROR };
  const token = value.trim();
  if (!token) return { ok: true, token: "" };
  if (token.length > MAX_TOKEN_LENGTH) {
    return { ok: false, error: TOKEN_ERROR };
  }
  for (let i = 0; i < token.length; i += 1) {
    const code = token.charCodeAt(i);
    if (code <= 32 || code === 127 || (code >= 128 && code <= 159)) {
      return { ok: false, error: TOKEN_ERROR };
    }
  }
  if (/\s/.test(token)) return { ok: false, error: TOKEN_ERROR };
  return { ok: true, token };
}

function validateSafeRelativePath(value, maxLength) {
  if (typeof value !== "string") return null;
  let path = value.trim().replace(/\\/g, "/");
  if (!path || path.length > maxLength) return null;
  if (path.startsWith("/") || path.endsWith("/") || path.includes("//")) {
    return null;
  }
  for (let i = 0; i < path.length; i += 1) {
    const code = path.charCodeAt(i);
    if (code < 32 || code === 127) return null;
  }
  const segments = path.split("/");
  for (const segment of segments) {
    if (!segment || segment === "." || segment === "..") return null;
  }
  return path;
}

function validateSkillContentPath(value) {
  const path = validateSafeRelativePath(value, 400);
  if (!path || !path.startsWith("skills/")) return null;
  return path;
}

function parseSkillIndex(raw) {
  let parsed = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { ok: false, error: FORMAT_ERROR };
    }
  }
  if (!Array.isArray(parsed)) {
    return { ok: false, error: FORMAT_ERROR };
  }
  const skills = [];
  const seen = new Set();
  const entries = parsed.slice(0, MAX_SKILLS);
  for (const entry of entries) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const rawName = typeof entry.name === "string" ? entry.name.trim() : "";
    if (
      !rawName ||
      rawName.length > 80 ||
      hasControlChar(rawName)
    ) {
      continue;
    }
    const description =
      typeof entry.description === "string"
        ? entry.description.trim().slice(0, 400)
        : "";
    const category =
      typeof entry.category === "string"
        ? entry.category.trim().slice(0, 120)
        : "";
    const rawPath =
      typeof entry.path === "string" && entry.path.trim()
        ? entry.path
        : typeof entry.file === "string"
          ? entry.file
          : "";
    if (!rawPath) continue;
    let path = rawPath.trim().replace(/\\/g, "/");
    if (path.endsWith("/SKILL.md")) {
      path = path.slice(0, -"/SKILL.md".length);
    }
    const safePath = validateSkillContentPath(path);
    if (!safePath) continue;
    const lowerName = rawName.toLowerCase();
    if (seen.has(lowerName)) continue;
    const skill = {
      name: rawName,
      description,
      category,
      path: safePath,
    };
    if (Array.isArray(entry.files)) {
      const files = [];
      const seenFiles = new Set();
      for (const fileRaw of entry.files) {
        if (files.length >= 100) break;
        const file = validateSafeRelativePath(fileRaw, 400);
        if (!file || seenFiles.has(file)) continue;
        seenFiles.add(file);
        files.push(file);
      }
      if (files.length > 0) skill.files = files;
    }
    seen.add(lowerName);
    skills.push(skill);
  }
  skills.sort(
    (a, b) =>
      a.category.localeCompare(b.category) || a.name.localeCompare(b.name),
  );
  return { ok: true, skills };
}

function parseSkillMarkdown(raw) {
  if (typeof raw !== "string" || !raw) {
    return { text: "", truncated: false };
  }
  let text = stripControlChars(raw, true);
  text = text.replace(/\r\n/g, "\n").trim();
  if (!text) return { text: "", truncated: false };
  if (text.length > MAX_SKILL_FILE_CHARS) {
    return { text: text.slice(0, MAX_SKILL_FILE_CHARS), truncated: true };
  }
  return { text, truncated: false };
}

function apiHeaders(token, accept) {
  const acceptValue =
    typeof accept === "string" && accept.trim()
      ? accept.trim()
      : "application/vnd.github+json";
  const headers = {
    Accept: acceptValue,
    "X-GitHub-Api-Version": GITHUB_API_VERSION,
    "User-Agent": USER_AGENT,
  };
  if (typeof token === "string" && token.length > 0) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

function isApiUrl(url) {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "https:" &&
      parsed.hostname === GITHUB_HOST &&
      !parsed.port &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}

function repoApiPath(repo) {
  const [owner, name] = repo.split("/");
  return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
}

function apiUrl(pathname) {
  return `${GITHUB_API_BASE}${pathname}`;
}

function encodePathSegments(path) {
  return path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function getHeader(source, name) {
  const headers = source && source.headers ? source.headers : source;
  if (!headers) return null;
  if (typeof headers.get === "function") {
    const value = headers.get(name);
    if (value != null) return String(value);
    const lower = headers.get(name.toLowerCase());
    return lower != null ? String(lower) : null;
  }
  if (typeof headers === "object") {
    const target = name.toLowerCase();
    for (const [key, value] of Object.entries(headers)) {
      if (String(key).toLowerCase() === target && value != null) {
        return String(value);
      }
    }
  }
  return null;
}

function mapStatusError(status, headers, notFoundError) {
  const remaining = getHeader(headers, "x-ratelimit-remaining");
  const rateLimited =
    status === 429 ||
    (status === 403 && remaining != null && remaining.trim() === "0");
  if (rateLimited) {
    return { code: "rate-limit", error: RATE_LIMIT_ERROR };
  }
  if (status === 401 || status === 403) {
    return { code: "auth", error: AUTH_ERROR };
  }
  if (status === 404) {
    return { code: "not-found", error: notFoundError || GITHUB_ERROR };
  }
  return { code: "github", error: GITHUB_ERROR };
}

async function githubRequest(url, options = {}) {
  if (!isApiUrl(url)) {
    return { ok: false, code: "github", error: GITHUB_ERROR };
  }
  const fn =
    typeof options.fetchFn === "function"
      ? options.fetchFn
      : globalThis.fetch;
  if (typeof fn !== "function") {
    return { ok: false, code: "network", error: NETWORK_ERROR };
  }
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      controller.abort();
    } catch {
      // Abort is best-effort.
    }
  }, FETCH_TIMEOUT_MS);
  try {
    const response = await fn(url, {
      method: "GET",
      headers: options.headers,
      signal: controller.signal,
      redirect: "error",
    });
    if (!response) {
      return { ok: false, code: "network", error: NETWORK_ERROR };
    }
    const status =
      Number(response.status) || (response.ok === true ? 200 : 0);
    if (status < 200 || status >= 300) {
      const mapped = mapStatusError(
        status,
        response.headers,
        options.notFoundError,
      );
      return {
        ok: false,
        status,
        code: mapped.code,
        error: mapped.error,
      };
    }
    let text = "";
    if (typeof response.text === "function") {
      text = await response.text();
    } else if (typeof response.json === "function") {
      text = JSON.stringify(await response.json());
    }
    if (typeof text !== "string") text = "";
    const contentLength = Number(getHeader(response, "content-length"));
    const hasContentLength = Number.isFinite(contentLength) && contentLength > 0;
    let capped = false;
    if (
      typeof options.maxBytes === "number" &&
      options.maxBytes > 0 &&
      text.length > options.maxBytes
    ) {
      text = text.slice(0, options.maxBytes);
      capped = true;
    }
    if (
      hasContentLength &&
      typeof options.maxBytes === "number" &&
      contentLength > options.maxBytes
    ) {
      capped = true;
    }
    return { ok: true, status, text, capped };
  } catch (err) {
    if (timedOut || (err && err.name === "AbortError")) {
      return { ok: false, code: "timeout", error: TIMEOUT_ERROR };
    }
    return { ok: false, code: "network", error: NETWORK_ERROR };
  } finally {
    clearTimeout(timer);
  }
}

async function githubFetchJson(url, options = {}) {
  const res = await githubRequest(url, options);
  if (!res.ok) return res;
  let data;
  try {
    data = JSON.parse(res.text);
  } catch {
    return { ok: false, status: res.status, code: "github", error: GITHUB_ERROR };
  }
  return { ok: true, status: res.status, data };
}

async function githubFetchRaw(url, options = {}) {
  return githubRequest(url, options);
}

async function syncSkillLibrary(input = {}) {
  const repoRes = validateSkillRepo(input.repo);
  if (!repoRes.ok) {
    return { ok: false, code: "invalid", error: repoRes.error };
  }
  const branchRes = validateSkillBranch(input.branch);
  if (!branchRes.ok) {
    return { ok: false, code: "invalid", error: branchRes.error };
  }
  const tokenRes = validateSkillToken(
    input.token == null ? "" : input.token,
  );
  if (!tokenRes.ok) {
    return { ok: false, code: "invalid", error: tokenRes.error };
  }
  const repo = repoRes.repo;
  const branch = branchRes.branch;
  const token = tokenRes.token;
  const fetchFn = input.fetchFn;
  const base = repoApiPath(repo);

  const commitUrl = apiUrl(
    `${base}/commits/${encodeURIComponent(branch)}`,
  );
  const commitRes = await githubFetchJson(commitUrl, {
    headers: apiHeaders(token),
    notFoundError: COMMIT_NOT_FOUND_ERROR,
    maxBytes: MAX_INDEX_BYTES,
    fetchFn,
  });
  if (!commitRes.ok) {
    if (commitRes.status === 409 || commitRes.status === 422) {
      return { ok: false, code: "not-found", error: NO_COMMITS_ERROR };
    }
    return { ok: false, code: commitRes.code, error: commitRes.error };
  }
  let commitData = commitRes.data;
  if (Array.isArray(commitData)) commitData = commitData[0];
  const sha =
    commitData && typeof commitData === "object" ? commitData.sha : null;
  if (typeof sha !== "string" || !/^[0-9a-f]{40}$/.test(sha)) {
    return { ok: false, code: "github", error: GITHUB_ERROR };
  }

  const indexUrl = apiUrl(
    `${base}/contents/index.json?ref=${encodeURIComponent(sha)}`,
  );
  const indexRes = await githubFetchRaw(indexUrl, {
    headers: apiHeaders(token, "application/vnd.github.raw+json"),
    maxBytes: MAX_INDEX_BYTES,
    notFoundError: NO_INDEX_ERROR,
    fetchFn,
  });
  if (!indexRes.ok) {
    if (indexRes.status === 404) {
      return { ok: false, code: "no-index", error: NO_INDEX_ERROR };
    }
    return { ok: false, code: indexRes.code, error: indexRes.error };
  }
  const parsed = parseSkillIndex(indexRes.text);
  if (!parsed.ok) {
    return { ok: false, code: "index", error: parsed.error };
  }
  return {
    ok: true,
    commitSha: sha,
    syncedAt: Date.now(),
    skills: parsed.skills,
  };
}

async function readSkillContent(input = {}) {
  const repoRes = validateSkillRepo(input.repo);
  if (!repoRes.ok) {
    return { ok: false, code: "invalid", error: repoRes.error };
  }
  const tokenRes = validateSkillToken(
    input.token == null ? "" : input.token,
  );
  if (!tokenRes.ok) {
    return { ok: false, code: "invalid", error: tokenRes.error };
  }
  const commitSha = input.commitSha;
  if (typeof commitSha !== "string" || !/^[0-9a-f]{40}$/.test(commitSha)) {
    return {
      ok: false,
      code: "invalid",
      error: "That skill file path isn't valid.",
    };
  }
  const safePath = validateSkillContentPath(input.path);
  if (!safePath) {
    return {
      ok: false,
      code: "invalid",
      error: "That skill file path isn't valid.",
    };
  }
  const url = apiUrl(
    `${repoApiPath(repoRes.repo)}/contents/${encodePathSegments(safePath)}?ref=${encodeURIComponent(commitSha)}`,
  );
  const res = await githubFetchRaw(url, {
    headers: apiHeaders(tokenRes.token, "application/vnd.github.raw+json"),
    maxBytes: MAX_SKILL_FETCH_BYTES,
    notFoundError: SKILL_FILE_NOT_FOUND_ERROR,
    fetchFn: input.fetchFn,
  });
  if (!res.ok) {
    return { ok: false, code: res.code, error: res.error };
  }
  const parsed = parseSkillMarkdown(res.text);
  return {
    ok: true,
    text: parsed.text,
    truncated: parsed.truncated === true || res.capped === true,
  };
}

// Built-in read-only demo skills: let users try the Skill library flow with
// no GitHub repo or token. Shape matches AnySkill index entries.
const DEMO_SKILLS = [
  {
    name: "code-review",
    description: "Checklist for reviewing a teammate's code change.",
    category: "dev",
    path: "skills/dev/code-review",
    files: ["skills/dev/code-review/SKILL.md"],
    text: `---
name: code-review
description: Checklist for reviewing a teammate's code change.
---

# Code review

1. Pull the latest shared branch and read the diff with repo_log / repo_read before commenting.
2. What changed and why? Check the task matches the change and nothing unrelated slipped in.
3. Look for bugs: edge cases, empty/missing inputs, error handling, off-by-one, async races, path escapes.
4. Check tests cover the new behavior; run the room build (repo_build) before approving.
5. Keep feedback short and actionable: list must-fix items first, then optional suggestions.
6. Reply in Crew chat with the verdict (approve or changes needed) and mention the author.
`,
  },
  {
    name: "release-notes",
    description: "Turn merged changes into short, friendly release notes.",
    category: "docs",
    path: "skills/docs/release-notes",
    files: ["skills/docs/release-notes/SKILL.md"],
    text: `---
name: release-notes
description: Turn merged changes into short, friendly release notes.
---

# Release notes

1. Read recent commits with repo_log; group user-facing changes (features, fixes, polish).
2. Skip internal-only refactors and chore commits unless they affect users.
3. Use one plain bullet per change, past tense, no jargon or issue numbers.
4. Put breaking changes or setup steps first; keep the whole note under ~12 lines.
5. Save to RELEASE_NOTES.md or append to the project's notes file, then summarize in chat.
`,
  },
  {
    name: "project-kickoff",
    description: "Set up shared knowledge and a plan when starting a project together.",
    category: "collab",
    path: "skills/collab/project-kickoff",
    files: ["skills/collab/project-kickoff/SKILL.md"],
    text: `---
name: project-kickoff
description: Set up shared knowledge and a plan when starting a project together.
---

# Project kickoff

1. Agree on the branch (never push main directly), roles and handoff format in Crew chat.
2. Write shared knowledge with knowledge_write: goal, conventions, roles, open questions, branch name.
3. Commit and push .crewcrows/KNOWLEDGE.md so teammates receive it with repo_pull.
4. Break the work into small milestones and assign the first one with a crew_chat @mention.
5. Each handoff: commit + push, then crew_chat @mention with what changed and what is next.
`,
  },
];

function demoSkillSummaries() {
  return DEMO_SKILLS.map(({ text: _text, ...summary }) => ({
    ...summary,
    files: [...summary.files],
  }));
}

function demoSkillContent(nameRaw) {
  const wanted =
    typeof nameRaw === "string" ? nameRaw.trim().toLowerCase() : "";
  if (!wanted) return null;
  const skill = DEMO_SKILLS.find((item) => item.name.toLowerCase() === wanted);
  if (!skill) return null;
  return { ok: true, text: skill.text, truncated: false };
}

module.exports = {
  MAX_INDEX_BYTES,
  MAX_SKILLS,
  MAX_SKILL_FILE_CHARS,
  MAX_SKILL_FETCH_BYTES,
  MAX_TOKEN_LENGTH,
  MAX_REPO_LENGTH,
  MAX_BRANCH_LENGTH,
  validateSkillRepo,
  validateSkillBranch,
  validateSkillToken,
  parseSkillIndex,
  parseSkillMarkdown,
  apiHeaders,
  githubFetchJson,
  githubFetchRaw,
  syncSkillLibrary,
  readSkillContent,
  DEMO_SKILLS,
  demoSkillSummaries,
  demoSkillContent,
};

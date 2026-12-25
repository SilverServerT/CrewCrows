/**
 * Pure propose → verify → land protocol helpers (git landing audit P0).
 * No I/O, no git calls, no peer-supplied execution: the main-process
 * gitRunner performs the actual operations and this module decides
 * verdicts, validates local verify config, reduces landing state, and
 * formats plain-text chat cards / announcements.
 */

export type LandingState =
  | "proposed"
  | "queued"
  | "verifying"
  | "ready"
  | "landing"
  | "landed"
  | "bounced"
  | "escalated"
  | "withdrawn";

export type LandingVerdict = {
  outcome: "land" | "bounce" | "escalate" | "already-landed";
  reason?: string;
  detail?: string;
  /** Conflicted file paths (already capped/sanitized) when reason is conflict. */
  files?: string[];
};

export type LandingProposal = {
  id?: string;
  repoKey: string;
  topic: string;
  author: string;
  owner: string;
  trunk: string;
  baseSha?: string;
  headSha: string;
  createdAt: number;
  status: LandingState;
  reason?: string;
  detail?: string;
  verdict?: LandingVerdict;
  newTrunkHead?: string;
};

export type LandingVerifyInput = {
  ran: boolean;
  ok: boolean;
  exitCode?: number | null;
  timedOut?: boolean;
};

export type LandingPolicy = {
  /**
   * True when the target trunk is protected. Fail-closed: landing on a
   * protected trunk requires allowAuthorSelfLand === true; otherwise
   * decideLand bounces with reason "trunk-protected".
   */
  trunkProtected: boolean;
  allowAuthorSelfLand?: boolean;
};

export type DecideLandInput = {
  expect?: "propose-land";
  trunkSha: string;
  topicSha: string;
  verify: LandingVerifyInput;
  conflicts: null | string[];
  policy: LandingPolicy;
  /** Caller-derived ancestry: topic is already ancestor-of/equal to trunk. */
  alreadyLanded?: boolean;
  /** Caller-derived: trunk moved and is no longer contained by the topic. */
  landBehind?: boolean;
  /** Caller-derived: topic head no longer matches the proposed head. */
  headMismatch?: boolean;
  /** Caller-derived: verify ran against a different head than the proposal. */
  staleVerify?: boolean;
};

const MAX_CONFLICT_FILES = 50;
const MAX_CONFLICT_PATH = 200;
const MAX_ARGS = 16;
const MAX_ARG_LENGTH = 256;
export const DEFAULT_VERIFY_TIMEOUT_MS = 180_000;
export const MIN_VERIFY_TIMEOUT_MS = 5_000;
export const MAX_VERIFY_TIMEOUT_MS = 600_000;

function shaEqual(a: unknown, b: unknown): boolean {
  return (
    typeof a === "string" &&
    typeof b === "string" &&
    a.trim().length > 0 &&
    a.trim().toLowerCase() === b.trim().toLowerCase()
  );
}

function stripControlChars(value: string, replacement: string): string {
  let out = "";
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    out += code <= 0x1f || code === 0x7f ? replacement : ch;
  }
  return out;
}

function sanitizeConflicts(conflicts: string[]): string[] {
  const out: string[] = [];
  for (const raw of conflicts) {
    if (typeof raw !== "string") continue;
    const name = stripControlChars(raw, " ")
      .trim()
      .slice(0, MAX_CONFLICT_PATH);
    if (!name) continue;
    if (out.includes(name)) continue;
    if (out.length >= MAX_CONFLICT_FILES) break;
    out.push(name);
  }
  return out;
}

/**
 * Pure landing decision mirroring the merge-master safety rails:
 * already landed → land-behind → head-mismatch → verify gate (never
 * land unverified; timeout is not a pass) → conflict → protected
 * trunk policy → land. No force, no override of verify.
 */
export function decideLand(input: DecideLandInput): LandingVerdict {
  const src = input || ({} as DecideLandInput);
  if (src.expect !== undefined && src.expect !== "propose-land") {
    return {
      outcome: "bounce",
      reason: "invalid-expect",
      detail: "Unexpected landing request.",
    };
  }

  if (src.alreadyLanded === true || shaEqual(src.trunkSha, src.topicSha)) {
    return { outcome: "already-landed", reason: "already-landed" };
  }

  if (src.headMismatch === true) {
    return { outcome: "bounce", reason: "head-mismatch" };
  }

  if (src.landBehind === true) {
    return { outcome: "bounce", reason: "land-behind" };
  }

  const verify = src.verify;
  if (!verify || verify.ran !== true) {
    return {
      outcome: "bounce",
      reason: "verify-not-configured",
      detail: "No verify run is bound to this proposal.",
    };
  }
  if (verify.timedOut === true) {
    return {
      outcome: "bounce",
      reason: "verify-timeout",
      detail: "Verify timed out — a timeout is not a pass.",
    };
  }
  if (src.staleVerify === true) {
    return { outcome: "bounce", reason: "stale-verify" };
  }
  if (verify.ok !== true) {
    const exitCode =
      typeof verify.exitCode === "number" && Number.isFinite(verify.exitCode)
        ? verify.exitCode
        : null;
    return {
      outcome: "bounce",
      reason: "verify-failed",
      detail: exitCode !== null ? `Verify exited ${exitCode}.` : undefined,
    };
  }

  if (src.conflicts === undefined) {
    return {
      outcome: "escalate",
      reason: "conflict-check-unavailable",
      detail: "Conflict check wasn't run — refusing to guess clean.",
    };
  }
  if (src.conflicts !== null && !Array.isArray(src.conflicts)) {
    return {
      outcome: "escalate",
      reason: "conflict-check-unavailable",
      detail: "Conflict check result was unreadable.",
    };
  }
  if (Array.isArray(src.conflicts) && src.conflicts.length > 0) {
    const files = sanitizeConflicts(src.conflicts);
    const shown = files.slice(0, 5).join(", ");
    const more = files.length > 5 ? ` (+${files.length - 5} more)` : "";
    return {
      outcome: "bounce",
      reason: "conflict",
      detail: files.length > 0 ? `Conflicts: ${shown}${more}` : undefined,
      files,
    };
  }

  const policy = src.policy || ({} as LandingPolicy);
  if (policy.trunkProtected === true && policy.allowAuthorSelfLand !== true) {
    return {
      outcome: "bounce",
      reason: "trunk-protected",
      detail: "Trunk is protected and this policy does not allow landing.",
    };
  }

  return { outcome: "land" };
}

export type LandingConfigInput = {
  verifyCommand?: string[] | null;
  timeoutMs?: number | null;
};

export type LandingConfig = {
  verifyCommand: string[];
  timeoutMs: number;
  configured: boolean;
};

export type LandingConfigValidation =
  | { ok: true; value: LandingConfig }
  | { ok: false; error: string };

/**
 * Validate the device-local verify command config. argv only (never a
 * shell string), 1..16 items, each ≤256 chars, no NUL/CR/LF. An empty
 * command is valid and means "not configured". Timeout defaults to 180s
 * and is clamped to 5s..600s.
 */
export function validateLandingConfig(
  input?: LandingConfigInput | null,
): LandingConfigValidation {
  if (input !== undefined && input !== null && typeof input !== "object") {
    return { ok: false, error: "Landing config is invalid." };
  }
  const src = input || {};
  const rawCommand = src.verifyCommand;
  let verifyCommand: string[] = [];
  if (rawCommand !== undefined && rawCommand !== null) {
    if (!Array.isArray(rawCommand)) {
      return {
        ok: false,
        error: "Verify command must be an argv list, not a shell string.",
      };
    }
    if (rawCommand.length > MAX_ARGS) {
      return {
        ok: false,
        error: `Verify command has too many arguments (max ${MAX_ARGS}).`,
      };
    }
    for (const item of rawCommand) {
      if (
        typeof item !== "string" ||
        item.length === 0 ||
        item.length > MAX_ARG_LENGTH ||
        /[\0\r\n]/.test(item)
      ) {
        return {
          ok: false,
          error: "Verify command contains an invalid argument.",
        };
      }
      verifyCommand.push(item);
    }
    if (verifyCommand.length > 0 && !verifyCommand[0].trim()) {
      return { ok: false, error: "Verify command needs an executable." };
    }
  }

  const rawTimeout = src.timeoutMs;
  let timeoutMs = DEFAULT_VERIFY_TIMEOUT_MS;
  if (rawTimeout !== undefined && rawTimeout !== null) {
    if (
      typeof rawTimeout !== "number" ||
      !Number.isFinite(rawTimeout) ||
      rawTimeout <= 0
    ) {
      return { ok: false, error: "Verify timeout is invalid." };
    }
    timeoutMs = Math.max(
      MIN_VERIFY_TIMEOUT_MS,
      Math.min(MAX_VERIFY_TIMEOUT_MS, Math.floor(rawTimeout)),
    );
  }

  return {
    ok: true,
    value: {
      verifyCommand,
      timeoutMs,
      configured: verifyCommand.length > 0,
    },
  };
}

export const LANDING_REFUSAL_MESSAGES: Record<string, string> = {
  "not-a-repo": "The bound folder is no longer a repo root — bind it again.",
  "not-root": "The bound folder is no longer the repo root — bind it again.",
  "git-missing": "git was not found on this device.",
  timeout: "git took too long to answer.",
  "not-bound": "No local repo bound on this device.",
  dirty:
    "Uncommitted changes on this device — commit or stash them in your editor, then retry. Nothing was changed.",
  detached:
    "You're on a detached HEAD. Pick a topic branch first, then try again.",
  "no-upstream":
    "This branch isn't tracking a remote yet — push the topic branch first.",
  "in-progress":
    "A merge/rebase is already in progress in this clone — finish or abort it in your editor, then retry.",
  "invalid-branch": "That branch name isn't valid for this repo.",
  "invalid-remote": "That remote isn't one of this repo's configured remotes.",
  "invalid-ref": "That git reference isn't valid for this repo.",
  "ref-not-found": "That branch doesn't exist on the remote.",
  "fetch-failed":
    "Couldn't reach this repo's remote from this device — check connection/credentials in your editor/OS, then retry.",
  "push-failed": "The push failed — nothing was overwritten.",
  "push-rejected":
    "The remote refused the push — branch protection or a hook? Crew never force-pushes.",
  "trunk-protected":
    "The trunk branch is protected — topics can't push to or delete it directly.",
  "head-mismatch":
    "That check ran on an older version of this topic — run verify again to land.",
  "stale-verify":
    "That check ran on an older version of this topic — run verify again to land.",
  "verify-not-configured":
    "No verify command is configured on this device — nothing was landed.",
  "verify-timeout":
    "Verify timed out — a timeout is not a pass, so nothing was landed.",
  "verify-failed":
    "Verify failed — fix the failure, push the topic, and propose again.",
  "verify-changed":
    "The verify command changed since it was approved — review and save it again.",
  "verify-missing":
    "No verify run is bound to this proposal — nothing was landed.",
  conflict:
    "This topic conflicts with the current trunk — nothing was landed.",
  "conflict-check-unavailable":
    "This device's git is too old for a safe conflict check — update git, then retry.",
  "land-behind":
    "The trunk moved since this was proposed. Sync your topic first, re-verify, then land.",
  "land-race":
    "The trunk moved while landing — nothing was forced. Sync your topic and try again.",
  "non-fast-forward":
    "That push would overwrite remote history — Crew never force-pushes. Sync or rebase first.",
  "not-ff":
    "That push would overwrite remote history — Crew never force-pushes. Sync or rebase first.",
  "not-merged":
    "That topic branch isn't merged into the trunk yet — nothing was deleted.",
  "already-landed": "The trunk already contains this topic head.",
  "lander-busy":
    "Another landing is already running on this device — try again when it finishes.",
  "brain-error": "The review brain errored — nothing was landed.",
  "brain-ambiguous":
    "The review brain gave an unusable answer — nothing was landed.",
  "scratch-failed":
    "Couldn't create a scratch worktree to verify safely — nothing was changed.",
  "scratch-remove-failed":
    "Couldn't clean up the scratch worktree — remove it outside the app.",
  "invalid-scratch-path":
    "Refused that scratch worktree path — it must be a Crew temp folder.",
  "invalid-scratch-name": "That scratch worktree name is invalid.",
  "invalid-argv": "That verify command is invalid.",
  "invalid-expect": "Unexpected landing request.",
  "verify-required":
    "Run verify for this exact topic head before landing.",
  denied: "Landing was not confirmed.",
  "git-failed": "That git action failed — nothing was overwritten.",
};

/** Human-safe copy for a gitRunner error/refusal code (unknown ⇒ generic). */
export function refusalCodeToMessage(code: string | null | undefined): string {
  const key =
    typeof code === "string" ? code.trim().toLowerCase() : String(code || "");
  if (key && LANDING_REFUSAL_MESSAGES[key]) {
    return LANDING_REFUSAL_MESSAGES[key];
  }
  return "That action was refused — nothing was overwritten.";
}



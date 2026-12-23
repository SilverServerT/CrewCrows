import type { RoomProject } from "../config";

export type { RoomProject } from "../config";

const REPO_URL_MAX_LENGTH = 512;
const BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const SCP_LIKE_RE = /^git@[A-Za-z0-9.-]+:[A-Za-z0-9._/-]+$/;
const BRANCH_MAX_LENGTH = 128;
const COMMAND_MAX_LENGTH = 512;
const OUTPUT_DIR_MAX_LENGTH = 200;
const COMMAND_INPUT_MAX_LENGTH = 2048;
const COMMAND_MAX_ARGS = 16;
const COMMAND_MAX_ARG_LENGTH = 256;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;

function parseRepoUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const raw = value.trim();
  if (!raw || raw.length > REPO_URL_MAX_LENGTH || /\s/.test(raw)) return undefined;
  if (SCP_LIKE_RE.test(raw)) return raw;
  try {
    const parsed = new URL(raw);
    if (
      (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      parsed.hostname &&
      !parsed.username &&
      !parsed.password
    ) {
      return parsed.href.replace(/\/+$/, "");
    }
  } catch {
    // Invalid URL: drop field.
  }
  return undefined;
}

function parseBranch(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const raw = value.trim();
  if (
    raw.length === 0 ||
    raw.length > BRANCH_MAX_LENGTH ||
    !BRANCH_RE.test(raw) ||
    raw.includes("..") ||
    raw.endsWith("/") ||
    raw.endsWith(".")
  ) {
    return undefined;
  }
  return raw;
}

function parseCommand(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const raw = value.trim();
  if (
    raw.length === 0 ||
    raw.length > COMMAND_MAX_LENGTH ||
    CONTROL_CHARS_RE.test(raw)
  ) {
    return undefined;
  }
  return raw;
}

function parseOutputDir(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const raw = value.trim();
  if (!raw || raw.length > OUTPUT_DIR_MAX_LENGTH) return undefined;
  if (CONTROL_CHARS_RE.test(raw) || raw.includes("\\")) return undefined;
  if (raw.startsWith("/")) return undefined;
  const segments = raw.split("/").filter((s) => s.length > 0);
  if (segments.some((s) => s === "..")) return undefined;
  const normalized = segments.filter((s) => s !== ".").join("/");
  return normalized || undefined;
}

function parseUpdatedAt(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }
  return Math.floor(value);
}

export function parseRoomProject(value: unknown): RoomProject | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const p = value as Record<string, unknown>;
  const repoUrl = parseRepoUrl(p.repoUrl);
  const defaultBranch = parseBranch(p.defaultBranch);
  const buildCommand = parseCommand(p.buildCommand);
  const outputDir = parseOutputDir(p.outputDir);
  const verifyCommand = parseCommand(p.verifyCommand);
  const updatedAt = parseUpdatedAt(p.updatedAt);
  if (
    !repoUrl &&
    !defaultBranch &&
    !buildCommand &&
    !outputDir &&
    !verifyCommand
  ) {
    return undefined;
  }
  return {
    ...(repoUrl ? { repoUrl } : {}),
    ...(defaultBranch ? { defaultBranch } : {}),
    ...(buildCommand ? { buildCommand } : {}),
    ...(outputDir ? { outputDir } : {}),
    ...(verifyCommand ? { verifyCommand } : {}),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
  };
}

export type RoomProjectDraft = {
  repoUrl?: string;
  defaultBranch?: string;
  buildCommand?: string;
  outputDir?: string;
  verifyCommand?: string;
};

export type RoomProjectDraftValidation =
  | { ok: true; value: RoomProject }
  | { ok: false; error: string };

export function validateRoomProjectDraft(
  input: RoomProjectDraft,
  now: number = Date.now(),
): RoomProjectDraftValidation {
  const src = input ?? {};
  const repoRaw = typeof src.repoUrl === "string" ? src.repoUrl.trim() : "";
  let repoUrl: string | undefined;
  if (repoRaw) {
    repoUrl = parseRepoUrl(repoRaw);
    if (!repoUrl) {
      return {
        ok: false,
        error:
          "Repo URL must be an https:// or http:// URL without credentials, or a git@host:path address (max 512 chars, no spaces).",
      };
    }
  }

  const branchRaw =
    typeof src.defaultBranch === "string" ? src.defaultBranch.trim() : "";
  let defaultBranch: string | undefined;
  if (branchRaw) {
    defaultBranch = parseBranch(branchRaw);
    if (!defaultBranch) {
      return {
        ok: false,
        error:
          "Default branch must start with a letter or digit, use only letters, digits, . _ / -, be max 128 chars, and not contain .. or end in / or .",
      };
    }
  }

  const buildRaw =
    typeof src.buildCommand === "string" ? src.buildCommand.trim() : "";
  let buildCommand: string | undefined;
  if (buildRaw) {
    buildCommand = parseCommand(buildRaw);
    if (!buildCommand) {
      return {
        ok: false,
        error: `Build command must be a single line without control characters (max ${COMMAND_MAX_LENGTH} chars).`,
      };
    }
  }

  const outputRaw =
    typeof src.outputDir === "string" ? src.outputDir.trim() : "";
  let outputDir: string | undefined;
  if (outputRaw) {
    outputDir = parseOutputDir(outputRaw);
    if (!outputDir) {
      return {
        ok: false,
        error:
          "Output directory must be a relative path without .. segments, backslashes, or control characters (max 200 chars).",
      };
    }
  }

  const verifyRaw =
    typeof src.verifyCommand === "string" ? src.verifyCommand.trim() : "";
  let verifyCommand: string | undefined;
  if (verifyRaw) {
    verifyCommand = parseCommand(verifyRaw);
    if (!verifyCommand) {
      return {
        ok: false,
        error: `Verify command must be a single line without control characters (max ${COMMAND_MAX_LENGTH} chars).`,
      };
    }
  }

  return {
    ok: true,
    value: {
      ...(repoUrl ? { repoUrl } : {}),
      ...(defaultBranch ? { defaultBranch } : {}),
      ...(buildCommand ? { buildCommand } : {}),
      ...(outputDir ? { outputDir } : {}),
      ...(verifyCommand ? { verifyCommand } : {}),
      updatedAt: Math.floor(now),
    },
  };
}

export function roomProjectEqual(
  a?: RoomProject,
  b?: RoomProject,
): boolean {
  return (
    (a?.repoUrl ?? undefined) === (b?.repoUrl ?? undefined) &&
    (a?.defaultBranch ?? undefined) === (b?.defaultBranch ?? undefined) &&
    (a?.buildCommand ?? undefined) === (b?.buildCommand ?? undefined) &&
    (a?.outputDir ?? undefined) === (b?.outputDir ?? undefined) &&
    (a?.verifyCommand ?? undefined) === (b?.verifyCommand ?? undefined)
  );
}

export function roomProjectFingerprint(p?: RoomProject): string {
  if (!p) return "";
  return JSON.stringify({
    repoUrl: p.repoUrl ?? null,
    defaultBranch: p.defaultBranch ?? null,
    buildCommand: p.buildCommand ?? null,
    outputDir: p.outputDir ?? null,
    verifyCommand: p.verifyCommand ?? null,
  });
}

export type ParsedCommandLine =
  | { ok: true; argv: string[] }
  | { ok: false; error: string };

export function parseCommandLine(raw: string): ParsedCommandLine {
  if (typeof raw !== "string") {
    return { ok: false, error: "Enter a command." };
  }
  if (raw.length > COMMAND_INPUT_MAX_LENGTH) {
    return {
      ok: false,
      error: `Command is too long (max ${COMMAND_INPUT_MAX_LENGTH} chars).`,
    };
  }
  if (/[\0\r\n]/.test(raw)) {
    return { ok: false, error: "Command must be a single line." };
  }
  const argv: string[] = [];
  let current = "";
  let inToken = false;
  let quote: "'" | '"' | null = null;
  for (const ch of raw) {
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      inToken = true;
    } else if (/\s/.test(ch)) {
      if (inToken) {
        argv.push(current);
        current = "";
        inToken = false;
      }
    } else {
      current += ch;
      inToken = true;
    }
  }
  if (quote) {
    return { ok: false, error: "Command has an unclosed quote." };
  }
  if (inToken) argv.push(current);
  if (argv.length === 0) {
    return {
      ok: false,
      error: "Enter a command (for example: npm test).",
    };
  }
  if (argv.some((arg) => arg.length === 0)) {
    return { ok: false, error: "Command contains an empty argument." };
  }
  if (argv.length > COMMAND_MAX_ARGS) {
    return {
      ok: false,
      error: `Command has too many arguments (max ${COMMAND_MAX_ARGS}).`,
    };
  }
  if (argv.some((arg) => arg.length > COMMAND_MAX_ARG_LENGTH)) {
    return {
      ok: false,
      error: `Command contains an argument longer than ${COMMAND_MAX_ARG_LENGTH} chars.`,
    };
  }
  if (!argv[0]?.trim()) {
    return { ok: false, error: "Command needs an executable." };
  }
  return { ok: true, argv };
}

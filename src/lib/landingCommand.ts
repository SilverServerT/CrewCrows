/**
 * Pure helpers for the CodePanel "propose → verify → land" UI.
 * Verify commands are parsed client-side into an argv array (never a
 * shell string), persisted locally per device, and validated with the
 * same limits the main-process runner enforces. No I/O beyond an
 * injected/optional localStorage handle; no process spawning.
 */

import {
  DEFAULT_VERIFY_TIMEOUT_MS,
  refusalCodeToMessage,
  validateLandingConfig,
} from "./gitLanding";

export const VERIFY_COMMAND_STORAGE_KEY = "crew.landing.verify.v1";
export const DEFAULT_VERIFY_COMMAND = "npm test";
export const MAX_VERIFY_COMMAND_INPUT = 2048;
export const MAX_VERIFY_OUTPUT_TAIL = 1600;

export type ParsedVerifyCommand =
  | { ok: true; argv: string[]; timeoutMs: number }
  | { ok: false; error: string };

/**
 * Split a verify command line into argv using whitespace separation and
 * simple single/double quote grouping (no escapes, no shell parsing).
 * Rejects empty input, unclosed quotes, empty arguments, and anything
 * outside the runner's argv limits (1..16 args, each ≤256 chars,
 * no NUL/CR/LF).
 */
export function parseVerifyCommand(raw: string): ParsedVerifyCommand {
  if (typeof raw !== "string") {
    return { ok: false, error: "Enter a verify command." };
  }
  if (raw.length > MAX_VERIFY_COMMAND_INPUT) {
    return {
      ok: false,
      error: `Verify command is too long (max ${MAX_VERIFY_COMMAND_INPUT} chars).`,
    };
  }
  if (/[\0\r\n]/.test(raw)) {
    return { ok: false, error: "Verify command must be a single line." };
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
    return { ok: false, error: "Verify command has an unclosed quote." };
  }
  if (inToken) argv.push(current);
  if (argv.length === 0) {
    return {
      ok: false,
      error: "Enter a verify command (for example: npm test).",
    };
  }
  if (argv.some((arg) => arg.length === 0)) {
    return { ok: false, error: "Verify command contains an empty argument." };
  }
  const checked = validateLandingConfig({
    verifyCommand: argv,
    timeoutMs: DEFAULT_VERIFY_TIMEOUT_MS,
  });
  if (!checked.ok) {
    return { ok: false, error: checked.error };
  }
  return {
    ok: true,
    argv: checked.value.verifyCommand,
    timeoutMs: checked.value.timeoutMs,
  };
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

/** Load the device-local verify command draft (defaults to `npm test`). */
export function loadVerifyCommandDraft(
  storage?: StorageLike | null,
): string {
  const store = resolveStorage(storage);
  try {
    const saved = store?.getItem(VERIFY_COMMAND_STORAGE_KEY);
    if (typeof saved === "string" && saved.trim()) return saved;
  } catch {
    // Storage unavailable/blocked — fall back to the default.
  }
  return DEFAULT_VERIFY_COMMAND;
}

/** Save the device-local verify command draft (best effort). */
export function saveVerifyCommandDraft(
  value: string,
  storage?: StorageLike | null,
): void {
  const store = resolveStorage(storage);
  try {
    store?.setItem(VERIFY_COMMAND_STORAGE_KEY, value);
  } catch {
    // Storage unavailable/blocked — the draft still works this session.
  }
}

export type LandingFailureLike = {
  ok: false;
  code?: string;
  error?: string;
};

/**
 * Human-safe refusal copy for an IPC failure: a stable code maps through
 * the shared refusal table; otherwise fall back to the sanitized error
 * string main returned, then to a generic honest refusal.
 */
export function landingFailureMessage(
  failure: LandingFailureLike | string | null | undefined,
): string {
  const unknownCode = "__unknown__";
  const generic = refusalCodeToMessage(unknownCode);
  if (typeof failure === "string") {
    return failure.trim() || generic;
  }
  if (!failure) return generic;
  const code =
    typeof failure.code === "string" ? failure.code.trim() : "";
  if (code) {
    const mapped = refusalCodeToMessage(code);
    if (mapped !== generic) return mapped;
  }
  const error =
    typeof failure.error === "string" ? failure.error.trim() : "";
  if (error) return error;
  return code ? refusalCodeToMessage(code) : generic;
}

const ANSI_ESCAPE_RE = new RegExp(
  `${String.fromCharCode(27)}\\[[0-9;?]*[ -/]*[@-~]`,
  "g",
);

/** Sanitize + cap the verify output tail for on-screen display. */
export function verifyOutputTail(
  output: string,
  max = MAX_VERIFY_OUTPUT_TAIL,
): string {
  if (typeof output !== "string") return "";
  const withoutAnsi = output.replace(ANSI_ESCAPE_RE, "");
  let clean = "";
  for (const ch of withoutAnsi.replace(/\r\n?/g, "\n")) {
    const code = ch.charCodeAt(0);
    if (code === 0x0a || code === 0x09) {
      clean += ch;
    } else if (code > 0x1f && code !== 0x7f) {
      clean += ch;
    }
  }
  clean = clean.trim();
  if (clean.length <= max) return clean;
  return `…${clean.slice(clean.length - max)}`;
}

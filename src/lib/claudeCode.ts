// The "Claude Code" connection: the owner's installed `claude` program, run by
// the main process (electron/claudeCode.cjs). Owner only, never shared.

import { AgentExecError } from "./agentExecError";
import { getDesktop, type CrewDesktop } from "./desktop";

export const CLAUDE_CODE_TEMPLATE_ID = "claude-code";
/** Stands in for the address every connection has; nothing is contacted. */
export const CLAUDE_CODE_URL = "claude-code://local";
/** Same rule as electron/claudeCodeRules.cjs. */
export const CLAUDE_CODE_MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._[\]-]{0,79}$/;

export function isClaudeCode(conn: { templateId?: string }): boolean {
  return conn.templateId === CLAUDE_CODE_TEMPLATE_ID;
}

/**
 * Connections only their owner may ask: never shared or announced, and run
 * only for a message the owner typed. An OpenCode server uses its own file and
 * shell tools, which Crew's limits for other people's jobs don't reach.
 */
export function isOwnerOnlyConnection(conn: { templateId?: string }): boolean {
  return isClaudeCode(conn) || conn.templateId === "opencode";
}

export type ClaudeCodeBridge = Pick<
  CrewDesktop,
  "claudeCodeRun" | "claudeCodeCancel"
>;

export async function runClaudeCodeJob(
  request: {
    connectionId: string;
    jobId: string;
    prompt: string;
    model?: string;
  },
  deps: { bridge?: ClaudeCodeBridge | null; signal?: AbortSignal } = {},
): Promise<string> {
  const bridge = deps.bridge ?? getDesktop();
  if (!bridge?.claudeCodeRun) {
    throw new AgentExecError(
      "unsupported",
      "Claude Code needs the CrewCrows desktop app.",
    );
  }
  const { signal } = deps;
  // Ended before it started: nothing is run.
  signal?.throwIfAborted();
  const cancel = () => {
    void bridge.claudeCodeCancel(request.jobId).catch(() => {});
  };
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    const result = await bridge.claudeCodeRun(request);
    signal?.throwIfAborted();
    if (!result.ok) throw new AgentExecError("config", result.error);
    return result.text;
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
}

/** The Test button: program, version, login and folder, without a question. */
export async function testClaudeCode(
  connectionId: string,
): Promise<{ tone: "ok" | "error"; text: string }> {
  const desktop = getDesktop();
  if (!desktop?.claudeCodeTest) {
    return { tone: "error", text: "Claude Code needs the CrewCrows desktop app." };
  }
  try {
    const result = await desktop.claudeCodeTest(connectionId);
    return result.ok
      ? {
          tone: "ok",
          text: `Ready: Claude Code ${result.version}, logged in, folder “${result.folder}”.`,
        }
      : { tone: "error", text: result.error };
  } catch {
    return { tone: "error", text: "Couldn't check Claude Code." };
  }
}

/** Drop the folder the main process stores for a connection id. */
export function forgetClaudeCodeFolder(connectionId: string): void {
  void getDesktop()?.claudeCodeForget?.(connectionId).catch(() => {});
}

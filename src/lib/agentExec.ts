/**
 * Execute one shared-agent job against the OWNER's own configured LLM
 * endpoint (Ollama native chat API). Only ever called on the device that
 * owns the connection, after that device validated the job against its
 * own allowlist (sharing enabled + agent label match). Errors carry
 * fixed codes — callers broadcast the safe message, never raw endpoint
 * responses (which may echo prompts or internal URLs).
 */

import { composeAgentSystemPrompt } from "./agentIdentity";

export class AgentExecError extends Error {
  readonly code:
    | "timeout"
    | "network"
    | "http"
    | "empty"
    | "bad-response"
    | "auth"
    | "config"
    | "permission"
    | "unsupported";
  readonly status?: number;

  constructor(
    code: AgentExecError["code"],
    message: string,
    status?: number,
  ) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export type RunAgentJobInput = {
  /** Connection base URL, e.g. http://localhost:11434 (no path joining surprises: trailing slashes trimmed). */
  baseUrl: string;
  model: string;
  prompt: string;
  /** Custom AI agent display name for the identity system prompt. */
  agentName?: string;
  /** Crew name for the identity system prompt. */
  crewName?: string;
};

export type RunAgentJobDeps = {
  fetchFn?: typeof fetch;
  timeoutMs?: number;
};

export const AGENT_EXEC_TIMEOUT_MS = 120_000;

/**
 * POST {baseUrl}/api/chat (Ollama, stream:false, think:false — reasoning
 * models otherwise burn their budget and return empty content, the same
 * lesson the bridge backend learned). Returns the assistant text.
 */
export async function runAgentJob(
  input: RunAgentJobInput,
  deps: RunAgentJobDeps = {},
): Promise<string> {
  const fetchFn = deps.fetchFn ?? fetch;
  const timeoutMs = deps.timeoutMs ?? AGENT_EXEC_TIMEOUT_MS;
  const base = input.baseUrl.replace(/\/+$/, "");
  const systemPrompt = composeAgentSystemPrompt({
    agentName: input.agentName,
    crewName: input.crewName,
  });
  const messages: Array<Record<string, unknown>> = [
    ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
    { role: "user", content: input.prompt },
  ];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetchFn(`${base}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "omit",
      signal: controller.signal,
      body: JSON.stringify({
        model: input.model,
        stream: false,
        think: false,
        messages,
      }),
    });
  } catch (err) {
    if (
      (err instanceof DOMException && err.name === "AbortError") ||
      (typeof err === "object" &&
        err !== null &&
        (err as { name?: unknown }).name === "AbortError")
    ) {
      throw new AgentExecError(
        "timeout",
        "The agent didn't answer in time.",
      );
    }
    throw new AgentExecError(
      "network",
      "Couldn't reach the agent endpoint on this device.",
    );
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    throw new AgentExecError(
      "http",
      `The agent endpoint returned HTTP ${res.status}.`,
      res.status,
    );
  }
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    throw new AgentExecError(
      "bad-response",
      "The agent endpoint returned an unreadable response.",
    );
  }
  const content = (
    data as { message?: { content?: unknown } } | null
  )?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    throw new AgentExecError(
      "empty",
      "The agent returned an empty answer.",
    );
  }
  return content;
}

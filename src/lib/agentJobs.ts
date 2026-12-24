import type { CrewStorage } from "./crews";
import { normalizeAgentName } from "./connections";

/**
 * Group-shared agent jobs (`crewAgentJob` / `crewAgentResult` sendData
 * pipes, siblings of `crewTyping`): a room member asks another member's
 * shared LLM/agent to run a job; the OWNER's client executes it against
 * the owner's own configured endpoint and broadcasts the result. Jobs
 * and results are channel-visible by design (the VDO data pipe is
 * broadcast) — never send secrets in prompts. Safety rails are caps,
 * dedupe, a hop limit for agent-to-agent chains, and the receiver-side
 * opt-in (`crew.agentshare.v1`, default OFF): a job can never make a
 * device execute anything unless that device enabled sharing for
 * exactly the named agent. See docs/agent-contract.md §4 (client-relay
 * variant of the proposed endpoint contract).
 */

export const AGENT_HANDLE_MAX_LENGTH = 24;
export const AGENT_HANDLE_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

/**
 * Derive a short @mention handle from an agent/connection name.
 * Parenthetical qualifiers are dropped: "Gemini Free (text)" → "gemini-free".
 */
export function defaultAgentHandle(name: string): string {
  const base = String(name || "")
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, AGENT_HANDLE_MAX_LENGTH)
    .replace(/-+$/g, "");
  return base || "agent";
}

/** Validate/normalize a user-supplied short handle ("" when invalid). */
export function normalizeAgentHandle(value: unknown): string {
  if (typeof value !== "string") return "";
  const h = value.trim().toLowerCase();
  if (!h || h.length > AGENT_HANDLE_MAX_LENGTH) return "";
  if (!AGENT_HANDLE_PATTERN.test(h)) return "";
  return h;
}

/**
 * AI agent display name: trimmed valid custom agentName when set, else the
 * connection's stored label (`name`). Independent of the connection identity.
 */
export function agentDisplayName(conn: {
  name: string;
  agentName?: string;
}): string {
  const custom = normalizeAgentName(conn?.agentName);
  if (custom) return custom;
  return typeof conn?.name === "string" ? conn.name.trim() : "";
}

/** Short handle for a connection: explicit short name, else derived from the agent display name. */
export function agentHandleFor(conn: {
  name: string;
  agentName?: string;
  agentHandle?: string;
}): string {
  return (
    normalizeAgentHandle(conn.agentHandle) ||
    defaultAgentHandle(agentDisplayName(conn))
  );
}

/**
 * Whether an incoming job label addresses this connection: matches its AI
 * agent display name or its legacy connection `name` (case-insensitive,
 * trimmed). Handles are resolved to labels before routing, so they are not
 * matched here.
 */
export function agentMatchesLabel(
  conn: { name: string; agentName?: string; agentHandle?: string },
  label: string,
): boolean {
  const wanted = typeof label === "string" ? label.trim().toLowerCase() : "";
  if (!wanted) return false;
  const display = agentDisplayName(conn).toLowerCase();
  const legacy = typeof conn?.name === "string" ? conn.name.trim().toLowerCase() : "";
  return wanted === display || (legacy !== "" && wanted === legacy);
}

export type AgentShareSettings = {
  enabled: boolean;
  /** Connection id (llm/agent kind) this device shares, "" when unset. */
  connectionId: string;
  /** Restrict sharing to one crew id, "" = any crew this device is in. */
  crewId: string;
};

export const AGENT_SHARE_SETTINGS_KEY = "crew.agentshare.v1";
const CONNECTION_ID_MAX = 128;
const CREW_ID_MAX = 128;

export type AgentShareValidation =
  | { ok: true; value: AgentShareSettings }
  | { ok: false; error: string };

function defaultStorage(): CrewStorage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function validateAgentShareSettings(
  input: AgentShareSettings,
): AgentShareValidation {
  const connectionId =
    typeof input?.connectionId === "string" ? input.connectionId.trim() : "";
  const crewId = typeof input?.crewId === "string" ? input.crewId.trim() : "";
  if (connectionId.length > CONNECTION_ID_MAX) {
    return { ok: false, error: "Shared connection is invalid." };
  }
  if (crewId.length > CREW_ID_MAX) {
    return { ok: false, error: "Shared crew link is invalid." };
  }
  if (input.enabled === true && !connectionId) {
    return {
      ok: false,
      error: "Pick a connection to share before enabling group share.",
    };
  }
  return {
    ok: true,
    value: { enabled: input.enabled === true, connectionId, crewId },
  };
}

const EMPTY_SHARE: AgentShareSettings = {
  enabled: false,
  connectionId: "",
  crewId: "",
};

/** Whether the Agent share applies in this crew; no choice means every crew. */
export function agentShareCoversCrew(
  settings: AgentShareSettings,
  crewId: string,
): boolean {
  return !settings.crewId || settings.crewId === crewId;
}

export function loadAgentShareSettings(
  storage: CrewStorage | null = defaultStorage(),
): AgentShareSettings {
  try {
    const raw = storage?.getItem(AGENT_SHARE_SETTINGS_KEY);
    if (!raw) return { ...EMPTY_SHARE };
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ...EMPTY_SHARE };
    }
    const checked = validateAgentShareSettings({
      enabled: parsed.enabled === true,
      connectionId:
        typeof parsed.connectionId === "string" ? parsed.connectionId : "",
      crewId: typeof parsed.crewId === "string" ? parsed.crewId : "",
    });
    return checked.ok ? checked.value : { ...EMPTY_SHARE };
  } catch {
    return { ...EMPTY_SHARE };
  }
}

export function saveAgentShareSettings(
  settings: AgentShareSettings,
  storage: CrewStorage | null = defaultStorage(),
): AgentShareValidation {
  const checked = validateAgentShareSettings(settings);
  if (!checked.ok) return checked;
  if (storage) {
    try {
      if (
        !checked.value.enabled &&
        !checked.value.connectionId &&
        !checked.value.crewId
      ) {
        storage.removeItem(AGENT_SHARE_SETTINGS_KEY);
      } else {
        storage.setItem(
          AGENT_SHARE_SETTINGS_KEY,
          JSON.stringify(checked.value),
        );
      }
    } catch {
      // Persistence is best-effort.
    }
  }
  return checked;
}

// ---------------------------------------------------------------------------
// Envelopes
// ---------------------------------------------------------------------------

export const AGENT_JOB_PROMPT_MAX_LENGTH = 8192;
export const AGENT_RESULT_TEXT_MAX_LENGTH = 16384;
export const AGENT_JOB_MAX_HOPS = 6;
const FROM_MAX = 64;
const AGENT_LABEL_MAX = 60;
const JOB_ID_MAX = 64;
const JOB_ID_RE = /^[A-Za-z0-9_-]+$/;
const CHANNEL_ID_MAX = 64;
const CHANNEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const CHAIN_MAX_STEPS = 2;

export type AgentChainStep = {
  agent: string;
  prompt: string;
  targetOwner?: string;
};

export type CrewAgentJob = {
  jobId: string;
  /** Requesting display name (or previous agent label when chained). */
  from: string;
  /** Original requester display name (kept across chain hops). */
  origin: string;
  /** Shared agent label being asked (connection name on owner's device). */
  agent: string;
  /** Optional owner display name to route to (owner-aware mentions). */
  targetOwner?: string;
  /** Origin channel id so replies land in the channel that asked. */
  channelId?: string;
  prompt: string;
  hops: number;
  ts: number;
  chain?: AgentChainStep[];
};

export type CrewAgentResult = {
  jobId: string;
  /** Agent label that ran the job. */
  from: string;
  /** Owner display name whose device executed it. */
  owner: string;
  /** Short @handle of the agent (optional, newer clients). */
  handle?: string;
  /** Model label at execution time (optional, newer clients). */
  model?: string;
  /** Origin channel id echoed from the job (optional, newer clients). */
  channelId?: string;
  /** True when this agent's replies are spoken publicly into the VDO room. */
  public?: boolean;
  text: string;
  hops: number;
  ts: number;
  /** Set instead of text when execution failed (fixed safe strings). */
  error?: string;
};

function cleanShort(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function validJobId(value: unknown): string {
  return typeof value === "string" && value.length > 0 && value.length <= JOB_ID_MAX && JOB_ID_RE.test(value)
    ? value
    : "";
}

function validChannelId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (
    !trimmed ||
    trimmed.length > CHANNEL_ID_MAX ||
    !CHANNEL_ID_RE.test(trimmed)
  ) {
    return undefined;
  }
  return trimmed;
}

function cleanChain(value: unknown): AgentChainStep[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const steps: AgentChainStep[] = [];
  for (const step of value.slice(0, CHAIN_MAX_STEPS)) {
    if (!step || typeof step !== "object") continue;
    const s = step as Record<string, unknown>;
    const agent = cleanShort(s.agent, AGENT_LABEL_MAX);
    const prompt =
      typeof s.prompt === "string" ? s.prompt.slice(0, AGENT_JOB_PROMPT_MAX_LENGTH) : "";
    const targetOwner = cleanShort(s.targetOwner, FROM_MAX);
    if (agent && prompt.trim()) {
      steps.push({ agent, prompt, ...(targetOwner ? { targetOwner } : {}) });
    }
  }
  return steps.length > 0 ? steps : undefined;
}

export function buildCrewAgentJob(input: {
  jobId: string;
  from: string;
  origin?: string;
  agent: string;
  targetOwner?: string;
  channelId?: string;
  prompt: string;
  hops?: number;
  ts?: number;
  chain?: AgentChainStep[];
}): CrewAgentJob | null {
  const jobId = validJobId(input?.jobId);
  const from = cleanShort(input?.from, FROM_MAX);
  const agent = cleanShort(input?.agent, AGENT_LABEL_MAX);
  const prompt =
    typeof input?.prompt === "string"
      ? input.prompt.slice(0, AGENT_JOB_PROMPT_MAX_LENGTH)
      : "";
  if (!jobId || !from || !agent || !prompt.trim()) return null;
  const hops =
    typeof input?.hops === "number" &&
    Number.isFinite(input.hops) &&
    input.hops >= 0
      ? Math.min(Math.floor(input.hops), AGENT_JOB_MAX_HOPS)
      : 0;
  const origin = cleanShort(input?.origin, FROM_MAX) || from;
  const targetOwner = cleanShort(input?.targetOwner, FROM_MAX) || undefined;
  const channelId = validChannelId(input?.channelId);
  const ts =
    typeof input?.ts === "number" && Number.isFinite(input.ts) && input.ts > 0
      ? input.ts
      : Date.now();
  const chain = cleanChain(input?.chain);
  return {
    jobId,
    from,
    origin,
    agent,
    ...(targetOwner ? { targetOwner } : {}),
    ...(channelId ? { channelId } : {}),
    prompt,
    hops,
    ts,
    ...(chain ? { chain } : {}),
  };
}

export function buildCrewAgentResult(input: {
  jobId: string;
  from: string;
  owner: string;
  handle?: string;
  model?: string;
  channelId?: string;
  public?: boolean;
  text?: string;
  error?: string;
  hops?: number;
  ts?: number;
}): CrewAgentResult | null {
  const jobId = validJobId(input?.jobId);
  const from = cleanShort(input?.from, AGENT_LABEL_MAX);
  const owner = cleanShort(input?.owner, FROM_MAX);
  if (!jobId || !from || !owner) return null;
  const handle = normalizeAgentHandle(input?.handle) || undefined;
  const model = cleanShort(input?.model, 80) || undefined;
  const channelId = validChannelId(input?.channelId);
  const error =
    typeof input?.error === "string" && input.error.trim()
      ? input.error.trim().slice(0, 500)
      : undefined;
  const text = error
    ? ""
    : typeof input?.text === "string"
      ? input.text.slice(0, AGENT_RESULT_TEXT_MAX_LENGTH)
      : "";
  if (!error && !text.trim()) return null;
  const hops =
    typeof input?.hops === "number" &&
    Number.isFinite(input.hops) &&
    input.hops >= 0
      ? Math.min(Math.floor(input.hops), AGENT_JOB_MAX_HOPS)
      : 0;
  const ts =
    typeof input?.ts === "number" && Number.isFinite(input.ts) && input.ts > 0
      ? input.ts
      : Date.now();
  return {
    jobId,
    from,
    owner,
    ...(handle ? { handle } : {}),
    ...(model ? { model } : {}),
    ...(channelId ? { channelId } : {}),
    ...(input?.public === true ? { public: true } : {}),
    text,
    hops,
    ts,
    ...(error ? { error } : {}),
  };
}

function unwrap(key: string, value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const obj = value as Record<string, unknown>;
  for (const wrapper of ["dataReceived", "sendData"] as const) {
    const nested = obj[wrapper];
    if (nested && typeof nested === "object") {
      const inner = (nested as Record<string, unknown>)[key];
      if (inner !== undefined) return inner;
    }
  }
  if (obj[key] !== undefined) return obj[key];
  return value;
}

/**
 * Whether an agent result should be posted into chat. Failed jobs (HTTP
 * 402/500, timeouts, permission, empty answers) are status/error events,
 * not chat replies — only successful non-empty responses render.
 */
export function shouldAppendAgentResult(
  result: Pick<CrewAgentResult, "error" | "text">,
): boolean {
  if (result.error) return false;
  return typeof result.text === "string" && result.text.trim().length > 0;
}

/** Parse an incoming job envelope (inner entry or any pipe wrapper). */
export function parseCrewAgentJob(value: unknown): CrewAgentJob | null {
  const entry = unwrap("crewAgentJob", value);
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const e = entry as Record<string, unknown>;
  return buildCrewAgentJob({
    jobId: typeof e.jobId === "string" ? e.jobId : "",
    from: typeof e.from === "string" ? e.from : "",
    origin: typeof e.origin === "string" ? e.origin : undefined,
    agent: typeof e.agent === "string" ? e.agent : "",
    targetOwner: typeof e.targetOwner === "string" ? e.targetOwner : undefined,
    channelId: typeof e.channelId === "string" ? e.channelId : undefined,
    prompt: typeof e.prompt === "string" ? e.prompt : "",
    hops: typeof e.hops === "number" ? e.hops : undefined,
    ts: typeof e.ts === "number" ? e.ts : undefined,
    chain: cleanChain(e.chain),
  });
}

/** Parse an incoming result envelope (inner entry or any pipe wrapper). */
export function parseCrewAgentResult(
  value: unknown,
): CrewAgentResult | null {
  const entry = unwrap("crewAgentResult", value);
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const e = entry as Record<string, unknown>;
  return buildCrewAgentResult({
    jobId: typeof e.jobId === "string" ? e.jobId : "",
    from: typeof e.from === "string" ? e.from : "",
    owner: typeof e.owner === "string" ? e.owner : "",
    handle: typeof e.handle === "string" ? e.handle : undefined,
    model: typeof e.model === "string" ? e.model : undefined,
    channelId: typeof e.channelId === "string" ? e.channelId : undefined,
    public: e.public === true,
    text: typeof e.text === "string" ? e.text : undefined,
    error: typeof e.error === "string" ? e.error : undefined,
    hops: typeof e.hops === "number" ? e.hops : undefined,
    ts: typeof e.ts === "number" ? e.ts : undefined,
  });
}

const JOB_ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

export function newAgentJobId(): string {
  const bytes = new Uint8Array(12);
  if (typeof crypto !== "undefined" && "getRandomValues" in crypto) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return (
    "job-" +
    [...bytes].map((b) => JOB_ID_ALPHABET[b % JOB_ID_ALPHABET.length]).join("")
  );
}

/**
 * Next chained job after an executor produced `resultText`, or null when
 * the chain is finished / hop limit reached. The follow-up prompt is the
 * step's prompt plus the previous output (head-truncated to the cap).
 */
export function nextJobAfterResult(
  job: CrewAgentJob,
  resultText: string,
): CrewAgentJob | null {
  if (!job.chain || job.chain.length === 0) return null;
  if (job.hops >= AGENT_JOB_MAX_HOPS) return null;
  const [step, ...rest] = job.chain;
  if (!step) return null;
  const separator = "\n\nPrevious agent output:\n";
  const max = AGENT_JOB_PROMPT_MAX_LENGTH;
  const previousFull = resultText.slice(0, max);
  const stepBudget = Math.max(
    0,
    max - separator.length - Math.min(previousFull.length, Math.floor(max / 2)),
  );
  const stepPrompt = step.prompt.slice(0, stepBudget);
  const previousBudget = Math.max(0, max - separator.length - stepPrompt.length);
  const prompt = `${stepPrompt}${separator}${previousFull.slice(0, previousBudget)}`;
  return buildCrewAgentJob({
    jobId: newAgentJobId(),
    from: job.agent,
    origin: job.origin,
    agent: step.agent,
    targetOwner: step.targetOwner,
    channelId: job.channelId,
    prompt,
    hops: job.hops + 1,
    chain: rest.length > 0 ? rest : undefined,
  });
}

/** Bounded FIFO dedupe for job/result ids (executor + receiver sides). */
export class IdDedupe {
  private seen = new Set<string>();
  private order: string[] = [];
  private readonly cap: number;

  constructor(cap = 200) {
    this.cap = cap;
  }

  /** True when the id is new (and now recorded); false when repeated. */
  add(id: string): boolean {
    if (!id || this.seen.has(id)) return false;
    this.seen.add(id);
    this.order.push(id);
    while (this.order.length > this.cap) {
      const oldest = this.order.shift();
      if (oldest) this.seen.delete(oldest);
    }
    return true;
  }

  has(id: string): boolean {
    return this.seen.has(id);
  }
}

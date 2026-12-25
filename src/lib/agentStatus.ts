/**
 * Ephemeral agent-activity envelope (`crewAgentStatus` sendData pipe,
 * sibling of `crewTyping`/`crewLivePresence`): a peer's local agent
 * announces what it is doing (thinking/working/tool/done/error) so the
 * room roster can show an "agent …" badge next to that peer. Purely
 * presentational and session-only: never persisted to channel history,
 * never a command channel — receiving clients only render it. Senders
 * are the owner's own client/agent host on their own device; a status
 * from someone else can never make this device execute anything.
 */

import { peerTime } from "./peerTime";

export const CREW_AGENT_STATUS_KINDS = [
  "thinking",
  "working",
  "tool",
  "done",
  "error",
] as const;

export type CrewAgentStatusKind = (typeof CREW_AGENT_STATUS_KINDS)[number];

export type CrewAgentStatus = {
  from: string;
  kind: CrewAgentStatusKind;
  /** Short human detail ("editing src/lib/vdo.ts"); may be "". */
  detail: string;
  /** Sender clock (epoch ms); freshness is a render-time concern. */
  ts: number;
};

export const AGENT_STATUS_FROM_MAX_LENGTH = 64;
export const AGENT_STATUS_DETAIL_MAX_LENGTH = 140;

const KINDS: ReadonlySet<string> = new Set(CREW_AGENT_STATUS_KINDS);

/**
 * Validate/build an agent-status entry. Returns null when `from` is
 * missing/blank/over-long, `kind` is not a known kind, or `detail`
 * exceeds its cap. A missing/non-finite `ts` defaults to `now`.
 */
export function buildCrewAgentStatus(input: {
  from: string;
  kind: CrewAgentStatusKind;
  detail?: string;
  ts?: number;
}): CrewAgentStatus | null {
  const from = typeof input?.from === "string" ? input.from.trim() : "";
  if (!from || from.length > AGENT_STATUS_FROM_MAX_LENGTH) return null;
  if (!KINDS.has(input?.kind)) return null;
  const detail = typeof input?.detail === "string" ? input.detail : "";
  if (detail.length > AGENT_STATUS_DETAIL_MAX_LENGTH) return null;
  const ts =
    typeof input?.ts === "number" && Number.isFinite(input.ts) && input.ts > 0
      ? input.ts
      : Date.now();
  return { from, kind: input.kind, detail, ts };
}

function unwrapAgentStatus(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const obj = value as Record<string, unknown>;
  for (const key of ["dataReceived", "sendData"] as const) {
    const nested = obj[key];
    if (nested && typeof nested === "object") {
      const inner = (nested as Record<string, unknown>).crewAgentStatus;
      if (inner !== undefined) return inner;
    }
  }
  if (obj.crewAgentStatus !== undefined) return obj.crewAgentStatus;
  return value;
}

/**
 * Parse an incoming agent-status envelope. Accepts the inner entry or
 * any wrapper carrying it under `crewAgentStatus` (see
 * unwrapAgentStatus). Same rejections as buildCrewAgentStatus.
 */
export function parseCrewAgentStatus(
  value: unknown,
): CrewAgentStatus | null {
  const entry = unwrapAgentStatus(value);
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const e = entry as Record<string, unknown>;
  if (typeof e.kind !== "string" || !KINDS.has(e.kind)) return null;
  return buildCrewAgentStatus({
    from: typeof e.from === "string" ? e.from : "",
    kind: e.kind as CrewAgentStatusKind,
    detail: typeof e.detail === "string" ? e.detail : "",
    ts: peerTime(e.ts),
  });
}

const KIND_LABELS: Record<CrewAgentStatusKind, string> = {
  thinking: "agent thinking",
  working: "agent working",
  tool: "agent using a tool",
  done: "agent done",
  error: "agent error",
};

/** Short roster badge text for a status entry, detail appended. */
export function agentStatusBadge(status: CrewAgentStatus): string {
  const label = KIND_LABELS[status.kind];
  return status.detail ? `${label} · ${status.detail}` : label;
}

/** Render-time freshness window: older statuses stop showing. */
export const AGENT_STATUS_FRESH_MS = 5 * 60_000;

export function isAgentStatusFresh(
  status: CrewAgentStatus,
  now: number = Date.now(),
): boolean {
  return now - status.ts < AGENT_STATUS_FRESH_MS;
}

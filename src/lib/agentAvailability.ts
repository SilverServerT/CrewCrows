import { isConnectionEnabled, type ConnectionEntry } from "./connections";
import { templateById } from "./connectionTemplates";
import {
  connectionAllowsEmptyModel,
  isConnectionRunnable,
} from "./agentRunner";
import {
  SHARED_AGENT_FRESH_MS,
  parseSharedAgentDetail,
  sharedAnnouncementKey,
} from "./sharedAgents";

/**
 * Pure availability helpers for agent avatars in the UI.
 *
 * Local connections are available when enabled, runnable, have a saved
 * secret when the provider template needs one, and have a model unless
 * the adapter allows an empty model (OpenCode uses its server default).
 * Peer-shared agents are available while their announcement is fresh
 * (same 5 min window used by shared-agent mentions).
 */

export type AgentAvailability = {
  online: boolean;
  reason?: string;
};

export function localConnectionAvailability(input: {
  enabled: boolean;
  runnable: boolean;
  requiresSecret: boolean;
  hasSecret: boolean;
  model?: string;
  allowsEmptyModel: boolean;
}): AgentAvailability {
  if (!input.enabled) {
    return { online: false, reason: "Paused (switched off)" };
  }
  if (!input.runnable) {
    return { online: false, reason: "Not runnable yet" };
  }
  if (input.requiresSecret && !input.hasSecret) {
    return { online: false, reason: "No API key saved" };
  }
  const model = typeof input.model === "string" ? input.model.trim() : "";
  if (!model && !input.allowsEmptyModel) {
    return { online: false, reason: "No model selected" };
  }
  return { online: true };
}

export function connectionAvailability(
  conn: Pick<ConnectionEntry, "kind" | "templateId" | "model" | "enabled">,
  hasSavedSecret: boolean,
): AgentAvailability {
  const template = templateById(conn.templateId ?? undefined);
  return localConnectionAvailability({
    enabled: isConnectionEnabled(conn),
    runnable: isConnectionRunnable(conn, template),
    requiresSecret: Boolean(template && template.auth.type !== "none"),
    hasSecret: hasSavedSecret,
    model: conn.model,
    allowsEmptyModel: connectionAllowsEmptyModel(conn, template),
  });
}

export function peerAnnouncementAvailability(
  ts: number,
  now: number = Date.now(),
  freshMs: number = SHARED_AGENT_FRESH_MS,
): AgentAvailability {
  if (
    typeof ts !== "number" ||
    !Number.isFinite(ts) ||
    typeof now !== "number" ||
    !Number.isFinite(now) ||
    now - ts > freshMs
  ) {
    return { online: false, reason: "Offline — owner not available" };
  }
  return { online: true };
}

export type KnownPeerAgent = {
  agent: string;
  owner: string;
  handle: string;
  model?: string;
  agentId?: string;
  online: boolean;
  reason?: string;
};

export type PeerAnnouncementInput = {
  owner: string;
  detail: string;
  ts: number;
};

/**
 * Every peer-shared agent we've heard about (fresh or stale), deduped
 * by stable owner+connection id when present (falling back to legacy
 * owner+agent, case-insensitive) keeping the newest announcement.
 */
export function knownPeerAgents(
  announcements: PeerAnnouncementInput[],
  now: number = Date.now(),
): KnownPeerAgent[] {
  type Entry = {
    owner: string;
    ts: number;
    agent: string;
    handle: string;
    model?: string;
    agentId?: string;
  };
  const winners = new Map<string, Entry>();
  for (const announcement of announcements ?? []) {
    if (!announcement) continue;
    if (
      typeof announcement.ts !== "number" ||
      !Number.isFinite(announcement.ts)
    ) {
      continue;
    }
    const owner =
      typeof announcement.owner === "string"
        ? announcement.owner.trim()
        : "";
    if (!owner) continue;
    const parsed = parseSharedAgentDetail(announcement.detail);
    if (!parsed) continue;
    const key = sharedAnnouncementKey(owner, parsed);
    const prev = winners.get(key);
    if (prev && prev.ts >= announcement.ts) continue;
    winners.set(key, {
      owner,
      ts: announcement.ts,
      agent: parsed.agent,
      handle: parsed.handle,
      ...(parsed.model ? { model: parsed.model } : {}),
      ...(parsed.agentId ? { agentId: parsed.agentId } : {}),
    });
  }
  return [...winners.values()].map((entry) => {
    const availability = peerAnnouncementAvailability(entry.ts, now);
    return {
      agent: entry.agent,
      owner: entry.owner,
      handle: entry.handle,
      ...(entry.model ? { model: entry.model } : {}),
      ...(entry.agentId ? { agentId: entry.agentId } : {}),
      online: availability.online,
      ...(availability.reason ? { reason: availability.reason } : {}),
    };
  });
}

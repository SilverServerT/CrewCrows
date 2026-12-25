// Guest labels: how the app names its own extra guests and tells them apart from people.

/** Deterministic dedicated screen-share guest label for a display name. */
export function screenShareLabel(displayName: string): string {
  const base = (displayName ?? "").trim() || "Guest";
  return `${base} (screen)`;
}

/** True for the dedicated second-guest screen publisher label. */
export function isScreenShareLabel(label?: string): boolean {
  return /\(screen\)\s*$/i.test((label ?? "").trim());
}

/**
 * Someone's own phone, used as their camera next to the desktop app. It may
 * not have exactly their name: Crew finds its own picture by that name.
 */
export function phoneLabel(displayName: string): string {
  const base = (displayName ?? "").trim() || "Guest";
  return `${base} (phone)`;
}

/** Dedicated public agent voice publisher label (VDO room audio). */
export function agentVoiceLabel(agentName: string): string {
  const base = (agentName ?? "").trim() || "Agent";
  return `${base.slice(0, 40)} (voice)`;
}

/** True for the public agent voice publisher label. */
export function isAgentVoiceLabel(label?: string): boolean {
  return /\(voice\)\s*$/i.test((label ?? "").trim());
}

/**
 * Known non-human guests that may still be connected to a room by the
 * legacy bridge/PC2 relay (CrowAi in ai-chat, Ollama in firstflight).
 * They are AI presence, not people: excluded from room people counts,
 * camera budgets, member lists and tile slots, and surfaced as AI
 * markers in the room list instead.
 */
export const AGENT_GUEST_LABELS: ReadonlySet<string> = new Set([
  "crowai",
  "ollama",
  "housecrow",
]);

/** True when a director stream / VDO peer is a legacy AI agent guest or public agent voice publisher. */
export function isAgentGuest(streamID?: string, label?: string): boolean {
  const id = (streamID ?? "").trim().toLowerCase();
  const name = (label ?? "").trim().toLowerCase();
  if (id && AGENT_GUEST_LABELS.has(id)) return true;
  if (name && AGENT_GUEST_LABELS.has(name)) return true;
  if (isAgentVoiceLabel(label)) return true;
  return false;
}

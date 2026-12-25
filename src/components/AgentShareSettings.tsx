import { useState, type FormEvent } from "react";
import {
  isConnectionEnabled,
  loadConnections,
  probeConnection,
  probeSummary,
  type ConnectionEntry,
  type ConnectionProbe,
} from "../lib/connections";
import { templateById } from "../lib/connectionTemplates";
import { getSecret } from "../lib/connectionSecrets";
import { isConnectionRunnable } from "../lib/agentRunner";
import { isOwnerOnlyConnection } from "../lib/claudeCode";
import { agentHandleFor } from "../lib/agentHandles";
import {
  agentDisplayName,
  type AgentShareSettings as AgentShareSettingsType,
} from "../lib/agentJobs";
import type { Crew } from "../lib/crews";

type Props = {
  settings: AgentShareSettingsType;
  crews: Crew[];
  /** Persist settings; returns an error string or null. */
  onSave: (settings: AgentShareSettingsType) => string | null;
};

function isRunnable(conn: ConnectionEntry): boolean {
  return !isOwnerOnlyConnection(conn) && isConnectionRunnable(conn);
}

/**
 * Group-share settings: opt-in sharing of one of this device's LLM/agent
 * connections (e.g. a local Ollama on your own GPU) as a shared agent for
 * the crew. Jobs arrive over the room data pipe and execute only here,
 * against the selected connection — see src/lib/agentJobs.ts.
 */
export function AgentShareSettings({ settings, crews, onSave }: Props) {
  const [enabled, setEnabled] = useState(settings.enabled);
  const [connectionId, setConnectionId] = useState(settings.connectionId);
  const [crewId, setCrewId] = useState(settings.crewId);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [connections, setConnections] = useState<ConnectionEntry[]>(() =>
    loadConnections(),
  );
  const [probe, setProbe] = useState<ConnectionProbe | "pending" | null>(
    null,
  );

  const runnable = connections.filter(
    (c) => isConnectionEnabled(c) && isRunnable(c),
  );
  const selected = runnable.find((c) => c.id === connectionId) ?? null;

  // Saved by a version that still allowed sharing it.
  const ownerOnly = connections.find(
    (c) => c.id === connectionId && isOwnerOnlyConnection(c),
  );

  const handleTestSelected = () => {
    if (!selected) return;
    setProbe("pending");
    const template = templateById(selected.templateId ?? undefined);
    const saved = getSecret(selected.id);
    void probeConnection(selected, {
      template: template ?? undefined,
      secret: saved?.secret,
      username: saved?.username,
    }).then(setProbe);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const saveError = onSave({ enabled, connectionId, crewId });
    if (saveError) {
      setError(saveError);
      return;
    }
    setError(null);
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1600);
  };

  return (
    <form className="connections__form" onSubmit={onSubmit}>
      <p className="connections__hint">
        Share one of your LLM/agent connections (e.g. Ollama on your own
        GPU) as a group agent: anyone in the crew can ask it jobs, and it
        answers in chat. Jobs run only on this device, against the
        connection below — prompts and answers are visible to the channel.
        Off by default; nothing executes while it’s off.
      </p>
      <label className="audio-filter">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
        />
        <span>Enable group share for this agent</span>
      </label>
      <label className="field">
        <span>Shared agent connection</span>
        <select
          value={connectionId}
          onChange={(e) => {
            setConnectionId(e.target.value);
            setProbe(null);
          }}
          aria-label="Shared agent connection"
        >
          <option value="">— pick a connection —</option>
          {runnable.map((conn) => {
            const displayName = agentDisplayName(conn);
            return (
              <option key={conn.id} value={conn.id}>
                {displayName}
                {displayName !== conn.name ? ` via ${conn.name}` : ""} (
                {conn.kind}
                {conn.model ? ` · ${conn.model}` : ""})
              </option>
            );
          })}
        </select>
      </label>
      {ownerOnly ? (
        <p className="connections__hint">
          {agentDisplayName(ownerOnly)} is no longer shared: it can change files
          and run commands on your side, so only you can ask it. Pick another
          connection to share.
        </p>
      ) : null}
      {runnable.length === 0 ? (
        <p className="connections__hint">
          No runnable LLM/agent connections yet — add one under Connections
          first (Ollama, or an OpenAI-compatible or Anthropic endpoint), then
          pick it here. OpenCode and Claude Code answer only you.
        </p>
      ) : null}
      {selected ? (
        <p className="connections__meta">
          Shared as <strong>{agentDisplayName(selected)}</strong>
          {agentDisplayName(selected) !== selected.name
            ? ` via ${selected.name}`
            : ""}{" "}
          · Chat mention: <code>@{agentHandleFor(selected, connections)}</code>
        </p>
      ) : null}
      {selected ? (
        <div className="room-create__row">
          <button
            type="button"
            className="btn btn--ghost room-create__btn"
            onClick={handleTestSelected}
            disabled={probe === "pending"}
          >
            {probe === "pending" ? "Testing…" : "Test endpoint"}
          </button>
          {probe && probe !== "pending" ? (
            <span className="connections__meta">{probeSummary(probe)}</span>
          ) : null}
        </div>
      ) : null}
      <label className="field">
        <span>Share only in crew</span>
        <select
          value={crewId}
          onChange={(e) => setCrewId(e.target.value)}
          aria-label="Limit sharing to one crew"
        >
          <option value="">Any crew on this device</option>
          {crews.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <div className="room-create__row">
        <button
          type="button"
          className="btn btn--ghost room-create__btn"
          onClick={() => {
            setConnections(loadConnections());
            setProbe(null);
          }}
        >
          Reload connections
        </button>
        <button type="submit" className="btn btn--primary room-create__btn">
          {saved ? "Saved!" : "Save agent share"}
        </button>
      </div>
      {error ? (
        <p className="gate__error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}

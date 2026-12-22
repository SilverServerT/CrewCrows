import { useRef, useState, type FormEvent } from "react";
import {
  addConnection,
  CONNECTION_KINDS,
  connectionToBridgeJson,
  loadConnections,
  probeConnection,
  removeConnection,
  saveConnections,
  updateConnection,
  type ConnectionEntry,
  type ConnectionInput,
  type ConnectionKind,
  type ConnectionProbe,
} from "../lib/connections";
import type { Crew } from "../lib/crews";

type Props = {
  crews: Crew[];
};

const KIND_LABELS: Record<ConnectionKind, string> = {
  web: "Web",
  api: "API",
  ws: "WebSocket",
  bot: "Bot",
  llm: "LLM",
  agent: "Agent host",
  mcp: "MCP",
};

function probeSummary(probe: ConnectionProbe): string {
  if (probe.reachable) {
    return `Reachable · HTTP ${probe.status} · ${probe.latencyMs}ms`;
  }
  return probe.reason === "timeout"
    ? "No answer within 6s (timed out)"
    : "Couldn't reach — network, DNS, or CORS blocked the probe";
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export function ConnectionsSettings({ crews }: Props) {
  const [connections, setConnections] = useState<ConnectionEntry[]>(() =>
    loadConnections(),
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  // Manual probe results keyed by connection id ("pending" while in flight).
  const [probes, setProbes] = useState<
    Record<string, ConnectionProbe | "pending">
  >({});

  const [name, setName] = useState("");
  const [kind, setKind] = useState<ConnectionKind>("api");
  const [url, setUrl] = useState("");
  const [note, setNote] = useState("");
  const [model, setModel] = useState("");
  const [crewId, setCrewId] = useState("");
  const [tagsText, setTagsText] = useState("");
  const nameInputRef = useRef<HTMLInputElement>(null);

  function persist(next: ConnectionEntry[]) {
    setConnections(next);
    saveConnections(next);
  }

  function resetForm() {
    setEditingId(null);
    setName("");
    setKind("api");
    setUrl("");
    setNote("");
    setModel("");
    setCrewId("");
    setTagsText("");
    setError(null);
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const input: ConnectionInput = {
      name,
      kind,
      url,
      note: note || undefined,
      crewId: crewId || undefined,
      model: model || undefined,
      tags: tagsText
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
    };
    const result = editingId
      ? updateConnection(connections, editingId, input)
      : addConnection(connections, input);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    persist(result.connections);
    resetForm();
  }

  function startEdit(conn: ConnectionEntry) {
    setEditingId(conn.id);
    setName(conn.name);
    setKind(conn.kind);
    setUrl(conn.url);
    setNote(conn.note ?? "");
    setModel(conn.model ?? "");
    setCrewId(conn.crewId ?? "");
    setTagsText((conn.tags ?? []).join(", "));
    setError(null);
    setConfirmDeleteId(null);
    // The form sits below the list; move focus into it so keyboard users
    // land at the start of the edit instead of hunting for the form.
    nameInputRef.current?.focus();
  }

  async function handleTest(conn: ConnectionEntry) {
    setProbes((prev) => ({ ...prev, [conn.id]: "pending" }));
    const result = await probeConnection(conn);
    setProbes((prev) => ({ ...prev, [conn.id]: result }));
  }

  async function handleCopy(text: string, key: string) {
    const ok = await copyText(text);
    if (!ok) {
      setError("Copy failed — select the URL and copy it manually.");
      return;
    }
    setCopied(key);
    window.setTimeout(() => {
      setCopied((current) => (current === key ? null : current));
    }, 1600);
  }

  const crewNameFor = (id?: string) =>
    id ? (crews.find((c) => c.id === id)?.name ?? "Unknown crew") : null;

  return (
    <div className="connections">
      <p className="connections__hint">
        Saved service endpoints on this device. Nothing is contacted
        automatically — <em>Test</em> probes only when you click it, and{" "}
        <em>Copy bridge JSON</em> hands one to external tooling by hand.
      </p>

      {connections.length > 0 ? (
        <ul className="connections__list">
          {connections.map((conn) => (
            <li key={conn.id} className="connections__row">
              <div className="connections__main">
                <span className="connections__name">
                  {conn.name}
                  <span className="connections__kind">
                    {KIND_LABELS[conn.kind]}
                  </span>
                </span>
                <span className="connections__url" title={conn.url}>
                  {conn.url}
                </span>
                {crewNameFor(conn.crewId) ? (
                  <span className="connections__meta">
                    Crew: {crewNameFor(conn.crewId)}
                  </span>
                ) : null}
                {conn.model ? (
                  <span className="connections__meta">Model: {conn.model}</span>
                ) : null}
                {conn.note ? (
                  <span className="connections__meta">{conn.note}</span>
                ) : null}
                {probes[conn.id] === "pending" ? (
                  <span className="connections__meta">Testing…</span>
                ) : probes[conn.id] ? (
                  <span className="connections__meta">
                    {probeSummary(probes[conn.id] as ConnectionProbe)}
                  </span>
                ) : null}
              </div>
              <div className="connections__actions">
                <a
                  className="btn btn--ghost connections__btn"
                  href={conn.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Open ${conn.name} in a new tab`}
                >
                  Open
                </a>
                <button
                  type="button"
                  className="btn btn--ghost connections__btn"
                  aria-label={
                    copied === `${conn.id}-url`
                      ? `Copied! URL for ${conn.name}`
                      : `Copy URL for ${conn.name}`
                  }
                  onClick={() => void handleCopy(conn.url, `${conn.id}-url`)}
                >
                  {copied === `${conn.id}-url` ? "Copied!" : "Copy URL"}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost connections__btn"
                  aria-label={
                    copied === `${conn.id}-json`
                      ? `Copied! bridge JSON for ${conn.name}`
                      : `Copy bridge JSON for ${conn.name}`
                  }
                  onClick={() =>
                    void handleCopy(
                      connectionToBridgeJson(conn),
                      `${conn.id}-json`,
                    )
                  }
                >
                  {copied === `${conn.id}-json`
                    ? "Copied!"
                    : "Copy bridge JSON"}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost connections__btn"
                  aria-label={`Test ${conn.name} reachability`}
                  disabled={probes[conn.id] === "pending"}
                  onClick={() => void handleTest(conn)}
                >
                  {probes[conn.id] === "pending" ? "Testing…" : "Test"}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost connections__btn"
                  aria-label={`Edit ${conn.name}`}
                  onClick={() => startEdit(conn)}
                >
                  Edit
                </button>
                {confirmDeleteId === conn.id ? (
                  <button
                    type="button"
                    className="btn btn--danger connections__btn"
                    aria-label={`Confirm delete ${conn.name}`}
                    onClick={() => {
                      persist(removeConnection(connections, conn.id));
                      if (editingId === conn.id) resetForm();
                      setConfirmDeleteId(null);
                    }}
                  >
                    Confirm delete
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn--ghost connections__btn"
                    aria-label={`Delete ${conn.name}`}
                    onClick={() => setConfirmDeleteId(conn.id)}
                  >
                    Delete
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="connections__hint">No connections saved yet.</p>
      )}

      <form className="connections__form" onSubmit={onSubmit}>
        <label className="field">
          <span>Name</span>
          <input
            ref={nameInputRef}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Local API"
            maxLength={60}
            aria-describedby={error ? "connections-form-error" : undefined}
          />
        </label>
        <label className="field">
          <span>Kind</span>
          <select
            className="mic-select"
            value={kind}
            onChange={(e) => setKind(e.target.value as ConnectionKind)}
          >
            {CONNECTION_KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>URL</span>
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://…"
            aria-describedby={error ? "connections-form-error" : undefined}
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <label className="field">
          <span>Model (optional, for export)</span>
          <input
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="e.g. qwen3:8b"
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <label className="field">
          <span>Crew link (optional)</span>
          <select
            className="mic-select"
            value={crewId}
            onChange={(e) => setCrewId(e.target.value)}
          >
            <option value="">No crew link</option>
            {crews.map((crew) => (
              <option key={crew.id} value={crew.id}>
                {crew.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Tags (comma-separated, optional)</span>
          <input
            value={tagsText}
            onChange={(e) => setTagsText(e.target.value)}
            placeholder="local, tts"
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <label className="field">
          <span>Note (optional)</span>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Anything worth remembering"
            maxLength={280}
          />
        </label>
        {error ? (
          <p className="gate__error" role="alert" id="connections-form-error">
            {error}
          </p>
        ) : null}
        <div className="room-create__row">
          <button type="submit" className="btn btn--primary room-create__btn">
            {editingId ? "Save connection" : "Add connection"}
          </button>
          {editingId ? (
            <button
              type="button"
              className="btn btn--ghost room-create__btn"
              onClick={resetForm}
            >
              Cancel
            </button>
          ) : null}
        </div>
      </form>
    </div>
  );
}

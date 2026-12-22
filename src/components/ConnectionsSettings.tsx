import { useRef, useState, type FormEvent } from "react";
import {
  addConnection,
  CONNECTION_KINDS,
  connectionToBridgeJson,
  fetchModels,
  loadConnections,
  probeConnection,
  probeSummary,
  removeConnection,
  saveConnections,
  updateConnection,
  type ConnectionEntry,
  type ConnectionInput,
  type ConnectionKind,
  type ConnectionProbe,
} from "../lib/connections";
import {
  CONNECTION_TEMPLATES,
  CUSTOM_TEMPLATE_ID,
  TEMPLATE_GROUPS,
  templateById,
} from "../lib/connectionTemplates";
import {
  deleteSecret,
  getSecret,
  hasSecret,
  setSecret,
  type ConnectionSecret,
} from "../lib/connectionSecrets";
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

  // Provider template + auth state. The secret is held only in this
  // form state and written to connectionSecrets on explicit Save —
  // Test/Fetch-models use it in-memory and never persist it.
  const [templateId, setTemplateId] = useState(CUSTOM_TEMPLATE_ID);
  const [secretInput, setSecretInput] = useState("");
  const [basicUsername, setBasicUsername] = useState("");
  const [secretSaved, setSecretSaved] = useState(false);
  const [clearSecret, setClearSecret] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [modelsStatus, setModelsStatus] = useState<string | null>(null);
  const [modelsPending, setModelsPending] = useState(false);
  const [formProbe, setFormProbe] = useState<
    ConnectionProbe | "pending" | null
  >(null);
  // Last name auto-filled from a template, so switching providers
  // only renames a name the user hasn't customised.
  const prefillNameRef = useRef("");

  const template =
    templateById(templateId) ?? templateById(CUSTOM_TEMPLATE_ID)!;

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
    setTemplateId(CUSTOM_TEMPLATE_ID);
    setSecretInput("");
    setBasicUsername("");
    setSecretSaved(false);
    setClearSecret(false);
    setFetchedModels([]);
    setModelsStatus(null);
    setFormProbe(null);
    prefillNameRef.current = "";
  }

  function applyTemplate(nextId: string) {
    const next = templateById(nextId);
    setTemplateId(next ? next.id : CUSTOM_TEMPLATE_ID);
    setSecretInput("");
    setFetchedModels([]);
    setModelsStatus(null);
    setFormProbe(null);
    if (!next || next.id === CUSTOM_TEMPLATE_ID) return;
    setKind(next.kind);
    if (next.defaultUrl) setUrl(next.defaultUrl);
    setBasicUsername(next.auth.basicUser ?? "");
    if (!name || name === prefillNameRef.current) {
      setName(next.label);
      prefillNameRef.current = next.label;
    }
  }

  /** Secret for the current form values: typed wins, else the saved one (unless clearing). */
  function formSecret(): ConnectionSecret | undefined {
    const typed = secretInput.trim();
    if (typed) {
      return {
        secret: typed,
        ...(template.auth.type === "basic" && basicUsername.trim()
          ? { username: basicUsername.trim() }
          : {}),
      };
    }
    if (editingId && !clearSecret) return getSecret(editingId);
    return undefined;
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
      templateId:
        template.id === CUSTOM_TEMPLATE_ID ? undefined : template.id,
    };
    const result = editingId
      ? updateConnection(connections, editingId, input)
      : addConnection(connections, input);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    persist(result.connections);
    // Secret persistence (separate key) happens only on explicit Save:
    // blank keeps any saved secret; "Remove saved key" purges it; a
    // username-only edit on a Basic connection updates the username.
    const savedId = result.connection.id;
    if (clearSecret) {
      deleteSecret(savedId);
    } else if (secretInput.trim()) {
      setSecret(savedId, {
        secret: secretInput.trim(),
        ...(template.auth.type === "basic" && basicUsername.trim()
          ? { username: basicUsername.trim() }
          : {}),
      });
    } else if (editingId) {
      const existing = getSecret(savedId);
      if (existing && template.auth.type === "basic") {
        setSecret(savedId, {
          secret: existing.secret,
          username: basicUsername.trim() || undefined,
        });
      }
    }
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
    const found = templateById(conn.templateId ?? undefined);
    setTemplateId(found ? found.id : CUSTOM_TEMPLATE_ID);
    const saved = getSecret(conn.id);
    setSecretSaved(Boolean(saved?.secret));
    setBasicUsername(saved?.username ?? found?.auth.basicUser ?? "");
    setSecretInput("");
    setClearSecret(false);
    setFetchedModels([]);
    setModelsStatus(null);
    setFormProbe(null);
    prefillNameRef.current = "";
    // The form sits below the list; move focus into it so keyboard users
    // land at the start of the edit instead of hunting for the form.
    nameInputRef.current?.focus();
  }

  async function handleTest(conn: ConnectionEntry) {
    setProbes((prev) => ({ ...prev, [conn.id]: "pending" }));
    const found = templateById(conn.templateId ?? undefined);
    const saved = getSecret(conn.id);
    const result = await probeConnection(conn, {
      template: found ?? undefined,
      secret: saved?.secret,
      username: saved?.username,
    });
    setProbes((prev) => ({ ...prev, [conn.id]: result }));
  }

  async function handleFormTest() {
    if (!url.trim()) return;
    setFormProbe("pending");
    const secret = formSecret();
    const result = await probeConnection(
      { url, templateId: template.id === CUSTOM_TEMPLATE_ID ? undefined : template.id },
      { template, secret: secret?.secret, username: secret?.username },
    );
    setFormProbe(result);
  }

  async function handleFetchModels() {
    setModelsPending(true);
    setModelsStatus(null);
    const secret = formSecret();
    const result = await fetchModels(
      { url, templateId: template.id === CUSTOM_TEMPLATE_ID ? undefined : template.id },
      { template, secret: secret?.secret, username: secret?.username },
    );
    setModelsPending(false);
    if (result.ok) {
      setFetchedModels(result.models);
      setModelsStatus(
        result.models.length > 0
          ? `Fetched ${result.models.length} models — pick one or keep typing.`
          : "The server returned no models — type the model name.",
      );
    } else {
      setFetchedModels([]);
      setModelsStatus(result.error);
    }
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

  const secretFieldLabel =
    template.auth.type === "basic"
      ? "Password"
      : template.auth.type === "apiKey"
        ? "API key"
        : "API key / token";

  return (
    <div className="connections">
      <p className="connections__hint">
        Saved service endpoints on this device. Nothing is contacted
        automatically — <em>Test</em> probes only when you click it, and{" "}
        <em>Copy bridge JSON</em> hands one to external tooling by hand.
      </p>

      {connections.length > 0 ? (
        <ul className="connections__list">
          {connections.map((conn) => {
            const rowTemplate = templateById(conn.templateId ?? undefined);
            return (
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
                {rowTemplate ? (
                  <span className="connections__meta">
                    {rowTemplate.label} ·{" "}
                    {hasSecret(conn.id) ? "Key saved" : "No key"}
                  </span>
                ) : null}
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
                      deleteSecret(conn.id);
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
            );
          })}
        </ul>
      ) : (
        <p className="connections__hint">No connections saved yet.</p>
      )}

      <form className="connections__form" onSubmit={onSubmit}>
        <label className="field">
          <span>Provider</span>
          <select
            className="mic-select"
            value={templateId}
            onChange={(e) => applyTemplate(e.target.value)}
            aria-label="Provider"
          >
            {TEMPLATE_GROUPS.map((group) => (
              <optgroup key={group.id} label={group.label}>
                {CONNECTION_TEMPLATES.filter((t) => t.group === group.id).map(
                  (t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ),
                )}
              </optgroup>
            ))}
            <option value={CUSTOM_TEMPLATE_ID}>Custom / other</option>
          </select>
        </label>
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
            placeholder={template.urlPlaceholder ?? "https://…"}
            aria-describedby={error ? "connections-form-error" : undefined}
            autoComplete="off"
            spellCheck={false}
          />
          {template.hint ? (
            <span className="connections__meta">{template.hint}</span>
          ) : null}
        </label>
        <label className="field">
          <span>Model (optional, for export)</span>
          <input
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder={template.modelHint ?? "e.g. qwen3:8b"}
            list="connection-models"
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <datalist id="connection-models">
          {fetchedModels.slice(0, 200).map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
        {template.modelsPath ? (
          <div className="room-create__row">
            <button
              type="button"
              className="btn btn--ghost room-create__btn"
              onClick={() => void handleFetchModels()}
              disabled={modelsPending}
            >
              {modelsPending ? "Fetching…" : "Fetch models"}
            </button>
            {modelsStatus ? (
              <span className="connections__meta">{modelsStatus}</span>
            ) : null}
          </div>
        ) : null}
        {template.auth.type !== "none" ? (
          <>
            {template.auth.type === "basic" ? (
              <label className="field">
                <span>Username</span>
                <input
                  value={basicUsername}
                  onChange={(e) => setBasicUsername(e.target.value)}
                  placeholder="opencode"
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
            ) : null}
            <label className="field">
              <span>{secretFieldLabel}</span>
              <input
                type="password"
                value={secretInput}
                onChange={(e) => setSecretInput(e.target.value)}
                placeholder={
                  editingId && secretSaved
                    ? "•••••••• saved on this device — leave blank to keep"
                    : undefined
                }
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            {editingId && secretSaved ? (
              <label className="audio-filter">
                <input
                  type="checkbox"
                  checked={clearSecret}
                  onChange={(e) => setClearSecret(e.target.checked)}
                />
                <span>Remove saved key</span>
              </label>
            ) : null}
            <span className="connections__meta">
              Stored only on this device. Never included in exports or
              invites.
            </span>
          </>
        ) : null}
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
          <button
            type="button"
            className="btn btn--ghost room-create__btn"
            onClick={() => void handleFormTest()}
            disabled={formProbe === "pending"}
          >
            {formProbe === "pending" ? "Testing…" : "Test"}
          </button>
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
        {formProbe === "pending" ? (
          <p className="connections__meta">Testing…</p>
        ) : formProbe ? (
          <p className="connections__meta">{probeSummary(formProbe)}</p>
        ) : null}
      </form>
    </div>
  );
}

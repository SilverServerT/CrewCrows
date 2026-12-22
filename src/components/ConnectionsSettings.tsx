import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  addConnection,
  CONNECTION_KINDS,
  connectionScheme,
  connectionToBridgeJson,
  fetchModels,
  isConnectionEnabled,
  isStdioUrl,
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
  type ConnectionTemplate,
} from "../lib/connectionTemplates";
import {
  deleteSecret,
  getSecret,
  hasSecret,
  setSecret,
  type ConnectionSecret,
} from "../lib/connectionSecrets";
import { listMcpTools, type McpTool } from "../lib/mcp";
import { defaultAgentHandle } from "../lib/agentJobs";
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
  image: "Image",
  mcp: "MCP",
};

type BannerTone = "ok" | "warn" | "error" | "pending";
type DoneTone = Exclude<BannerTone, "pending">;

const BANNER_ICONS: Record<BannerTone, string> = {
  ok: "✓",
  warn: "!",
  error: "✗",
  pending: "…",
};

type FormTestState =
  | { status: "pending" }
  | { status: "done"; tone: DoneTone; title: string; detail?: string }
  | null;

type RowTestState =
  | { status: "pending" }
  | { status: "done"; tone: DoneTone; text: string; tools?: McpTool[] };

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

function probeTone(probe: ConnectionProbe): DoneTone {
  if (!probe.reachable) return "error";
  if (probe.status === 401 || probe.status === 403) return "error";
  if (probe.status >= 200 && probe.status < 400) return "ok";
  return "warn";
}

function secretFieldLabel(template: ConnectionTemplate): string {
  if (template.auth.type === "apiKey") return "API key";
  if (template.auth.type === "basic") return "Password";
  if (template.id === "github-mcp" || template.id === "github-models") {
    return "GitHub personal access token";
  }
  return "API key / token";
}

function resolveFormUrl(template: ConnectionTemplate, url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return "";
  if (template.id === "mcp-stdio" && !isStdioUrl(trimmed)) {
    return `stdio://${trimmed}`;
  }
  return trimmed;
}

/** Keep trailing spaces while typing a stdio command; only strip the prefix. */
function stdioInputValue(url: string): string {
  if (!isStdioUrl(url)) return url;
  return url.trimStart().slice("stdio://".length);
}

function mcpFailureTitle(result: {
  error: string;
  kind?: string;
  status?: number;
}): string {
  if (result.kind === "auth") {
    return `Auth rejected${result.status ? ` (HTTP ${result.status})` : ""}`;
  }
  if (result.kind === "timeout") return "Timed out";
  if (result.kind === "network") return "Couldn't reach the server";
  if (result.kind === "handshake") return "MCP handshake failed";
  if (result.kind === "stdio") return "Local MCP server failed";
  if (result.kind === "http") {
    return `Server answered HTTP ${result.status ?? ""}`.trim();
  }
  if (result.kind === "bad-response") return "Unexpected MCP response";
  return "MCP connection failed";
}

export function ConnectionsSettings({ crews }: Props) {
  const [connections, setConnections] = useState<ConnectionEntry[]>(() =>
    loadConnections(),
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [openActionsId, setOpenActionsId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  // Manual row test results keyed by connection id ("pending" while in flight).
  const [rowTests, setRowTests] = useState<Record<string, RowTestState>>({});

  const [name, setName] = useState("");
  const [kind, setKind] = useState<ConnectionKind>("api");
  const [url, setUrl] = useState("");
  const [note, setNote] = useState("");
  const [model, setModel] = useState("");
  const [crewId, setCrewId] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [enabledFlag, setEnabledFlag] = useState(true);
  const [agentHandle, setAgentHandle] = useState("");
  const nameInputRef = useRef<HTMLInputElement>(null);
  const secretInputRef = useRef<HTMLInputElement>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const focusOnEditRef = useRef(false);

  // Provider template + auth state. The secret is held only in this
  // form state and written to connectionSecrets on explicit Save —
  // Test/Fetch-models use it in-memory and never persist it.
  const [templateId, setTemplateId] = useState(CUSTOM_TEMPLATE_ID);
  const [secretInput, setSecretInput] = useState("");
  const [showSecret, setShowSecret] = useState(false);
  const [basicUsername, setBasicUsername] = useState("");
  const [secretSaved, setSecretSaved] = useState(false);
  const [clearSecret, setClearSecret] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [modelsStatus, setModelsStatus] = useState<string | null>(null);
  const [modelsTone, setModelsTone] = useState<DoneTone | null>(null);
  const [modelsPending, setModelsPending] = useState(false);
  const [formTest, setFormTest] = useState<FormTestState>(null);
  const [formTools, setFormTools] = useState<McpTool[]>([]);
  const [detailsOpen, setDetailsOpen] = useState(false);
  // Last name auto-filled from a template, so switching providers
  // only renames a name the user hasn't customised.
  const prefillNameRef = useRef("");
  // True once the user types a Name themselves; provider switches only
  // auto-rename an untouched (template/default) name.
  const nameTouchedRef = useRef(false);
  // Same idea for the model field: template switches prefill defaultModel
  // only while the user hasn't typed a model themselves.
  const modelTouchedRef = useRef(false);

  const template =
    templateById(templateId) ?? templateById(CUSTOM_TEMPLATE_ID)!;
  const isStdioField = template.id === "mcp-stdio" || isStdioUrl(url);

  useEffect(() => {
    if (!editingId || !focusOnEditRef.current) return;
    focusOnEditRef.current = false;
    // Show the top of the form (provider + URL + auth) and focus the
    // API key field when the provider needs one — otherwise editing
    // opened scrolled down at the optional Name/Details section and
    // the key field sat off-screen above.
    const target =
      template.auth.type !== "none" ? secretInputRef.current : nameInputRef.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center" });
  }, [editingId, template.auth.type]);

  function persist(next: ConnectionEntry[]) {
    setConnections(next);
    saveConnections(next);
  }

  function toggleConnectionEnabled(conn: ConnectionEntry) {
    const nextEnabled = !isConnectionEnabled(conn);
    persist(
      connections.map((c) =>
        c.id === conn.id ? { ...c, enabled: nextEnabled } : c,
      ),
    );
  }

  function resetForm() {
    setEditingId(null);
    setName("");
    setKind("api");
    setUrl("");
    setNote("");
    setModel("");
    modelTouchedRef.current = false;
    setCrewId("");
    setTagsText("");
    setEnabledFlag(true);
    setAgentHandle("");
    setError(null);
    setTemplateId(CUSTOM_TEMPLATE_ID);
    setSecretInput("");
    setShowSecret(false);
    setBasicUsername("");
    setSecretSaved(false);
    setClearSecret(false);
    setFetchedModels([]);
    setModelsStatus(null);
    setModelsTone(null);
    setFormProbeState();
    prefillNameRef.current = "";
    nameTouchedRef.current = false;
    setDetailsOpen(false);
  }

  function setFormProbeState() {
    setFormTest(null);
    setFormTools([]);
  }

  function applyTemplate(nextId: string) {
    const next = templateById(nextId);
    const resolved = next ?? templateById(CUSTOM_TEMPLATE_ID)!;
    setTemplateId(resolved.id);
    setSecretInput("");
    setShowSecret(false);
    setFetchedModels([]);
    setModelsStatus(null);
    setModelsTone(null);
    setFormTest(null);
    setFormTools([]);
    setKind(resolved.kind);
    if (resolved.defaultUrl) {
      setUrl(resolved.defaultUrl);
    } else if (resolved.id === "mcp-stdio") {
      setUrl("");
    } else if (resolved.id !== CUSTOM_TEMPLATE_ID) {
      setUrl("");
    }
    setBasicUsername(resolved.auth.basicUser ?? "");
    if (!name || !nameTouchedRef.current) {
      setName(resolved.label);
      prefillNameRef.current = resolved.label;
    }
    if (!model || !modelTouchedRef.current) {
      setModel(resolved.defaultModel ?? "");
    }
    // Bring the provider's fields (URL, auth, model) into view instead of
    // leaving the user on the chooser grid after picking a provider.
    window.requestAnimationFrame(() => {
      urlInputRef.current?.scrollIntoView({ block: "center" });
    });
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
      enabled: enabledFlag,
      agentHandle: agentHandle.trim() || undefined,
      url: resolveFormUrl(template, url),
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
      if (/name/i.test(result.error)) setDetailsOpen(true);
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
    modelTouchedRef.current = false;
    setCrewId(conn.crewId ?? "");
    setTagsText((conn.tags ?? []).join(", "));
    setEnabledFlag(isConnectionEnabled(conn));
    setAgentHandle(conn.agentHandle ?? "");
    setError(null);
    setConfirmDeleteId(null);
    setOpenActionsId(null);
    const found = templateById(conn.templateId ?? undefined);
    setTemplateId(found ? found.id : CUSTOM_TEMPLATE_ID);
    const saved = getSecret(conn.id);
    setSecretSaved(Boolean(saved?.secret));
    setBasicUsername(saved?.username ?? found?.auth.basicUser ?? "");
    setSecretInput("");
    setShowSecret(false);
    setClearSecret(false);
    setFetchedModels([]);
    setModelsStatus(null);
    setModelsTone(null);
    setFormTest(null);
    setFormTools([]);
    prefillNameRef.current = "";
    nameTouchedRef.current = false;
    setDetailsOpen(true);
    focusOnEditRef.current = true;
  }

  async function handleTest(conn: ConnectionEntry) {
    setRowTests((prev) => ({ ...prev, [conn.id]: { status: "pending" } }));
    const found = templateById(conn.templateId ?? undefined);
    const saved = getSecret(conn.id);
    const deps = {
      template: found ?? undefined,
      secret: saved?.secret,
      username: saved?.username,
    };
    const isMcp =
      found?.exec === "mcp" ||
      found?.kind === "mcp" ||
      conn.kind === "mcp" ||
      isStdioUrl(conn.url);
    if (isMcp) {
      const result = await listMcpTools(conn, deps);
      if (result.ok) {
        setRowTests((prev) => ({
          ...prev,
          [conn.id]: {
            status: "done",
            tone: "ok",
            text: `MCP connected · ${result.tools.length} ${
              result.tools.length === 1 ? "tool" : "tools"
            }`,
            ...(result.tools.length > 0 ? { tools: result.tools } : {}),
          },
        }));
      } else {
        setRowTests((prev) => ({
          ...prev,
          [conn.id]: { status: "done", tone: "error", text: result.error },
        }));
      }
      return;
    }
    const result = await probeConnection(conn, deps);
    setRowTests((prev) => ({
      ...prev,
      [conn.id]: {
        status: "done",
        tone: probeTone(result),
        text: probeSummary(result),
      },
    }));
  }

  async function handleFormTest() {
    const entryUrl = resolveFormUrl(template, url);
    if (!entryUrl) {
      setFormTest({
        status: "done",
        tone: "error",
        title:
          template.id === "mcp-stdio"
            ? "Enter a command line to test."
            : "Enter a URL first.",
      });
      return;
    }
    setFormTest({ status: "pending" });
    setFormTools([]);
    const secret = formSecret();
    const entry = {
      url: entryUrl,
      templateId:
        template.id === CUSTOM_TEMPLATE_ID ? undefined : template.id,
    };
    const deps = {
      template,
      secret: secret?.secret,
      username: secret?.username,
    };
    const isMcp = template.exec === "mcp" || kind === "mcp";
    if (isMcp) {
      const result = await listMcpTools(entry, deps);
      if (result.ok) {
        setFormTools(result.tools);
        const count = result.tools.length;
        setFormTest({
          status: "done",
          tone: "ok",
          title: `MCP connected · ${count} ${count === 1 ? "tool" : "tools"}`,
          ...(count === 0
            ? { detail: "The server exposed no tools." }
            : {}),
        });
      } else {
        setFormTest({
          status: "done",
          tone: "error",
          title: mcpFailureTitle(result),
          detail: result.error,
        });
      }
      return;
    }
    const probe = await probeConnection(entry, deps);
    if (!probe.reachable) {
      setFormTest({
        status: "done",
        tone: "error",
        title: probe.reason === "timeout" ? "Timed out" : "Couldn't connect",
        detail: probeSummary(probe),
      });
      return;
    }
    if (probe.status === 401 || probe.status === 403) {
      setFormTest({
        status: "done",
        tone: "error",
        title: `Auth rejected (HTTP ${probe.status})`,
        detail: "Check your key or token, then test again.",
      });
      return;
    }
    if (probe.status === 404) {
      setFormTest({
        status: "done",
        tone: "warn",
        title: "Reachable, but nothing at that path (HTTP 404)",
        detail: "Check the URL — wrong port or path?",
      });
      return;
    }
    if (probe.status < 200 || probe.status >= 400) {
      setFormTest({
        status: "done",
        tone: "warn",
        title: `Server answered HTTP ${probe.status}`,
        detail: "It's reachable, but that status isn't a success. Check the endpoint.",
      });
      return;
    }
    if (template.modelsPath) {
      const modelsResult = await fetchModels(entry, deps);
      if (modelsResult.ok) {
        const count = modelsResult.models.length;
        setFetchedModels(modelsResult.models);
        setModelsStatus(
          count > 0
            ? `Fetched ${count} models — pick one or keep typing.`
            : "The server returned no models — type the model name.",
        );
        setModelsTone(count > 0 ? "ok" : "warn");
        setFormTest({
          status: "done",
          tone: "ok",
          title: `Connected · ${count} ${count === 1 ? "model" : "models"}`,
          detail: `HTTP ${probe.status} · ${probe.latencyMs}ms`,
        });
      } else {
        setFormTest({
          status: "done",
          tone: "ok",
          title: `Connected · HTTP ${probe.status}`,
          detail: `Couldn't read the model list: ${modelsResult.error}`,
        });
      }
    } else {
      setFormTest({
        status: "done",
        tone: "ok",
        title: `Connected · HTTP ${probe.status}`,
        detail: `${probe.latencyMs}ms`,
      });
    }
  }

  async function handleFetchModels() {
    setModelsPending(true);
    setModelsStatus(null);
    setModelsTone(null);
    const secret = formSecret();
    const result = await fetchModels(
      {
        url: resolveFormUrl(template, url),
        templateId:
          template.id === CUSTOM_TEMPLATE_ID ? undefined : template.id,
      },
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
      setModelsTone(result.models.length > 0 ? "ok" : "warn");
    } else {
      setFetchedModels([]);
      setModelsStatus(result.error);
      setModelsTone("error");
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

  return (
    <div className="connections">
      <p className="connections__hint">
        Saved service endpoints on this device. Nothing is contacted
        automatically — <em>Test connection</em> only sends a request when
        you click it, and keys stay on this device.
      </p>

      {connections.length > 0 ? (
        <section className="connections__saved" aria-label="Saved connections">
          <div className="connections__section-head">
            <h3 className="connections__section-title">Saved connections</h3>
            <span className="connections__count">{connections.length}</span>
          </div>
          <ul className="connections__list">
            {connections.map((conn) => {
              const rowTemplate = templateById(conn.templateId ?? undefined);
              const rowTest = rowTests[conn.id];
              const menuOpen = openActionsId === conn.id;
              const scheme = connectionScheme(conn.url);
              const canOpen = scheme === "http" || scheme === "https";
              const keySaved = hasSecret(conn.id);
              return (
                <li
                  key={conn.id}
                  className={`connections__row${
                    editingId === conn.id ? " connections__row--editing" : ""
                  }${isConnectionEnabled(conn) ? "" : " connections__row--disabled"}`}
                >
                  <div className="connections__row-head">
                    <div className="connections__row-title">
                      <span className="connections__provider-badge">
                        {rowTemplate && rowTemplate.id !== CUSTOM_TEMPLATE_ID
                          ? rowTemplate.label
                          : KIND_LABELS[conn.kind]}
                      </span>
                      <span className="connections__name">{conn.name}</span>
                    </div>
                    <div className="connections__row-actions">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={isConnectionEnabled(conn)}
                        aria-label={`${isConnectionEnabled(conn) ? "Turn off" : "Turn on"} ${conn.name}`}
                        title={
                          isConnectionEnabled(conn)
                            ? "On — available to shared agents and image generation"
                            : "Off — paused (not used by agents or image generation)"
                        }
                        className={`connections__switch${isConnectionEnabled(conn) ? " connections__switch--on" : ""}`}
                        onClick={() => toggleConnectionEnabled(conn)}
                      >
                        <span className="connections__switch-knob" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="btn btn--primary connections__btn"
                        aria-label={`Test ${conn.name}`}
                        disabled={rowTest?.status === "pending"}
                        onClick={() => void handleTest(conn)}
                      >
                        {rowTest?.status === "pending" ? "Testing…" : "Test"}
                      </button>
                      <button
                        type="button"
                        className="btn btn--ghost connections__btn"
                        aria-label={`Edit ${conn.name}`}
                        onClick={() => startEdit(conn)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="btn btn--ghost connections__btn"
                        aria-expanded={menuOpen}
                        aria-controls={`conn-actions-${conn.id}`}
                        onClick={() => {
                          setConfirmDeleteId(null);
                          setOpenActionsId(menuOpen ? null : conn.id);
                        }}
                      >
                        {menuOpen ? "Less" : "More"}
                      </button>
                    </div>
                  </div>
                  <span className="connections__url" title={conn.url}>
                    {conn.url}
                  </span>
                  <div className="connections__chips">
                    <span className="connections__chip">
                      {KIND_LABELS[conn.kind]}
                    </span>
                    {!isConnectionEnabled(conn) ? (
                      <span className="connections__chip connections__chip--off">
                        Paused
                      </span>
                    ) : null}
                    {rowTemplate && rowTemplate.auth.type !== "none" ? (
                      <span
                        className={`connections__chip${
                          keySaved ? " connections__chip--ok" : ""
                        }`}
                      >
                        {keySaved ? "Key saved" : "No key"}
                      </span>
                    ) : null}
                    {conn.model ? (
                      <span className="connections__chip">Model: {conn.model}</span>
                    ) : null}
                    {crewNameFor(conn.crewId) ? (
                      <span className="connections__chip">
                        Crew: {crewNameFor(conn.crewId)}
                      </span>
                    ) : null}
                    {(conn.tags ?? []).map((tag) => (
                      <span
                        key={tag}
                        className="connections__chip connections__chip--tag"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                  {conn.note ? (
                    <p className="connections__note">{conn.note}</p>
                  ) : null}
                  {rowTest ? (
                    rowTest.status === "pending" ? (
                      <div
                        className="connections__banner connections__banner--pending"
                        role="status"
                      >
                        <span
                          className="connections__banner-icon"
                          aria-hidden="true"
                        >
                          {BANNER_ICONS.pending}
                        </span>
                        <div className="connections__banner-body">
                          <div className="connections__banner-title">
                            Testing connection…
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div
                        className={`connections__banner connections__banner--${rowTest.tone}`}
                        role="status"
                      >
                        <span
                          className="connections__banner-icon"
                          aria-hidden="true"
                        >
                          {BANNER_ICONS[rowTest.tone]}
                        </span>
                        <div className="connections__banner-body">
                          <div className="connections__banner-title">
                            {rowTest.text}
                          </div>
                          {rowTest.tools && rowTest.tools.length > 0 ? (
                            <details className="connections__row-tools">
                              <summary>
                                Show {rowTest.tools.length} discovered{" "}
                                {rowTest.tools.length === 1 ? "tool" : "tools"}
                              </summary>
                              <ul className="connections__tool-list">
                                {rowTest.tools.map((tool) => (
                                  <li key={tool.name} className="connections__tool">
                                    <span className="connections__tool-name">
                                      {tool.name}
                                    </span>
                                    {tool.description ? (
                                      <span
                                        className="connections__tool-desc"
                                        title={tool.description}
                                      >
                                        {tool.description}
                                      </span>
                                    ) : null}
                                  </li>
                                ))}
                              </ul>
                            </details>
                          ) : null}
                        </div>
                      </div>
                    )
                  ) : null}
                  {menuOpen ? (
                    <div
                      className="connections__subactions"
                      id={`conn-actions-${conn.id}`}
                      role="group"
                      aria-label={`More actions for ${conn.name}`}
                    >
                      {canOpen ? (
                        <a
                          className="btn btn--ghost connections__btn"
                          href={conn.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open ${conn.name} in a new tab`}
                        >
                          Open
                        </a>
                      ) : null}
                      <button
                        type="button"
                        className="btn btn--ghost connections__btn"
                        aria-label={
                          copied === `${conn.id}-url`
                            ? `Copied! URL for ${conn.name}`
                            : `Copy URL for ${conn.name}`
                        }
                        onClick={() =>
                          void handleCopy(conn.url, `${conn.id}-url`)
                        }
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
                      {confirmDeleteId === conn.id ? (
                        <>
                          <button
                            type="button"
                            className="btn btn--danger connections__btn"
                            aria-label={`Confirm delete ${conn.name}`}
                            onClick={() => {
                              deleteSecret(conn.id);
                              persist(removeConnection(connections, conn.id));
                              if (editingId === conn.id) resetForm();
                              setConfirmDeleteId(null);
                              setOpenActionsId(null);
                            }}
                          >
                            Confirm delete
                          </button>
                          <button
                            type="button"
                            className="btn btn--ghost connections__btn"
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="btn btn--ghost connections__btn connections__btn--danger"
                          aria-label={`Delete ${conn.name}`}
                          onClick={() => setConfirmDeleteId(conn.id)}
                        >
                          Delete
                        </button>
                      )}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : (
        <p className="connections__hint">
          No connections saved yet — pick a provider below to add your first.
        </p>
      )}

      <form
        ref={formRef}
        className="connections__form connections__form--setup"
        onSubmit={onSubmit}
        aria-label={editingId ? "Edit connection" : "Add a connection"}
      >
        <div className="connections__form-card">
          <div className="connections__form-head">
            <h3 className="connections__form-title">
              {editingId ? "Edit connection" : "Add a connection"}
            </h3>
            {editingId ? (
              <span className="connections__editing-chip">Editing</span>
            ) : null}
          </div>

          <section
            className="connections__step"
            aria-labelledby="connections-step-provider"
          >
            <div className="connections__step-head">
              <span className="connections__step-num" aria-hidden="true">
                1
              </span>
              <h4
                className="connections__step-title"
                id="connections-step-provider"
              >
                Provider &amp; URL
              </h4>
            </div>
            <div className="connections__step-body">
              <div className="connections__provider-groups">
                {TEMPLATE_GROUPS.map((group) => {
                  const templates = CONNECTION_TEMPLATES.filter(
                    (t) => t.group === group.id,
                  );
                  if (templates.length === 0) return null;
                  return (
                    <fieldset key={group.id} className="connections__group">
                      <legend className="connections__group-label">
                        {group.label}
                      </legend>
                      <div className="connections__provider-grid">
                        {templates.map((t) => {
                          const active = templateId === t.id;
                          return (
                            <label
                              key={t.id}
                              className={`connections__provider${
                                active
                                  ? " connections__provider--active"
                                  : ""
                              }`}
                            >
                              <input
                                type="radio"
                                name="connections-provider"
                                value={t.id}
                                checked={active}
                                onChange={() => applyTemplate(t.id)}
                              />
                              <span className="connections__provider-name">
                                {t.label}
                              </span>
                              <span className="connections__provider-desc">
                                {t.summary}
                              </span>
                              {t.freeNote ? (
                                <span
                                  className="connections__free-badge"
                                  title={t.freeNote}
                                >
                                  FREE
                                </span>
                              ) : null}
                            </label>
                          );
                        })}
                      </div>
                    </fieldset>
                  );
                })}
              </div>

              {isStdioField ? (
                <label className="field">
                  <span>Command line (runs locally, no shell)</span>
                  <input
                    ref={urlInputRef}
                    value={stdioInputValue(url)}
                    onChange={(e) =>
                      setUrl(
                        e.target.value.trim()
                          ? `stdio://${e.target.value}`
                          : "",
                      )
                    }
                    placeholder={
                      template.urlPlaceholder
                        ? template.urlPlaceholder.replace(/^stdio:\/\//, "")
                        : "npx -y @modelcontextprotocol/server-everything"
                    }
                    aria-describedby={error ? "connections-form-error" : undefined}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <span className="connections__meta">
                    Stored as <code>stdio://&lt;command&gt;</code>. Test starts
                    it once, lists its tools, then stops it.
                  </span>
                </label>
              ) : (
                <label className="field">
                  <span>URL</span>
                  <input
                    ref={urlInputRef}
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder={template.urlPlaceholder ?? "https://…"}
                    aria-describedby={error ? "connections-form-error" : undefined}
                    autoComplete="off"
                    spellCheck={false}
                  />
                </label>
              )}
              {template.hint ? (
                <p className="connections__note">{template.hint}</p>
              ) : null}
              {template.freeNote ? (
                <p className="connections__note connections__note--free">
                  <span className="connections__free-badge">FREE</span>{" "}
                  {template.freeNote}
                </p>
              ) : null}
            </div>
          </section>

          <section
            className="connections__step"
            aria-labelledby="connections-step-auth"
          >
            <div className="connections__step-head">
              <span className="connections__step-num" aria-hidden="true">
                2
              </span>
              <h4
                className="connections__step-title"
                id="connections-step-auth"
              >
                Authentication
              </h4>
            </div>
            <div className="connections__step-body">
              {template.auth.type === "none" ? (
                <p className="connections__note">
                  No key or token needed for this provider.
                </p>
              ) : (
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
                  <div className="field">
                    <label htmlFor="connections-secret">
                      {secretFieldLabel(template)}
                    </label>
                    <div className="connections__secret">
                      <input
                        ref={secretInputRef}
                        id="connections-secret"
                        type={showSecret ? "text" : "password"}
                        value={secretInput}
                        onChange={(e) => {
                          setSecretInput(e.target.value);
                          if (e.target.value) setClearSecret(false);
                        }}
                        placeholder={
                          editingId && secretSaved
                            ? "•••••••• saved on this device — leave blank to keep"
                            : template.id === "github-mcp"
                              ? "github_pat_… or ghp_…"
                              : undefined
                        }
                        autoComplete="off"
                        spellCheck={false}
                      />
                      <button
                        type="button"
                        className="connections__secret-toggle"
                        aria-label={showSecret ? "Hide key" : "Show key"}
                        aria-pressed={showSecret}
                        onClick={() => setShowSecret((v) => !v)}
                      >
                        {showSecret ? "Hide" : "Show"}
                      </button>
                    </div>
                  </div>
                  {template.id === "github-mcp" ? (
                    <p className="connections__note">
                      Paste a GitHub personal access token (classic or
                      fine-grained). It is sent only as a Bearer token to the
                      GitHub MCP endpoint.
                    </p>
                  ) : null}
                  {editingId && secretSaved ? (
                    <div className="connections__saved-key">
                      <span>
                        {clearSecret
                          ? "Saved key will be removed when you save."
                          : "Saved key on this device — leave blank to keep it."}
                      </span>
                      <button
                        type="button"
                        className="btn btn--ghost connections__btn"
                        aria-pressed={clearSecret}
                        onClick={() => setClearSecret((v) => !v)}
                      >
                        {clearSecret ? "Keep saved key" : "Remove saved key"}
                      </button>
                    </div>
                  ) : null}
                  <p className="connections__note">
                    Stored only on this device. Never included in exports or
                    invites.
                  </p>
                </>
              )}
            </div>
          </section>

          <section
            className="connections__step"
            aria-labelledby="connections-step-model"
          >
            <div className="connections__step-head">
              <span className="connections__step-num" aria-hidden="true">
                3
              </span>
              <h4
                className="connections__step-title"
                id="connections-step-model"
              >
                Model
              </h4>
            </div>
            <div className="connections__step-body">
              <label className="field">
                <span>Model (optional)</span>
                <input
                  value={model}
                  onChange={(e) => {
                    modelTouchedRef.current = true;
                    setModel(e.target.value);
                  }}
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
                <div className="connections__row-inline">
                  <button
                    type="button"
                    className="btn btn--ghost connections__btn"
                    onClick={() => void handleFetchModels()}
                    disabled={
                      modelsPending || !resolveFormUrl(template, url)
                    }
                  >
                    {modelsPending ? "Fetching…" : "Fetch models"}
                  </button>
                  {modelsStatus ? (
                    <span
                      className={`connections__inline-status${
                        modelsTone
                          ? ` connections__inline-status--${modelsTone}`
                          : ""
                      }`}
                    >
                      {modelsStatus}
                    </span>
                  ) : (
                    <span className="connections__inline-status">
                      {template.modelHint
                        ? `Suggested: ${template.modelHint}`
                        : "Pick from the list or type a model name."}
                    </span>
                  )}
                </div>
              ) : (
                <p className="connections__note">
                  {template.kind === "mcp" || template.exec === "mcp"
                    ? "MCP servers don't need a model — leave this blank."
                    : template.kind === "agent"
                      ? "Optional for this provider — leave blank unless your setup needs one."
                      : "This provider doesn't publish a model list — type a model name only if you need one."}
                </p>
              )}
            </div>
          </section>

          <details
            className="connections__optional"
            open={detailsOpen}
            onToggle={(e) => setDetailsOpen(e.currentTarget.open)}
          >
            <summary>
              <span className="connections__step-summary-title">
                <span className="connections__step-num" aria-hidden="true">
                  4
                </span>
                Optional details
              </span>
              <span className="connections__optional-hint">
                {name ? name : "Name, crew link, tags, note"}
              </span>
            </summary>
            <div className="connections__optional-body">
              <div className="connections__optional-grid">
                <label className="field">
                  <span>Name (required)</span>
                  <input
                    ref={nameInputRef}
                    value={name}
                    onChange={(e) => {
                      nameTouchedRef.current = true;
                      setName(e.target.value);
                    }}
                    placeholder="e.g. Local API"
                    maxLength={60}
                    aria-describedby={
                      error ? "connections-form-error" : undefined
                    }
                  />
                </label>
                <label className="field">
                  <span>Kind</span>
                  <select
                    className="mic-select"
                    value={kind}
                    onChange={(e) =>
                      setKind(e.target.value as ConnectionKind)
                    }
                  >
                    {CONNECTION_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {KIND_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="audio-filter">
                <input
                  type="checkbox"
                  checked={enabledFlag}
                  onChange={(e) => setEnabledFlag(e.target.checked)}
                />
                <span>
                  Enabled — available to shared agents and image generation
                </span>
              </label>
              <label className="field">
                <span>Short name for @mentions (optional)</span>
                <input
                  value={agentHandle}
                  onChange={(e) => setAgentHandle(e.target.value)}
                  placeholder={`auto: ${defaultAgentHandle(name || template.label)}`}
                  maxLength={24}
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="connections__meta">
                  Used as @handle in chat (e.g. @{defaultAgentHandle(agentHandle || name || template.label)}). Leave blank to derive from the name.
                </span>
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
            </div>
          </details>

          {error ? (
            <p
              className="gate__error connections__error"
              role="alert"
              id="connections-form-error"
            >
              {error}
            </p>
          ) : null}

          <div className="connections__actions-row">
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => void handleFormTest()}
              disabled={formTest?.status === "pending"}
            >
              {formTest?.status === "pending"
                ? "Testing…"
                : "Test connection"}
            </button>
            <button type="submit" className="btn btn--ghost">
              {editingId ? "Save connection" : "Add connection"}
            </button>
            {editingId ? (
              <button
                type="button"
                className="btn btn--ghost"
                onClick={resetForm}
              >
                Cancel
              </button>
            ) : null}
          </div>

          {formTest ? (
            formTest.status === "pending" ? (
              <div
                className="connections__banner connections__banner--pending"
                role="status"
                aria-live="polite"
              >
                <span className="connections__banner-icon" aria-hidden="true">
                  {BANNER_ICONS.pending}
                </span>
                <div className="connections__banner-body">
                  <div className="connections__banner-title">
                    Testing connection…
                  </div>
                </div>
              </div>
            ) : (
              <div
                className={`connections__banner connections__banner--${formTest.tone}`}
                role="status"
                aria-live="polite"
              >
                <span className="connections__banner-icon" aria-hidden="true">
                  {BANNER_ICONS[formTest.tone]}
                </span>
                <div className="connections__banner-body">
                  <div className="connections__banner-title">
                    {formTest.title}
                  </div>
                  {formTest.detail ? (
                    <div className="connections__banner-detail">
                      {formTest.detail}
                    </div>
                  ) : null}
                </div>
              </div>
            )
          ) : null}

          {formTools.length > 0 ? (
            <div className="connections__tools">
              <div className="connections__tools-head">
                <span>Discovered tools</span>
                <span className="connections__tools-count">
                  {formTools.length}{" "}
                  {formTools.length === 1 ? "tool" : "tools"}
                </span>
              </div>
              <ul className="connections__tool-list">
                {formTools.map((tool) => (
                  <li key={tool.name} className="connections__tool">
                    <span className="connections__tool-name">{tool.name}</span>
                    <span
                      className="connections__tool-desc"
                      title={tool.description ?? "No description"}
                    >
                      {tool.description ?? "No description"}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </form>
    </div>
  );
}

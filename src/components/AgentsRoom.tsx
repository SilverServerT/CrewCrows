import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  fetchModelOptions,
  isConnectionEnabled,
  loadConnections,
  probeConnection,
  probeSummary,
  saveConnections,
  updateConnection,
  type ConnectionEntry,
  type ConnectionInput,
  type ConnectionProbe,
} from "../lib/connections";
import { templateById } from "../lib/connectionTemplates";
import { getSecret } from "../lib/connectionSecrets";
import { isConnectionRunnable } from "../lib/agentRunner";
import { isClaudeCode, isOwnerOnlyConnection, testClaudeCode } from "../lib/claudeCode";
import { connectionAvailability } from "../lib/agentAvailability";
import { agentHandleFor, agentKindWord } from "../lib/agentHandles";
import {
  agentDisplayName,
  defaultAgentHandle,
} from "../lib/agentJobs";
import { CrowAvatar } from "./CrowAvatar";
import {
  filterModelOptions,
  isModelFavorite,
  loadCachedModelOptions,
  loadFreeOnly,
  loadModelFavorites,
  modelCacheSignature,
  saveCachedModelOptions,
  saveFreeOnly,
  saveModelFavorites,
  toggleModelFavorite,
  type ModelFavorites,
  type ModelOption,
} from "../lib/modelPrefs";

export type AgentsRoomSharedAgent = {
  agent: string;
  owner: string;
  handle: string;
  model?: string;
  online?: boolean;
  offlineReason?: string;
};

export type AgentsRoomProps = {
  open: boolean;
  onClose: () => void;
  /** Ask a named agent (canonical agent/connection name). */
  onAsk: (agent: string, prompt: string, owner?: string) => void;
  /** True when joined to a channel (jobs can be sent). */
  connected: boolean;
  selfName: string;
  /** Shared agents from peers (and legacy own share) to display. */
  sharedAgents: AgentsRoomSharedAgent[];
  /** Called after this component saves connection changes (AppShell bumps state). */
  onConnectionsChanged?: () => void;
  /** Close this room and open Settings on the Connections section. */
  onOpenConnections?: () => void;
};

type LooseConn = ConnectionEntry & { shared?: boolean };

type DoneTone = "ok" | "warn" | "error";
type BannerTone = DoneTone | "pending";

const BANNER_ICONS: Record<BannerTone, string> = {
  ok: "✓",
  warn: "!",
  error: "✗",
  pending: "…",
};

const SHARE_TOOLTIP =
  "Shared agents answer @handle jobs from the crew on THIS device only. Keep the app open.";
const ASK_SENT_STATUS = "Sent — the answer appears in chat.";

type RowTestState =
  | { status: "pending" }
  | { status: "done"; tone: DoneTone; text: string };

type RowModelsState = {
  pending: boolean;
  options: ModelOption[];
  text?: string;
  tone?: DoneTone;
};

function probeTone(probe: ConnectionProbe): DoneTone {
  if (!probe.reachable) return "error";
  if (probe.status === 401 || probe.status === 403) return "error";
  if (probe.status >= 200 && probe.status < 400) return "ok";
  return "warn";
}

/** Full validation input for a connection, preserving every saved field. */
function connectionToInput(
  conn: ConnectionEntry,
  overrides: Partial<ConnectionInput> & { shared?: boolean } = {},
): ConnectionInput {
  const input = {
    name: conn.name,
    kind: conn.kind,
    url: conn.url,
    note: conn.note,
    crewId: conn.crewId,
    model: conn.model,
    tags: conn.tags,
    templateId: conn.templateId,
    enabled: isConnectionEnabled(conn),
    agentHandle: conn.agentHandle,
    agentName: conn.agentName || undefined,
    publicSpeech: conn.publicSpeech === true ? true : undefined,
    shared: (conn as LooseConn).shared === true ? true : undefined,
    allowRemoteTools: conn.allowRemoteTools,
    askBeforeTools: conn.askBeforeTools,
    imageModel: conn.imageModel,
    ...overrides,
  };
  return input as ConnectionInput;
}

function isAgentKind(conn: ConnectionEntry): boolean {
  return conn.kind === "llm" || conn.kind === "agent";
}

/** Cached model lists to show immediately when the room opens. */
function cachedRowModels(
  connections: ConnectionEntry[],
): Record<string, RowModelsState> {
  const out: Record<string, RowModelsState> = {};
  for (const conn of connections) {
    if (!isAgentKind(conn)) continue;
    const sig = modelCacheSignature(conn, Boolean(getSecret(conn.id)?.secret));
    const cached = loadCachedModelOptions(conn.id, sig);
    if (cached && cached.options.length > 0) {
      out[conn.id] = {
        pending: false,
        options: cached.options,
        tone: "ok",
        text: "Cached model list — Fetch models to refresh.",
      };
    }
  }
  return out;
}

function AgentsRoomPanel({
  onClose,
  onAsk,
  connected,
  selfName,
  sharedAgents,
  onConnectionsChanged,
  onOpenConnections,
}: Omit<AgentsRoomProps, "open">) {
  // The panel mounts when `open` flips true, so this lazy initializer
  // doubles as the reload-on-open. Refresh and the window event reload later.
  const [connections, setConnections] = useState<ConnectionEntry[]>(() =>
    loadConnections(),
  );
  const [modelDrafts, setModelDrafts] = useState<Record<string, string>>({});
  const [modelSaved, setModelSaved] = useState<Record<string, boolean>>({});
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [rowTests, setRowTests] = useState<Record<string, RowTestState>>({});
  const [rowModels, setRowModels] = useState<Record<string, RowModelsState>>(
    () => cachedRowModels(connections),
  );
  const [freeOnly, setFreeOnlyState] = useState<boolean>(() => loadFreeOnly());
  const [modelFavorites, setModelFavorites] = useState<ModelFavorites>(() =>
    loadModelFavorites(),
  );
  const [askAgent, setAskAgent] = useState("");
  const [prompt, setPrompt] = useState("");
  const [askStatus, setAskStatus] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const promptRef = useRef<HTMLInputElement>(null);
  const timersRef = useRef<number[]>([]);

  const schedule = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timersRef.current = timersRef.current.filter((t) => t !== id);
      fn();
    }, ms);
    timersRef.current.push(id);
  }, []);

  useEffect(() => {
    return () => {
      for (const id of timersRef.current) window.clearTimeout(id);
      timersRef.current = [];
    };
  }, []);

  useEffect(() => {
    panelRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== "Tab") return;
      // Basic modal trap: keep Tab inside the dialog (aria-modal).
      const panel = panelRef.current;
      if (!panel) return;
      const focusable = Array.from(
        panel.querySelectorAll<HTMLElement>(
          "a[href]:not([tabindex='-1']), button:not(:disabled):not([tabindex='-1']), input:not(:disabled):not([tabindex='-1']), select:not(:disabled):not([tabindex='-1']), textarea:not(:disabled):not([tabindex='-1']), [tabindex]:not([tabindex='-1'])",
        ),
      );
      if (focusable.length === 0) {
        e.preventDefault();
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const active = document.activeElement;
      if (e.shiftKey) {
        if (active === panel || active === first || !panel.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || !panel.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const reload = useCallback(() => {
    const next = loadConnections();
    setConnections(next);
    setModelDrafts({});
    setRowErrors({});
    setRowModels((prev) => {
      const cached = cachedRowModels(next);
      let changed = false;
      const merged = { ...prev };
      for (const [id, entry] of Object.entries(cached)) {
        if (merged[id]) continue;
        merged[id] = entry;
        changed = true;
      }
      return changed ? merged : prev;
    });
  }, []);

  useEffect(() => {
    const onChanged = () => reload();
    window.addEventListener("crew-connections-changed", onChanged);
    return () => window.removeEventListener("crew-connections-changed", onChanged);
  }, [reload]);

  const persist = useCallback(
    (next: ConnectionEntry[]) => {
      setConnections(next);
      saveConnections(next);
      onConnectionsChanged?.();
    },
    [onConnectionsChanged],
  );

  /**
   * Persist an updateConnection mutation. Defensively keep `shared` on the
   * edited row even if the library round-trip drops the newer field.
   */
  const applyMutation = useCallback(
    (conn: ConnectionEntry, mutated: ConnectionEntry[]) => {
      const prevShared = (conn as LooseConn).shared === true;
      const next = mutated.map((c) => {
        if (c.id !== conn.id) return c;
        const loose = c as LooseConn;
        if (prevShared && loose.shared !== true) {
          return { ...loose, shared: true } as LooseConn;
        }
        return c;
      });
      persist(next);
    },
    [persist],
  );

  function setRowError(id: string, error: string | null) {
    setRowErrors((prev) => {
      if (error === null) {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      }
      return { ...prev, [id]: error };
    });
  }

  function clearDraft(id: string) {
    setModelDrafts((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }

  function setFreeOnly(next: boolean) {
    setFreeOnlyState(next);
    saveFreeOnly(next);
  }

  function toggleFavorite(connId: string, model: string) {
    setModelFavorites((prev) => {
      const next = toggleModelFavorite(prev, connId, model);
      saveModelFavorites(next);
      return next;
    });
  }

  function commitModel(conn: ConnectionEntry, value?: string) {
    const draft = (value ?? modelDrafts[conn.id] ?? conn.model ?? "").trim();
    const current = (conn.model ?? "").trim();
    if (draft === current) {
      clearDraft(conn.id);
      return;
    }
    const result = updateConnection(
      connections,
      conn.id,
      connectionToInput(conn, { model: draft || undefined }),
    );
    if (!result.ok) {
      setRowError(conn.id, result.error);
      return;
    }
    setRowError(conn.id, null);
    clearDraft(conn.id);
    applyMutation(conn, result.connections);
    setModelSaved((prev) => ({ ...prev, [conn.id]: true }));
    schedule(() => {
      setModelSaved((prev) => {
        if (!prev[conn.id]) return prev;
        const next = { ...prev };
        delete next[conn.id];
        return next;
      });
    }, 1500);
  }

  function toggleEnabled(conn: ConnectionEntry) {
    const nextEnabled = !isConnectionEnabled(conn);
    const result = updateConnection(
      connections,
      conn.id,
      connectionToInput(conn, { enabled: nextEnabled }),
    );
    if (!result.ok) {
      setRowError(conn.id, result.error);
      return;
    }
    setRowError(conn.id, null);
    applyMutation(conn, result.connections);
  }

  function toggleShared(conn: ConnectionEntry) {
    const template = templateById(conn.templateId ?? undefined);
    if (
      isOwnerOnlyConnection(conn) ||
      !isConnectionEnabled(conn) ||
      !isConnectionRunnable(conn, template ?? undefined)
    ) {
      return;
    }
    const nextShared = (conn as LooseConn).shared !== true;
    const next = connections.map((c) =>
      c.id === conn.id ? ({ ...c, shared: nextShared } as LooseConn) : c,
    );
    setRowError(conn.id, null);
    persist(next);
  }

  async function handleTest(conn: ConnectionEntry) {
    setRowTests((prev) => ({ ...prev, [conn.id]: { status: "pending" } }));
    if (isClaudeCode(conn)) {
      const checked = await testClaudeCode(conn.id);
      setRowTests((prev) => ({
        ...prev,
        [conn.id]: { status: "done", ...checked },
      }));
      return;
    }
    const template = templateById(conn.templateId ?? undefined);
    const saved = getSecret(conn.id);
    const result = await probeConnection(conn, {
      template: template ?? undefined,
      secret: saved?.secret,
      username: saved?.username,
    });
    setRowTests((prev) => ({
      ...prev,
      [conn.id]: {
        status: "done",
        tone: probeTone(result),
        text: probeSummary(result),
      },
    }));
  }

  async function handleFetchModels(conn: ConnectionEntry) {
    const template = templateById(conn.templateId ?? undefined);
    const saved = getSecret(conn.id);
    setRowModels((prev) => ({
      ...prev,
      [conn.id]: { pending: true, options: prev[conn.id]?.options ?? [] },
    }));
    const result = await fetchModelOptions(conn, {
      template: template ?? undefined,
      secret: saved?.secret,
      username: saved?.username,
    });
    if (result.ok) {
      const count = result.models.length;
      const freeCount = result.models.filter((m) => m.free === "free").length;
      const sig = modelCacheSignature(conn, Boolean(saved?.secret));
      saveCachedModelOptions(conn.id, sig, result.models);
      setRowModels((prev) => ({
        ...prev,
        [conn.id]: {
          pending: false,
          options: result.models,
          tone: count > 0 ? "ok" : "warn",
          text:
            count > 0
              ? `Fetched ${count} ${count === 1 ? "model" : "models"}${freeCount > 0 ? ` (${freeCount} free)` : ""} — pick one or keep typing.`
              : "The server returned no models — type the model name.",
        },
      }));
    } else {
      setRowModels((prev) => ({
        ...prev,
        [conn.id]: {
          pending: false,
          options: [],
          tone: "error",
          text: result.error,
        },
      }));
    }
  }

  const ownAgents = connections.filter(isAgentKind);
  const ownNames = new Set(
    ownAgents.map((c) => agentDisplayName(c).toLowerCase()),
  );
  const crewAgents = sharedAgents.filter(
    (s) => s.owner !== selfName && !ownNames.has(s.agent.toLowerCase()),
  );

  const askOptions: Array<{
    value: string;
    label: string;
    agent: string;
    owner?: string;
  }> = [];
  const seenAsk = new Set<string>();
  const addAskOption = (agent: string, owner?: string) => {
    const key = `${(owner ?? "").toLowerCase()}\u0000${agent.toLowerCase()}`;
    if (seenAsk.has(key)) return;
    seenAsk.add(key);
    askOptions.push({
      value: key,
      label: `${agent}${owner ? ` · via ${owner}` : ""}`,
      agent,
      ...(owner ? { owner } : {}),
    });
  };
  for (const c of ownAgents) {
    const availability = connectionAvailability(
      c,
      Boolean(getSecret(c.id)?.secret),
    );
    if (!availability.online) continue;
    addAskOption(agentDisplayName(c));
  }
  for (const s of sharedAgents) {
    if (s.online === false) continue;
    const handle = s.handle || defaultAgentHandle(s.agent);
    const key = `${(s.owner ?? "").toLowerCase()}\u0000${s.agent.toLowerCase()}`;
    if (seenAsk.has(key)) continue;
    seenAsk.add(key);
    askOptions.push({
      value: key,
      label: `${s.agent} (@${handle})${s.owner ? ` · via ${s.owner}` : ""}`,
      agent: s.agent,
      ...(s.owner ? { owner: s.owner } : {}),
    });
  }
  const selectedAskOption =
    askOptions.find((o) => o.value === askAgent) ?? askOptions[0];
  const selectedAskAgent = selectedAskOption?.value ?? "";

  function selectAgent(name: string, owner?: string) {
    const key = `${(owner ?? "").toLowerCase()}\u0000${name.toLowerCase()}`;
    setAskAgent(key);
    promptRef.current?.focus();
    promptRef.current?.scrollIntoView({ block: "nearest" });
  }

  function submitAsk(e: FormEvent) {
    e.preventDefault();
    const trimmed = prompt.trim();
    if (!connected || !trimmed || !selectedAskOption) return;
    onAsk(selectedAskOption.agent, trimmed, selectedAskOption.owner);
    setPrompt("");
    setAskStatus(ASK_SENT_STATUS);
    schedule(() => {
      setAskStatus((current) =>
        current === ASK_SENT_STATUS ? null : current,
      );
    }, 2400);
  }

  return (
    <div ref={panelRef} tabIndex={-1} className="agents-room__panel">
      <header className="agents-room__head">
        <div className="agents-room__heading">
          <h2 className="agents-room__title">Agents &amp; models</h2>
          <p className="agents-room__subtitle">
            Switch models, toggle agents, share with the crew, or ask a crew
            agent — changes save on this device.
          </p>
        </div>
        <div className="agents-room__head-actions">
          <button
            type="button"
            className="btn btn--ghost connections__btn agents-room__head-btn"
            aria-label="Refresh agents"
            onClick={() => reload()}
          >
            Refresh
          </button>
          <button
            type="button"
            className="btn btn--ghost connections__btn agents-room__close"
            aria-label="Close agents room"
            onClick={onClose}
          >
            ×
          </button>
        </div>
      </header>

      <div className="agents-room__body">
        <section className="agents-room__section" aria-label="Your agents">
          <div className="agents-room__section-head">
            <h3 className="agents-room__section-title">Your agents</h3>
            <span className="agents-room__count">{ownAgents.length}</span>
            <label
              className="agents-room__freeonly"
              title="Hide models known to be paid-only (e.g. OpenRouter non-:free models, Cloudflare paid-only list). Local providers are all free; providers without public pricing keep all models."
            >
              <input
                type="checkbox"
                checked={freeOnly}
                onChange={(e) => setFreeOnly(e.target.checked)}
                aria-label="Free models only"
              />
              <span>Free only</span>
            </label>
          </div>
          <p className="agents-room__note">
            One model per agent — add another connection with the same
            key/provider for a second model.
          </p>
          {ownAgents.length === 0 ? (
            <div className="agents-room__empty">
              <p className="agents-room__empty-text">
                No LLM or agent connections yet — add one under Connections.
              </p>
              {onOpenConnections ? (
                <button
                  type="button"
                  className="btn btn--primary connections__btn agents-room__empty-btn"
                  onClick={onOpenConnections}
                >
                  Open Connections
                </button>
              ) : null}
            </div>
          ) : (
            <ul className="agents-room__list">
              {ownAgents.map((conn) => {
                const template = templateById(conn.templateId ?? undefined);
                const templateLabel =
                  template?.label ??
                  (conn.kind === "agent" ? "Agent host" : "LLM");
                const enabled = isConnectionEnabled(conn);
                const ownerOnly = isOwnerOnlyConnection(conn);
                const shared =
                  !ownerOnly && (conn as LooseConn).shared === true;
                const runnable = isConnectionRunnable(
                  conn,
                  template ?? undefined,
                );
                const availability = connectionAvailability(
                  conn,
                  Boolean(getSecret(conn.id)?.secret),
                );
                const offline = !availability.online;
                const offlineReason = availability.reason ?? "Offline";
                const test = rowTests[conn.id];
                const modelsState = rowModels[conn.id];
                const draft = modelDrafts[conn.id] ?? conn.model ?? "";
                const rowError = rowErrors[conn.id];
                const modelsListId = `agents-room-models-${conn.id}`;
                const allOptions = modelsState?.options ?? [];
                const visibleOptions = filterModelOptions(allOptions, freeOnly);
                const favIds = modelFavorites[conn.id] ?? [];
                const draftTrim = draft.trim();
                const favIsOn = (id: string) =>
                  isModelFavorite(modelFavorites, conn.id, id);
                const displayName = agentDisplayName(conn);
                const hasCustomAgentName = displayName !== conn.name;
                return (
                  <li
                    key={conn.id}
                    className={`agents-room__row${
                      runnable ? "" : " agents-room__row--muted"
                    }`}
                  >
                    <div className="agents-room__row-head">
                      <div className="agents-room__identity">
                        <CrowAvatar
                          name={`agent-${displayName}`}
                          size={34}
                          offline={offline}
                          title={offlineReason}
                        />
                        <div className="agents-room__namecol">
                          <div className="agents-room__name-line">
                            <span className="agents-room__name">
                              {displayName}
                            </span>
                            <span className="member__agent member__agent--ai">
                              AI
                            </span>
                            {shared && enabled && runnable ? (
                              <span
                                className="member__agent member__agent--shared"
                                title="Shared with crew — others can @mention or ask this agent; it runs on this device with your key"
                              >
                                Shared
                              </span>
                            ) : null}
                            <span className="connections__provider-badge">
                              {templateLabel}
                            </span>
                            {offline ? (
                              <span
                                className="agents-room__offline"
                                title={offlineReason}
                              >
                                {offlineReason}
                              </span>
                            ) : null}
                          </div>
                          <span className="agents-room__handle">
                            @{agentHandleFor(conn, connections)}
                            {hasCustomAgentName ? ` · via ${conn.name}` : ""}
                          </span>
                          <span className="agents-room__handle">
                            {agentKindWord(conn)}
                          </span>
                        </div>
                      </div>
                      <div className="agents-room__row-actions">
                        <span className="agents-room__toggle">
                          <span>Enabled</span>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={enabled}
                            aria-label={`Toggle enabled ${displayName}`}
                            title={
                              enabled
                                ? "On — available to agents and sharing"
                                : "Off — paused (not used by agents or sharing)"
                            }
                            className={`connections__switch${
                              enabled ? " connections__switch--on" : ""
                            }`}
                            onClick={() => toggleEnabled(conn)}
                          >
                            <span
                              className="connections__switch-knob"
                              aria-hidden="true"
                            />
                          </button>
                        </span>
                        {ownerOnly ? (
                          <span
                            className="agents-room__toggle"
                            title="It uses its own login and tools on your side, so it is never shared. Answers still appear in the room's chat."
                          >
                            Only you can ask
                          </span>
                        ) : (
                          <span
                            className="agents-room__toggle"
                            title={SHARE_TOOLTIP}
                          >
                            <span>Share with crew</span>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={shared}
                              aria-label={`Toggle share ${displayName}`}
                              title={SHARE_TOOLTIP}
                              disabled={!enabled || !runnable}
                              className={`connections__switch${
                                shared ? " connections__switch--on" : ""
                              }`}
                              onClick={() => toggleShared(conn)}
                            >
                              <span
                                className="connections__switch-knob"
                                aria-hidden="true"
                              />
                            </button>
                          </span>
                        )}
                        <button
                          type="button"
                          className="btn btn--primary connections__btn agents-room__test-btn"
                          aria-label={`Test ${displayName}`}
                          disabled={test?.status === "pending"}
                          onClick={() => void handleTest(conn)}
                        >
                          {test?.status === "pending" ? "Testing…" : "Test"}
                        </button>
                      </div>
                    </div>

                    <div className="agents-room__model-row">
                      <input
                        className="agents-room__model-input"
                        value={draft}
                        onChange={(e) => {
                          const value = e.target.value;
                          setModelDrafts((prev) => ({
                            ...prev,
                            [conn.id]: value,
                          }));
                          // Picking a datalist entry commits right away;
                          // free typing still commits on blur/Enter.
                          if (
                            allOptions.some((o) => o.id === value.trim())
                          ) {
                            commitModel(conn, value);
                          }
                        }}
                        onBlur={() => commitModel(conn)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            e.currentTarget.blur();
                          }
                        }}
                        placeholder={template?.modelHint ?? "Model id"}
                        list={modelsListId}
                        aria-label={`Model for ${displayName}`}
                        autoComplete="off"
                        spellCheck={false}
                      />
                      <button
                        type="button"
                        className={`agents-room__fav-btn${
                          draftTrim && favIsOn(draftTrim)
                            ? " agents-room__fav-btn--on"
                            : ""
                        }`}
                        aria-label={`Favorite model ${
                          draftTrim || "(empty)"
                        } for ${displayName}`}
                        aria-pressed={Boolean(draftTrim && favIsOn(draftTrim))}
                        title={
                          draftTrim && favIsOn(draftTrim)
                            ? "Remove this model from favorites"
                            : "Save this model to favorites for quick pick"
                        }
                        disabled={!draftTrim}
                        onClick={() => toggleFavorite(conn.id, draftTrim)}
                      >
                        ★
                      </button>
                      <datalist id={modelsListId}>
                        {visibleOptions.slice(0, 200).map((m) => (
                          <option key={m.id} value={m.id} />
                        ))}
                      </datalist>
                      {isClaudeCode(conn) ? null : (
                        <button
                          type="button"
                          className="btn btn--ghost connections__btn agents-room__model-btn"
                          aria-label={`Fetch models for ${displayName}`}
                          disabled={modelsState?.pending === true}
                          onClick={() => void handleFetchModels(conn)}
                        >
                          {modelsState?.pending ? "Fetching…" : "Fetch models"}
                        </button>
                      )}
                      {modelSaved[conn.id] ? (
                        <span className="agents-room__saved" role="status">
                          Saved
                        </span>
                      ) : null}
                      {modelsState?.text ? (
                        <span
                          className={`connections__inline-status${
                            modelsState.tone
                              ? ` connections__inline-status--${modelsState.tone}`
                              : ""
                          }`}
                        >
                          {modelsState.text}
                        </span>
                      ) : null}
                    </div>

                    {favIds.length > 0 ? (
                      <div
                        className="agents-room__fav-row"
                        aria-label={`Favorite models for ${displayName}`}
                      >
                        <span className="agents-room__fav-label">★ Quick</span>
                        {favIds.map((m) => (
                          <button
                            key={m}
                            type="button"
                            className={`agents-room__fav-chip${
                              draftTrim === m
                                ? " agents-room__fav-chip--active"
                                : ""
                            }`}
                            aria-label={`Use favorite model ${m} for ${displayName}`}
                            onClick={() => {
                              setModelDrafts((prev) => ({
                                ...prev,
                                [conn.id]: m,
                              }));
                              commitModel(conn, m);
                            }}
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    ) : null}

                    {allOptions.length > 0 ? (
                      <div
                        className="agents-room__model-list"
                        aria-label={`Available models for ${displayName}`}
                      >
                        {visibleOptions.length === 0 ? (
                          <p className="agents-room__muted-note">
                            No free models in this list — untick Free only to
                            see all.
                          </p>
                        ) : (
                          visibleOptions.slice(0, 200).map((m) => (
                            <div key={m.id} className="agents-room__model-option">
                              <button
                                type="button"
                                className={`agents-room__model-pick${
                                  draftTrim === m.id
                                    ? " agents-room__model-pick--active"
                                    : ""
                                }`}
                                aria-label={`Use model ${m.id} for ${displayName}`}
                                onClick={() => {
                                  setModelDrafts((prev) => ({
                                    ...prev,
                                    [conn.id]: m.id,
                                  }));
                                  commitModel(conn, m.id);
                                }}
                              >
                                <span className="agents-room__model-name">
                                  {m.id}
                                </span>
                                <span
                                  className={`agents-room__model-tag agents-room__model-tag--${m.free}`}
                                >
                                  {m.free === "free"
                                    ? "FREE"
                                    : m.free === "paid"
                                      ? "PAID"
                                      : "—"}
                                </span>
                              </button>
                              <button
                                type="button"
                                className={`agents-room__fav-btn${
                                  favIsOn(m.id) ? " agents-room__fav-btn--on" : ""
                                }`}
                                aria-label={`Favorite model ${m.id} for ${displayName}`}
                                aria-pressed={favIsOn(m.id)}
                                title={
                                  favIsOn(m.id)
                                    ? "Remove from favorites"
                                    : "Add to favorites"
                                }
                                onClick={() => toggleFavorite(conn.id, m.id)}
                              >
                                ★
                              </button>
                            </div>
                          ))
                        )}
                        {freeOnly && visibleOptions.length !== allOptions.length ? (
                          <span className="agents-room__list-count">
                            Showing {visibleOptions.length} of {allOptions.length}{" "}
                            (free only)
                          </span>
                        ) : null}
                      </div>
                    ) : null}

                    {ownerOnly && !isClaudeCode(conn) ? (
                      <p className="agents-room__muted-note">
                        Not shared with the crew: it can change files and run
                        commands on your side.
                      </p>
                    ) : null}
                    {rowError ? (
                      <p className="agents-room__row-error" role="alert">
                        {rowError}
                      </p>
                    ) : null}
                    {!runnable ? (
                      <p className="agents-room__muted-note">
                        Not runnable yet (probe only)
                      </p>
                    ) : null}
                    {test ? (
                      test.status === "pending" ? (
                        <div
                          className="connections__banner connections__banner--pending"
                          role="status"
                          aria-live="polite"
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
                          className={`connections__banner connections__banner--${test.tone}`}
                          role="status"
                          aria-live="polite"
                        >
                          <span
                            className="connections__banner-icon"
                            aria-hidden="true"
                          >
                            {BANNER_ICONS[test.tone]}
                          </span>
                          <div className="connections__banner-body">
                            <div className="connections__banner-title">
                              {test.text}
                            </div>
                          </div>
                        </div>
                      )
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="agents-room__section" aria-label="Crew agents">
          <div className="agents-room__section-head">
            <h3 className="agents-room__section-title">Crew agents</h3>
            <span className="agents-room__count">{crewAgents.length}</span>
          </div>
          {crewAgents.length === 0 ? (
            <p className="agents-room__empty">
              No agents shared by the crew yet — share one of yours to let the
              crew ask it.
            </p>
          ) : (
            <ul className="agents-room__list agents-room__list--crew">
              {crewAgents.map((s, idx) => {
                const handle = s.handle || defaultAgentHandle(s.agent);
                const offline = s.online === false;
                const offlineReason =
                  s.offlineReason ?? "Offline — owner not available";
                return (
                  <li
                    key={`${s.owner}\u0000${s.agent}\u0000${idx}`}
                    className={`agents-room__crew-row${offline ? " agents-room__crew-row--offline" : ""}`}
                    title={
                      offline
                        ? `${s.agent} — ${offlineReason}`
                        : `Ask ${s.agent}`
                    }
                    onClick={() => {
                      if (!offline) selectAgent(s.agent);
                    }}
                  >
                    <div className="agents-room__crew-info">
                      <CrowAvatar
                        name={`agent-${s.agent}`}
                        size={30}
                        offline={offline}
                        title={offlineReason}
                      />
                      <div className="agents-room__namecol">
                        <div className="agents-room__name-line">
                          <span className="agents-room__name">{s.agent}</span>
                          <span
                            className="member__agent member__agent--shared"
                            title={`Shared by ${s.owner} — runs on their device with their key`}
                          >
                            Shared
                          </span>
                          {s.model ? (
                            <span
                              className="connections__chip agents-room__model-chip"
                              title={s.model}
                            >
                              {s.model}
                            </span>
                          ) : null}
                          {offline ? (
                            <span
                              className="agents-room__offline"
                              title={offlineReason}
                            >
                              {offlineReason}
                            </span>
                          ) : null}
                        </div>
                        <span className="agents-room__handle">
                          @{handle} · via {s.owner}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn--ghost connections__btn agents-room__ask-btn"
                      title={
                        offline ? offlineReason : `Ask ${s.agent}`
                      }
                      disabled={offline}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!offline) selectAgent(s.agent, s.owner);
                      }}
                    >
                      Ask
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <footer className="agents-room__ask">
        <h3 className="agents-room__section-title">Ask an agent</h3>
        <form className="agents-room__ask-form" onSubmit={submitAsk}>
          <select
            className="mic-select agents-room__ask-select"
            value={selectedAskAgent}
            onChange={(e) => setAskAgent(e.target.value)}
            aria-label="Agent to ask"
            disabled={!connected || askOptions.length === 0}
          >
            {askOptions.length === 0 ? (
              <option value="">No agents available</option>
            ) : (
              askOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))
            )}
          </select>
          <input
            ref={promptRef}
            className="agents-room__ask-input"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={
              connected
                ? "Ask this agent something…"
                : "Join a channel to ask agents"
            }
            aria-label="Agent prompt"
            disabled={!connected}
            autoComplete="off"
          />
          <button
            type="submit"
            className="btn btn--primary connections__btn agents-room__ask-submit"
            disabled={!connected || !prompt.trim() || !selectedAskAgent}
          >
            Ask
          </button>
        </form>
        {!connected || askStatus || askOptions.length === 0 ? (
          <div className="agents-room__ask-meta" aria-live="polite">
            {!connected ? (
              <span className="agents-room__ask-hint">
                Join a channel to ask agents.
              </span>
            ) : null}
            {connected && askOptions.length === 0 ? (
              <span className="agents-room__ask-hint">
                No agents available yet — add or share one above.
              </span>
            ) : null}
            {askStatus ? (
              <span className="agents-room__ask-status" role="status">
                {askStatus}
              </span>
            ) : null}
          </div>
        ) : null}
      </footer>
    </div>
  );
}

export function AgentsRoom({ open, ...rest }: AgentsRoomProps) {
  if (!open) return null;
  return (
    <div
      className="agents-room"
      role="dialog"
      aria-modal="true"
      aria-label="Agents and models"
    >
      <div
        className="agents-room__scrim"
        aria-hidden="true"
        onClick={rest.onClose}
      />
      <AgentsRoomPanel {...rest} />
    </div>
  );
}

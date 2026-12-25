import { clearPictureConsent } from "../../lib/pictureCost";
import {
  forgetFreeVoice,
  isFreeVoice,
  testFreeVoice,
} from "../../lib/freeVoice";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  addConnection,
  fetchModels,
  fetchVoiceOptions,
  isConnectionEnabled,
  isStdioUrl,
  loadConnections,
  newConnectionId,
  probeConnection,
  probeSummary,
  removeConnection,
  saveConnections,
  updateConnection,
  type ConnectionEntry,
  type ConnectionInput,
  type ConnectionKind,
} from "../../lib/connections";
import {
  forgetClaudeCodeFolder,
  isClaudeCode,
  testClaudeCode,
} from "../../lib/claudeCode";
import {
  CUSTOM_TEMPLATE_ID,
  templateById,
  type ConnectionTemplate,
} from "../../lib/connectionTemplates";
import {
  deleteSecret,
  getSecret,
  setSecret,
  type ConnectionSecret,
} from "../../lib/connectionSecrets";
import { listMcpTools, type McpTool } from "../../lib/mcp";
import {
  copyText,
  isSameServer,
  mcpFailureTitle,
  probeTone,
  resolveFormUrl,
  type FormTestState,
  type RowTestState,
} from "./connectionUtils";

export function useConnectionForm() {
  const [connections, setConnections] = useState<ConnectionEntry[]>(() =>
    loadConnections(),
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  // The id a new connection will get, so its folder can be picked first.
  const [draftId, setDraftId] = useState(() =>
    newConnectionId(connections.map((c) => c.id)),
  );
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
  const [publicSpeech, setPublicSpeech] = useState(false);
  const [allowRemoteTools, setAllowRemoteTools] = useState(false);
  // New tool servers ask; older ones keep what they had.
  const [askBeforeTools, setAskBeforeTools] = useState(true);
  const [agentHandle, setAgentHandle] = useState("");
  const [agentName, setAgentName] = useState("");
  const [imageModel, setImageModel] = useState("");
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
  const [fetchedVoices, setFetchedVoices] = useState<
    Array<{ id: string; name: string }>
  >([]);
  const [modelsStatus, setModelsStatus] = useState<string | null>(null);
  const [modelsTone, setModelsTone] = useState<"ok" | "warn" | "error" | null>(null);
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
  /** An MCP server: tools for agents, nothing that answers in chat. */
  const isToolServer =
    kind === "mcp" || template.kind === "mcp" || template.exec === "mcp";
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
    try {
      window.dispatchEvent(new Event("crew-connections-changed"));
    } catch {
      // Notification is best-effort (non-browser test environments).
    }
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
    // A folder picked for a connection that was never added.
    if (!loadConnections().some((c) => c.id === draftId)) {
      forgetClaudeCodeFolder(draftId);
    }
    setDraftId(newConnectionId(loadConnections().map((c) => c.id)));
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
    setPublicSpeech(false);
    setAllowRemoteTools(false);
    setAskBeforeTools(true);
    setAgentHandle("");
    setAgentName("");
    setImageModel("");
    setError(null);
    setTemplateId(CUSTOM_TEMPLATE_ID);
    setSecretInput("");
    setShowSecret(false);
    setBasicUsername("");
    setSecretSaved(false);
    setClearSecret(false);
    setFetchedModels([]);
    setFetchedVoices([]);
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
    setFetchedVoices([]);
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
    // Editing an existing connection must never rewrite its name (or
    // explicit model) just because the provider template changed — the
    // connection label is the user's identity for that endpoint.
    if (!editingId && (!name || !nameTouchedRef.current)) {
      setName(resolved.label);
      prefillNameRef.current = resolved.label;
    }
    if (!editingId && (!model || !modelTouchedRef.current)) {
      setModel(resolved.defaultModel ?? "");
    }
    // Bring the provider's fields (URL, auth, model) into view instead of
    // leaving the user on the chooser grid after picking a provider.
    window.requestAnimationFrame(() => {
      urlInputRef.current?.scrollIntoView({ block: "center" });
    });
  }

  // A saved key belongs to the server it was saved for. With another address
  // in the form it is neither sent nor kept.
  const savedUrl = connections.find((c) => c.id === editingId)?.url;
  const isKeyForOtherServer =
    secretSaved &&
    savedUrl !== undefined &&
    !isSameServer(savedUrl, resolveFormUrl(template, url));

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
    if (editingId && !clearSecret && !isKeyForOtherServer) {
      return getSecret(editingId);
    }
    return undefined;
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const existingConn = editingId
      ? connections.find((c) => c.id === editingId)
      : undefined;
    const input: ConnectionInput = {
      name,
      kind,
      enabled: enabledFlag,
      publicSpeech,
      allowRemoteTools: isToolServer ? allowRemoteTools : false,
      askBeforeTools: isToolServer && askBeforeTools,
      ...(existingConn?.shared === true ? { shared: true } : {}),
      // Nobody can talk to a tool server, so it has no @ name.
      agentHandle: isToolServer ? undefined : agentHandle.trim() || undefined,
      agentName: isToolServer ? undefined : agentName.trim() || undefined,
      imageModel: imageModel.trim() || undefined,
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
      : addConnection(connections, input, draftId);
    if (!result.ok) {
      setError(result.error);
      if (/name/i.test(result.error)) setDetailsOpen(true);
      return;
    }
    // Before the new address is in use, so the old key never goes there.
    if (isKeyForOtherServer) deleteSecret(result.connection.id);
    persist(result.connections);
    // Secret persistence (separate key) happens only on explicit Save:
    // blank keeps the saved secret of the same server; "Remove saved key" purges it; a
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
    modelTouchedRef.current = true;
    setCrewId(conn.crewId ?? "");
    setTagsText((conn.tags ?? []).join(", "));
    setEnabledFlag(isConnectionEnabled(conn));
    setPublicSpeech(conn.publicSpeech === true);
    setAllowRemoteTools(conn.allowRemoteTools === true);
    setAskBeforeTools(conn.askBeforeTools === true);
    setAgentHandle(conn.agentHandle ?? "");
    setAgentName(conn.agentName ?? "");
    setImageModel(conn.imageModel ?? "");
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
    setFetchedVoices([]);
    setModelsStatus(null);
    setModelsTone(null);
    setFormTest(null);
    setFormTools([]);
    prefillNameRef.current = "";
    // Existing connections keep their custom name/model across template switches.
    nameTouchedRef.current = true;
    modelTouchedRef.current = true;
    setDetailsOpen(true);
    focusOnEditRef.current = true;
  }

  async function handleTest(conn: ConnectionEntry) {
    setRowTests((prev) => ({ ...prev, [conn.id]: { status: "pending" } }));
    if (isClaudeCode(conn)) {
      const result = await testClaudeCode(conn.id);
      setRowTests((prev) => ({
        ...prev,
        [conn.id]: { status: "done", ...result },
      }));
      return;
    }
    if (isFreeVoice(conn)) {
      const result = await testFreeVoice(conn.model);
      setRowTests((prev) => ({
        ...prev,
        [conn.id]: { status: "done", ...result },
      }));
      return;
    }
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

  async function fetchTemplateChoices(
    entry: { url: string; templateId?: string },
    deps: { template: ConnectionTemplate; secret?: string; username?: string },
  ): Promise<
    | { ok: true; count: number; noun: string }
    | { ok: false; error: string }
  > {
    if (deps.template.kind === "tts") {
      const result = await fetchVoiceOptions(entry, deps);
      if (!result.ok) return result;
      setFetchedVoices(result.voices);
      setFetchedModels(result.voices.map((v) => v.id));
      return {
        ok: true,
        count: result.voices.length,
        noun: result.voices.length === 1 ? "voice" : "voices",
      };
    }
    const result = await fetchModels(entry, deps);
    if (!result.ok) return result;
    setFetchedVoices([]);
    setFetchedModels(result.models);
    return {
      ok: true,
      count: result.models.length,
      noun: result.models.length === 1 ? "model" : "models",
    };
  }

  async function handleFormTest() {
    if (template.id === "claude-code") {
      setFormTest({ status: "pending" });
      const result = await testClaudeCode(editingId ?? draftId);
      setFormTest({ status: "done", tone: result.tone, title: result.text });
      return;
    }
    if (isFreeVoice({ templateId: template.id })) {
      setFormTest({ status: "pending" });
      const result = await testFreeVoice(model);
      setFormTest({ status: "done", tone: result.tone, title: result.text });
      return;
    }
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
      const modelsResult = await fetchTemplateChoices(entry, deps);
      if (modelsResult.ok) {
        const { count, noun } = modelsResult;
        setModelsStatus(
          count > 0
            ? `Fetched ${count} ${noun} — pick one or keep typing.`
            : `The server returned no ${noun} — type one instead.`,
        );
        setModelsTone(count > 0 ? "ok" : "warn");
        setFormTest({
          status: "done",
          tone: "ok",
          title: `Connected · ${count} ${noun}`,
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
    const result = await fetchTemplateChoices(
      {
        url: resolveFormUrl(template, url),
        templateId:
          template.id === CUSTOM_TEMPLATE_ID ? undefined : template.id,
      },
      { template, secret: secret?.secret, username: secret?.username },
    );
    setModelsPending(false);
    if (result.ok) {
      setModelsStatus(
        result.count > 0
          ? `Fetched ${result.count} ${result.noun} — pick one or keep typing.`
          : `The server returned no ${result.noun} — type one instead.`,
      );
      setModelsTone(result.count > 0 ? "ok" : "warn");
    } else {
      setFetchedModels([]);
      setFetchedVoices([]);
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

  function deleteConnection(conn: ConnectionEntry) {
    clearPictureConsent(conn.id);
    deleteSecret(conn.id);
    if (isClaudeCode(conn)) forgetClaudeCodeFolder(conn.id);
    const remaining = removeConnection(connections, conn.id);
    if (isFreeVoice(conn) && !remaining.some(isFreeVoice)) forgetFreeVoice();
    persist(remaining);
    if (editingId === conn.id) resetForm();
    setConfirmDeleteId(null);
    setOpenActionsId(null);
  }

  function toggleActions(conn: ConnectionEntry) {
    setConfirmDeleteId(null);
    setOpenActionsId((current) => (current === conn.id ? null : conn.id));
  }

  return {
    connections,
    editingId,
    formConnectionId: editingId ?? draftId,
    confirmDeleteId,
    openActionsId,
    error,
    copied,
    rowTests,
    name,
    kind,
    url,
    note,
    model,
    crewId,
    tagsText,
    enabledFlag,
    publicSpeech,
    allowRemoteTools,
    askBeforeTools,
    setAskBeforeTools,
    isToolServer,
    agentHandle,
    agentName,
    imageModel,
    setImageModel,
    nameInputRef,
    secretInputRef,
    urlInputRef,
    formRef,
    template,
    templateId,
    isStdioField,
    secretInput,
    showSecret,
    basicUsername,
    secretSaved,
    clearSecret,
    isKeyForOtherServer,
    fetchedModels,
    fetchedVoices,
    modelsStatus,
    modelsTone,
    modelsPending,
    formTest,
    formTools,
    detailsOpen,
    prefillNameRef,
    nameTouchedRef,
    modelTouchedRef,
    setName,
    setKind,
    setUrl,
    setNote,
    setModel,
    setCrewId,
    setTagsText,
    setEnabledFlag,
    setPublicSpeech,
    setAllowRemoteTools,
    setAgentHandle,
    setAgentName,
    setSecretInput,
    setShowSecret,
    setBasicUsername,
    setClearSecret,
    setDetailsOpen,
    setConfirmDeleteId,
    toggleConnectionEnabled,
    resetForm,
    applyTemplate,
    onSubmit,
    startEdit,
    handleTest,
    handleFormTest,
    handleFetchModels,
    handleCopy,
    deleteConnection,
    toggleActions,
  };
}

export type ConnectionFormController = ReturnType<typeof useConnectionForm>;

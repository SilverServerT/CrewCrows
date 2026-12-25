import { CONNECTION_KINDS, type ConnectionKind } from "../../lib/connections";
import { previewAgentHandle } from "../../lib/agentHandles";
import { normalizeAgentHandle } from "../../lib/agentJobs";
import type { Crew } from "../../lib/crews";
import type { ConnectionFormController } from "./useConnectionForm";
import { KIND_LABELS } from "./connectionUtils";

type Props = {
  controller: ConnectionFormController;
  crews: Crew[];
};

export function ConnectionDetailsStep({ controller, crews }: Props) {
  const {
    detailsOpen,
    setDetailsOpen,
    name,
    nameInputRef,
    setName,
    nameTouchedRef,
    error,
    kind,
    setKind,
    enabledFlag,
    setEnabledFlag,
    publicSpeech,
    setPublicSpeech,
    allowRemoteTools,
    setAllowRemoteTools,
    askBeforeTools,
    setAskBeforeTools,
    agentHandle,
    setAgentHandle,
    agentName,
    setAgentName,
    editingId,
    connections,
    url,
    model,
    isToolServer,
    template,
    crewId,
    setCrewId,
    tagsText,
    setTagsText,
    note,
    setNote,
  } = controller;

  const editingConn = editingId
    ? connections.find((c) => c.id === editingId)
    : undefined;
  const bindingName = name || editingConn?.name || "…";
  const bindingDetail = [
    url || editingConn?.url,
    model || editingConn?.model,
  ].filter(Boolean);

  const autoHandle = previewAgentHandle(
    connections,
    {
      name: name.trim() || template.label,
      agentName,
      kind,
      templateId: template.id,
    },
    editingId,
  );

  return (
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
          {agentName.trim() && !isToolServer
            ? `${agentName.trim()} · ${bindingName}`
            : name
              ? name
              : isToolServer
                ? "Name, ask me first, crew link, tags, note"
                : "Name, agent name, crew link, tags, note"}
        </span>
      </summary>
      <div className="connections__optional-body">
        <div className="connections__optional-grid">
          <label className="field">
            <span>Name (required)</span>
            <input
              ref={nameInputRef}
              aria-label="Connection name"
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
        {isToolServer ? null : (
          <label className="field">
            <span>AI agent name (optional)</span>
            <input
              aria-label="AI agent name"
              value={agentName}
              onChange={(e) => setAgentName(e.target.value)}
              placeholder="e.g. Builder (defaults to connection name)"
              maxLength={60}
              autoComplete="off"
              spellCheck={false}
            />
            <span className="connections__meta">
              How this AI introduces itself and appears in chat, the roster and
              announcements. Its connection stays bound to this provider endpoint
              and model.
            </span>
            <span className="connections__meta">
              {editingId
                ? `Connection: ${bindingName}${
                    bindingDetail.length > 0
                      ? ` · ${bindingDetail.join(" · ")}`
                      : ""
                  }`
                : `Connection label: ${bindingName}`}
            </span>
          </label>
        )}
        <label className="audio-filter">
          <input
            type="checkbox"
            checked={enabledFlag}
            onChange={(e) => setEnabledFlag(e.target.checked)}
          />
          <span>
            {isToolServer
              ? "Enabled — your agents can use its tools"
              : "Enabled — available to shared agents, image generation and speech"}
          </span>
        </label>
        {kind === "llm" || kind === "agent" ? (
          <label className="audio-filter">
            <input
              type="checkbox"
              checked={publicSpeech}
              onChange={(e) => setPublicSpeech(e.target.checked)}
            />
            <span>
              Speak replies publicly in the voice room (VDO) — off = owner-only whisper
            </span>
          </label>
        ) : null}
        {isToolServer ? (
          <>
            <label className="audio-filter">
              <input
                type="checkbox"
                checked={askBeforeTools}
                onChange={(e) => setAskBeforeTools(e.target.checked)}
              />
              <span>
                Ask me first: an agent uses a tool of this server only after my
                yes (off = always allowed)
              </span>
            </label>
            <label className="audio-filter">
              <input
                type="checkbox"
                checked={allowRemoteTools}
                onChange={(e) => setAllowRemoteTools(e.target.checked)}
              />
              <span>
                The room can use this — remote shared-agent jobs may call this
                MCP server's tools with its saved key (off = only your own jobs)
              </span>
            </label>
          </>
        ) : null}
        {isToolServer ? null : (
          <label className="field">
            <span>Short name for @mentions (optional)</span>
            <input
              value={agentHandle}
              onChange={(e) => setAgentHandle(e.target.value)}
              placeholder={`auto: ${autoHandle}`}
              maxLength={24}
              autoComplete="off"
              spellCheck={false}
            />
            <span className="connections__meta">
              Used as @handle in chat (e.g. @{normalizeAgentHandle(agentHandle) || autoHandle}). Leave blank to derive from the AI agent name or connection name.
            </span>
          </label>
        )}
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
  );
}

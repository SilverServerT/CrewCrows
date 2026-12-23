import { CONNECTION_KINDS, type ConnectionKind } from "../../lib/connections";
import { defaultAgentHandle } from "../../lib/agentJobs";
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
    agentHandle,
    setAgentHandle,
    template,
    crewId,
    setCrewId,
    tagsText,
    setTagsText,
    note,
    setNote,
  } = controller;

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
            Enabled — available to shared agents, image generation and speech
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
  );
}

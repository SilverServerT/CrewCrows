import type { Crew } from "../../lib/crews";
import { agentHandleFor, agentKindWord } from "../../lib/agentHandles";
import { pictureCost } from "../../lib/pictureCost";
import { effectivePictureModel, pictureTwin } from "../../lib/pictureBots";
import {
  connectionScheme,
  connectionToBridgeJson,
  isConnectionEnabled,
} from "../../lib/connections";
import {
  CUSTOM_TEMPLATE_ID,
  templateById,
} from "../../lib/connectionTemplates";
import { hasSecret } from "../../lib/connectionSecrets";
import { agentDisplayName } from "../../lib/agentJobs";
import { isClaudeCode } from "../../lib/claudeCode";
import { FREE_VOICES, freeVoiceId, isFreeVoice } from "../../lib/freeVoice";
import type { ConnectionFormController } from "./useConnectionForm";
import { BANNER_ICONS, KIND_LABELS } from "./connectionUtils";

type Props = {
  crews: Crew[];
  controller: ConnectionFormController;
};

export function ConnectionsSavedList({ crews, controller }: Props) {
  const {
    connections,
    editingId,
    confirmDeleteId,
    openActionsId,
    copied,
    rowTests,
    setConfirmDeleteId,
    toggleConnectionEnabled,
    startEdit,
    handleTest,
    handleCopy,
    deleteConnection,
    toggleActions,
  } = controller;

  const crewNameFor = (id?: string) =>
    id ? (crews.find((c) => c.id === id)?.name ?? "Unknown crew") : null;

  return (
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
          const claudeCode = isClaudeCode(conn);
          const freeVoice = isFreeVoice(conn);
          const keySaved = hasSecret(conn.id);
          const displayName =
            conn.kind === "mcp" ? conn.name : agentDisplayName(conn);
          const hasCustomAgentName = displayName !== conn.name;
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
                  <span className="connections__name">{displayName}</span>
                  {hasCustomAgentName ? (
                    <span
                      className="connections__binding"
                      title={`AI agent ${displayName} runs via the ${conn.name} connection`}
                    >
                      via {conn.name}
                    </span>
                  ) : null}
                  {conn.kind === "llm" ||
                  conn.kind === "agent" ||
                  conn.kind === "image" ? (
                    <span className="connections__binding">
                      @{agentHandleFor(conn, connections)} ·{" "}
                      {agentKindWord(conn)}
                      {conn.kind === "image"
                        ? ` · ${pictureCost(conn.templateId, effectivePictureModel(conn)).label}`
                        : ""}
                    </span>
                  ) : null}
                  {pictureTwin(conn) ? (
                    <span className="connections__binding">
                      @{agentHandleFor(pictureTwin(conn)!, connections)} ·
                      pictures · {conn.imageModel} ·{" "}
                      {pictureCost(pictureTwin(conn)!.templateId, conn.imageModel!).label}
                    </span>
                  ) : null}
                </div>
                <div className="connections__row-actions">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isConnectionEnabled(conn)}
                    aria-label={`${isConnectionEnabled(conn) ? "Turn off" : "Turn on"} ${conn.name}`}
                    title={
                      isConnectionEnabled(conn)
                        ? conn.kind === "mcp"
                          ? "On — your agents can use its tools"
                          : conn.kind === "tts"
                            ? "On — speaks messages and whispers"
                            : "On — available to shared agents and image generation"
                        : conn.kind === "tts"
                          ? "Off — not used to speak"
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
                    onClick={() => toggleActions(conn)}
                  >
                    {menuOpen ? "Less" : "More"}
                  </button>
                </div>
              </div>
              {claudeCode || freeVoice ? null : (
                <span className="connections__url" title={conn.url}>
                  {conn.url}
                </span>
              )}
              <div className="connections__chips">
                <span className="connections__chip">
                  {KIND_LABELS[conn.kind]}
                </span>
                {claudeCode ? (
                  <span className="connections__chip">Only you</span>
                ) : null}
                {!isConnectionEnabled(conn) ? (
                  <span className="connections__chip connections__chip--off">
                    Paused
                  </span>
                ) : null}
                {conn.kind === "mcp" && conn.askBeforeTools ? (
                  <span className="connections__chip">Asks first</span>
                ) : null}
                {conn.kind === "mcp" && conn.allowRemoteTools === true ? (
                  <span className="connections__chip">
                    The room can use this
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
                {freeVoice ? (
                  <span className="connections__chip">
                    {FREE_VOICES.find((v) => v.id === freeVoiceId(conn.model))?.label}
                  </span>
                ) : conn.model ? (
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
                  {claudeCode ? null : (
                    <>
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
                    </>
                  )}
                  {confirmDeleteId === conn.id ? (
                    <>
                      <button
                        type="button"
                        className="btn btn--danger connections__btn"
                        aria-label={`Confirm delete ${conn.name}`}
                        onClick={() => deleteConnection(conn)}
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
  );
}

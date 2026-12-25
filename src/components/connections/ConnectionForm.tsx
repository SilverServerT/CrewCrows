import { CLAUDE_CODE_TEMPLATE_ID } from "../../lib/claudeCode";
import type { Crew } from "../../lib/crews";
import { FREE_VOICE_TEMPLATE_ID } from "../../lib/freeVoice";
import { ClaudeCodeFields } from "./ClaudeCodeFields";
import { FreeVoiceFields } from "./FreeVoiceFields";
import type { ConnectionFormController } from "./useConnectionForm";
import { ConnectionProviderStep } from "./ConnectionProviderStep";
import { ConnectionAuthStep } from "./ConnectionAuthStep";
import { ConnectionModelStep } from "./ConnectionModelStep";
import { ConnectionDetailsStep } from "./ConnectionDetailsStep";
import { BANNER_ICONS } from "./connectionUtils";

type Props = {
  crews: Crew[];
  controller: ConnectionFormController;
};

export function ConnectionForm({ crews, controller }: Props) {
  const {
    formRef,
    onSubmit,
    editingId,
    error,
    formTest,
    formTools,
    handleFormTest,
    resetForm,
  } = controller;

  return (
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

        <ConnectionProviderStep controller={controller} />
        {controller.template.id === CLAUDE_CODE_TEMPLATE_ID ? (
          <ClaudeCodeFields controller={controller} />
        ) : controller.template.id === FREE_VOICE_TEMPLATE_ID ? (
          <FreeVoiceFields controller={controller} />
        ) : (
          <>
            <ConnectionAuthStep controller={controller} />
            <ConnectionModelStep controller={controller} />
            <ConnectionDetailsStep controller={controller} crews={crews} />
          </>
        )}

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
  );
}

import type { ConnectionFormController } from "./useConnectionForm";
import { resolveFormUrl } from "./connectionUtils";

type Props = {
  controller: ConnectionFormController;
};

export function ConnectionModelStep({ controller }: Props) {
  const {
    template,
    model,
    modelTouchedRef,
    setModel,
    fetchedModels,
    fetchedVoices,
    modelsPending,
    modelsStatus,
    modelsTone,
    handleFetchModels,
    url,
  } = controller;

  return (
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
        {template.kind === "tts" && fetchedVoices.length > 0 ? (
          <label className="field">
            <span>Voice</span>
            <select
              className="mic-select"
              value={model}
              onChange={(e) => {
                modelTouchedRef.current = true;
                setModel(e.target.value);
              }}
            >
              {!fetchedVoices.some((v) => v.id === model) ? (
                <option value={model}>{model || "Default voice"}</option>
              ) : null}
              {fetchedVoices.map((voice) => (
                <option key={voice.id} value={voice.id}>
                  {voice.name !== voice.id
                    ? `${voice.name} (${voice.id})`
                    : voice.id}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="field">
          <span>
            {template.kind === "tts" ? "Voice ID (optional)" : "Model (optional)"}
          </span>
          <input
            value={model}
            onChange={(e) => {
              modelTouchedRef.current = true;
              setModel(e.target.value);
            }}
            placeholder={
              template.modelHint ??
              (template.kind === "tts" ? "voice ID" : "e.g. qwen3:8b")
            }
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
  );
}

import { useState } from "react";
import {
  clearPictureConsent,
  hasPictureConsent,
  needsPictureConsent,
  pictureCost,
} from "../../lib/pictureCost";
import { templateById } from "../../lib/connectionTemplates";
import { offersPictureModel } from "../../lib/connectionTemplates";
import { hasPictureTwin } from "../../lib/pictureBots";
import type { ConnectionFormController } from "./useConnectionForm";
import { resolveFormUrl } from "./connectionUtils";

type Props = {
  controller: ConnectionFormController;
};

const PICTURE_MODEL_ID = /image|flux|stable-diffusion|dreamshaper|lucid|phoenix/i;

/** Turns on this connection's picture bot and picks its model. */
/** What a picture costs here, and the way to be asked again. */
function PictureCostNote({
  templateId,
  model,
  connectionId,
}: {
  templateId: string;
  model: string;
  connectionId: string | null;
}) {
  const [, setCleared] = useState(0);
  const cost = pictureCost(templateId, model);
  const remembered =
    connectionId !== null &&
    needsPictureConsent(cost) &&
    hasPictureConsent(connectionId, model);
  return (
    <>
      <p className="connections__note">Pictures: {cost.label}.</p>
      {remembered ? (
        <label className="audio-filter">
          <input
            type="checkbox"
            checked
            onChange={() => {
              clearPictureConsent(connectionId);
              setCleared((n) => n + 1);
            }}
          />
          <span>Always OK for this bot (untick to be asked again)</span>
        </label>
      ) : null}
    </>
  );
}

function PictureModelFields({
  templateId,
  url,
  fetched,
  imageModel,
  onChange,
  connectionId,
}: {
  connectionId: string | null;
  templateId: string;
  url: string;
  fetched: string[];
  imageModel: string;
  onChange: (model: string) => void;
}) {
  const fallback =
    templateById(
      templateId === "gemini" ? "gemini-image" : "cloudflare-image",
    )?.defaultModel ?? "";
  const possible = hasPictureTwin({ templateId, url, imageModel: fallback });
  const suggestions = [
    ...new Set([fallback, ...fetched.filter((m) => PICTURE_MODEL_ID.test(m))]),
  ].slice(0, 100);
  return (
    <>
      <label className="audio-filter">
        <input
          type="checkbox"
          checked={imageModel !== ""}
          disabled={!possible && imageModel === ""}
          onChange={(e) => onChange(e.target.checked ? fallback : "")}
        />
        <span>
          Also make pictures: a second bot, named with -img, only you can ask
        </span>
      </label>
      {possible ? null : (
        <p className="connections__note">
          Pictures need the provider’s own address above.
        </p>
      )}
      {imageModel !== "" ? (
        <label className="field">
          <span>Picture model</span>
          <input
            aria-label="Picture model"
            value={imageModel}
            onChange={(e) => onChange(e.target.value)}
            list="connection-picture-models"
            autoComplete="off"
            spellCheck={false}
          />
          <datalist id="connection-picture-models">
            {suggestions.map((m) => (
              <option
                key={m}
                value={m}
                label={pictureCost(templateId, m).label}
              />
            ))}
          </datalist>
        </label>
      ) : null}
      {imageModel !== "" ? (
        <PictureCostNote
          templateId={templateId}
          model={imageModel}
          connectionId={connectionId}
        />
      ) : null}
    </>
  );
}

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
    imageModel,
    setImageModel,
    editingId,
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
        {template.kind === "image" ? (
          <PictureCostNote
            templateId={template.id}
            model={model || template.defaultModel || ""}
            connectionId={editingId}
          />
        ) : null}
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
        {offersPictureModel(template.id) ? (
          <PictureModelFields
            templateId={template.id}
            url={resolveFormUrl(template, url)}
            fetched={fetchedModels}
            imageModel={imageModel}
            onChange={setImageModel}
            connectionId={editingId}
          />
        ) : null}
      </div>
    </section>
  );
}

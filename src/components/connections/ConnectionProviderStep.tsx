import type { ConnectionFormController } from "./useConnectionForm";
import { ConnectionProviderPicker } from "./ConnectionProviderPicker";
import { stdioInputValue } from "./connectionUtils";

type Props = {
  controller: ConnectionFormController;
};

export function ConnectionProviderStep({ controller }: Props) {
  const {
    template,
    templateId,
    applyTemplate,
    isStdioField,
    isToolServer,
    url,
    setUrl,
    urlInputRef,
    error,
  } = controller;
  const hasNoUrl =
    template.id === "claude-code" || template.id === "free-voice";

  return (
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
          {hasNoUrl ? "Provider" : "Provider & URL"}
        </h4>
      </div>
      <div className="connections__step-body">
        <ConnectionProviderPicker
          templateId={templateId}
          onSelect={applyTemplate}
        />

        {hasNoUrl ? null : isStdioField ? (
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
        {isToolServer ? (
          <p className="connections__note">
            Your agents use these tools for you; you don&apos;t talk to this
            server itself, so it has no @ name. Ask one of your agents instead.
            OpenCode and Claude Code agents can&apos;t use it: they have their
            own tools.
          </p>
        ) : null}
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
  );
}

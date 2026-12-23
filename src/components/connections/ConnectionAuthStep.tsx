import type { ConnectionFormController } from "./useConnectionForm";
import { secretFieldLabel } from "./connectionUtils";

type Props = {
  controller: ConnectionFormController;
};

export function ConnectionAuthStep({ controller }: Props) {
  const {
    template,
    editingId,
    basicUsername,
    setBasicUsername,
    secretInputRef,
    showSecret,
    setShowSecret,
    secretInput,
    setSecretInput,
    setClearSecret,
    secretSaved,
    clearSecret,
  } = controller;

  return (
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
  );
}

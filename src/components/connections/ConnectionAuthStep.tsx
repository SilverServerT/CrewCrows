import type { ConnectionFormController } from "./useConnectionForm";
import { useState } from "react";
import { areKeysProtected } from "../../lib/connectionSecrets";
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
    isKeyForOtherServer,
  } = controller;
  const [keysProtected] = useState(() => areKeysProtected());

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
                    editingId && secretSaved && !isKeyForOtherServer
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
            {template.keyUrl || (template.keyLinks?.length ?? 0) > 0 ? (
              <div className="connections__keylinks">
                {template.keyUrl ? (
                  <div className="connections__keylink-row">
                    <a
                      className="btn btn--ghost connections__keylink"
                      href={template.keyUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {template.keyUrlLabel ?? "Open API key page ↗"}
                    </a>
                    <span className="connections__keylink-help">
                      Create a key, then paste it here — it stays on this
                      device.
                    </span>
                  </div>
                ) : null}
                {template.id === "github-mcp" ? (
                  <>
                    <p className="connections__note">
                      For limited repo access, choose{" "}
                      <strong>Only select repositories</strong> and pick the
                      repo(s). Permissions: <code>Metadata: Read</code>{" "}
                      (mandatory), <code>Contents: Read and write</code> for
                      clone/push (Read-only for read-only), and{" "}
                      <code>Pull requests</code> /{" "}
                      <code>Issues: Read and write</code> only if your MCP
                      tools need them.
                    </p>
                    <p className="connections__note">
                      CrewCrows never stores git credentials — clones and
                      pushes use your system git/SSH.
                    </p>
                  </>
                ) : null}
                {template.keyLinks?.map((link) => (
                  <div
                    key={link.url}
                    className="connections__keylink-row connections__keylink-row--secondary"
                  >
                    <a
                      className="btn btn--ghost connections__keylink connections__keylink--secondary"
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {link.label}
                    </a>
                    {link.note ? (
                      <span className="connections__keylink-help connections__keylink-help--warn">
                        {link.note}
                      </span>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}
            {template.id === "github-mcp" ? (
              <p className="connections__note">
                Paste a GitHub personal access token (fine-grained recommended,
                or classic). It is sent only as a Bearer token to the GitHub
                MCP endpoint.
              </p>
            ) : null}
            {editingId && isKeyForOtherServer ? (
              <div className="connections__saved-key" role="status">
                <span>
                  The saved key belongs to another server. Enter the key for
                  this one; the old key is removed when you save.
                </span>
              </div>
            ) : null}
            {editingId && secretSaved && !isKeyForOtherServer ? (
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
            {keysProtected ? null : (
              <p className="connections__note connections__note--warn">
                This computer has no password store, so keys are saved here
                without protection. Any program you run can read them.
              </p>
            )}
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

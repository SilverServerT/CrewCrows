import { useEffect, useState } from "react";
import { previewAgentHandle } from "../../lib/agentHandles";
import { getDesktop, type ClaudeCodeFolderResult } from "../../lib/desktop";
import type { ConnectionFormController } from "./useConnectionForm";

type Props = {
  controller: ConnectionFormController;
};

/** The folder lives in the main process; only its name comes back. */
function useProjectFolder(connectionId: string) {
  const [state, setState] = useState<{
    id: string;
    name: string | null;
    error: string | null;
  }>({ id: connectionId, name: null, error: null });

  const show = (id: string, result: ClaudeCodeFolderResult) =>
    setState((prev) =>
      result.ok
        ? { id, name: result.name, error: null }
        : { id, name: prev.id === id ? prev.name : null, error: result.error },
    );

  useEffect(() => {
    let stale = false;
    void getDesktop()
      ?.claudeCodeFolder?.(connectionId)
      .then((result) => {
        if (!stale) show(connectionId, result);
      });
    return () => {
      stale = true;
    };
  }, [connectionId]);

  const [picking, setPicking] = useState(false);
  const pick = async () => {
    setPicking(true);
    try {
      const result = await getDesktop()?.claudeCodePickFolder?.(connectionId);
      if (result) show(connectionId, result);
    } catch {
      show(connectionId, {
        ok: false,
        code: "failed",
        error: "Couldn't open the folder window.",
      });
    } finally {
      setPicking(false);
    }
  };

  const current = state.id === connectionId;
  return {
    name: current ? state.name : null,
    error: current ? state.error : null,
    pick,
    picking,
  };
}

export function ClaudeCodeFields({ controller }: Props) {
  const {
    formConnectionId,
    name,
    nameInputRef,
    setName,
    nameTouchedRef,
    agentHandle,
    setAgentHandle,
    agentName,
    model,
    modelTouchedRef,
    setModel,
    connections,
    editingId,
  } = controller;
  const folder = useProjectFolder(formConnectionId);
  const desktop = Boolean(getDesktop()?.claudeCodePickFolder);
  const handle = previewAgentHandle(
    connections,
    {
      name: name.trim() || "Claude Code",
      agentName,
      kind: "agent",
      templateId: "claude-code",
    },
    editingId,
  );

  return (
    <section className="connections__step" aria-label="Claude Code settings">
      <div className="connections__step-body">
        <p className="connections__note">
          Runs the Claude Code installed on this computer, with your own login
          and your plan’s limits. It can only read, in the one folder you pick.
          Only you can ask it, by typing a message, but its answers appear in
          the room’s chat like any agent’s.
        </p>
        {desktop ? null : (
          <p className="connections__note" role="note">
            Claude Code needs the CrewCrows desktop app.
          </p>
        )}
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
            maxLength={60}
          />
        </label>
        <label className="field">
          <span>Short name for @mentions (optional)</span>
          <input
            aria-label="Short name for @mentions"
            value={agentHandle}
            onChange={(e) => setAgentHandle(e.target.value)}
            placeholder={`auto: ${handle}`}
            maxLength={24}
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <div className="field">
          <span>Project folder</span>
          <div className="connections__row-inline">
            <button
              type="button"
              className="btn btn--ghost connections__btn"
              disabled={!desktop || folder.picking}
              onClick={() => void folder.pick()}
            >
              {folder.name ? "Change folder" : "Choose folder"}
            </button>
            <span className="connections__inline-status">
              {folder.name ?? "No folder chosen"}
            </span>
          </div>
          {folder.error ? (
            <p className="gate__error" role="alert">
              {folder.error}
            </p>
          ) : null}
        </div>
        <label className="field">
          <span>Model (optional)</span>
          <input
            aria-label="Model"
            value={model}
            onChange={(e) => {
              modelTouchedRef.current = true;
              setModel(e.target.value);
            }}
            placeholder="Claude Code's default, or e.g. sonnet"
            maxLength={80}
            autoComplete="off"
            spellCheck={false}
          />
        </label>
      </div>
    </section>
  );
}

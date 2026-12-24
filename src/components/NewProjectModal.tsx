import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import type { NewProjectState } from "../hooks/useNewProject";
import { handleDialogKey } from "../lib/dialogKeys";

type Props = {
  project: NewProjectState;
};

/** "New project" window. Mounted only while open, so the name starts empty. */
export function NewProjectModal({ project }: Props) {
  const { preview, busy, previewName, close } = project;
  const popupRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const error = project.error ?? preview?.nameError ?? preview?.baseError;
  // While the project is being made, the answer still needs this window.
  const dismiss = () => {
    if (!busy) close();
  };
  const dismissRef = useRef(dismiss);
  useEffect(() => {
    dismissRef.current = dismiss;
  });

  useEffect(() => {
    nameRef.current?.focus({ preventScroll: true });
    previewName("");
  }, [previewName]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) =>
      handleDialogKey(e, popupRef.current, () => dismissRef.current());
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (name.trim()) project.create(name);
  }

  return createPortal(
    <>
      <div className="settings-backdrop" onClick={dismiss} aria-hidden />
      <div
        ref={popupRef}
        tabIndex={-1}
        className="settings-popup create-room-popup new-project-popup"
        role="dialog"
        aria-modal="true"
        aria-label="New project"
      >
        <div className="settings-head">
          <h2 className="settings-title">New project</h2>
          <button
            type="button"
            className="btn btn--ghost settings-close"
            aria-label="Close new project"
            onClick={dismiss}
          >
            ×
          </button>
        </div>
        <div className="server-settings-body">
          <form className="new-project-form" onSubmit={submit}>
            <label>
              Project name
              <input
                ref={nameRef}
                className="mic-select"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  previewName(e.target.value);
                }}
                maxLength={64}
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <p className="new-project-folder">
              Folder to be made: {preview?.folderName ?? "—"}
            </p>
            <div className="new-project-base">
              <p>
                Base folder: {preview?.baseName ?? "not chosen yet"}
              </p>
              <button
                type="button"
                className="btn btn--ghost room-create__btn new-project-choose"
                disabled={busy}
                onClick={() => project.chooseBase(name)}
              >
                {preview?.baseName ? "Change…" : "Choose…"}
              </button>
            </div>
            {error ? (
              <p className="codepanel__error" role="alert">
                {error}
              </p>
            ) : null}
            <div className="room-create__row">
              <button
                type="submit"
                className="btn btn--primary room-create__btn"
                disabled={busy || !name.trim()}
              >
                {busy ? "Creating…" : "Create project"}
              </button>
              <button
                type="button"
                className="btn btn--ghost room-create__btn"
                disabled={busy}
                onClick={close}
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      </div>
    </>,
    document.body,
  );
}

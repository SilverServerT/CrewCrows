import { useState } from "react";
import {
  validateLivePreviewHead,
  validateLivePreviewUrl,
  validateTopicSlug,
} from "../../lib/livePreview";
import { shortBuildId } from "../../lib/hotload";
import type { HotTabView } from "../CodePanel";

type Props = {
  previewUrl: string;
  topic: string;
  head: string;
  onSavePreview: (url: string, topic: string, head: string) => string | null | void;
  hotTabs?: HotTabView[];
  activeHotTab?: string;
  onSelectHotTab?: (id: string) => void;
  onToggleFollowHot?: (tabId: string) => void;
  onHotPillClick?: (tabId: string) => void;
  onReloadHotTab?: (tabId: string) => void;
  hotloadStatus?: {
    name: string;
    buildId: string;
    fileCount: number;
    publishing: boolean;
  } | null;
  hotloadBusy?: boolean;
  hotloadError?: string | null;
  hotDetectedBuildId?: string | null;
  onHotloadPublish?: () => void;
  onHotloadPick?: () => void;
  onHotloadStop?: () => void;
  hotloadUnavailable?: boolean;
};

export function PreviewTab({
  previewUrl,
  topic,
  head,
  onSavePreview,
  hotTabs,
  activeHotTab,
  onSelectHotTab,
  onToggleFollowHot,
  onHotPillClick,
  onReloadHotTab,
  hotloadStatus,
  hotloadBusy,
  hotloadError,
  hotDetectedBuildId,
  onHotloadPublish,
  onHotloadPick,
  onHotloadStop,
  hotloadUnavailable,
}: Props) {
  const [urlDraft, setUrlDraft] = useState(previewUrl);
  const [topicDraft, setTopicDraft] = useState(topic);
  const [headDraft, setHeadDraft] = useState(head);
  const [error, setError] = useState<string | null>(null);
  const [lastPreviewUrl, setLastPreviewUrl] = useState(previewUrl);
  const [lastTopic, setLastTopic] = useState(topic);
  const [lastHead, setLastHead] = useState(head);
  if (previewUrl !== lastPreviewUrl) {
    setLastPreviewUrl(previewUrl);
    setUrlDraft(previewUrl);
  }
  if (topic !== lastTopic) {
    setLastTopic(topic);
    setTopicDraft(topic);
  }
  if (head !== lastHead) {
    setLastHead(head);
    setHeadDraft(head);
  }

  const handleSave = (event: React.FormEvent) => {
    event.preventDefault();
    const url = validateLivePreviewUrl(urlDraft);
    if (!url.ok) {
      setError(url.error);
      return;
    }
    const checkedTopic = validateTopicSlug(topicDraft);
    if (!checkedTopic.ok) {
      setError(checkedTopic.error);
      return;
    }
    const checkedHead = validateLivePreviewHead(headDraft);
    if (!checkedHead.ok) {
      setError(checkedHead.error);
      return;
    }
    const result = onSavePreview(url.value, checkedTopic.value, checkedHead.value);
    setError(typeof result === "string" ? result : null);
  };

  const activeHotTabView =
    hotTabs?.find((tab) => tab.id === activeHotTab) ?? hotTabs?.[0] ?? null;
  const frameUrl = !activeHotTabView
    ? previewUrl
    : activeHotTabView.kind === "dev"
      ? previewUrl
      : activeHotTabView.url
        ? `${activeHotTabView.url}?v=${activeHotTabView.displayBuildId ?? ""}${
            activeHotTabView.reloadNonce
              ? `&r=${activeHotTabView.reloadNonce}`
              : ""
          }`
        : "";

  return (
    <div
      className="codepanel__panel"
      id="codepanel-panel-preview"
      role="tabpanel"
      aria-labelledby="codepanel-tab-preview"
    >
      {onHotloadPublish ? (
        <div className="codepanel__hotrow">
          <span className="codepanel__hot-label">Hotload:</span>
          {hotloadStatus?.publishing ? (
            <span className="codepanel__repo-status">
              {hotloadStatus.name} · build {shortBuildId(hotloadStatus.buildId)} ·{" "}
              {hotloadStatus.fileCount} files · watching
            </span>
          ) : hotDetectedBuildId ? (
            <span className="codepanel__repo-status">
              New build detected ({shortBuildId(hotDetectedBuildId)})
              {topic ? ` · @${topic}` : ""}
            </span>
          ) : (
            <span className="codepanel__repo-status">
              {topic
                ? `This device serves its local build copy for @${topic} — peers open their own synced replica, verified by build hash.`
                : "This device serves its local build copy for you — peers open their own synced replica, verified by build hash."}
            </span>
          )}
          {hotloadStatus?.publishing ? (
            <button
              type="button"
              className="btn btn--ghost"
              onClick={onHotloadStop}
            >
              Stop publishing
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn btn--primary"
                disabled={hotloadBusy}
                onClick={onHotloadPublish}
              >
                {hotloadBusy
                  ? "Starting…"
                  : hotDetectedBuildId
                    ? "Hotload new build"
                    : "Hotload this build"}
              </button>
              {onHotloadPick ? (
                <button
                  type="button"
                  className="btn btn--ghost"
                  disabled={hotloadBusy}
                  onClick={onHotloadPick}
                >
                  Pick folder…
                </button>
              ) : null}
            </>
          )}
          {hotloadError ? (
            <span className="codepanel__error" role="alert">
              {hotloadError}
            </span>
          ) : null}
        </div>
      ) : hotloadUnavailable ? (
        <div className="codepanel__hotrow">
          <span className="codepanel__repo-status">
            Hotload needs the desktop app.
          </span>
        </div>
      ) : null}
      {hotTabs && hotTabs.length > 0 ? (
        <div className="codepanel__tabs" role="tablist" aria-label="Preview tabs">
          {hotTabs.map((tab) => (
            <span key={tab.id} className="codepanel__tab-wrap">
              <button
                type="button"
                role="tab"
                aria-selected={tab.id === activeHotTabView?.id}
                className={`btn btn--ghost codepanel__tab${
                  tab.id === activeHotTabView?.id ? " codepanel__tab--active" : ""
                }${tab.gone ? " codepanel__tab--gone" : ""}`}
                onClick={() => onSelectHotTab?.(tab.id)}
              >
                {tab.label}
                {tab.stateLabel ? ` · ${tab.stateLabel}` : ""}
                {tab.viewingNames && tab.viewingNames.length > 0
                  ? ` · viewing: ${tab.viewingNames.join(", ")}`
                  : ""}
              </button>
              {tab.pill ? (
                <button
                  type="button"
                  className="btn btn--primary codepanel__hotpill"
                  onClick={() => onHotPillClick?.(tab.id)}
                  title="Load the latest verified build on this device"
                >
                  ↑ {tab.pill}
                </button>
              ) : null}
              {tab.kind === "foreign" && !tab.gone ? (
                <button
                  type="button"
                  className="btn btn--ghost codepanel__follow"
                  aria-pressed={tab.following ?? false}
                  onClick={() => onToggleFollowHot?.(tab.id)}
                >
                  {tab.following ? "Following" : "Follow"}
                </button>
              ) : null}
            </span>
          ))}
          {activeHotTabView && activeHotTabView.kind !== "dev" ? (
            <button
              type="button"
              className="btn btn--ghost codepanel__reload"
              disabled={!frameUrl}
              onClick={() => onReloadHotTab?.(activeHotTabView.id)}
            >
              Reload
            </button>
          ) : null}
        </div>
      ) : null}
      {frameUrl ? (
        <iframe
          className="codepanel__frame"
          title={activeHotTabView?.label ?? "Live preview"}
          src={frameUrl}
          sandbox={
            activeHotTabView && activeHotTabView.kind !== "dev"
              ? "allow-scripts"
              : "allow-scripts allow-forms allow-popups"
          }
          referrerPolicy="no-referrer"
        />
      ) : activeHotTabView && activeHotTabView.kind === "foreign" ? (
        <div className="codepanel__empty">
          <h2>{activeHotTabView.gone ? "Stopped" : "Sync needed"}</h2>
          <p>
            {activeHotTabView.gone
              ? "This build is no longer being hotloaded."
              : "Your local copy doesn't match this build yet (verified by content hash). Sync your clone with the repo Sync button — this device only ever shows its own verified replica, never the builder's bytes."}
          </p>
        </div>
      ) : (
        <div className="codepanel__empty">
          <h2>No live preview yet</h2>
          <p>
            Paste your dev-server URL below (your Ship, Vite, or other preview
            server) to embed it here. Crew never starts or contacts it for you —
            run it yourself, then point this panel at it.
          </p>
        </div>
      )}
      {activeHotTabView && activeHotTabView.kind !== "dev" ? (
        <p className="codepanel__hotnote">
          Reloads lose in-artifact state (sandboxed preview). Assets 404?
          Rebuild with relative base (vite --base=./).
        </p>
      ) : null}
      <form className="codepanel__form" onSubmit={handleSave}>
        <label className="field">
          <span>Preview URL</span>
          <input
            id="codepanel-url"
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            placeholder="http://localhost:5173"
            value={urlDraft}
            onChange={(event) => setUrlDraft(event.target.value)}
          />
        </label>
        <label className="field">
          <span>Topic</span>
          <input
            id="codepanel-topic"
            type="text"
            autoComplete="off"
            spellCheck={false}
            placeholder="my/topic"
            value={topicDraft}
            onChange={(event) => setTopicDraft(event.target.value)}
          />
        </label>
        <label className="field">
          <span>Head</span>
          <input
            id="codepanel-head"
            type="text"
            autoComplete="off"
            spellCheck={false}
            placeholder="abc1234 or branch (optional)"
            value={headDraft}
            onChange={(event) => setHeadDraft(event.target.value)}
          />
        </label>
        <button type="submit" className="btn btn--primary codepanel__save">
          Save
        </button>
        {error ? (
          <p className="codepanel__error" role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </div>
  );
}

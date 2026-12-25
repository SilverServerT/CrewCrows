import { useEffect, useState } from "react";
import type { CrewDesktop, CrewUpdateInfo } from "../lib/desktop";

type ViewProps = {
  info: CrewUpdateInfo;
  busy: boolean;
  onRestart: () => void;
  onDownload: () => void;
  onReleases: () => void;
  onDismiss: () => void;
};

/** What the banner shows for one state of the update. */
export function UpdateBannerView({
  info,
  busy,
  onRestart,
  onDownload,
  onReleases,
  onDismiss,
}: ViewProps) {
  return (
    <div className="update-banner" role="status">
      <span>
        CrewCrows v{info.version}{" "}
        {info.type === "downloaded"
          ? "is ready to install."
          : info.major
            ? "is available (major release — manual install)."
            : busy
              ? "is downloading…"
              : "is available."}
      </span>
      {info.type === "downloaded" ? (
        <button
          type="button"
          className="btn btn--primary"
          onClick={onRestart}
        >
          Restart to update
        </button>
      ) : info.major ? (
        <button
          type="button"
          className="btn btn--primary"
          onClick={onReleases}
        >
          Release page
        </button>
      ) : (
        <>
          <button
            type="button"
            className="btn btn--primary"
            disabled={busy}
            onClick={onDownload}
          >
            {busy ? "Downloading…" : "Download"}
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={onReleases}
          >
            Release page
          </button>
        </>
      )}
      <button
        type="button"
        className="btn btn--ghost"
        aria-label="Dismiss update notice"
        onClick={onDismiss}
      >
        ×
      </button>
    </div>
  
  );
}

/** "A new version is ready": downloads, restarts, or points to the releases page. */
export function UpdateBanner({ desktop }: { desktop: CrewDesktop | null }) {
  const [updateInfo, setUpdateInfo] = useState<CrewUpdateInfo | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);

  useEffect(() => {
    if (!desktop) return;
    return desktop.onUpdateEvent((info) => {
      if (info.type === "error") {
        setUpdateBusy(false);
        return;
      }
      setUpdateInfo(info);
      // Same-major updates auto-download in the main process; major
      // jumps stay manual (releases page only).
      if (info.type === "available") setUpdateBusy(!info.major);
    });
  }, [desktop]);

  const dismiss = () => setUpdateInfo(null);
  const download = async () => {
    setUpdateBusy(true);
    const result = await desktop?.downloadUpdate();
    if (result && !result.ok) {
      setUpdateInfo(null);
      setUpdateBusy(false);
    }
  };

  if (!updateInfo) return null;
  return (
    <UpdateBannerView
      info={updateInfo}
      busy={updateBusy}
      onRestart={() => void desktop?.quitAndInstallUpdate()}
      onDownload={() => void download()}
      onReleases={() => {
        dismiss();
        void desktop?.openReleases();
      }}
      onDismiss={dismiss}
    />
  );
}

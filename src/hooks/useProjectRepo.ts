import { useCallback, useEffect, useRef, useState } from "react";
import type { Channel } from "../config";
import { useNewProject } from "./useNewProject";
import type {
  getDesktop,
  ProjectBranch,
  ProjectStatus,
} from "../lib/desktop";

type Options = {
  desktop: ReturnType<typeof getDesktop>;
  crewId: string;
  channel: Channel | null;
  setMediaNotice: (notice: string | null) => void;
};

/** The repo bound to the open room on this device: status, branches, sync. */
export function useProjectRepo({
  desktop,
  crewId,
  channel,
  setMediaNotice,
}: Options) {
  // Bound local repo (desktop only, read-only P1): main process holds
  // the path; renderer sees display status. Bound HEAD wins over the
  // manual head label in presence announcements.
  const [projectStatusState, setProjectStatusState] = useState<{
    channelId: string;
    status: ProjectStatus | null;
  } | null>(null);
  const activeProjectChannelId = channel?.id ?? "";
  const projectStatus =
    projectStatusState && projectStatusState.channelId === activeProjectChannelId
      ? projectStatusState.status
      : null;
  const [projectBranches, setProjectBranches] = useState<
    ProjectBranch[] | null
  >(null);
  const [switchingBranch, setSwitchingBranch] = useState<string | null>(null);
  const projectStatusRef = useRef<ProjectStatus | null>(null);
  useEffect(() => {
    projectStatusRef.current = projectStatus;
  }, [projectStatus]);

  const refreshProjectStatus = useCallback(() => {
    if (!desktop) return;
    const channelId = channel?.id ?? "";
    if (!channelId) return;
    void desktop
      .getProjectStatus(crewId, channelId)
      .then((result) => {
        if (result.ok) {
          setProjectStatusState({ channelId, status: result.status });
        } else setMediaNotice(result.error);
      })
      .catch(() => setMediaNotice("Couldn't read the bound repo."));
  }, [crewId, channel?.id, desktop, setMediaNotice]);

  useEffect(() => {
    if (!desktop || channel?.mode !== "code") return;
    refreshProjectStatus();
  }, [desktop, channel?.id, channel?.mode, refreshProjectStatus]);

  const loadProjectBranches = useCallback(() => {
    if (!desktop) return;
    const channelId = channel?.id ?? "";
    if (!channelId) return;
    void desktop
      .listProjectBranches(crewId, channelId)
      .then((result) => {
        if (result.ok) setProjectBranches(result.branches);
        else {
          setMediaNotice(result.error);
          setProjectBranches([]);
        }
      })
      .catch(() => {
        setMediaNotice("Couldn't list branches.");
        setProjectBranches([]);
      });
  }, [crewId, channel?.id, desktop, setMediaNotice]);

  const showNewRepo = useCallback(
    (channelId: string, status: ProjectStatus) => {
      setProjectStatusState({ channelId, status });
      setProjectBranches(null);
      loadProjectBranches();
    },
    [loadProjectBranches],
  );
  const newProject = useNewProject({
    desktop,
    crewId,
    channelId: activeProjectChannelId,
    onCreated: showNewRepo,
  });
  const { forgetCreated } = newProject;

  const pickProjectRepo = useCallback(() => {
    if (!desktop) return;
    const channelId = channel?.id ?? "";
    if (!channelId) return;
    void desktop
      .pickProjectRepo(crewId, channelId)
      .then((result) => {
        if (result.ok) {
          // Closing the folder window changes nothing.
          if (result.status) forgetCreated();
          setProjectStatusState({ channelId, status: result.status });
          setProjectBranches(null);
          loadProjectBranches();
        } else setMediaNotice(result.error);
      })
      .catch(() => setMediaNotice("Couldn't open the repo picker."));
  }, [
    crewId,
    channel?.id,
    desktop,
    loadProjectBranches,
    setMediaNotice,
    forgetCreated,
  ]);

  const [syncingRepo, setSyncingRepo] = useState(false);
  const syncProjectRepo = useCallback(() => {
    if (!desktop || syncingRepo) return;
    const channelId = channel?.id ?? "";
    if (!channelId) return;
    setSyncingRepo(true);
    void desktop
      .syncProject(crewId, channelId)
      .then((result) => {
        if (!result.ok) {
          setMediaNotice(result.error);
          return;
        }
        if (result.status) {
          setProjectStatusState({ channelId, status: result.status });
        }
        if (result.outcome === "conflict") {
          setMediaNotice(
            "Sync stopped on a conflict and was rolled back — resolve it in your clone, then sync again.",
          );
        }
      })
      .catch(() => setMediaNotice("Sync failed — nothing was overwritten."))
      .finally(() => setSyncingRepo(false));
  }, [crewId, channel?.id, desktop, syncingRepo, setMediaNotice]);

  const switchProjectBranch = useCallback(
    (branch: string) => {
      if (!desktop || switchingBranch !== null) return;
      const channelId = channel?.id ?? "";
      if (!channelId) return;
      setSwitchingBranch(branch);
      void desktop
        .switchProjectBranch(crewId, channelId, branch)
        .then((result) => {
          if (result.ok) {
            setProjectStatusState({ channelId, status: result.status });
            loadProjectBranches();
          } else {
            setMediaNotice(result.error);
          }
        })
        .catch(() => setMediaNotice("Switching branches failed."))
        .finally(() => setSwitchingBranch(null));
    },
    [
      crewId,
      channel?.id,
      desktop,
      switchingBranch,
      loadProjectBranches,
      setMediaNotice,
    ],
  );

  const unbindProjectRepo = useCallback(() => {
    if (!desktop) return;
    const channelId = channel?.id ?? "";
    if (!channelId) return;
    void desktop
      .unbindProject(crewId, channelId)
      .then((result) => {
        if (result.ok) {
          forgetCreated();
          setProjectStatusState({ channelId, status: null });
          setProjectBranches(null);
        }
        else setMediaNotice(result.error);
      })
      .catch(() => setMediaNotice("Couldn't unbind the repo."));
  }, [crewId, channel?.id, desktop, setMediaNotice, forgetCreated]);

  return {
    newProject,
    projectStatus,
    projectStatusRef,
    projectBranches,
    setProjectBranches,
    switchingBranch,
    syncingRepo,
    refreshProjectStatus,
    loadProjectBranches,
    pickProjectRepo,
    syncProjectRepo,
    switchProjectBranch,
    unbindProjectRepo,
  };
}

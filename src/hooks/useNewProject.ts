import { useCallback, useRef, useState } from "react";
import type {
  getDesktop,
  NewProjectPreview,
  ProjectStatus,
} from "../lib/desktop";

type Options = {
  desktop: ReturnType<typeof getDesktop>;
  crewId: string;
  channelId: string;
  onCreated: (channelId: string, status: ProjectStatus) => void;
};

const CREATE_FAILED = "Couldn't create the project.";

/** The "New project" popup of the open room. Main holds every path. */
export function useNewProject({
  desktop,
  crewId,
  channelId,
  onCreated,
}: Options) {
  const [openFor, setOpenFor] = useState<string | null>(null);
  const [preview, setPreview] = useState<NewProjectPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{
    channelId: string;
    name: string;
  } | null>(null);
  // A slow answer for an older name must not replace a newer one.
  const previewRound = useRef(0);

  const previewName = useCallback(
    (name: string) => {
      if (!desktop) return;
      const round = ++previewRound.current;
      setError(null);
      void desktop
        .previewNewProject(name)
        .then((result) => {
          if (round === previewRound.current) setPreview(result);
        })
        .catch(() => setError("Couldn't check the base folder."));
    },
    [desktop],
  );

  const open = useCallback(() => {
    setPreview(null);
    setError(null);
    setOpenFor(channelId);
  }, [channelId]);
  const close = useCallback(() => setOpenFor(null), []);
  const forgetCreated = useCallback(() => setCreated(null), []);

  const chooseBase = (name: string) => {
    if (!desktop) return;
    void desktop
      .chooseNewProjectBase()
      .then((result) => {
        if (!result.ok) setError(result.error);
        else if (!result.cancelled) previewName(name);
      })
      .catch(() => setError("Couldn't open the folder window."));
  };

  const create = (name: string) => {
    if (!desktop || busy || !channelId) return;
    setBusy(true);
    setError(null);
    void desktop
      .createNewProject(crewId, channelId, name)
      .then((result) => {
        if (!result.ok) {
          setError(result.error);
          return;
        }
        setCreated({ channelId, name: result.status.name });
        setOpenFor(null);
        onCreated(channelId, result.status);
      })
      .catch(() => setError(CREATE_FAILED))
      .finally(() => setBusy(false));
  };

  return {
    isOpen: Boolean(channelId) && openFor === channelId,
    preview,
    error,
    busy,
    /** Folder name of the project made here for this room, if any. */
    createdName: created?.channelId === channelId ? created.name : null,
    open,
    close,
    previewName,
    chooseBase,
    create,
    forgetCreated,
  };
}

export type NewProjectState = ReturnType<typeof useNewProject>;

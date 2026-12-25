import {
  useCallback,
  useEffect,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import type { Channel } from "../config";
import {
  saveLivePreviewSettings,
  type CrewLivePresence,
  type LivePreviewSettings,
} from "../lib/livePreview";
import { ownPresence, withOwnPresence } from "../lib/ownPresence";
import type { VdoBridge } from "../lib/vdo";

type Options = {
  /** These four are owned by the shell, whose bridge effect uses them. */
  previewSettings: LivePreviewSettings;
  setPreviewSettings: Dispatch<SetStateAction<LivePreviewSettings>>;
  previewSettingsRef: RefObject<LivePreviewSettings>;
  crewLivePresence: CrewLivePresence[];
  channelMode: Channel["mode"] | null;
  displayName: string;
  projectStatus: Parameters<typeof ownPresence>[0]["project"];
  screenSharing: boolean;
  bridgeRef: RefObject<VdoBridge | null>;
};

/** Who works on which topic in a build room: tells the others, and lists everyone. */
export function useLivePresence({
  previewSettings,
  setPreviewSettings,
  previewSettingsRef,
  crewLivePresence,
  channelMode,
  displayName,
  projectStatus,
  screenSharing,
  bridgeRef,
}: Options) {
  const savePreview = useCallback(
    (url: string, topic: string, head: string): string | null => {
      const saved = saveLivePreviewSettings({ url, topic, head });
      if (!saved.ok) return saved.error;
      previewSettingsRef.current = saved.value;
      setPreviewSettings(saved.value);
      return null;
    },
    [previewSettingsRef, setPreviewSettings],
  );

  const own =
    channelMode === "code"
      ? ownPresence({
          from: displayName,
          preview: previewSettings,
          project: projectStatus,
          sharing: screenSharing,
        })
      : null;

  // Tell the others when the topic, version, sharing or room kind changes. The
  // bridge effect says it again after each join.
  const { topic, head } = previewSettings;
  useEffect(() => {
    if (channelMode !== "code") return;
    const crewLivePresence = ownPresence({
      from: displayName,
      preview: { url: "", topic, head },
      project: projectStatus,
      sharing: screenSharing,
    });
    if (!crewLivePresence) return;
    try {
      bridgeRef.current?.send({ sendData: { crewLivePresence } });
    } catch {
      // Not ready yet; sent again when the room joins.
    }
  }, [channelMode, topic, head, projectStatus, screenSharing, displayName, bridgeRef]);

  return { savePreview, codePresence: withOwnPresence(own, crewLivePresence) };
}

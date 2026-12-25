import {
  buildCrewLivePresence,
  type CrewLivePresence,
  type LivePreviewSettings,
} from "./livePreview";
import { presenceHeadFor } from "./projectBind";

type Input = {
  from: string;
  preview: LivePreviewSettings;
  project: Parameters<typeof presenceHeadFor>[0];
  sharing: boolean;
};

/** What this device works on in a build room, as the others see it. */
export function ownPresence({ from, preview, project, sharing }: Input) {
  return buildCrewLivePresence({
    from,
    topic: preview.topic,
    head: presenceHeadFor(project, preview.head),
    state: "current",
    sharing,
  });
}

/** Everyone's lines, your own first; an echo of your own is dropped. */
export function withOwnPresence(
  own: CrewLivePresence | null,
  others: CrewLivePresence[],
): CrewLivePresence[] {
  if (!own) return others;
  return [own, ...others.filter((p) => !(p.from === own.from && p.topic === own.topic))];
}

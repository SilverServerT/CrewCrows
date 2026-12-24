import { useCallback, useEffect, useState } from "react";
import type { CrewDesktop } from "../../lib/desktop";
import {
  approvedKnowledge,
  approveKnowledge,
  KNOWLEDGE_FILES,
  needsKnowledgeReview,
  readKnowledge,
  showHiddenCharacters,
  type KnowledgePath,
  type KnowledgeRoom,
} from "../../lib/knowledgeApproval";

export type KnowledgeReviewItem = {
  path: KnowledgePath;
  /** Last approved text; undefined when none was ever approved. */
  approved: string | undefined;
  current: string;
  truncated: boolean;
};

export function KnowledgeReviewCard({
  item,
  onApprove,
}: {
  item: KnowledgeReviewItem;
  onApprove: (path: KnowledgePath, text: string) => void;
}) {
  const { path, approved, current, truncated } = item;
  return (
    <div className="codepanel__notes-file">
      <strong>{path}</strong>
      <span className="codepanel__hint">
        {approved === undefined ? "Nothing approved yet" : "Approved (in use)"}
      </span>
      {approved ? <pre>{showHiddenCharacters(approved)}</pre> : null}
      <span className="codepanel__hint">New, waiting for your approval</span>
      <pre>{current ? showHiddenCharacters(current) : "(empty or removed)"}</pre>
      {truncated ? (
        <span className="codepanel__hint">
          The file is longer; only this first part is read.
        </span>
      ) : null}
      <button
        type="button"
        className="btn btn--primary"
        // The text on screen, whatever the file holds by now.
        onClick={() => onApprove(path, current)}
      >
        Approve
      </button>
    </div>
  );
}

type Props = {
  desktop: Pick<CrewDesktop, "readProjectFile">;
  room: KnowledgeRoom;
  /** Changes when the repo may have changed. */
  refreshKey: string;
};

/** Shared notes that differ from what the owner approved for this room. */
export function KnowledgeReview({ desktop, room, refreshKey }: Props) {
  const { crewId, channelId } = room;
  const [items, setItems] = useState<KnowledgeReviewItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  const reload = useCallback(() => setReloads((n) => n + 1), []);

  useEffect(() => {
    let stale = false;
    const target = { crewId, channelId };
    void Promise.all(
      KNOWLEDGE_FILES.map(async (path) => ({
        path,
        ...(await readKnowledge(desktop, target, path)),
      })),
    ).then((files) => {
      if (stale) return;
      setItems(
        files.flatMap(({ path, text, truncated }) => {
          const approved = approvedKnowledge(target, path);
          if (text === null || !needsKnowledgeReview(text, approved)) return [];
          return [{ path, approved, current: text, truncated }];
        }),
      );
    });
    return () => {
      stale = true;
    };
  }, [desktop, crewId, channelId, refreshKey, reloads]);

  const approve = (path: KnowledgePath, text: string) => {
    const saved = approveKnowledge({ crewId, channelId }, path, text);
    setError(saved ? null : "Couldn't save the approval on this device.");
    reload();
  };

  if (items.length === 0) return null;
  return (
    <div className="codepanel__notes" role="region" aria-label="Project notes">
      <strong>Project notes changed</strong>
      <p className="codepanel__hint">
        Your own agents follow these notes. They keep using the approved text
        until you approve the new one.
      </p>
      {items.map((item) => (
        <KnowledgeReviewCard key={item.path} item={item} onApprove={approve} />
      ))}
      {error ? (
        <p className="codepanel__hint" role="alert">
          {error}
        </p>
      ) : null}
      <button type="button" className="btn" onClick={reload}>
        Check again
      </button>
    </div>
  );
}

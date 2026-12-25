import type { RoomProject } from "../../config";
import { showHiddenCharacters } from "../../lib/knowledgeApproval";
import { PROJECT_SOURCE_FIELDS, type ProjectChange } from "../../lib/projectChange";

type Props = {
  change: ProjectChange;
  current?: RoomProject;
  onAccept: () => void;
  onKeep: () => void;
};

const shown = (value?: string) => (value ? showHiddenCharacters(value) : "(empty)");

/** A teammate changed where this room's code comes from: old, new, and a choice. */
export function ProjectChangeNotice({ change, current, onAccept, onKeep }: Props) {
  const rows = PROJECT_SOURCE_FIELDS.filter(
    ([field]) => (change.next[field] ?? "") !== (current?.[field] ?? ""),
  );
  return (
    <section
      className="codepanel__suggestion codepanel__project-change"
      role="status"
      aria-label="Project change"
    >
      <span className="codepanel__suggestion-text">
        <strong>{change.from}</strong> changed this room&apos;s project. Nothing
        changes for you until you accept.
      </span>
      <dl className="codepanel__summary-grid">
        {rows.map(([field, label]) => (
          <div key={field} className="codepanel__summary-row">
            <dt>{label}</dt>
            <dd>
              <span className="codepanel__change-line">
                Now: <code>{shown(current?.[field])}</code>
              </span>
              <span className="codepanel__change-line">
                New: <code>{shown(change.next[field])}</code>
              </span>
            </dd>
          </div>
        ))}
      </dl>
      <span className="codepanel__suggestion-actions">
        <button type="button" className="btn btn--ghost" onClick={onKeep}>
          Keep mine
        </button>
        <button type="button" className="btn btn--primary" onClick={onAccept}>
          Accept
        </button>
      </span>
    </section>
  );
}

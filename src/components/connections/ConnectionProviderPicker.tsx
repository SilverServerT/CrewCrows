import {
  CONNECTION_TEMPLATES,
  TEMPLATE_GROUPS,
} from "../../lib/connectionTemplates";

type Props = {
  templateId: string;
  onSelect: (id: string) => void;
};

export function ConnectionProviderPicker({ templateId, onSelect }: Props) {
  return (
    <div className="connections__provider-groups">
      {TEMPLATE_GROUPS.map((group) => {
        const templates = CONNECTION_TEMPLATES.filter(
          (t) => t.group === group.id,
        );
        if (templates.length === 0) return null;
        return (
          <fieldset key={group.id} className="connections__group">
            <legend className="connections__group-label">
              {group.label}
            </legend>
            <div className="connections__provider-grid">
              {templates.map((t) => {
                const active = templateId === t.id;
                return (
                  <label
                    key={t.id}
                    className={`connections__provider${
                      active
                        ? " connections__provider--active"
                        : ""
                    }`}
                  >
                    <input
                      type="radio"
                      name="connections-provider"
                      value={t.id}
                      checked={active}
                      onChange={() => onSelect(t.id)}
                    />
                    <span className="connections__provider-name">
                      {t.label}
                    </span>
                    <span className="connections__provider-desc">
                      {t.summary}
                    </span>
                    {t.freeNote ? (
                      <span
                        className="connections__free-badge"
                        title={t.freeNote}
                      >
                        FREE
                      </span>
                    ) : null}
                  </label>
                );
              })}
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}

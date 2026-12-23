import type { Crew } from "../lib/crews";
import { ConnectionForm } from "./connections/ConnectionForm";
import { ConnectionsSavedList } from "./connections/ConnectionsSavedList";
import { useConnectionForm } from "./connections/useConnectionForm";

type Props = {
  crews: Crew[];
};

export function ConnectionsSettings({ crews }: Props) {
  const controller = useConnectionForm();

  return (
    <div className="connections">
      <p className="connections__hint">
        Saved service endpoints on this device. Nothing is contacted
        automatically — <em>Test connection</em> only sends a request when
        you click it, and keys stay on this device.
      </p>

      {controller.connections.length > 0 ? (
        <ConnectionsSavedList crews={crews} controller={controller} />
      ) : (
        <p className="connections__hint">
          No connections saved yet — pick a provider below to add your first.
        </p>
      )}

      <ConnectionForm crews={crews} controller={controller} />
    </div>
  );
}

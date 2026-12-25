import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AgentShareSettings } from "./AgentShareSettings";
import { AgentsRoom } from "./AgentsRoom";

const store = (connections: object[]) =>
  vi.stubGlobal("localStorage", {
    getItem: (key: string) =>
      key === "crew.connections.v1" ? JSON.stringify(connections) : null,
    setItem: () => {},
    removeItem: () => {},
  });
const builder = {
  id: "oc",
  name: "Builder",
  kind: "agent",
  url: "http://127.0.0.1:4096",
  templateId: "opencode",
  enabled: true,
};
const settings = () =>
  renderToStaticMarkup(
    <AgentShareSettings
      settings={{ enabled: true, connectionId: "oc", crewId: "" }}
      crews={[]}
      onSave={() => null}
    />,
  );
const room = () =>
  renderToStaticMarkup(
    <AgentsRoom open connected selfName="Alex" sharedAgents={[]} onClose={() => {}} onAsk={() => {}} />,
  );

describe("a connection that was shared and is now the owner's alone", () => {
  beforeEach(() => store([{ ...builder, shared: true }]));

  it("says so in the share settings", () => {
    expect(settings()).toContain("Builder is no longer shared");
  });

  it("says so in the Agents room, and has no switch to share it there", () => {
    expect(room()).toContain("Not shared with the crew");
    expect(room()).not.toContain("Share with crew");
  });
});

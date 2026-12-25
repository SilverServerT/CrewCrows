import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ControlBar } from "./ControlBar";
import { SidebarMembers } from "./SidebarMembers";

const noop = () => {};

const memberList = (level: number) =>
  renderToStaticMarkup(
    <SidebarMembers
      activeChannelId="general"
      selfName="Alex"
      selfLevel={level}
      peers={[]}
      levels={{}}
    />,
  );

const controlBar = (level: number) =>
  renderToStaticMarkup(
    <ControlBar
      {...({
        channel: { id: "general", name: "General", mode: "video" },
        micEnabled: true,
        connected: true,
        selfLevel: level,
        onToggleMic: noop,
      } as unknown as Parameters<typeof ControlBar>[0])}
    />,
  );

// A bar that changes its width makes the browser lay out the page again on
// every frame while someone talks. Scaling it does not.
describe.each([
  ["member list", memberList],
  ["control bar", controlBar],
])("sound meter in the %s", (_name, render) => {
  it("shows the level by scaling, not by its width", () => {
    expect(render(0.4)).toContain('<i style="transform:scaleX(0.4)"></i>');
    expect(render(0)).toContain('<i style="transform:scaleX(0)"></i>');
    expect(render(0.4)).not.toContain('style="width');
  });
});

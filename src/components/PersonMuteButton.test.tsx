import { createLevelStore } from "../lib/levels";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { VdoPeer } from "../lib/vdo";
import type { TileSlot } from "../lib/viewTiles";
import { SidebarMembers } from "./SidebarMembers";
import { Stage } from "./Stage";

const noop = () => {};
const count = (html: string, part: string) => html.split(part).length - 1;

const peer = (label: string | undefined, id: string) =>
  ({ uuid: id, streamID: id, label }) as VdoPeer;

function members(extra: Partial<Parameters<typeof SidebarMembers>[0]> = {}) {
  return renderToStaticMarkup(
    <SidebarMembers
      activeChannelId="general"
      selfName="Alex"
      selfLevelId={null}
      levelPeers={[]}
      peers={[peer("Maya", "m1")]}
      levelStore={createLevelStore()}
      onTogglePeerMute={noop}
      {...extra}
    />,
  );
}

const slot = (label: string, extra: Partial<TileSlot> = {}): TileSlot => ({
  streamID: label.toLowerCase(),
  label,
  isSelf: false,
  videoOn: true,
  present: true,
  ...extra,
}) as TileSlot;

function stage(extra: Partial<Parameters<typeof Stage>[0]> = {}) {
  return renderToStaticMarkup(
    <Stage
      channel={{ id: "general", name: "General", mode: "video" } as never}
      iframeSrc="https://vdo.ninja/?room=qa"
      tileSlots={[slot("Alex", { isSelf: true }), slot("Maya")]}
      onTogglePeerMute={noop}
      selfMic={{ muted: false, onToggle: noop }}
      {...extra}
    />,
  );
}

describe("mute button in the member list", () => {
  it("offers to mute a peer for me", () => {
    const html = members();
    expect(html).toContain('aria-label="Mute Maya for me"');
    expect(html).toContain('aria-pressed="false"');
  });

  it("shows a muted peer and offers to unmute", () => {
    const html = members({ peerVolumes: { maya: { volume: 1, muted: true } } });
    expect(html).toContain('aria-label="Unmute Maya for me"');
    expect(html).toContain("person-mute--on");
  });

  it("uses my own mic on my row, and only when a mic is possible", () => {
    expect(members({ selfMic: { muted: true, onToggle: noop } })).toContain(
      'aria-label="Unmute your mic"',
    );
    expect(members({ selfMic: null })).not.toContain("your mic");
  });

  it("has no button for a peer without a name: a mute is stored by name", () => {
    expect(members({ peers: [peer(undefined, "x1")] })).not.toContain("person-mute");
  });
});

describe("mute button on camera pictures", () => {
  it("puts one on each tile", () => {
    const html = stage({ tilesMode: true });
    expect(html).toContain('aria-label="Mute Maya for me"');
    expect(html).toContain('aria-label="Mute your mic"');
  });

  it("follows the picture positions in Stack", () => {
    const html = stage({ stackOverlay: true });
    expect(count(html, "stage__stack-slot")).toBe(2);
    expect(html).toContain("top:1.2%");
    expect(html).toContain("top:25.9%");
  });

  it("keeps a row's place but shows no button while its camera is off", () => {
    const html = stage({
      stackOverlay: true,
      tileSlots: [slot("Alex", { videoOn: false }), slot("Maya")],
    });
    expect(count(html, "stage__stack-slot")).toBe(1);
    expect(html).toContain("top:25.9%");
  });

  it("stays away from layouts where the pictures' places are unknown", () => {
    expect(stage()).not.toContain("person-mute");
  });

  it("skips shared screens", () => {
    const html = stage({ tilesMode: true, tileSlots: [slot("Maya (screen)")] });
    expect(html).not.toContain("person-mute");
  });
});

describe("someone who lost connection", () => {
  const lost = slot("Maya", { present: false, lostAt: Date.now() - 4000 });

  it.each([{ tilesMode: true }, { stackOverlay: true }])("shows the crow with a countdown in %o", (mode) => {
    const html = stage({ ...mode, tileSlots: [lost] });
    expect(count(html, 'class="lost-connection"')).toBe(1);
    expect(html).toMatch(/<strong>Maya<\/strong> lost connection/);
    expect(html).toMatch(/>(29|30)(<!-- -->)? s</);
  });

  it("stays in the member list as reconnecting, listed once", () => {
    for (const peers of [[], [peer("Maya", "maya")]]) {
      const html = members({ peers, lostPeers: [lost] });
      expect(count(html, "reconnecting")).toBe(1);
      expect(count(html, ">Maya<")).toBe(1);
    }
  });

  it("leaves the sound meter out while reconnecting, so the name fits", () => {
    const meters = (lostPeers: (typeof lost)[]) =>
      count(members({ peers: [peer("Maya", "maya")], lostPeers }), 'class="member__meter"');
    expect(meters([])).toBe(2);
    expect(meters([lost])).toBe(1);
  });
});

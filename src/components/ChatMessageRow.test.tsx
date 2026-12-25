import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatMessageRow, type ChatRowActions } from "./ChatMessageRow";

const actions: ChatRowActions = {
  openImage: vi.fn(),
  imageLoaded: vi.fn(),
  pushImage: vi.fn(),
  openHotBuild: vi.fn(),
  speak: vi.fn(),
};

const render = (text: string) =>
  renderToStaticMarkup(
    <ChatMessageRow
      message={{ id: 1, from: "Maya", text, self: false, time: 0 }}
      time24h
      speech="off"
      push="off"
      actions={actions}
    />,
  );

const TEXT = "Look ![A crow](https://pics.example.com/crow_(1).png)";

describe("ChatMessageRow of an old message", () => {
  const row = (via?: string) =>
    renderToStaticMarkup(
      <ChatMessageRow
        message={{ id: 1, from: "Me", text: "hi", self: false, time: 0, via }}
        time24h
        speech="off"
        push="off"
        actions={actions}
      />,
    );

  it("says whose copy it came from", () => {
    expect(row("Bella")).toContain("from Bella&#x27;s copy");
    expect(row()).not.toContain("copy");
  });
});

describe("ChatMessageRow picture links", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows a card with a button and loads nothing by itself", () => {
    const loadPictureLink = vi.fn();
    vi.stubGlobal("window", { crewDesktop: { loadPictureLink } });
    const html = render(TEXT);
    expect(html).toContain("A crow");
    expect(html).toContain("pics.example.com");
    expect(html).toContain(">Show picture</button>");
    expect(html).toContain('href="https://pics.example.com/crow_(1).png"');
    expect(html).not.toContain("![");
    expect(html).not.toMatch(/<img[^>]+src="https:/);
    expect(html).not.toContain("AI image");
    expect(loadPictureLink).not.toHaveBeenCalled();
  });

  it("shows only the link without the desktop app", () => {
    vi.stubGlobal("window", {});
    const html = render(TEXT);
    expect(html).toContain('href="https://pics.example.com/crow_(1).png"');
    expect(html).not.toContain("Show picture");
    expect(html).not.toContain("![");
  });
});

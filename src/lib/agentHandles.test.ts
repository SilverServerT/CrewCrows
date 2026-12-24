import { describe, expect, it } from "vitest";
import {
  agentAliasHandles,
  agentHandleFor,
  agentKindWord,
  previewAgentHandle,
  type HandleSource,
} from "./agentHandles";

let n = 0;
const make = (name: string, extra: Partial<HandleSource> = {}): HandleSource => ({
  id: `c${(n += 1)}`,
  name,
  kind: "llm",
  ...extra,
});
const image = (name: string, extra: Partial<HandleSource> = {}) =>
  make(name, { kind: "image", templateId: "gemini-image", ...extra });
const opencode = (name: string, extra: Partial<HandleSource> = {}) =>
  make(name, { kind: "agent", templateId: "opencode", ...extra });
const claude = (name: string) =>
  make(name, { kind: "agent", templateId: "claude-code" });

const handles = (list: HandleSource[]) => list.map((c) => agentHandleFor(c, list));

describe("automatic short names", () => {
  it("ends by what the bot does", () => {
    expect(
      handles([
        image("Gemini Free (image)"),
        make("Gemini Free (text)"),
        opencode("Builder"),
        claude("Reviewer"),
      ]),
    ).toEqual(["gemini-free-img", "gemini-free", "builder-code", "reviewer-code"]);
  });

  it("does not double an ending the name already has", () => {
    expect(
      handles([claude("Claude Code"), opencode("OpenCode"), image("Cat img")]),
    ).toEqual(["claude-code", "opencode", "cat-img"]);
  });

  it("stays inside the limit and keeps the ending", () => {
    const list = [
      image("Gemini image generation"),
      image("A very long picture maker name img"),
      make("Gemini image generation again and again"),
    ];
    const got = handles(list);
    expect(got[0]).toBe("gemini-image-generat-img");
    expect(got[1]).toBe("a-very-long-picture-img");
    expect(got.every((h) => h.length <= 24 && /^[a-z0-9][a-z0-9-]*$/.test(h))).toBe(true);
  });

  it("numbers further bots in list order", () => {
    const list = [image("Pix (a)"), image("Pix (b)"), image("Pix (c)")];
    expect(handles(list)).toEqual(["pix-img", "pix-img-2", "pix-img-3"]);
    const long = [image("Gemini image generation"), image("Gemini image generation (2)")];
    expect(handles(long)[1]).toBe("gemini-image-gener-img-2");
  });

  it("never changes a typed name and keeps others off it", () => {
    const list = [make("Pix"), make("Other", { agentHandle: "pix" })];
    expect(handles(list)).toEqual(["pix-2", "pix"]);
    expect(handles([image("Gemini", { agentHandle: "draw" })])).toEqual(["draw"]);
  });

  it("does not take another bot's full name", () => {
    expect(handles([make("Pix (text)"), make("pix")])).toEqual(["pix-2", "pix"]);
  });

  it("ignores connections that cannot be mentioned", () => {
    expect(handles([make("Pix", { kind: "mcp" }), make("Pix (x)")])[1]).toBe("pix");
  });
});

describe("old names", () => {
  it("still work when typed", () => {
    const list = [opencode("Builder")];
    expect(agentAliasHandles(list[0], list)).toEqual(["builder-code", "builder"]);
  });

  it("belong to whoever has that name now", () => {
    const list = [opencode("Builder (code)"), make("Builder (text)")];
    expect(agentAliasHandles(list[0], list)).toEqual(["builder-code"]);
    expect(agentAliasHandles(list[1], list)).toEqual(["builder"]);
  });

  it("include the legacy connection label of a renamed agent", () => {
    const list = [make("Ollama PC2", { agentName: "Crowly" })];
    expect(agentAliasHandles(list[0], list)).toEqual(["crowly", "ollama-pc2"]);
  });

  it("never add an alias to a picture bot, so an old habit costs nothing", () => {
    const list = [image("Gemini Free (image)")];
    expect(agentAliasHandles(list[0], list)).toEqual(["gemini-free-img"]);
  });
});

describe("form preview and kind", () => {
  it("shows the name the draft would get", () => {
    const list = [image("Pix (a)")];
    const draft = { name: "Pix (b)", kind: "image" as const };
    expect(previewAgentHandle(list, draft, null)).toBe("pix-img-2");
    expect(previewAgentHandle(list, draft, list[0].id)).toBe("pix-img");
  });

  it("names the kind in plain words", () => {
    expect(agentKindWord(image("a"))).toBe("pictures");
    expect(agentKindWord(opencode("a"))).toBe("code");
    expect(agentKindWord(claude("a"))).toBe("code");
    expect(agentKindWord(make("a"))).toBe("text");
  });
});

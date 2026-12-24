import { describe, expect, it } from "vitest";
import { agentHandleFor } from "./agentHandles";
import { resolveAgentJobConnection } from "./agentJobAuth";
import { connectionSharedDetail } from "./agentPresence";
import {
  addConnection,
  loadConnections,
  type ConnectionEntry,
  type ConnectionInput,
} from "./connections";
import { parseImageMention } from "./imageMention";
import { pictureConnections, pictureTwin, setPictureModel } from "./pictureBots";
import { sharedConnectionsForCrew } from "./sharedAgents";

const gemini: ConnectionEntry = {
  id: "g",
  name: "Gem",
  kind: "llm",
  url: "https://generativelanguage.googleapis.com/v1beta/openai",
  templateId: "gemini",
  model: "gemini-3.1-flash-lite",
  imageModel: "gemini-3.1-flash-image",
  enabled: true,
  shared: true,
};
const cloudflare: ConnectionEntry = {
  id: "cf",
  name: "CF",
  kind: "llm",
  url: "https://api.cloudflare.com/client/v4/accounts/abc123/ai/v1",
  templateId: "cloudflare-ai",
  imageModel: "@cf/black-forest-labs/flux-1-schnell",
  enabled: true,
};

describe("stored entries", () => {
  const load = (entry: object) =>
    loadConnections({
      getItem: () => JSON.stringify([entry]),
      setItem: () => {},
      removeItem: () => {},
    });

  it("old ones stay as they were", () => {
    const { imageModel: _unused, shared: _shared, enabled: _on, ...old } = gemini;
    expect(load(old)).toEqual([old]);
  });

  it("keeps the picture model only where a provider has both", () => {
    expect(load(gemini)[0].imageModel).toBe("gemini-3.1-flash-image");
    expect(load({ ...gemini, templateId: "openai" })[0].imageModel).toBeUndefined();
    const input: ConnectionInput = { ...gemini, imageModel: 3 as never };
    expect(addConnection([], input).ok).toBe(false);
  });
});

describe("where the key goes", () => {
  it("builds the picture address from fixed values on the same host", () => {
    expect(pictureTwin(gemini)).toMatchObject({
      kind: "image",
      templateId: "gemini-image",
      url: "https://generativelanguage.googleapis.com",
      model: "gemini-3.1-flash-image",
    });
    expect(pictureTwin(cloudflare)).toMatchObject({
      templateId: "cloudflare-image",
      url: "https://api.cloudflare.com/client/v4/accounts/abc123",
    });
  });

  it.each([
    "https://proxy.example/v1beta/openai",
    "http://generativelanguage.googleapis.com/v1beta/openai",
    "https://generativelanguage.googleapis.com.evil.test/v1beta/openai",
  ])("gives no picture bot for %s", (url) => {
    expect(pictureTwin({ ...gemini, url })).toBeNull();
  });

  it.each([
    "https://api.cloudflare.com/client/v4/accounts/YOUR_ACCOUNT_ID",
    "https://api.cloudflare.com.evil.test/client/v4/accounts/abc",
    "https://gateway.example/accounts/abc",
    "https://api.cloudflare.com/client/v4/accounts/abc/../x",
  ])("gives no picture bot for %s", (url) => {
    expect(pictureTwin({ ...cloudflare, url })).toBeNull();
  });
});

describe("two names, one connection", () => {
  const all = [gemini, cloudflare];

  it("adds -img to the text name, typed or not", () => {
    const [g] = pictureConnections(all);
    expect(agentHandleFor(gemini, all)).toBe("gem");
    expect(agentHandleFor(g, all)).toBe("gem-img");
    const typed = [{ ...gemini, agentHandle: "draw" }];
    expect(agentHandleFor(pictureConnections(typed)[0], typed)).toBe("draw-img");
  });

  it("never shares or announces the picture bot", () => {
    expect(sharedConnectionsForCrew(all, "crew")).toEqual([gemini]);
    const detail = connectionSharedDetail(gemini, all);
    expect(detail).not.toContain("-img");
    expect(detail).not.toContain("flash-image");
    const run = resolveAgentJobConnection(
      { jobId: "j", from: "Bob", origin: "Bob", agent: "gem-img", prompt: "x", hops: 0, ts: 1 },
      {
        local: false,
        selfName: "Me",
        crewId: "crew",
        agentShare: { enabled: true, connectionId: "g", crewId: "" },
        connections: all,
      },
    );
    expect(run).toBeUndefined();
  });

  it("is reached by its short name only", () => {
    expect(parseImageMention("@gem-img a crow", all, "Me")).toMatchObject({
      kind: "picture",
      prompt: "a crow",
    });
    expect(parseImageMention("@Gem a crow", all, "Me")).toBeNull();
  });

  it("changes only the model of the bot that was named", () => {
    expect(
      parseImageMention("@gem-img use gemini-3-pro-image", all, "Me"),
    ).toMatchObject({ kind: "model", model: "gemini-3-pro-image" });
    const changed = setPictureModel(all, "g", "gemini-3-pro-image");
    expect(changed?.[0]).toMatchObject({
      model: "gemini-3.1-flash-lite",
      imageModel: "gemini-3-pro-image",
    });
  });
});

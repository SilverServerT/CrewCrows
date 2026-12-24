import { describe, expect, it } from "vitest";
import type { ChatEntry } from "./chatHistory";
import { chatRowState, type ChatRowContext } from "./chatRow";

const text: ChatEntry = { id: 1, text: "hello", from: "Maya", self: false, time: 1 };
const picture: ChatEntry = { ...text, id: 2, text: "", image: "crew-image://a" };
const build: ChatEntry = {
  ...text,
  id: 3,
  hotBuild: { from: "Maya", topic: "demo", buildId: "b1" } as ChatEntry["hotBuild"],
};
const idle: ChatRowContext = {
  canSpeak: true,
  speakingMessageId: null,
  canPush: true,
  pushingImageId: null,
  hotBuildState: {},
};

describe("chatRowState", () => {
  it("only changes the row that is spoken", () => {
    const speaking = { ...idle, speakingMessageId: 1 };
    expect(chatRowState(text, idle).speech).toBe("ready");
    expect(chatRowState(text, speaking).speech).toBe("speaking");
    expect(chatRowState({ ...text, id: 9 }, speaking)).toEqual(
      chatRowState({ ...text, id: 9 }, idle),
    );
  });

  it("offers speech only for spoken text on a device that can speak", () => {
    expect(chatRowState(text, { ...idle, canSpeak: false }).speech).toBe("off");
    expect(chatRowState({ ...text, text: "  " }, idle).speech).toBe("off");
    expect(chatRowState(build, idle).speech).toBe("off");
    expect(chatRowState({ ...text, system: true }, idle).speech).toBe("off");
  });

  it("marks the pushed picture busy, blocks other pictures and skips text", () => {
    const pushing = { ...idle, pushingImageId: 2 };
    expect(chatRowState(picture, idle).push).toBe("ready");
    expect(chatRowState(picture, pushing).push).toBe("busy");
    expect(chatRowState({ ...picture, id: 8 }, pushing).push).toBe("blocked");
    expect(chatRowState(picture, { ...idle, canPush: false }).push).toBe("off");
    expect(chatRowState(text, pushing).push).toBe("off");
  });

  it("gives a build card its own state and nothing to other rows", () => {
    const states = { ...idle, hotBuildState: { "Maya:demo": "sync needed" } };
    expect(chatRowState(build, idle).hotState).toBeUndefined();
    expect(chatRowState(build, states).hotState).toBe("sync needed");
    expect(chatRowState(text, states)).toEqual(chatRowState(text, idle));
  });
});

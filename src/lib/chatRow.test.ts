import { describe, expect, it } from "vitest";
import type { ChatEntry } from "./chatHistory";
import { chatRowState, type ChatRowContext } from "./chatRow";

const text: ChatEntry = { id: 1, text: "hello", from: "Maya", self: false, time: 1 };
const idle: ChatRowContext = {
  canSpeak: true,
  speakingMessageId: null,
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
    expect(chatRowState({ ...text, system: true }, idle).speech).toBe("off");
  });
});

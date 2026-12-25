import { expect, it } from "vitest";
import { loadChatHistory, saveChatHistory, type ChatEntry } from "./chatHistory";

const LIMIT = 5_242_880;
function limitedStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    removeItem: (key: string) => void data.delete(key),
    setItem: (key: string, value: string) => {
      if (key.length + value.length > LIMIT) throw new Error("QuotaExceededError");
      data.set(key, value);
    },
  };
}
const messages = (count: number): ChatEntry[] =>
  Array.from({ length: count }, (_, i) => ({
    id: i + 1, text: "x".repeat(8000), from: "Agent", self: false, time: i + 1,
  }));

it("keeps saving new messages when storage is full", () => {
  const storage = limitedStorage();
  for (let room = 0; room < 8; room += 1) {
    saveChatHistory(`crew:${room}`, messages(100), storage);
  }
  const last = loadChatHistory("crew:7", storage);
  expect(last.at(-1)?.id).toBe(100);
});

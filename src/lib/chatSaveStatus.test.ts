import { beforeEach, expect, it } from "vitest";
import {
  loadChatHistory,
  saveChatHistory,
  type ChatEntry,
} from "./chatHistory";
import { chatSaveStatus } from "./chatSaveStatus";

function limitedStorage(limit: number) {
  const data = new Map<string, string>();
  return {
    limit,
    getItem: (key: string) => data.get(key) ?? null,
    removeItem: (key: string) => void data.delete(key),
    setItem(key: string, value: string) {
      if (key.length + value.length > this.limit) {
        throw new DOMException("full", "QuotaExceededError");
      }
      data.set(key, value);
    },
  };
}

const message = (id: number): ChatEntry => ({
  id,
  text: "x".repeat(200),
  from: "Maya",
  self: false,
  time: id,
});

beforeEach(() => chatSaveStatus.report(true));

it("keeps what was saved and says so when storage is full", () => {
  const storage = limitedStorage(1000);
  saveChatHistory("crew:a", [message(1), message(2)], storage);
  expect(chatSaveStatus.showsTrouble()).toBe(false);

  saveChatHistory("crew:b", [message(3), message(4), message(5)], storage);
  expect(chatSaveStatus.showsTrouble()).toBe(true);
  expect(loadChatHistory("crew:a", storage).map((e) => e.id)).toEqual([1, 2]);
  expect(loadChatHistory("crew:b", storage)).toEqual([]);
});

it("ends the notice once saving works again", () => {
  const storage = limitedStorage(100);
  saveChatHistory("crew:a", [message(1)], storage);
  expect(chatSaveStatus.showsTrouble()).toBe(true);
  storage.limit = 10_000;
  saveChatHistory("crew:a", [message(1)], storage);
  expect(chatSaveStatus.showsTrouble()).toBe(false);
});

it("stays away after a dismissal until saving worked in between", () => {
  chatSaveStatus.report(false);
  chatSaveStatus.dismiss();
  chatSaveStatus.report(false);
  expect(chatSaveStatus.showsTrouble()).toBe(false);
  chatSaveStatus.report(true);
  chatSaveStatus.report(false);
  expect(chatSaveStatus.showsTrouble()).toBe(true);
});

it("tells listeners after the current work, never during it", async () => {
  let calls = 0;
  const stop = chatSaveStatus.subscribe(() => (calls += 1));
  chatSaveStatus.report(false);
  // Chat is saved while React renders, when no other part may be updated.
  expect(calls).toBe(0);
  await Promise.resolve();
  expect(calls).toBe(1);
  stop();
});

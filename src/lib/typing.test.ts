import { expect, it } from "vitest";
import { stillTyping, typingLabel } from "./typing";

it("names who is typing, never yourself", () => {
  expect(typingLabel({ Ann: 1 }, "Ann")).toBeNull();
  expect(typingLabel({ Ann: 1, Bella: 1 }, "Ann")).toBe("Bella is typing…");
  expect(typingLabel({ Bella: 1, Carl: 1, Dan: 1 }, "Ann")).toBe("Bella and 2 more typing…");
});

it("forgets people after their time, and keeps the object when nobody left", () => {
  const users = { Bella: 100, Carl: 200 };
  expect(stillTyping(users, 100)).toEqual({ Carl: 200 });
  expect(stillTyping(users, 99)).toBe(users);
});

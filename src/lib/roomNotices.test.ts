import { expect, it } from "vitest";
import { busierRoom } from "./roomNotices";

it("names the first other room that got busier", () => {
  expect(busierRoom({ a: 1 }, { a: 1, b: 1 }, "a")).toEqual({ id: "b", count: 1 });
  expect(busierRoom({ a: 1, b: 2 }, { a: 1, b: 3, c: 1 }, null)).toEqual({ id: "b", count: 3 });
});

it("says nothing about your own room, fewer people or no change", () => {
  expect(busierRoom({ a: 1 }, { a: 4 }, "a")).toBeNull();
  expect(busierRoom({ a: 3, b: 1 }, { a: 2, b: 1 }, null)).toBeNull();
});

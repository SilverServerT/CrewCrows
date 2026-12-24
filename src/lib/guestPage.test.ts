import { describe, expect, it } from "vitest";
import { createGuestPage } from "./guestPage";

const frame = {};
const joined = () => {
  const page = createGuestPage();
  page.show(frame, "a");
  expect(page.signal(true)).toBe(true);
  return page;
};

describe("which guest page may report Connected", () => {
  it("trusts the first page of a frame at once", () => {
    const page = createGuestPage();
    expect(page.show(frame, "a")).toBe(false);
    expect(page.signal(false)).toBe(true);
  });

  it("ignores the old page until the new one has loaded", () => {
    const page = joined();
    expect(page.show(frame, "b")).toBe(true);
    expect(page.signal(false)).toBe(false);
    expect(page.load()).toBe(false);
    expect(page.signal(false)).toBe(true);
  });

  it("keeps a join that the new page reports before its load event", () => {
    const page = joined();
    page.show(frame, "b");
    expect(page.signal(true)).toBe(false);
    expect(page.load()).toBe(true);
  });

  it("does not keep a join that may come from a page still joining", () => {
    const page = createGuestPage();
    page.show(frame, "a");
    page.show(frame, "b");
    expect(page.signal(true)).toBe(false);
    expect(page.load()).toBe(false);
  });

  it("does not wait for a new frame: old messages cannot reach it", () => {
    const page = joined();
    expect(page.show({}, "b")).toBe(true);
    expect(page.signal(false)).toBe(true);
  });

  it("reports nothing new for the same frame and address", () => {
    const page = joined();
    expect(page.show(frame, "a")).toBe(false);
  });

  it("does not hold back a popped-out guest, which has no frame", () => {
    const page = joined();
    page.show(null, null);
    expect(page.signal(false)).toBe(true);
  });
});

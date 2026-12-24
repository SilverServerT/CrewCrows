import { describe, expect, it, vi } from "vitest";
import { handleDialogKey } from "./dialogKeys";

const press = (key: string, repeat = false) => {
  const onClose = vi.fn();
  handleDialogKey({ key, repeat } as KeyboardEvent, null, onClose);
  return onClose;
};

describe("popup keys", () => {
  it("closes on Escape", () => {
    expect(press("Escape")).toHaveBeenCalledTimes(1);
  });

  it("ignores the repeats of a held Escape", () => {
    expect(press("Escape", true)).not.toHaveBeenCalled();
  });

  it("leaves other keys alone", () => {
    expect(press("Enter")).not.toHaveBeenCalled();
  });
});

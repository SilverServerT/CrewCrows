import { describe, expect, it } from "vitest";
import { createChatEcho } from "./chatEcho";

const T = 1_000_000;
const pipe = (text: string, uid = "u1", from = "Bella") => ({ text, from, uid });
const native = (text: string, from = "Bella") => ({ text, from });

describe("own echoes", () => {
  it("drops own text for three seconds, not from others or later", () => {
    const echo = createChatEcho();
    echo.noteSentText("hi", T);
    expect(echo.isOwnEcho(native("hi", "Ann"), "Ann", T + 2_999)).toBe(true);
    expect(echo.isOwnEcho(native("hi", "Ann"), "Ann", T + 3_000)).toBe(false);
    expect(echo.isOwnEcho(native("hi"), "Ann", T + 10)).toBe(false);
  });

  it("drops each own picture once, also after a reset", () => {
    const echo = createChatEcho();
    const image = { text: "", from: "Ann", image: "data:image/png;base64,AA" };
    echo.noteSentImage(image.image, T);
    echo.reset();
    expect(echo.isOwnEcho(image, "Ann", T + 100)).toBe(true);
    expect(echo.isOwnEcho(image, "Ann", T + 200)).toBe(false);
  });
});

describe("two copies of one message", () => {
  it("shows ours and drops VDO's when ours is first", () => {
    const echo = createChatEcho();
    expect(echo.receive(pipe("hi"), T).kind).toBe("show");
    expect(echo.receive(native("hi"), T + 50).kind).toBe("drop");
    expect(echo.receive(native("hi"), T + 60).kind).toBe("show");
  });

  it("gives VDO's row the uid when VDO's is first", () => {
    const echo = createChatEcho();
    expect(echo.receive(native("hi"), T).kind).toBe("show");
    echo.noteShown(native("hi"), 7, T);
    expect(echo.receive(pipe("hi"), T + 50)).toEqual({ kind: "upgrade", id: 7 });
    expect(echo.receive(pipe("hi", "u2"), T + 60).kind).toBe("show");
  });

  it("counts: the same text twice gives two rows", () => {
    const echo = createChatEcho();
    const kinds = [pipe("ok", "a"), pipe("ok", "b"), native("ok"), native("ok"), native("ok")]
      .map((m) => echo.receive(m, T).kind);
    expect(kinds).toEqual(["show", "show", "drop", "drop", "show"]);
  });

  it("no longer pairs copies more than ten seconds apart", () => {
    const echo = createChatEcho();
    echo.receive(pipe("hi"), T);
    expect(echo.receive(native("hi"), T + 10_001).kind).toBe("show");
  });

  it("keeps the same text of two people apart", () => {
    const echo = createChatEcho();
    echo.receive(pipe("hi"), T);
    expect(echo.receive(native("hi", "Carl"), T).kind).toBe("show");
  });

  it("never pairs pictures with a caption", () => {
    const echo = createChatEcho();
    const image = { text: "look", from: "Bella", image: "data:x", uid: "u" };
    expect(echo.receive(image, T).kind).toBe("show");
    expect(echo.receive(native("look"), T).kind).toBe("show");
  });
});

import { describe, expect, it, vi } from "vitest";
import {
  buildCloudWhisperHttpBase,
  buildCloudWhisperSocketUrl,
  createCloudWhisperAck,
  moveCloudWhisper,
  normalizeCloudWhisperUrl,
  parseCloudWhisperMessage,
} from "./cloudWhisper";

describe("moveCloudWhisper", () => {
  const off = { enabled: false, url: "", token: "" };
  const on = { enabled: true, url: "wss://a.example", token: "made-up" };
  type Saved = typeof on & { keyRoom?: string };
  function store(rooms: Record<string, Saved>, canSave = true) {
    return {
      rooms,
      getCloudWhisper: async (room: string) => ({
        ok: true as const,
        room,
        ...(rooms[room] ?? off),
      }),
      setCloudWhisper: async (room: string, opts: Saved) => {
        if (!canSave) return { ok: false as const, error: "disk full" };
        rooms[room] = opts;
        return { ok: true as const, room, ...opts };
      },
    };
  }

  it("takes the setting along to the new room and clears the old one", async () => {
    const desktop = store({ old: on });
    expect(await moveCloudWhisper(desktop, "old", "new")).toBe("moved");
    // The service knows the key by the room it was made for.
    expect(desktop.rooms).toEqual({ old: off, new: { ...on, keyRoom: "old" } });
  });

  it("still knows the first room after a second replacement", async () => {
    const desktop = store({ old: on });
    await moveCloudWhisper(desktop, "old", "new");
    await moveCloudWhisper(desktop, "new", "newer");
    expect(desktop.rooms.newer).toEqual({ ...on, keyRoom: "old" });
  });

  it("does nothing when whispers were never set up", async () => {
    const desktop = store({});
    expect(await moveCloudWhisper(desktop, "old", "new")).toBe("none");
    expect(desktop.rooms).toEqual({});
  });

  it("keeps the old setting when the new one cannot be saved", async () => {
    const desktop = store({ old: on }, false);
    expect(await moveCloudWhisper(desktop, "old", "new")).toBe("failed");
    expect(desktop.rooms).toEqual({ old: on });
  });
});

describe("createCloudWhisperAck", () => {
  it("sends the ack only when called, and only on an open socket", () => {
    const socket: { readyState: 1 | 3; send: (data: string) => void } = {
      readyState: 1,
      send: vi.fn(),
    };
    const ack = createCloudWhisperAck(socket, "job-1");
    expect(socket.send).not.toHaveBeenCalled();
    ack();
    expect(socket.send).toHaveBeenCalledWith('{"type":"ack","id":"job-1"}');
    socket.readyState = 3;
    ack();
    expect(socket.send).toHaveBeenCalledTimes(1);
  });
});

describe("normalizeCloudWhisperUrl", () => {
  it("maps http/https to ws/wss", () => {
    expect(normalizeCloudWhisperUrl("https://crew.example.com")).toBe(
      "wss://crew.example.com",
    );
    expect(normalizeCloudWhisperUrl("wss://crew.example.com")).toBe(
      "wss://crew.example.com",
    );
  });

  it("takes an unencrypted address only for this computer itself", () => {
    for (const host of ["127.0.0.1:8787", "localhost:8787", "[::1]:8787"]) {
      expect(normalizeCloudWhisperUrl(`http://${host}`)).toBe(`ws://${host}`);
      expect(normalizeCloudWhisperUrl(`ws://${host}`)).toBe(`ws://${host}`);
    }
    for (const host of ["crew.example.com", "192.168.1.5", "localhost.example.com"]) {
      expect(normalizeCloudWhisperUrl(`http://${host}`)).toBe("");
      expect(normalizeCloudWhisperUrl(`ws://${host}`)).toBe("");
    }
  });

  it("strips trailing slash and /crew suffix", () => {
    expect(normalizeCloudWhisperUrl("https://crew.example.com/")).toBe(
      "wss://crew.example.com",
    );
    expect(normalizeCloudWhisperUrl("https://crew.example.com/crew")).toBe(
      "wss://crew.example.com",
    );
    expect(normalizeCloudWhisperUrl("https://crew.example.com/crew/")).toBe(
      "wss://crew.example.com",
    );
    expect(normalizeCloudWhisperUrl("https://crew.example.com/base/crew")).toBe(
      "wss://crew.example.com/base",
    );
    expect(normalizeCloudWhisperUrl("  http://127.0.0.1:8787/  ")).toBe(
      "ws://127.0.0.1:8787",
    );
  });

  it("rejects invalid URLs and embedded credentials", () => {
    expect(normalizeCloudWhisperUrl("")).toBe("");
    expect(normalizeCloudWhisperUrl("   ")).toBe("");
    expect(normalizeCloudWhisperUrl("ftp://crew.example.com")).toBe("");
    expect(normalizeCloudWhisperUrl("not-a-url")).toBe("");
    expect(normalizeCloudWhisperUrl("https://user:pass@crew.example.com")).toBe(
      "",
    );
    expect(normalizeCloudWhisperUrl("https://user@crew.example.com")).toBe("");
    expect(normalizeCloudWhisperUrl(null)).toBe("");
    expect(normalizeCloudWhisperUrl(`https://a.com/${"x".repeat(513)}`)).toBe(
      "",
    );
  });
});

describe("buildCloudWhisperSocketUrl", () => {
  it("appends /crew to the normalized base", () => {
    expect(buildCloudWhisperSocketUrl("https://crew.example.com/crew/")).toBe(
      "wss://crew.example.com/crew",
    );
    expect(buildCloudWhisperSocketUrl("http://127.0.0.1:8787/base")).toBe(
      "ws://127.0.0.1:8787/base/crew",
    );
    expect(buildCloudWhisperSocketUrl("not a url")).toBe("");
  });
});

describe("buildCloudWhisperHttpBase", () => {
  it("returns an HTTP(S) base for agent HTTP/MCP endpoints", () => {
    expect(buildCloudWhisperHttpBase("https://crew.example.com/crew/")).toBe(
      "https://crew.example.com",
    );
    expect(buildCloudWhisperHttpBase("wss://crew.example.com")).toBe(
      "https://crew.example.com",
    );
    expect(buildCloudWhisperHttpBase("http://127.0.0.1:8787/base")).toBe(
      "http://127.0.0.1:8787/base",
    );
    expect(buildCloudWhisperHttpBase("not a url")).toBe("");
  });
});

describe("parseCloudWhisperMessage", () => {
  it("parses valid whisper messages with defaults", () => {
    const parsed = parseCloudWhisperMessage(
      JSON.stringify({
        type: "whisper",
        job: {
          id: "w-1",
          text: "  Build finished  ",
          ts: 1234,
        },
      }),
    );
    expect(parsed).toEqual({
      type: "whisper",
      job: {
        id: "w-1",
        text: "Build finished",
        public: false,
        ts: 1234,
      },
    });
  });

  it("preserves optional sender/channelId/public", () => {
    const parsed = parseCloudWhisperMessage({
      type: "whisper",
      job: {
        id: "w-2",
        text: "Hello",
        public: true,
        sender: "  home-assistant  ",
        channelId: "general",
        ts: 99,
      },
    });
    expect(parsed).toEqual({
      type: "whisper",
      job: {
        id: "w-2",
        text: "Hello",
        public: true,
        sender: "home-assistant",
        channelId: "general",
        ts: 99,
      },
    });
  });

  it("drops invalid whisper jobs", () => {
    const baseJob = { id: "w-1", text: "hi", ts: 1 };
    const badJobs = [
      { ...baseJob, id: "" },
      { ...baseJob, id: "x".repeat(129) },
      { ...baseJob, text: "" },
      { ...baseJob, text: "   " },
      { ...baseJob, text: "x".repeat(2501) },
      { ...baseJob, public: "yes" },
      { ...baseJob, sender: 42 },
      { ...baseJob, channelId: "bad channel" },
      { ...baseJob, channelId: "" },
      { ...baseJob, ts: 0 },
      { ...baseJob, ts: -1 },
      { ...baseJob, ts: Number.NaN },
      { ...baseJob, ts: Number.POSITIVE_INFINITY },
      { ...baseJob, ts: "1" },
    ];
    for (const job of badJobs) {
      expect(parseCloudWhisperMessage({ type: "whisper", job })).toBeNull();
    }
    expect(parseCloudWhisperMessage({ type: "whisper" })).toBeNull();
    expect(parseCloudWhisperMessage({ type: "whisper", job: [] })).toBeNull();
  });

  it("parses ready, ack, pong, and error messages", () => {
    expect(
      parseCloudWhisperMessage({
        type: "ready",
        ownerName: "  Alice  ",
        crewId: "room-a",
      }),
    ).toEqual({ type: "ready", ownerName: "Alice", crewId: "room-a" });
    expect(parseCloudWhisperMessage({ type: "ready" })).toEqual({
      type: "ready",
    });
    expect(parseCloudWhisperMessage({ type: "ack", id: "w-1" })).toEqual({
      type: "ack",
      id: "w-1",
    });
    expect(parseCloudWhisperMessage({ type: "ack", id: "" })).toBeNull();
    expect(parseCloudWhisperMessage({ type: "pong" })).toEqual({
      type: "pong",
    });
    expect(parseCloudWhisperMessage({ type: "error", error: "nope" })).toEqual({
      type: "error",
      error: "nope",
    });
    expect(parseCloudWhisperMessage({ type: "error" })).toEqual({
      type: "error",
    });
  });

  it("parses image jobs with optional captions and rejects invalid image data", () => {
    const png =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    expect(
      parseCloudWhisperMessage({
        type: "whisper",
        job: {
          id: "w-img",
          text: "  caption  ",
          image: png,
          imageName: "gen.png",
          prompt: `  ${"p".repeat(700)}  `,
          model: " flux ",
          sender: "Agent",
          ts: 1234,
        },
      }),
    ).toEqual({
      type: "whisper",
      job: {
        id: "w-img",
        text: "caption",
        public: false,
        image: png,
        imageName: "gen.png",
        prompt: "p".repeat(600),
        model: "flux",
        sender: "Agent",
        ts: 1234,
      },
    });
    expect(
      parseCloudWhisperMessage({
        type: "whisper",
        job: { id: "w-img2", text: "", image: png, ts: 1 },
      }),
    ).toMatchObject({ type: "whisper", job: { image: png, text: "" } });
    expect(
      parseCloudWhisperMessage({
        type: "whisper",
        job: { id: "w-bad", text: "", image: "data:text/html;base64,AAAA", ts: 1 },
      }),
    ).toBeNull();
    expect(
      parseCloudWhisperMessage({
        type: "whisper",
        job: { id: "w-bad2", text: "", image: "data:image/png;base64," + "A".repeat(400_001), ts: 1 },
      }),
    ).toBeNull();
  });

  it("rejects malformed input", () => {
    expect(parseCloudWhisperMessage("not json")).toBeNull();
    expect(parseCloudWhisperMessage(null)).toBeNull();
    expect(parseCloudWhisperMessage([])).toBeNull();
    expect(parseCloudWhisperMessage({})).toBeNull();
    expect(parseCloudWhisperMessage({ type: "unknown" })).toBeNull();
    expect(parseCloudWhisperMessage({ type: 1 })).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import {
  clearChatHistory,
  loadChatHistory,
  nextChatEntryId,
  saveChatHistory,
  type ChatEntry,
  type ChatStorage,
} from "./chatHistory";

function fakeStorage(): ChatStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

const entry = (id: number, text = "hi", extra: Partial<ChatEntry> = {}): ChatEntry => ({
  id,
  text,
  from: "Tester",
  self: true,
  time: 1000 + id,
  ...extra,
});

describe("chat history storage", () => {
  it("round-trips per channel", () => {
    const s = fakeStorage();
    saveChatHistory("general", [entry(1, "one"), entry(2, "two")], s);
    saveChatHistory("afk", [entry(1, "afk one")], s);
    expect(loadChatHistory("general", s).map((e) => e.text)).toEqual(["one", "two"]);
    expect(loadChatHistory("afk", s).map((e) => e.text)).toEqual(["afk one"]);
    expect(loadChatHistory("hangout", s)).toEqual([]);
  });

  it("caps at the last 100 entries per channel", () => {
    const s = fakeStorage();
    const many = Array.from({ length: 150 }, (_, i) => entry(i + 1, `m${i + 1}`));
    saveChatHistory("general", many, s);
    const loaded = loadChatHistory("general", s);
    expect(loaded).toHaveLength(100);
    expect(loaded[0]?.text).toBe("m51");
    expect(loaded.at(-1)?.text).toBe("m150");
  });

  it("does not persist oversize images but keeps small ones", () => {
    const s = fakeStorage();
    saveChatHistory(
      "general",
      [
        entry(1, "", { image: "data:image/jpeg;base64," + "A".repeat(70_000), imageName: "big.jpg" }),
        entry(2, "", { image: "data:image/jpeg;base64,AAAA", imageName: "small.jpg" }),
        entry(3, "text still saved"),
      ],
      s,
    );
    const loaded = loadChatHistory("general", s);
    expect(loaded.map((e) => e.id)).toEqual([2, 3]);
  });

  it("caps oversize stored blobs on load", () => {
    const s = fakeStorage();
    const many = Array.from({ length: 150 }, (_, i) => entry(i + 1, `m${i + 1}`));
    s.setItem("crew.chatHistory.v1", JSON.stringify({ general: many }));
    const loaded = loadChatHistory("general", s);
    expect(loaded).toHaveLength(100);
    expect(loaded[0]?.text).toBe("m51");
    expect(loaded.at(-1)?.text).toBe("m150");
  });

  it("clears one channel's history without touching others", () => {
    const s = fakeStorage();
    saveChatHistory("general", [entry(1)], s);
    saveChatHistory("voice", [entry(2)], s);
    clearChatHistory("general", s);
    expect(loadChatHistory("general", s)).toEqual([]);
    expect(loadChatHistory("voice", s)).toHaveLength(1);
    // Clearing a missing channel is a no-op.
    clearChatHistory("missing", s);
    expect(loadChatHistory("voice", s)).toHaveLength(1);
  });

  it("drops legacy Agent error status lines on load and save", () => {
    const s = fakeStorage();
    const errorEntry = entry(1, "Agent error: The agent didn't answer in time.", {
      from: "Owner",
      self: false,
      agent: { name: "Ollama6gb", handle: "ollama6gb", model: "qwen3:8b" },
    });
    const normal = entry(2, "Alive and cawing.", {
      from: "Owner",
      self: false,
      agent: { name: "OpenCrow", handle: "opencrow" },
    });
    const typedByOwner = entry(3, "Agent error: just chatting");
    s.setItem(
      "crew.chatHistory.v1",
      JSON.stringify({ general: [errorEntry, normal, typedByOwner] }),
    );
    expect(loadChatHistory("general", s).map((e) => e.id)).toEqual([2, 3]);
    saveChatHistory("general", [errorEntry, normal], s);
    expect(loadChatHistory("general", s).map((e) => e.id)).toEqual([2]);
  });

  it("survives corrupt storage", () => {
    const s = fakeStorage();
    s.setItem("crew.chatHistory.v1", "{not json");
    expect(loadChatHistory("general", s)).toEqual([]);
    s.setItem("crew.chatHistory.v1", JSON.stringify({ general: [{ nope: 1 }, entry(5)] }));
    expect(loadChatHistory("general", s)).toEqual([entry(5)]);
  });
});

describe("AI image metadata", () => {
  it("round-trips aiImage attribution on persisted chat entries", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    const entry: ChatEntry = {
      id: 1,
      text: "",
      from: "Owner",
      self: true,
      time: 1000,
      image: "data:image/jpeg;base64,AAAA",
      imageName: "cloudflare-1.jpg",
      aiImage: {
        prompt: "a clever crow",
        connection: "Cloudflare Free (image)",
        model: "@cf/black-forest-labs/flux-1-schnell",
      },
    };
    saveChatHistory("ch1", [entry], storage);
    const loaded = loadChatHistory("ch1", storage);
    expect(loaded[0]?.aiImage).toEqual(entry.aiImage);
  });
});

describe("uid and system schema fields", () => {
  it("round-trips valid uid and system fields and keeps legacy entries valid", () => {
    const s = fakeStorage();
    saveChatHistory(
      "general",
      [
        entry(1, "legacy"),
        entry(2, "tagged", { uid: "u-1:abc.def_2" }),
        entry(3, "Bella joined General", { system: true }),
        entry(4, "@ollama models", { private: true }),
      ],
      s,
    );
    const loaded = loadChatHistory("general", s);
    expect(loaded[0]).toEqual(entry(1, "legacy"));
    expect(loaded[0]?.uid).toBeUndefined();
    expect(loaded[0]?.system).toBeUndefined();
    expect(loaded[1]?.uid).toBe("u-1:abc.def_2");
    expect(loaded[2]?.system).toBe(true);
    expect(loaded[3]?.private).toBe(true);
    expect(loaded.map((e) => e.id)).toEqual([1, 2, 3, 4]);
  });

  it("drops invalid uid/system values without discarding the entry", () => {
    const s = fakeStorage();
    s.setItem(
      "crew.chatHistory.v1",
      JSON.stringify({
        general: [
          entry(1, "bad uid", { uid: "has space" }),
          entry(2, "too long uid", { uid: "a".repeat(97) }),
          entry(3, "false system", { system: false, uid: "ok-uid" }),
          entry(4, "empty uid", { uid: "" }),
        ],
      }),
    );
    const loaded = loadChatHistory("general", s);
    expect(loaded).toHaveLength(4);
    expect(loaded[0]?.uid).toBeUndefined();
    expect(loaded[1]?.uid).toBeUndefined();
    expect(loaded[2]?.uid).toBe("ok-uid");
    expect(loaded[2]?.system).toBeUndefined();
    expect(loaded[3]?.uid).toBeUndefined();
  });
});

describe("nextChatEntryId", () => {
  it("continues after the ids stored in a channel not opened yet", () => {
    const s = fakeStorage();
    saveChatHistory("dev", [entry(1), entry(41), entry(7)], s);
    // Only two ids were used since the app started.
    expect(nextChatEntryId(2, loadChatHistory("dev", s))).toBe(42);
  });

  it("never returns an id already used in this session", () => {
    expect(nextChatEntryId(50, [entry(3)])).toBe(51);
    expect(nextChatEntryId(0, [])).toBe(1);
  });

  it("ignores stored ids that cannot be counted up from", () => {
    expect(nextChatEntryId(0, [entry(1e300), entry(2.5), entry(4)])).toBe(5);
  });
});

describe("stored image validation", () => {
  it("persists crew-image refs and rejects unbounded inline or remote images", () => {
    const s = new Map<string, string>();
    const storage = {
      getItem: (k: string) => s.get(k) ?? null,
      setItem: (k: string, v: string) => void s.set(k, v),
      removeItem: (k: string) => void s.delete(k),
    };
    const ref = `crew-image://local/${"a".repeat(64)}.png`;
    saveChatHistory("ch", [entry(1, "", { image: ref, imageName: "x.png" })], storage);
    expect(loadChatHistory("ch", storage)[0]?.image).toBe(ref);
    const raw = JSON.parse(s.get("crew.chatHistory.v1")!);
    raw.ch = [
      entry(2, "", { image: "https://evil.example/x.png" }),
      entry(3, "", { image: "data:image/jpeg;base64," + "A".repeat(70_000) }),
      entry(4, "ok"),
    ];
    s.set("crew.chatHistory.v1", JSON.stringify(raw));
    expect(loadChatHistory("ch", storage).map((e) => e.id)).toEqual([4]);
  });
});

describe("entries stored by version 1.28", () => {
  it("keep the text of a live-build card as a notice, and a pushed picture", () => {
    const s = fakeStorage();
    const image = `crew-image://local/${"a".repeat(64)}.webp`;
    const card = {
      ...entry(1, "Maya hotloaded a build — demo", { from: "Maya", self: false }),
      hotBuild: { from: "Maya", topic: "demo", buildId: "a".repeat(64), title: "demo" },
    };
    const picture = {
      ...entry(2, "", { image, imageName: "logo.webp" }),
      imageRepo: {
        path: ".crewcrows/images/logo-1a2b3c4d.webp",
        branch: "crew-images",
        commit: "abcdef12",
        remote: "origin",
        pushedAt: 1760000000000,
      },
    };
    s.setItem("crew.chatHistory.v1", JSON.stringify({ dev: [card, picture] }));
    const loaded = loadChatHistory("dev", s);
    expect(loaded).toEqual([
      entry(1, card.text, { from: "Maya", self: false, system: true }),
      entry(2, "", { image, imageName: "logo.webp" }),
    ]);
    saveChatHistory("dev", loaded, s);
    expect(loadChatHistory("dev", s)).toEqual(loaded);
  });
});

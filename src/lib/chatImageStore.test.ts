import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CHAT_IMAGE_REF_PREFIX,
  isChatImageRef,
  persistChatImage,
} from "./chatImageStore";

const DATA_URL = "data:image/png;base64,AAAA";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("chat image local references", () => {
  it("recognises crew-image refs", () => {
    expect(isChatImageRef(`${CHAT_IMAGE_REF_PREFIX}local/${"a".repeat(64)}.png`)).toBe(true);
    expect(isChatImageRef(DATA_URL)).toBe(false);
    expect(isChatImageRef(undefined)).toBe(false);
  });

  it("falls back to the data URL when desktop storage is absent", async () => {
    expect(await persistChatImage(DATA_URL)).toBe(DATA_URL);
  });

  it("returns the stored ref from the desktop bridge and dedupes refs", async () => {
    const ref = `${CHAT_IMAGE_REF_PREFIX}local/${"b".repeat(64)}.jpg`;
    const saveChatImage = vi.fn().mockResolvedValue({ ok: true, ref });
    vi.stubGlobal("window", { crewDesktop: { saveChatImage } });
    expect(await persistChatImage(DATA_URL)).toBe(ref);
    expect(saveChatImage).toHaveBeenCalledWith(DATA_URL);
    expect(await persistChatImage(ref)).toBe(ref);
    expect(saveChatImage).toHaveBeenCalledTimes(1);
  });

  it("falls back to the data URL on save failure or rejected ref", async () => {
    vi.stubGlobal("window", {
      crewDesktop: {
        saveChatImage: vi.fn().mockResolvedValue({ ok: false, error: "nope" }),
      },
    });
    expect(await persistChatImage(DATA_URL)).toBe(DATA_URL);
    vi.stubGlobal("window", {
      crewDesktop: {
        saveChatImage: vi.fn().mockResolvedValue({ ok: true, ref: "https://evil" }),
      },
    });
    expect(await persistChatImage(DATA_URL)).toBe(DATA_URL);
  });
});

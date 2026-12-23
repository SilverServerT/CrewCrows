import { describe, expect, it, vi } from "vitest";
import {
  createWhisperPlayer,
  createWhisperPoller,
  decodeWhisperAudio,
  loadWhisperSettings,
  loadWhisperToken,
  parseWhisperNext,
  saveWhisperSettings,
  saveWhisperToken,
  validateWhisperSettings,
  type WhisperJob,
} from "./whisper";
import { connectionToBridgeJson } from "./connections";
import type { CrewStorage } from "./crews";

function fakeStorage(initial: Record<string, string> = {}): CrewStorage {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

const jobJson = {
  whisper: {
    id: 7,
    whisper_id: "w-abc",
    text: "hello there",
    speak_text: "hello there",
    audio_base64: btoa("RIFFfakewav"),
  },
  after: 7,
};

describe("whisper settings storage", () => {
  it("defaults to disabled with the loopback endpoint", () => {
    expect(loadWhisperSettings(fakeStorage())).toEqual({
      enabled: false,
      endpoint: "http://127.0.0.1:8897",
    });
  });

  it("round-trips settings and keeps the token in its own key", () => {
    const storage = fakeStorage();
    const secret = "device-token-1234567890";
    const saved = saveWhisperSettings(
      { enabled: true, endpoint: "http://127.0.0.1:8897/" },
      storage,
    );
    expect(saved.ok).toBe(true);
    saveWhisperToken(secret, storage);
    expect(loadWhisperSettings(storage)).toEqual({
      enabled: true,
      endpoint: "http://127.0.0.1:8897",
    });
    expect(loadWhisperToken(storage)).toBe(secret);
    // The token must never ride along in settings or exports.
    expect(storage.getItem("crew.whisper.settings.v1")).not.toContain(secret);
  });

  it("rejects credentialed and non-http endpoints", () => {
    expect(
      validateWhisperSettings({ enabled: true, endpoint: "ftp://x.example" }).ok,
    ).toBe(false);
    expect(
      validateWhisperSettings({
        enabled: true,
        endpoint: "http://user:pass@127.0.0.1:8897",
      }).ok,
    ).toBe(false);
    expect(
      validateWhisperSettings({ enabled: true, endpoint: "not a url" }).ok,
    ).toBe(false);
  });

  it("token never appears in a Connections bridge export", () => {
    const storage = fakeStorage();
    const secret = "device-token-abcdef";
    saveWhisperToken(secret, storage);
    const json = connectionToBridgeJson({
      id: "conn-1",
      name: "Rig API",
      kind: "api",
      url: "https://api.example.com/v1",
    });
    expect(json).not.toContain(secret);
    expect(json).not.toContain("8897");
  });
});

describe("parseWhisperNext", () => {
  it("parses a job and advances the cursor", () => {
    const parsed = parseWhisperNext(jobJson);
    expect(parsed.after).toBe(7);
    expect(parsed.whisper).toMatchObject({
      id: 7,
      whisperId: "w-abc",
      text: "hello there",
      speakText: "hello there",
    });
  });

  it("parses the empty poll", () => {
    expect(parseWhisperNext({ whisper: null, after: 3 })).toEqual({
      whisper: null,
      after: 3,
    });
    expect(parseWhisperNext(null)).toEqual({ whisper: null, after: 0 });
    expect(parseWhisperNext({ whisper: { id: "x" } }).whisper).toBeNull();
  });

  it("decodes base64 audio to a wav blob", () => {
    const blob = decodeWhisperAudio(jobJson.whisper.audio_base64);
    expect(blob.type).toBe("audio/wav");
    expect(blob.size).toBe("RIFFfakewav".length);
  });
});

describe("createWhisperPoller", () => {
  it("delivers a job, acks after handling, and advances the cursor", async () => {
    const calls: Array<{ url: string; method: string; token: string }> = [];
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      calls.push({
        url: u,
        method: init?.method ?? "GET",
        token: String((init?.headers as Record<string, string>)?.["X-Whisper-Token"] ?? ""),
      });
      if (u.includes("/ack")) {
        return { ok: true, json: async () => ({ ok: true }) } as Response;
      }
      if (u.includes("after=7")) {
        await new Promise((r) => setTimeout(r, 1));
        return { ok: true, json: async () => ({ whisper: null, after: 7 }) } as Response;
      }
      return { ok: true, json: async () => jobJson } as Response;
    });
    const handled: WhisperJob[] = [];
    const poller = createWhisperPoller({
      fetchFn: fetchFn as unknown as typeof fetch,
      getConfig: () => ({ endpoint: "http://127.0.0.1:8897/", token: "tok-1" }),
      onJob: async (job) => {
        handled.push(job);
      },
      sleep: async () => {},
    });
    const running = poller.start();
    // Let a few polls run, then stop.
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      if (
        handled.length === 1 &&
        calls.some((c) => c.url.includes("/ack")) &&
        calls.some((c) => c.url.includes("after=7"))
      ) {
        break;
      }
      await new Promise((r) => setTimeout(r, 5));
    }
    poller.stop();
    await running.catch(() => {});

    expect(handled).toHaveLength(1);
    expect(handled[0]?.whisperId).toBe("w-abc");
    const ack = calls.find((c) => c.url.includes("/ack"));
    expect(ack).toMatchObject({
      url: "http://127.0.0.1:8897/whisper/w-abc/ack",
      method: "POST",
      token: "tok-1",
    });
    // The following poll resumes after the delivered job id.
    expect(calls.some((c) => c.url.includes("after=7"))).toBe(true);
    // First poll went out with after=0 and the token header.
    expect(calls[0]).toMatchObject({ token: "tok-1" });
    expect(calls[0]?.url).toContain("after=0");
  });

  it("survives transient fetch errors and still delivers", async () => {
    let attempts = 0;
    const errors: unknown[] = [];
    const fetchFn = vi.fn(async (url: string, _init?: RequestInit) => {
      const u = String(url);
      if (u.includes("/ack")) {
        return { ok: true, json: async () => ({ ok: true }) } as Response;
      }
      attempts += 1;
      if (attempts === 1) throw new Error("connection refused");
      if (attempts === 2) {
        return { ok: true, json: async () => jobJson } as Response;
      }
      return { ok: true, json: async () => ({ whisper: null, after: 7 }) } as Response;
    });
    const handled: WhisperJob[] = [];
    const poller = createWhisperPoller({
      fetchFn: fetchFn as unknown as typeof fetch,
      getConfig: () => ({ endpoint: "http://127.0.0.1:8897", token: "tok-1" }),
      onJob: async (job) => {
        handled.push(job);
        poller.stop();
      },
      onError: (e) => errors.push(e),
      sleep: async () => {},
    });
    await poller.start();
    expect(errors).toHaveLength(1);
    expect(handled).toHaveLength(1);
    expect(handled[0]?.whisperId).toBe("w-abc");
  });
});

describe("whisper playback serialization", () => {
  class FakeAudio {
    static instances: FakeAudio[] = [];
    onended: (() => void) | null = null;
    onerror: ((event?: unknown) => void) | null = null;
    url: string;
    paused = false;
    constructor(url: string) {
      this.url = url;
      FakeAudio.instances.push(this);
    }
    play = vi.fn(async () => {});
    pause = vi.fn(() => {
      this.paused = true;
    });
    emitEnded() {
      this.onended?.();
    }
  }

  const job = (id: number) => ({
    id,
    whisper_id: `w-${id}`,
    text: `t${id}`,
    speak_text: `t${id}`,
    audio_base64: btoa("RIFF"),
  });

  async function waitFor(cond: () => boolean, timeoutMs = 2000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (cond()) return;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error("waitFor timed out");
  }

  it("plays queued whispers one at a time; stop mid-play leaves the rest pending", async () => {
    FakeAudio.instances = [];
    const events: string[] = [];
    let urlSeq = 0;
    const player = createWhisperPlayer({
      createAudio: (url) => new FakeAudio(url),
      createObjectURL: () => `blob:${(urlSeq += 1)}`,
      revokeObjectURL: () => {},
    });
    const fetchFn = vi.fn(async (url: string, _init?: RequestInit) => {
      const u = String(url);
      if (u.includes("/ack")) {
        const id = u.split("/whisper/")[1]?.replace("/ack", "");
        events.push(`ack:${id}`);
        return { ok: true, json: async () => ({ ok: true }) } as Response;
      }
      const after = Number(new URL(u).searchParams.get("after") ?? 0);
      if (after >= 3) {
        await new Promise((r) => setTimeout(r, 1));
        return {
          ok: true,
          json: async () => ({ whisper: null, after }),
        } as Response;
      }
      return {
        ok: true,
        json: async () => ({ whisper: job(after + 1), after: after + 1 }),
      } as Response;
    });
    const poller = createWhisperPoller({
      fetchFn: fetchFn as unknown as typeof fetch,
      getConfig: () => ({ endpoint: "http://127.0.0.1:8897", token: "tok-1" }),
      onJob: async (j) => {
        events.push(`play:${j.id}`);
        await player.play(j);
      },
      sleep: async () => {},
    });
    const running = poller.start();

    // Job 1 starts; nothing else may start or ack while it plays.
    await waitFor(() => FakeAudio.instances.length === 1);
    await new Promise((r) => setTimeout(r, 50));
    expect(events).toEqual(["play:1"]);
    expect(FakeAudio.instances).toHaveLength(1);

    // Ending job 1 acks it, then job 2 starts — strictly sequential.
    FakeAudio.instances[0]?.emitEnded();
    await waitFor(() => FakeAudio.instances.length === 2);
    expect(events).toEqual(["play:1", "ack:w-1", "play:2"]);

    // Stop mid-play of job 2: it resolves + acks; job 3 stays pending.
    player.stop();
    poller.stop();
    await running.catch(() => {});
    await new Promise((r) => setTimeout(r, 30));
    expect(events).toEqual(["play:1", "ack:w-1", "play:2", "ack:w-2"]);
    expect(FakeAudio.instances).toHaveLength(2);
  });

  it("polls headerless when no token is configured (trusted networks)", async () => {
    const handled: WhisperJob[] = [];
    const headersSeen: string[] = [];
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      headersSeen.push(
        String(
          (init?.headers as Record<string, string>)?.["X-Whisper-Token"] ??
            "<missing>",
        ),
      );
      if (u.includes("/ack")) {
        return { ok: true, json: async () => ({ ok: true }) } as Response;
      }
      return { ok: true, json: async () => jobJson } as Response;
    });
    const poller = createWhisperPoller({
      fetchFn: fetchFn as unknown as typeof fetch,
      getConfig: () => ({ endpoint: "http://127.0.0.1:8897", token: "" }),
      onJob: async (j) => {
        handled.push(j);
        poller.stop();
      },
      sleep: async () => {},
    });
    await poller.start();
    expect(handled).toHaveLength(1);
    expect(handled[0]?.whisperId).toBe("w-abc");
    expect(headersSeen.length).toBeGreaterThan(0);
    expect(headersSeen.every((h) => h === "")).toBe(true);
  });
});

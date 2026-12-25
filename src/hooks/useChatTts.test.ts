import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { synthesizeReadySpeech } from "../lib/tts";
import {
  createWhisperInbox,
  createWhisperLedger,
  speechOutcome,
} from "../lib/whisperInbox";
import { useChatTts } from "./useChatTts";

vi.mock("../lib/tts", () => ({
  synthesizeReadySpeech: vi.fn(),
  speechParts: (text: string) => text.split("|"),
}));

class FakeAudio {
  static last: FakeAudio | null = null;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  play = vi.fn(async () => {});
  pause = vi.fn();
  constructor() {
    FakeAudio.last = this;
  }
}

function hook() {
  let captured: ReturnType<typeof useChatTts> | undefined;
  function Probe() {
    captured = useChatTts();
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  return captured!;
}

const playing = async () => {
  await vi.waitFor(() => expect(FakeAudio.last?.play).toHaveBeenCalled());
  return FakeAudio.last!;
};

beforeEach(() => {
  FakeAudio.last = null;
  vi.stubGlobal("Audio", FakeAudio);
  vi.mocked(synthesizeReadySpeech).mockResolvedValue({
    ok: true,
    audioBase64: "bXAz",
    mime: "audio/mpeg",
    connection: {} as never,
  });
});
afterEach(() => void vi.unstubAllGlobals());

describe("useChatTts results", () => {
  it("reports speech that ended as played", async () => {
    const result = hook().speakAuto("hi");
    (await playing()).onended?.();
    await expect(result).resolves.toEqual({ ok: true });
  });

  it("reports speech stopped before any sound as unheard", async () => {
    const tts = hook();
    const result = tts.speakAuto("hi");
    tts.stopSpeaking();
    await expect(result).resolves.toEqual({ ok: true, stopped: "unheard" });
    expect(FakeAudio.last).toBeNull();
  });

  it("reports speech stopped while playing as cut", async () => {
    const tts = hook();
    const result = tts.speakAuto("hi");
    await playing();
    await Promise.resolve();
    tts.stopSpeaking();
    await expect(result).resolves.toEqual({ ok: true, stopped: "cut" });
  });

  it("plays the pieces in order and makes the next one early", async () => {
    const result = hook().speakAuto("one|two");
    const first = await playing();
    expect(vi.mocked(synthesizeReadySpeech).mock.lastCall).toEqual(["two"]);
    first.onended?.();
    await vi.waitFor(() => expect(FakeAudio.last).not.toBe(first));
    (await playing()).onended?.();
    await expect(result).resolves.toEqual({ ok: true });
  });

  it("reports speech stopped between pieces as cut", async () => {
    const tts = hook();
    const result = tts.speakAuto("one|two");
    const first = await playing();
    await Promise.resolve();
    vi.mocked(first.play).mockClear();
    first.onended?.();
    tts.stopSpeaking();
    await expect(result).resolves.toEqual({ ok: true, stopped: "cut" });
    expect(FakeAudio.last).toBe(first);
  });

  it("reports audio that breaks while playing as failed", async () => {
    const result = hook().speakAuto("hi");
    (await playing()).onerror?.();
    await expect(result).resolves.toEqual({
      ok: false,
      error: "Couldn't play the audio.",
    });
  });
});

describe("the whisper sound", () => {
  /** Real inbox and speech queue; the test ends each preparation, sound and speech. */
  function rig() {
    const tts = hook();
    const log: string[] = [];
    const prepared: Array<(ok: boolean) => void> = [];
    const soundEnds: Array<() => void> = [];
    vi.mocked(synthesizeReadySpeech).mockImplementation((text) => {
      log.push(`prepare ${text}`);
      return new Promise((resolve) =>
        prepared.push((ok) =>
          resolve(
            ok
              ? {
                  ok: true,
                  audioBase64: text,
                  mime: "audio/mpeg",
                  connection: {} as never,
                }
              : { ok: false, error: "no speech" },
          ),
        ),
      );
    });
    class LoggedAudio extends FakeAudio {
      constructor(src: string) {
        super();
        this.play = vi.fn(async () => {
          log.push(`speech ${src.split(",")[1]}`);
        });
      }
    }
    vi.stubGlobal("Audio", LoggedAudio);
    const cue = (name: string) => () => {
      log.push(`sound ${name}`);
      return new Promise<void>((resolve) => soundEnds.push(resolve));
    };
    const inbox = createWhisperInbox({
      ledger: createWhisperLedger(),
      crewId: "crew",
      play: async (job) =>
        speechOutcome(
          await tts.speakAuto(job.text ?? "", false, cue(job.sender ?? "")),
        ),
      onGiveUp: () => {},
    });
    const receive = (sender: string, text = sender) =>
      inbox.receive({ id: sender, sender, text, public: false, ts: 1 }, () => {});
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    return { tts, log, prepared, soundEnds, cue, receive, settle };
  }

  it("waits its turn: sound 1, speech 1, sound 2, speech 2", async () => {
    const r = rig();
    r.receive("Claude");
    r.receive("Codex");
    await r.settle();
    // Not on arrival, and not while the speech is being prepared.
    expect(r.log).toEqual(["prepare Claude"]);

    r.prepared[0]?.(true);
    await r.settle();
    expect(r.log.slice(1)).toEqual(["sound Claude"]);
    r.soundEnds[0]?.();
    await r.settle();
    // Codex stays silent while Claude is talking.
    expect(r.log.slice(1)).toEqual(["sound Claude", "speech Claude"]);

    FakeAudio.last?.onended?.();
    await r.settle();
    r.prepared[1]?.(true);
    await r.settle();
    r.soundEnds[1]?.();
    await r.settle();
    expect(r.log.slice(3)).toEqual([
      "prepare Codex",
      "sound Codex",
      "speech Codex",
    ]);
  });

  it("waits for an agent answer that is still being spoken", async () => {
    const r = rig();
    void r.tts.speakAuto("answer", true, r.cue("answer"));
    r.receive("Codex");
    await r.settle();
    r.prepared[0]?.(true);
    await r.settle();
    r.soundEnds[0]?.();
    await r.settle();
    expect(r.log).toEqual(["prepare answer", "sound answer", "speech answer"]);
  });

  it("plays once for a whisper in several pieces", async () => {
    const r = rig();
    r.receive("Claude", "one|two");
    await r.settle();
    r.prepared[0]?.(true);
    await r.settle();
    r.soundEnds[0]?.();
    await r.settle();
    r.prepared[1]?.(true);
    FakeAudio.last?.onended?.();
    await r.settle();
    expect(r.log.filter((line) => !line.startsWith("prepare"))).toEqual([
      "sound Claude",
      "speech one",
      "speech two",
    ]);
  });

  it("stays silent when no speech could be made", async () => {
    const r = rig();
    const result = r.tts.speakAuto("hi", false, r.cue("Claude"));
    await r.settle();
    r.prepared[0]?.(false);
    await expect(result).resolves.toMatchObject({ ok: false });
    expect(r.log).toEqual(["prepare hi"]);
  });

  it("starts no speech when stopped during the sound", async () => {
    const r = rig();
    const result = r.tts.speakAuto("hi", false, r.cue("Claude"));
    await r.settle();
    r.prepared[0]?.(true);
    await r.settle();
    r.tts.stopSpeaking();
    r.soundEnds[0]?.();
    await expect(result).resolves.toEqual({ ok: true, stopped: "unheard" });
    expect(r.log).toEqual(["prepare hi", "sound Claude"]);
  });
});

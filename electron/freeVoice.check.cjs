// The free voice's downloads and its helper process, with stand-ins: no
// internet, no speech model.
const crypto = require("node:crypto");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { afterEach, beforeEach, describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { createFreeVoice } = require("./freeVoice.cjs");
const { FREE_VOICE_FILES, VOICE_FILES, createFreeVoiceFiles } = require("./freeVoiceFiles.cjs");
const { encodeWav } = require("./freeVoiceWorker.cjs");

const file = (name, text) => ({
  name,
  url: `https://files.example/${name}`,
  bytes: Buffer.byteLength(text),
  sha256: crypto.createHash("sha256").update(text).digest("hex"),
});
const FILES = [file("a.bin", "first"), file("b.bin", "second")];
const CONTENT = { "a.bin": "first", "b.bin": "second" };

let root;
let asked;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "free-voice-"));
  asked = [];
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const store = (answer, extra = {}) =>
  createFreeVoiceFiles({
    dir: () => path.join(root, "voice"),
    files: FILES,
    fetchFn: async (url, options) => {
      const name = url.split("/").pop();
      asked.push(name);
      return answer(name, options);
    },
    ...extra,
  });
const good = (name) => new Response(CONTENT[name]);
const saved = () => {
  try {
    return fs.readdirSync(path.join(root, "voice")).sort();
  } catch {
    return [];
  }
};

describe("free voice files", () => {
  it("come from fixed versions and are all fingerprinted", () => {
    assert.equal(FREE_VOICE_FILES.length, 11);
    for (const f of FREE_VOICE_FILES) {
      assert.match(f.url, /^https:\/\/huggingface\.co\/gradium\/[\w-]+\/resolve\/[0-9a-f]{40}\//);
      assert.match(f.sha256, /^[0-9a-f]{64}$/);
      assert.match(f.name, /^[a-z][a-z0-9.-]+$/);
    }
  });

  it("are the voices the settings offer", () => {
    const page = fs.readFileSync(path.join(__dirname, "..", "src", "lib", "freeVoice.ts"), "utf8");
    const offered = [...page.matchAll(/\{ id: "([\w-]+)"/g)].map((m) => m[1]);
    assert.deepEqual(offered.sort(), Object.keys(VOICE_FILES).sort());
  });

  it("downloads once and keeps what is there", async () => {
    const files = store(good);
    assert.equal(files.status().installed, false);
    const [one, two] = [files.download(), files.download()];
    assert.equal(files.status().downloading, true);
    assert.deepEqual([await one, await two], [{ ok: true }, { ok: true }]);
    assert.deepEqual(asked, ["a.bin", "b.bin"]);
    assert.deepEqual(files.status(), { installed: true, downloading: false, percent: 0 });
    await files.download();
    assert.equal(asked.length, 2);
  });

  it("refuses a changed, longer or missing file and leaves nothing of it", async () => {
    for (const answer of [
      () => new Response("fIrst"),
      () => new Response("first and more"),
      () => new Response("first", { status: 404 }),
      () => Promise.reject(new Error("offline")),
    ]) {
      const files = store(answer);
      const result = await files.download();
      assert.equal(result.ok, false);
      assert.match(result.error, /couldn't be downloaded/);
      assert.deepEqual(saved(), []);
      assert.equal(files.status().installed, false);
    }
  });

  it("continues with the missing files after a failure", async () => {
    let offline = true;
    const files = store((name) => {
      if (name === "b.bin" && offline) throw new Error("offline");
      return good(name);
    });
    assert.equal((await files.download()).ok, false);
    offline = false;
    assert.equal((await files.download()).ok, true);
    assert.deepEqual(asked, ["a.bin", "b.bin", "b.bin"]);
  });

  const hanging = (_name, { signal }) =>
    new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason));
    });

  it("gives up when nothing arrives", async () => {
    const files = store(hanging, { stallMs: 20 });
    assert.equal((await files.download()).ok, false);
  });

  it("remove stops a download and deletes only its own folder", async () => {
    fs.writeFileSync(path.join(root, "other"), "stays");
    const files = store(hanging);
    const download = files.download();
    await files.remove();
    assert.deepEqual(await download, { ok: false, error: "Download stopped." });
    assert.deepEqual(fs.readdirSync(root), ["other"]);
  });
});

describe("free voice helper process", () => {
  let children;
  const child = () => {
    const c = new EventEmitter();
    c.sent = [];
    c.killed = false;
    c.postMessage = (m) => c.sent.push(m);
    c.kill = () => {
      c.killed = true;
    };
    children.push(c);
    return c;
  };
  beforeEach(() => {
    children = [];
  });
  const tick = () => new Promise((resolve) => setImmediate(resolve));

  it("speaks one text at a time in one process", async () => {
    const voice = createFreeVoice({ start: child });
    const one = voice.speak("one", "easton");
    const two = voice.speak("two", "zoey");
    await tick();
    const [c] = children;
    assert.deepEqual(c.sent, [{ id: 1, text: "one", voice: "easton" }]);
    c.emit("message", { id: 1, audioBase64: "AA==" });
    assert.deepEqual(await one, { ok: true, audioBase64: "AA==" });
    await tick();
    c.emit("message", { id: 1, audioBase64: "late" });
    c.emit("message", { id: 2, audioBase64: "BB==" });
    assert.deepEqual(await two, { ok: true, audioBase64: "BB==" });
    assert.equal(children.length, 1);
    voice.stop();
  });

  it("starts a new process after a crash, a failure or no answer", async () => {
    const voice = createFreeVoice({ start: child, timeoutMs: 20 });
    for (const end of [
      (c) => c.emit("exit", 1),
      (c) => c.emit("message", { id: c.sent[0].id, failed: true }),
      () => {},
    ]) {
      const result = voice.speak("hi", "easton");
      await tick();
      const c = children.at(-1);
      end(c);
      assert.equal((await result).ok, false);
      assert.equal(c.killed, true);
    }
    assert.equal(children.length, 3);
  });

  it("answers when the process can't start", async () => {
    const voice = createFreeVoice({
      start: () => {
        throw new Error("no");
      },
    });
    assert.equal((await voice.speak("hi", "easton")).ok, false);
  });

  it("ends the process after a quiet while", async () => {
    const voice = createFreeVoice({ start: child, idleMs: 10 });
    const result = voice.speak("hi", "easton");
    await tick();
    children[0].emit("message", { id: 1, audioBase64: "AA==" });
    await result;
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(children[0].killed, true);
  });
});

it("writes a normal WAV file, and loud samples don't wrap around", () => {
  const wav = encodeWav([Float32Array.of(0, 2), Float32Array.of(-2)], 24000);
  assert.equal(wav.length, 50);
  assert.equal(wav.toString("ascii", 0, 4) + wav.toString("ascii", 8, 16), "RIFFWAVEfmt ");
  assert.equal(wav.readUInt32LE(24), 24000);
  assert.deepEqual([wav.readInt16LE(44), wav.readInt16LE(46), wav.readInt16LE(48)], [0, 32767, -32767]);
});

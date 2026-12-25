// Helper process that turns text into sound for "Free voice". It is separate
// from the app so a crash stays here and ending it gives the memory back.
// Started by freeVoice.cjs with the model folder as its only argument.
const fs = require("node:fs");
const path = require("node:path");

const TEMPERATURE = 0.3;
const SEED = 4242424242424242n;
const MAX_SECONDS = 120;

/** 16-bit mono WAV. */
function encodeWav(chunks, sampleRate) {
  const samples = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write("RIFF", 0, "ascii");
  wav.writeUInt32LE(36 + samples * 2, 4);
  wav.write("WAVEfmt ", 8, "ascii");
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36, "ascii");
  wav.writeUInt32LE(samples * 2, 40);
  let at = 44;
  for (const chunk of chunks) {
    for (const sample of chunk) {
      wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, sample)) * 0x7fff), at);
      at += 2;
    }
  }
  return wav;
}

async function createSpeaker(dir) {
  const read = (name) => fs.promises.readFile(path.join(dir, name));
  const wasm = await import("phonon-tts/raw");
  const program = (name) => fs.readFileSync(require.resolve(`phonon-tts/wasm/${name}`));
  try {
    await wasm.default({ module_or_path: program("phonon_tts_bg.wasm") });
  } catch {
    // Older processors: the build without Relaxed SIMD.
    await wasm.default({ module_or_path: program("phonon_tts_simd_bg.wasm") });
  }
  const model = await wasm.Model.load(
    await read("model.q8.gguf"),
    await read("tokenizer.json"),
    await read("config.json"),
    "q8",
    "en",
    "default",
    [],
    "cpu",
  );
  const voices = new Map();
  const rate = model.sample_rate();

  return async (text, voice) => {
    if (!voices.has(voice)) {
      const index = model.add_voice(await read(`${voice}.safetensors`));
      await model.flush();
      voices.set(voice, index);
    }
    const chunks = [];
    let samples = 0;
    try {
      model.start_generation(voices.get(voice), text, TEMPERATURE, SEED);
      while (model.next_chunk() !== undefined) {
        for (;;) {
          const pcm = await model.generation_step();
          if (pcm === undefined) break;
          chunks.push(pcm);
          samples += pcm.length;
          if (samples > rate * MAX_SECONDS) throw new Error("too long");
        }
      }
    } finally {
      model.stop_generation();
    }
    if (samples === 0) throw new Error("no sound");
    return encodeWav(chunks, rate);
  };
}

if (process.parentPort) {
  const speaker = createSpeaker(process.argv[2]);
  speaker.catch(() => {}); // Reported with the first request.
  process.parentPort.on("message", async ({ data }) => {
    try {
      const wav = await (await speaker)(data.text, data.voice);
      process.parentPort.postMessage({ id: data.id, audioBase64: wav.toString("base64") });
    } catch {
      process.parentPort.postMessage({ id: data.id, failed: true });
    }
  });
}

module.exports = { createSpeaker, encodeWav };

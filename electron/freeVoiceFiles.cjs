// The files behind "Free voice": a small English speech model and eight ready
// voices (both Apache-2.0). They are not in the installer. The owner downloads
// them once; every file must match the size and fingerprint listed here.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const MODEL =
  "https://huggingface.co/gradium/phonon-31m-en/resolve/a924866d9e6e2ad91fc3c797d3ef28587f021026/";
const VOICES =
  "https://huggingface.co/gradium/phonon-voices/resolve/6eb682034a8b7ddf8b0cc14664975b93f1bcb403/voices/";
const STALL_MS = 30_000;

const voice = (id, file, sha256) => ({
  name: `${id}.safetensors`,
  url: `${VOICES}${file}.safetensors`,
  bytes: 256136,
  sha256,
});

const VOICE_FILES = {
  easton: voice("easton", "LMDIYE0Oa377Qh6Z", "45c582673cb20edb04ddcca2b5a8865ddfb0a82599efadb269021e87d20fbdd4"),
  russell: voice("russell", "_6Aslh2DxfmnRLmP", "beae9e4030efce0a935fcb0f807dc0784d598bcaa87ad4aacb047436b1eaa411"),
  sterling: voice("sterling", "6MFfc37kq0sBjBjy", "0447c106505097813fd0101518973934e288341b187adbfb2d0bf9b4c9a0c02e"),
  zoey: voice("zoey", "NbpkqMVS3CJeq2j8", "97c7f8c253413574406ab80dd23f49c3ebb2517163b00a9bf86b9c4cf43e7e23"),
  juniper: voice("juniper", "NIWIOv5vTi5eRMj8", "444378eb06b7c492b86e8fc7d13e4db1a3c0cf3e68891a960bf6f0a41a13ef35"),
  marlowe: voice("marlowe", "Bla6SbVMczYnOhfK", "f739e8c4c76ee7f92e7c94a82002748c8cd22e99582ac49f7b9b94cd63786e18"),
  maeve: voice("maeve", "6PWnV0Nq4wu7RVBT", "56494ee67d533ad227ff0dfd0b1c13ff5aa91f1ad6e596e66c2986ba3005e844"),
  "captain-silas": voice("captain-silas", "xPDpsV3F592srkjA", "a09f615b0084980ebc4076d71550bf73ccd8d4df076bbbee4a9beb523a1379d9"),
};

const FREE_VOICE_FILES = [
  {
    name: "model.q8.gguf",
    url: `${MODEL}model.q8.gguf`,
    bytes: 64512352,
    sha256: "a7d9aad2cd6dc66473f24a08bc6d2939030ef4d751ef82349361fbef3272dbae",
  },
  {
    name: "tokenizer.json",
    url: `${MODEL}tokenizer.json`,
    bytes: 277967,
    sha256: "691a00068fa7b989f2f3e5ae5daa2d1a5bb319f2d5360deafcfb19a8bb6e7936",
  },
  {
    name: "config.json",
    url: `${MODEL}config.json`,
    bytes: 4634,
    sha256: "b5d0f88353638370d94035b7d73d7d6577c0554d78f8d7ecfd40490aae39ae85",
  },
  ...Object.values(VOICE_FILES),
];

const isFreeVoiceId = (id) =>
  typeof id === "string" && Object.hasOwn(VOICE_FILES, id);

/** Fetch one file next to its final place; it gets its name only when it matches. */
async function fetchFile(file, dir, { fetchFn, signal, onBytes, stallMs }) {
  const part = path.join(dir, `${file.name}.part`);
  const stalled = new AbortController();
  let timer;
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(() => stalled.abort(), stallMs);
  };
  const either = AbortSignal.any([signal, stalled.signal]);
  let handle;
  try {
    either.throwIfAborted();
    alive();
    const res = await fetchFn(file.url, { signal: either, credentials: "omit" });
    if (!res.ok || !res.body) throw new Error("bad answer");
    handle = await fs.promises.open(part, "w");
    const hash = crypto.createHash("sha256");
    let size = 0;
    for await (const chunk of res.body) {
      either.throwIfAborted();
      alive();
      size += chunk.length;
      if (size > file.bytes) throw new Error("too large");
      hash.update(chunk);
      await handle.writeFile(chunk);
      onBytes(chunk.length);
    }
    await handle.close();
    handle = null;
    either.throwIfAborted();
    if (size !== file.bytes || hash.digest("hex") !== file.sha256) {
      throw new Error("not the expected file");
    }
    await fs.promises.rename(part, path.join(dir, file.name));
  } finally {
    clearTimeout(timer);
    await handle?.close().catch(() => {});
    await fs.promises.rm(part, { force: true }).catch(() => {});
  }
}

function createFreeVoiceFiles({
  dir,
  fetchFn,
  files = FREE_VOICE_FILES,
  stallMs = STALL_MS,
}) {
  const total = files.reduce((sum, file) => sum + file.bytes, 0);
  let running = null; // { abort, done, promise }

  const present = (file) => {
    try {
      return fs.statSync(path.join(dir(), file.name)).size === file.bytes;
    } catch {
      return false;
    }
  };
  const installed = () => files.every(present);

  const status = () => ({
    installed: !running && installed(),
    downloading: Boolean(running),
    percent: running ? Math.min(99, Math.floor((running.done / total) * 100)) : 0,
  });

  async function run(job) {
    try {
      await fs.promises.mkdir(dir(), { recursive: true });
      for (const file of files) {
        if (present(file)) {
          job.done += file.bytes;
          continue;
        }
        await fetchFile(file, dir(), {
          fetchFn,
          stallMs,
          signal: job.abort.signal,
          onBytes: (n) => {
            job.done += n;
          },
        });
      }
      return { ok: true };
    } catch {
      return {
        ok: false,
        error: job.abort.signal.aborted
          ? "Download stopped."
          : "The voice couldn't be downloaded. Check your internet and disk space, then try again.",
      };
    }
  }

  function download() {
    if (running) return running.promise;
    const job = { abort: new AbortController(), done: 0, promise: null };
    running = job;
    job.promise = run(job).finally(() => {
      running = null;
    });
    return job.promise;
  }

  /** Deletes only this folder, which holds nothing but these files. */
  async function remove() {
    if (running) {
      running.abort.abort();
      await running.promise;
    }
    await fs.promises.rm(dir(), { recursive: true, force: true });
  }

  return { status, installed, download, remove };
}

module.exports = {
  FREE_VOICE_FILES,
  VOICE_FILES,
  createFreeVoiceFiles,
  isFreeVoiceId,
};

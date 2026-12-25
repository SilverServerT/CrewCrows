const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { createWhisperIntake } = require("./whisperIntake.cjs");

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const port = s.address().port;
      s.close(() => resolve(port));
    });
  });
}

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "crew-whisper-"));
}

test("whisper intake defaults off, authenticates, queues, and acks", async () => {
  const dir = tempDir();
  const sent = [];
  const intake = createWhisperIntake({
    userDataDir: dir,
    sendToRenderer: (job) => sent.push(job),
  });
  try {
    const initial = await intake.start();
    assert.equal(initial.enabled, false);
    assert.equal(initial.listening, false);
    assert.match(initial.token, /^[a-f0-9]{48}$/);
    if (process.platform !== "win32") {
      assert.equal(fs.statSync(path.join(dir, "whisper-intake.json")).mode & 0o777, 0o600);
    }

    const port = await freePort();
    const enabled = await intake.setConfig({ enabled: true, port });
    assert.equal(enabled.ok, true);
    assert.equal(enabled.enabled, true);
    assert.equal(enabled.listening, true);
    assert.ok(enabled.lanUrls.every((u) => u.endsWith(`:${port}/whisper`)));

    const noAuth = await fetch(`http://127.0.0.1:${port}/whisper`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "hello" }),
    });
    assert.equal(noAuth.status, 401);

    const badAuth = await fetch(`http://127.0.0.1:${port}/whisper`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-whisper-token": "wrong",
      },
      body: JSON.stringify({ text: "hello" }),
    });
    assert.equal(badAuth.status, 401);

    const health = await fetch(`http://127.0.0.1:${port}/whisper/health`, {
      headers: { "x-whisper-token": initial.token },
    });
    assert.equal(health.status, 200);
    assert.equal((await health.json()).service, "crew-whisper");

    const ok = await fetch(`http://127.0.0.1:${port}/whisper`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-whisper-token": initial.token,
      },
      body: JSON.stringify({
        text: "  Build finished  ",
        public: true,
        sender: "home-assistant",
        channelId: "general",
      }),
    });
    assert.equal(ok.status, 200);
    const json = await ok.json();
    assert.equal(json.ok, true);
    assert.match(json.id, /^w-/);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].text, "Build finished");
    assert.equal(sent[0].public, true);
    assert.equal(sent[0].sender, "home-assistant");
    assert.equal(sent[0].channelId, "general");

    const pending = intake.getPending();
    assert.equal(pending.length, 1);
    assert.equal(pending[0].id, json.id);
    assert.equal(intake.ack(json.id), true);
    assert.equal(intake.ack(json.id), false);
    assert.equal(intake.getPending().length, 0);

    const missing = await fetch(`http://127.0.0.1:${port}/whisper`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-whisper-token": initial.token,
      },
      body: JSON.stringify({ text: "   " }),
    });
    assert.equal(missing.status, 400);

    const rotated = intake.regenerateToken();
    assert.notEqual(rotated.token, initial.token);
    const oldToken = await fetch(`http://127.0.0.1:${port}/whisper/health`, {
      headers: { "x-whisper-token": initial.token },
    });
    assert.equal(oldToken.status, 401);
    const newToken = await fetch(`http://127.0.0.1:${port}/whisper/health`, {
      headers: { Authorization: `Bearer ${rotated.token}` },
    });
    assert.equal(newToken.status, 200);

    const stopped = await intake.stop();
    assert.equal(stopped.listening, false);
  } finally {
    await intake.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("whisper intake accepts bounded agent images and captions", async () => {
  const dir = tempDir();
  const sent = [];
  const intake = createWhisperIntake({
    userDataDir: dir,
    sendToRenderer: (job) => sent.push(job),
  });
  try {
    const initial = await intake.start();
    const port = await freePort();
    const enabled = await intake.setConfig({ enabled: true, port });
    assert.equal(enabled.ok, true);
    const png =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const res = await fetch(`http://127.0.0.1:${port}/whisper`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-whisper-token": initial.token,
      },
      body: JSON.stringify({
        image: png,
        imageName: "generation.png",
        prompt: `  ${"p".repeat(700)}  `,
        model: " flux ",
        text: "Fresh from the generator",
        sender: "Agent",
        channelId: "general",
      }),
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.ok, true);
    const job = sent.at(-1);
    assert.equal(job.image, png);
    assert.equal(job.imageName, "generation.png");
    assert.equal(job.text, "Fresh from the generator");
    assert.equal(job.prompt, "p".repeat(600));
    assert.equal(job.model, "flux");
    assert.equal(intake.ack(json.id), true);

    const bad = await fetch(`http://127.0.0.1:${port}/whisper`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-whisper-token": initial.token,
      },
      body: JSON.stringify({ image: "data:text/html;base64,AAAA" }),
    });
    assert.equal(bad.status, 400);
  } finally {
    await intake.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

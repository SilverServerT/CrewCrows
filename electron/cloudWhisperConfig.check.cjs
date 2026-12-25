const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  createCloudWhisperConfig,
  normalizeCloudWhisperUrl,
} = require("./cloudWhisperConfig.cjs");

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "crew-cloud-whisper-"));
}

function configFilePath(dir) {
  return path.join(dir, "whisper-cloud.json");
}

test("cloud whisper config defaults empty and rejects invalid rooms", () => {
  const dir = tempDir();
  const config = createCloudWhisperConfig({ userDataDir: dir });
  const initial = config.getConfig("room-a");
  assert.deepEqual(initial, {
    ok: true,
    room: "room-a",
    enabled: false,
    url: "",
    token: "",
  });
  assert.equal(config.getConfig("").ok, false);
  assert.equal(config.getConfig("   ").ok, false);
  assert.equal(config.getConfig("x".repeat(129)).ok, false);
  assert.equal(config.getConfig(null).ok, false);
  assert.equal(config.setConfig("", { enabled: false, url: "", token: "" }).ok, false);
  assert.equal(fs.existsSync(configFilePath(dir)), false);
});

test("cloud whisper config rejects invalid URLs and tokens", () => {
  const dir = tempDir();
  const config = createCloudWhisperConfig({ userDataDir: dir });
  const badUrls = [
    "ftp://example.com",
    "not a url",
    "https://user:pass@example.com",
    "https://user@example.com",
    "http://",
    `https://example.com/${"a".repeat(513)}`,
  ];
  for (const url of badUrls) {
    const res = config.setConfig("room-a", {
      enabled: false,
      url,
      token: "tok",
    });
    assert.equal(res.ok, false, `expected reject for ${url}`);
  }
  assert.equal(
    config.setConfig("room-a", {
      enabled: true,
      url: "https://example.com",
      token: "",
    }).ok,
    false,
  );
  assert.equal(
    config.setConfig("room-a", {
      enabled: true,
      url: "",
      token: "tok",
    }).ok,
    false,
  );
  assert.equal(
    config.setConfig("room-a", {
      enabled: true,
      url: "https://example.com",
      token: "   ",
    }).ok,
    false,
  );
  assert.equal(
    config.setConfig("room-a", {
      enabled: true,
      url: "https://example.com",
      token: "t".repeat(513),
    }).ok,
    false,
  );
  assert.equal(
    config.setConfig("room-a", {
      enabled: "yes",
      url: "https://example.com",
      token: "tok",
    }).ok,
    false,
  );
  assert.equal(config.getConfig("room-a").enabled, false);
});

test("cloud whisper config takes an unencrypted address only for this computer", () => {
  const dir = tempDir();
  const config = createCloudWhisperConfig({ userDataDir: dir });
  for (const url of ["http://crew.example.com", "ws://192.168.1.5"]) {
    const res = config.setConfig("room-a", { enabled: true, url, token: "tok" });
    assert.equal(res.ok, false);
    assert.match(res.error, /https/);
  }
  assert.equal(normalizeCloudWhisperUrl("http://[::1]:8787"), "ws://[::1]:8787");
});

test("cloud whisper config normalizes URL and round-trips per room", () => {
  const dir = tempDir();
  const config = createCloudWhisperConfig({ userDataDir: dir });

  assert.equal(
    normalizeCloudWhisperUrl("https://Crew.Example.com/crew/"),
    "wss://crew.example.com",
  );
  assert.equal(
    normalizeCloudWhisperUrl("http://127.0.0.1:8787/base/crew"),
    "ws://127.0.0.1:8787/base",
  );
  assert.equal(
    normalizeCloudWhisperUrl("wss://crew.example.com/"),
    "wss://crew.example.com",
  );
  assert.equal(normalizeCloudWhisperUrl("ws://localhost:8787/crew"), "ws://localhost:8787");
  assert.equal(normalizeCloudWhisperUrl("https://u:p@crew.example.com"), "");

  const savedA = config.setConfig("room-a", {
    enabled: true,
    url: "  https://crew-a.example.com/crew/  ",
    token: "  token-a  ",
  });
  assert.deepEqual(savedA, {
    ok: true,
    room: "room-a",
    enabled: true,
    url: "wss://crew-a.example.com",
    token: "token-a",
  });

  const savedB = config.setConfig("room-b", {
    enabled: false,
    url: "https://crew-b.example.com/crew",
    token: "token-b",
  });
  assert.deepEqual(savedB, {
    ok: true,
    room: "room-b",
    enabled: false,
    url: "wss://crew-b.example.com",
    token: "token-b",
  });

  const reloaded = createCloudWhisperConfig({ userDataDir: dir });
  assert.deepEqual(reloaded.getConfig("room-a"), savedA);
  assert.deepEqual(reloaded.getConfig("room-b"), savedB);
  assert.deepEqual(reloaded.getConfig("room-c"), {
    ok: true,
    room: "room-c",
    enabled: false,
    url: "",
    token: "",
  });

  if (process.platform !== "win32") {
    const mode = fs.statSync(configFilePath(dir)).mode & 0o777;
    assert.equal(mode, 0o600);
  }
});

test("cloud whisper config stores token only per room and never leaks across rooms", () => {
  const dir = tempDir();
  const config = createCloudWhisperConfig({ userDataDir: dir });
  const saved = config.setConfig("room-a", {
    enabled: true,
    url: "https://crew.example.com",
    token: "secret-room-a",
  });
  assert.equal(saved.ok, true);

  const b = config.getConfig("room-b");
  assert.equal(b.ok, true);
  assert.equal(b.token, "");
  assert.equal(b.url, "");
  assert.equal(b.enabled, false);

  const raw = fs.readFileSync(configFilePath(dir), "utf8");
  assert.ok(raw.includes("secret-room-a"));
  assert.equal(raw.includes("secret-room-b"), false);
});

test("cloud whisper config tolerates corrupt file", () => {
  const dir = tempDir();
  fs.writeFileSync(configFilePath(dir), "{not json", { mode: 0o600 });
  const config = createCloudWhisperConfig({ userDataDir: dir });
  assert.deepEqual(config.getConfig("room-a"), {
    ok: true,
    room: "room-a",
    enabled: false,
    url: "",
    token: "",
  });
  assert.equal(
    config.setConfig("room-a", {
      enabled: true,
      url: "https://crew.example.com",
      token: "tok",
    }).ok,
    true,
  );
  assert.equal(config.getConfig("room-a").enabled, true);
  if (process.platform !== "win32") {
    assert.equal(fs.statSync(configFilePath(dir)).mode & 0o777, 0o600);
  }
});

test("cloud whisper config allows empty values while disabled", () => {
  const dir = tempDir();
  const config = createCloudWhisperConfig({ userDataDir: dir });
  const res = config.setConfig("room-a", {
    enabled: false,
    url: "",
    token: "",
  });
  assert.deepEqual(res, {
    ok: true,
    room: "room-a",
    enabled: false,
    url: "",
    token: "",
  });
  assert.equal(config.getConfig("room-a").token, "");
});

test("forgetting a room deletes its key from disk and leaves the others", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "crew-cloud-"));
  try {
    const config = createCloudWhisperConfig({ userDataDir: dir });
    for (const room of ["one", "two"]) {
      config.setConfig(room, { enabled: true, url: "https://a.example", token: `made-up-${room}` });
    }
    assert.equal(config.forgetRoom("one"), true);
    assert.equal(config.forgetRoom("never-there"), true);
    const saved = fs.readFileSync(path.join(dir, "whisper-cloud.json"), "utf8");
    assert.ok(!saved.includes("made-up-one") && saved.includes("made-up-two"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a key taken along to a new room remembers the room it was made for", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "crew-cloud-"));
  try {
    const config = createCloudWhisperConfig({ userDataDir: dir });
    const cfg = { enabled: true, url: "https://a.example", token: "made-up" };
    assert.equal(config.setConfig("new", { ...cfg, keyRoom: "old" }).keyRoom, "old");
    assert.equal(config.getConfig("new").keyRoom, "old");
    // Saving the form again keeps it; another key belongs to this room.
    config.setConfig("new", { ...cfg, enabled: false });
    assert.equal(config.getConfig("new").keyRoom, "old");
    config.setConfig("new", { ...cfg, token: "made-up-2" });
    assert.ok(!("keyRoom" in config.getConfig("new")));
    assert.equal(config.setConfig("new", { ...cfg, keyRoom: 5 }).ok, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

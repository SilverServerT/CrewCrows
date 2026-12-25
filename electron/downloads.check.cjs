const test = require("node:test");
const assert = require("node:assert/strict");
const { createDownloadHandler } = require("./downloads.cjs");

function run({ url = "blob:file:///x", picked, allowed = true }) {
  const seen = { cancelled: false, savePath: null, asked: null };
  const handle = createDownloadHandler({
    isAllowedUrl: () => allowed,
    // Electron's showSaveDialogSync returns the path itself, "" when cancelled.
    showSaveDialogSync: (options) => {
      seen.asked = options.defaultPath;
      if (picked instanceof Error) throw picked;
      return picked;
    },
    log: () => {},
  });
  handle(
    { preventDefault: () => { seen.cancelled = true; } },
    { getURL: () => url, getFilename: () => "crow.png", setSavePath: (p) => { seen.savePath = p; } },
  );
  return seen;
}

test("saves the file where the owner chose", () => {
  assert.deepEqual(run({ picked: "/home/me/crow.png" }), {
    cancelled: false, savePath: "/home/me/crow.png", asked: "crow.png",
  });
});

test("cancels when the owner closes the dialog", () => {
  for (const picked of ["", undefined]) {
    const seen = run({ picked });
    assert.equal(seen.cancelled, true);
    assert.equal(seen.savePath, null);
  }
});

test("a download from an unknown place is cancelled without asking", () => {
  const seen = run({ picked: "/home/me/x", allowed: false });
  assert.deepEqual(seen, { cancelled: true, savePath: null, asked: null });
});

test("cancels when the dialog fails", () => {
  const seen = run({ picked: new Error("no display") });
  assert.equal(seen.cancelled, true);
  assert.equal(seen.savePath, null);
});

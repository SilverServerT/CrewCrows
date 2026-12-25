// The preload scripts, the handlers in main and the types the page uses must
// name the same things. Reads the files; starts nothing.
const fs = require("node:fs");
const path = require("node:path");
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const read = (...parts) =>
  fs.readFileSync(path.join(__dirname, ...parts), "utf8");
const names = (text, pattern) =>
  [...new Set([...text.matchAll(pattern)].map((match) => match[1]))].sort();

const preload = read("preload.cjs");
const handlerFiles = [
  "main.cjs",
  ...fs
    .readdirSync(path.join(__dirname, "ipc"))
    .filter((file) => file.endsWith(".cjs") && !file.endsWith(".check.cjs"))
    .map((file) => path.join("ipc", file)),
];
const handlers = handlerFiles.map((file) => read(file)).join("\n");

describe("the bridge between the page and main", () => {
  it("has one handler for every channel, and no handler nobody calls", () => {
    const called = names(
      preload + read("stage-preload.cjs"),
      /ipcRenderer\s*\.(?:invoke|send|sendSync)\(\s*"([^"]+)"/g,
    );
    const handled = names(
      handlers,
      /ipc(?:Handle|On|RepoChange)\(\s*"([^"]+)"/g,
    );
    assert.ok(called.length > 50);
    assert.deepEqual(called, handled);
  });

  it("registers channels only through the wrappers that check the sender", () => {
    // ipcMain.handle once and ipcMain.on once: inside ipcHandle and ipcOn.
    assert.equal(handlers.match(/ipcMain\.handle\(/g).length, 1);
    assert.equal(handlers.match(/ipcMain\.on\(/g).length, 1);
    assert.doesNotMatch(handlers, /ipcMain\.(?:once|handleOnce|addListener)\(/);
  });

  it("offers the page exactly what desktop.ts describes", () => {
    const types = read("..", "src", "lib", "desktop.ts");
    const start = types.search(/(?:type|interface) CrewDesktop\b/);
    assert.ok(start >= 0);
    const described = names(
      types.slice(start, types.indexOf("\n}", start)),
      /^ {2}(\w+)\??:/gm,
    );
    // netFetch is described in netBridge.ts, next to its only caller.
    assert.deepEqual(
      names(preload, /^ {2}(\w+):/gm),
      [...described, "netFetch"].sort(),
    );
  });
});

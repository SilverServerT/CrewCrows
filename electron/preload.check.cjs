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
      /ipc(?:Handle|On)\(\s*"([^"]+)"/g,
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

  it("registers every channel once, by literal name, and only in main.cjs and ipc/", () => {
    const isCode = (name) => /\.c?js$/.test(name) && !name.endsWith(".check.cjs");
    const withoutComments = (text) => text.replace(/^\s*\/\/.*$/gm, "");
    const channels = [];
    for (const [i, file] of handlerFiles.entries()) {
      const source = withoutComments(read(file));
      const literal = /\b(ipcHandle|ipcOn)\s*\(\s*"([^"]+)"/g;
      channels.push(...[...source.matchAll(literal)].map((match) => match[2]));
      // An area names a helper only to register or to take it whole. main.cjs
      // also defines each one and hands it over.
      const rest = source
        .replace(literal, "")
        .replace(/\bregister\w+\(\{[^{}]*\}\)/g, "");
      for (const helper of ["ipcHandle", "ipcOn"]) {
        const uses = rest.match(new RegExp(`\\b${helper}\\b`, "g"))?.length ?? 0;
        assert.equal(uses, i === 0 ? 2 : 0, `${file} ${helper}`);
      }
      assert.doesNotMatch(source, /\bipc(?:Handle|On)\s*:/, file);
      // The import, ipcHandle's .handle and ipcOn's .on.
      const direct = source.match(/\bipcMain\b/g)?.length ?? 0;
      assert.equal(direct, i === 0 ? 3 : 0, file);
    }
    assert.deepEqual(channels.filter((name, i) => channels.indexOf(name) !== i), []);
    const strangers = fs
      .readdirSync(__dirname, { recursive: true })
      .filter(isCode)
      .filter((name) => !handlerFiles.includes(name))
      .filter((name) => /\bipc(?:Handle|On|Main)\b/.test(read(name)));
    assert.deepEqual(strangers, []);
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

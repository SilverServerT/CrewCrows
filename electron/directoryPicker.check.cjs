"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { createDirectoryPicker } = require("./directoryPicker.cjs");

const fakeDialog = () => {
  const calls = [];
  return {
    calls,
    showOpenDialog: (...args) =>
      new Promise((resolve, reject) => calls.push({ args, resolve, reject })),
  };
};

test("the folder window belongs to the Crew window and gives the folder back", async () => {
  const dialog = fakeDialog();
  const parent = { isDestroyed: () => false };
  const pick = createDirectoryPicker({ dialog, parentWindow: () => parent });
  const picked = pick("Choose");
  assert.equal(dialog.calls[0].args[0], parent);
  assert.deepEqual(dialog.calls[0].args[1], {
    properties: ["openDirectory"],
    title: "Choose",
  });
  dialog.calls[0].resolve({ canceled: false, filePaths: ["/a"] });
  assert.equal(await picked, "/a");
});

test("a closed window gives null, and a missing parent still opens one", async () => {
  const dialog = fakeDialog();
  const pick = createDirectoryPicker({ dialog, parentWindow: () => null });
  const picked = pick("Choose");
  assert.equal(dialog.calls[0].args.length, 1);
  dialog.calls[0].resolve({ canceled: true, filePaths: [] });
  assert.equal(await picked, null);
});

test("only one folder window at a time, also after one failed", async () => {
  const dialog = fakeDialog();
  const pick = createDirectoryPicker({ dialog, parentWindow: () => null });
  const first = pick("One");
  assert.equal(await pick("Two"), null);
  assert.equal(dialog.calls.length, 1);
  dialog.calls[0].reject(new Error("no portal"));
  await assert.rejects(first);
  void pick("Three");
  assert.equal(dialog.calls.length, 2);
});

test("main never opens a folder window that freezes the app", () => {
  const freezes = fs
    .readdirSync(__dirname, { recursive: true })
    .filter((name) => name.endsWith(".cjs") && !name.endsWith(".check.cjs"))
    .filter((name) =>
      fs.readFileSync(path.join(__dirname, name), "utf8").includes("showOpenDialogSync"),
    );
  assert.deepEqual(freezes, []);
});

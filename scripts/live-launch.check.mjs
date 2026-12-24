import assert from "node:assert/strict";
import test from "node:test";
import { isOwnerApp, launchArgs, launchEnv } from "./live-launch.mjs";

const mainFile = "/repo/electron/main.cjs";
const owner = { mainFile, home: "/home/owner" };
const app = {
  args: ["node", "/repo/node_modules/.bin/electron", mainFile, "--remote-debugging-port=4567"],
  env: ["HOME=/home/owner"],
  cwd: "/repo",
};

test("the owner's app starts without debug port or test hook", () => {
  assert.deepEqual(launchArgs(mainFile, { debug: false, port: 4567 }), [mainFile]);
  assert.deepEqual(launchEnv({ HOME: "/h", CREW_TEST_HOOK: "1" }), { HOME: "/h" });
});

test("--debug opens both", () => {
  assert.deepEqual(launchArgs(mainFile, { debug: true, port: 4567 }), [
    mainFile,
    "--remote-debugging-port=4567",
    "--test-hook",
  ]);
});

test("finds the owner's app and never a test rig or helper process", () => {
  assert.equal(isOwnerApp(app, owner), true);
  assert.equal(isOwnerApp({ ...app, env: ["HOME=/tmp/rig"] }, owner), false);
  assert.equal(isOwnerApp({ ...app, args: [...app.args, "--user-data-dir=/tmp/x"] }, owner), false);
  assert.equal(isOwnerApp({ ...app, args: ["node", mainFile] }, owner), false);
  assert.equal(isOwnerApp({ ...app, args: ["node", app.args[1], "/other/main.cjs"] }, owner), false);
});

test("also finds it when started with a relative path", () => {
  assert.equal(isOwnerApp({ ...app, args: ["node", "./node_modules/.bin/electron", "electron/main.cjs"] }, owner), true);
});

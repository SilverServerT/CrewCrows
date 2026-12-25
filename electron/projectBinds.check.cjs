const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { createProjectBinds } = require("./projectBinds.cjs");

let dir;
let projects;
const save = (binds) => projects.saveBinds(binds);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "crew-binds-"));
  projects = createProjectBinds({ userDataDir: () => dir });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

test("a room's own folder wins over the crew's older one", () => {
  save({ crew: "/old", "crew:room": "/room" });
  assert.equal(projects.boundRepo("crew", "room"), "/room");
  assert.equal(projects.boundRepo("crew", "other"), "/old");
  assert.equal(projects.boundRepoForCrew("crew"), "/old");
});

test("an unbound room doesn't fall back to the crew's folder", () => {
  save({ crew: "/old", "crew:room": projects.UNBOUND });
  assert.equal(projects.boundRepo("crew", "room"), null);
});

test("another crew's folder is never given", () => {
  save({ "crew:room": "/room" });
  assert.equal(projects.boundRepo("crew2", "room"), null);
  assert.equal(projects.boundRepoForCrew("cre"), null);
});

test("bad ids and unbound rooms are refused with a fixed code", () => {
  const code = (...ids) => projects.resolveBoundProject(...ids).code;
  for (const id of ["", null, 5, "__proto__", "constructor", "x".repeat(129)]) {
    assert.equal(code(id, "room"), "invalid-crew");
  }
  assert.equal(code("crew", 5), "invalid-channel");
  assert.equal(code("crew", "__proto__"), "invalid-channel");
  assert.equal(code("crew", "room"), "not-bound");
});

test("a broken file means no folders, and the file is private", () => {
  fs.writeFileSync(path.join(dir, "projectbinds.json"), "[1]");
  assert.deepEqual(projects.loadBinds(), {});
  save({ "crew:room": "/room" });
  if (process.platform === "win32") return;
  const { mode } = fs.statSync(path.join(dir, "projectbinds.json"));
  assert.equal(mode & 0o777, 0o600);
});

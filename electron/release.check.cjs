// What gets shipped, and what the release job on GitHub may do.
const fs = require("node:fs");
const path = require("node:path");
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const read = (...parts) => fs.readFileSync(path.join(__dirname, "..", ...parts), "utf8").replace(/\r\n/g, "\n");
const { build } = JSON.parse(read("package.json"));
const release = read(".github", "workflows", "release.yml");

describe("release", () => {
  it("starts the AppImage without switching the sandbox off", () => {
    // Without this list electron-builder adds --no-sandbox to the menu entry.
    // AppRun still adds it on computers that can't use the sandbox.
    assert.deepEqual(build.appImage?.executableArgs, []);
  });

  it("lets only the publish job write to the repo", () => {
    const [top, publish] = release.split("\n  publish:\n");
    assert.match(top, /^permissions:\n {2}contents: read$/m);
    assert.doesNotMatch(top, /: write/);
    assert.match(publish, /^ {4}permissions:\n {6}contents: write$/m);
    // That job only downloads the installers and uploads them.
    assert.doesNotMatch(publish, /\bnpm\b|\bnpx\b|actions\/checkout/);
  });

  it("uses only actions pinned to a commit", () => {
    for (const file of ["release.yml", "ci.yml"]) {
      const uses = read(".github", "workflows", file).match(/uses: .*/g);
      assert.ok(uses.length > 0);
      for (const line of uses) assert.match(line, /@[0-9a-f]{40}( |$)/, line);
    }
  });

  it("has no test switches in an installed app", () => {
    const main = read("electron", "main.cjs").replace(/\s+/g, "");
    const count = (part) => main.split(part).length - 1;
    assert.equal(count("constTEST_HOOK_ENABLED=!app.isPackaged&&("), 1);
    // Every use of the switches goes through that line.
    assert.equal(count("CREW_TEST_HOOK"), 1);
    assert.equal(count('"--test-hook"'), 1);
    assert.equal(count("CREW_QA_AUTO_APPROVE_COMMANDS"), 2);
    assert.equal(count('TEST_HOOK_ENABLED&&process.env.CREW_QA_AUTO_APPROVE_COMMANDS==="1"'), 2);
  });
});

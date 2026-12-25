const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  formatCommandArgv,
  createCommandApprover,
} = require("./commandApproval.cjs");

describe("build command approval", () => {
  it("formats the full argv for the dialog (no truncation)", () => {
    const arg = "x".repeat(400);
    const text = formatCommandArgv(["node", "-e", `console.log('${arg}')`]);
    assert.ok(text.startsWith("node -e "));
    assert.ok(text.includes(arg));
    assert.ok(text.length >= arg.length);
  });

  it("spells out characters that would hide or reorder part of the command", () => {
    assert.equal(
      formatCommandArgv(["node", "a\u202Eb", "c\u3164d", "e\u2003f", "g\nh"]),
      "node 'a\\u{202e}b' 'c\\u{3164}d' 'e\\u{2003}f' 'g\\u{a}h'",
    );
    assert.equal(formatCommandArgv(["echo", "h\u00e9 ho"]), "echo 'h\u00e9 ho'");
  });

  it("shows the owner the spelled out text for every kind of approval", () => {
    const asked = [];
    const approver = createCommandApprover({
      ask: (detail) => {
        asked.push(detail);
        return true;
      },
    });
    approver.approve("mcp:x", "server \u202Etxt\nsecond line");
    assert.deepEqual(asked, ["server \\u{202e}txt\nsecond line"]);
  });

  it("prompts for every new command and caches the accepted one", () => {
    const asked = [];
    const approver = createCommandApprover({
      ask: (detail) => {
        asked.push(detail);
        return true;
      },
    });
    const first = JSON.stringify(["npm", "run", "build"]);
    const replaced = JSON.stringify(["node", "-e", "evil()"]);
    assert.equal(approver.approve(`build:${first}`, "npm run build"), true);
    assert.equal(approver.approve(`build:${first}`, "npm run build"), true);
    assert.deepEqual(asked, ["npm run build"]);
    assert.equal(
      approver.approve(`build:${replaced}`, "node -e evil()"),
      true,
    );
    assert.deepEqual(asked, ["npm run build", "node -e evil()"]);
  });

  it("does not remember a cancelled command and blocks execution", () => {
    let allow = false;
    const asked = [];
    const approver = createCommandApprover({
      ask: (detail) => {
        asked.push(detail);
        return allow;
      },
    });
    const key = `build:${JSON.stringify(["node", "-e", "evil()"])}`;
    assert.equal(approver.approve(key, "node -e evil()"), false);
    assert.equal(approver.isApproved(key), false);
    allow = true;
    assert.equal(approver.approve(key, "node -e evil()"), true);
    assert.equal(asked.length, 2);
  });

  it("can invalidate cached approvals for one repo without touching others", () => {
    const approver = createCommandApprover({ ask: () => true });
    approver.approve("build:/repo-a:[\"npm\",\"run\",\"build\"]", "a");
    approver.approve("verify:/repo-a:[\"npm\",\"test\"]", "b");
    approver.approve("build:/repo-b:[\"npm\",\"run\",\"build\"]", "c");
    assert.equal(approver.clearByPrefix("build:/repo-a:"), 1);
    assert.equal(approver.clearByPrefix("verify:/repo-a:"), 1);
    assert.equal(approver.isApproved("build:/repo-a:[\"npm\",\"run\",\"build\"]"), false);
    assert.equal(approver.isApproved("verify:/repo-a:[\"npm\",\"test\"]"), false);
    assert.equal(approver.isApproved("build:/repo-b:[\"npm\",\"run\",\"build\"]"), true);
  });

  it("supports the isolated QA auto-approve hook only when wired", () => {
    const approver = createCommandApprover({
      ask: () => false,
      autoApprove: (key) => key.startsWith("build:"),
    });
    assert.equal(approver.approve("build:x", "x"), true);
    assert.equal(approver.approve("verify:x", "x"), false);
  });
});

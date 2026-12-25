const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { createCommandApprover } = require("./commandApproval.cjs");

describe("command approval", () => {
  it("shows the owner the spelled out text instead of characters that hide or reorder it", () => {
    const asked = [];
    const approver = createCommandApprover({
      ask: (detail) => {
        asked.push(detail);
        return true;
      },
    });
    approver.approve("mcp:x", "server \u202Etxt a\u3164b c\u2003d h\u00e9\nsecond line");
    assert.deepEqual(asked, ["server \\u{202e}txt a\\u{3164}b c\\u{2003}d h\u00e9\nsecond line"]);
  });

  it("prompts for every new command and caches the accepted one", () => {
    const asked = [];
    const approver = createCommandApprover({
      ask: (detail) => {
        asked.push(detail);
        return true;
      },
    });
    const first = "npx tools";
    const replaced = "node -e evil()";
    assert.equal(approver.approve(`mcp:${first}`, "npx tools"), true);
    assert.equal(approver.approve(`mcp:${first}`, "npx tools"), true);
    assert.deepEqual(asked, ["npx tools"]);
    assert.equal(
      approver.approve(`mcp:${replaced}`, "node -e evil()"),
      true,
    );
    assert.deepEqual(asked, ["npx tools", "node -e evil()"]);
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
    const key = "mcp:node -e evil()";
    assert.equal(approver.approve(key, "node -e evil()"), false);
    allow = true;
    assert.equal(approver.approve(key, "node -e evil()"), true);
    assert.equal(asked.length, 2);
  });

  it("supports the isolated QA auto-approve hook only when wired", () => {
    const approver = createCommandApprover({
      ask: () => false,
      autoApprove: (key) => key.startsWith("mcp:"),
    });
    assert.equal(approver.approve("mcp:x", "x"), true);
    assert.equal(approver.approve("other:x", "x"), false);
  });
});

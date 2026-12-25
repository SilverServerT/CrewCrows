const test = require("node:test");
const assert = require("node:assert/strict");
const { SECRET_FILES } = require("./secretFiles.cjs");
const { CLAUDE_ARGS } = require("./claudeCodeRules.cjs");

test("Claude Code may not read any file that often holds a password or key", () => {
  const settings = JSON.parse(CLAUDE_ARGS[CLAUDE_ARGS.indexOf("--settings") + 1]);
  for (const file of [
    ".env*", ".credentials.json", ".git-credentials", ".aws/**",
    ".git/modules/**/config", ".pypirc", "id_ecdsa*", "id_dsa*", "*.pfx",
    "*.jks", "*.tfvars", "*.tfstate*", ".claude/settings.local.json",
  ]) {
    assert.ok(SECRET_FILES.includes(file), file);
  }
  for (const file of SECRET_FILES) {
    assert.equal(file, file.toLowerCase());
    assert.ok(settings.permissions.deny.includes(`Read(./${file})`), file);
    assert.ok(settings.permissions.deny.includes(`Read(./**/${file})`), file);
  }
});

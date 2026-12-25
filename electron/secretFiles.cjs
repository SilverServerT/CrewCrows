"use strict";

/**
 * Files that commonly hold passwords or keys, for everything that lets an AI
 * read a folder: Claude Code (claudeCodeRules.cjs).
 *
 * A name matches at any depth, a path matches as the end of a path, and a
 * folder ending in /** covers the folder and all in it. Lower case only.
 */
const SECRET_FILES = [
  ".env*", "*.pem", "*.key", "id_rsa*", "id_ed25519*", ".npmrc", ".netrc",
  "credentials*.json", ".credentials.json", ".git/config", "*.p12", "*.keystore",
  ".git-credentials", ".aws/**", ".git/modules/**/config", ".pypirc", "id_ecdsa*",
  "id_dsa*", "*.pfx", "*.jks", "*.tfvars", "*.tfstate*", ".claude/settings.local.json",
];

module.exports = { SECRET_FILES };

"use strict";

/**
 * Files that commonly hold passwords or keys. One list for everything that
 * lets an AI read a project: Claude Code (claudeCodeRules.cjs) and the repo
 * tools of Crew's own agents (buildRoom.cjs).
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

/** Made to be shared, and useful to an agent. */
const EXAMPLE_ENV = /^\.env\.(example|sample|template)$/;

function toPattern(glob) {
  const body = glob
    .replace(/\/\*\*$/, "")
    .split(/(\*\*|\*)/)
    .map((part) => {
      if (part === "**") return ".*";
      if (part === "*") return "[^/]*";
      return part.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("");
  return new RegExp(`(^|/)${body}(/|$)`);
}

const PATTERNS = SECRET_FILES.map(toPattern);

/** Windows opens "a.pem." and "a.pem::$DATA" as "a.pem". */
const withoutWindowsTail = (segment) =>
  segment.replace(/:.*$/, "").replace(/[. ]+$/, "");

/** Whether a relative path (with / or \) is, or lies in, a secret file or folder. */
function isSecretPath(relPath) {
  const segments = String(relPath)
    .toLowerCase()
    .split(/[\\/]+/)
    .filter((segment) => !EXAMPLE_ENV.test(segment));
  return [segments, segments.map(withoutWindowsTail)].some((parts) => {
    const joined = parts.join("/");
    return PATTERNS.some((pattern) => pattern.test(joined));
  });
}

/**
 * Whether Windows could open another file than this name says: a short name
 * (GIT~1), a stream (a::$DATA) or an ending it drops (".git.").
 */
const isWindowsAlias = (segment) => /~\d|:|[. ]$/.test(segment);

module.exports = { SECRET_FILES, isSecretPath, isWindowsAlias };

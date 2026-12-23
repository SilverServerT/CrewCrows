/**
 * Owner approval gate for local commands (build, verify, MCP). Pure Node so
 * the approval semantics are checked with node:test without Electron.
 */

const SAFE_DISPLAY_ARG_RE = /^[A-Za-z0-9_./:@%+=,-]+$/;

/** Human-readable command text for a native approval dialog (full args). */
function formatCommandArgv(argv) {
  if (!Array.isArray(argv)) return "";
  return argv
    .map((arg) => {
      const text = String(arg);
      if (SAFE_DISPLAY_ARG_RE.test(text)) return text;
      return `'${text.replace(/'/g, `'\\''`)}'`;
    })
    .join(" ");
}

/**
 * Creates an "approve once per distinct key" gate. A cancelled prompt is
 * never cached; only successful approvals are remembered for this session.
 */
function createCommandApprover({ ask, autoApprove } = {}) {
  const approved = new Set();
  return {
    approve(key, detail, options = {}) {
      if (approved.has(key)) return true;
      if (typeof autoApprove === "function" && autoApprove(key, detail)) {
        approved.add(key);
        return true;
      }
      if (typeof ask !== "function") return false;
      const ok = ask(detail, options) === true;
      if (!ok) return false;
      approved.add(key);
      return true;
    },
    isApproved(key) {
      return approved.has(key);
    },
    clearByPrefix(prefix) {
      if (typeof prefix !== "string" || !prefix) return 0;
      let removed = 0;
      for (const key of [...approved]) {
        if (key.startsWith(prefix)) {
          approved.delete(key);
          removed += 1;
        }
      }
      return removed;
    },
    clear() {
      approved.clear();
    },
  };
}

module.exports = { formatCommandArgv, createCommandApprover };

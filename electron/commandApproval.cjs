/**
 * Owner approval gate for local commands (build, verify, MCP). Pure Node so
 * the approval semantics are checked with node:test without Electron.
 */

const SAFE_DISPLAY_ARG_RE = /^[A-Za-z0-9_./:@%+=,-]+$/;

/** Draws nothing, reorders the text, or is a space that isn't one. */
const HIDDEN_CHARACTERS =
  /(?! )[\p{Cc}\p{Cf}\p{Z}\p{Default_Ignorable_Code_Point}]/gu;

/** Spell hidden characters out, so the dialog shows what will really run. */
function showHidden(text) {
  return text.replace(
    HIDDEN_CHARACTERS,
    (char) => `\\u{${char.codePointAt(0).toString(16)}}`,
  );
}

/** Human-readable command text for a native approval dialog (full args). */
function formatCommandArgv(argv) {
  if (!Array.isArray(argv)) return "";
  return argv
    .map((arg) => {
      const text = String(arg);
      if (SAFE_DISPLAY_ARG_RE.test(text)) return text;
      return `'${showHidden(text).replace(/'/g, `'\\''`)}'`;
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
      const shown = String(detail ?? "").split("\n").map(showHidden).join("\n");
      const ok = ask(shown, options) === true;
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

const crypto = require("node:crypto");

/**
 * Main-process proof gate for landing a topic onto a remote trunk.
 * A proof token is issued only by project:run-verify after a real passing
 * verify in a scratch worktree for a specific repo + commit head. The
 * project:land IPC handler requires a matching unexpired proof before it
 * asks for native confirmation and pushes.
 */

const PROOF_TTL_MS = 60 * 60 * 1000;
const MAX_PROOFS = 200;

function normalizeHead(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim().toLowerCase();
  return /^[0-9a-f]{40}$/.test(trimmed) ? trimmed : "";
}

function createLandingGate(options = {}) {
  const now = typeof options.now === "function" ? options.now : () => Date.now();
  const ttlMs =
    Number.isFinite(options.ttlMs) && options.ttlMs > 0
      ? options.ttlMs
      : PROOF_TTL_MS;
  const proofs = new Map();

  function prune() {
    const t = now();
    for (const [token, entry] of proofs) {
      if (t - entry.at > ttlMs) proofs.delete(token);
    }
    while (proofs.size > MAX_PROOFS) {
      const oldest = proofs.keys().next().value;
      if (!oldest) break;
      proofs.delete(oldest);
    }
  }

  return {
    recordVerify({ repoKey, head, argvKey, passed }) {
      const normalizedHead = normalizeHead(head);
      if (!passed || !repoKey || !normalizedHead) return null;
      // Replace any earlier proof for the same repo+head so stale tokens
      // do not accumulate across repeated verify runs.
      for (const [token, entry] of proofs) {
        if (entry.repoKey === repoKey && entry.head === normalizedHead) {
          proofs.delete(token);
        }
      }
      const token = crypto.randomBytes(18).toString("hex");
      proofs.set(token, {
        repoKey,
        head: normalizedHead,
        argvKey: typeof argvKey === "string" ? argvKey : "",
        at: now(),
      });
      prune();
      return token;
    },

    checkLandProof({ repoKey, head, proof }) {
      const normalizedHead = normalizeHead(head);
      if (!repoKey || !normalizedHead || typeof proof !== "string" || !proof) {
        return false;
      }
      const entry = proofs.get(proof);
      if (!entry) return false;
      if (now() - entry.at > ttlMs) {
        proofs.delete(proof);
        return false;
      }
      return entry.repoKey === repoKey && entry.head === normalizedHead;
    },

    size() {
      return proofs.size;
    },
  };
}

module.exports = { PROOF_TTL_MS, normalizeHead, createLandingGate };

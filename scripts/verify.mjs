#!/usr/bin/env node
/**
 * One-command local verification gate for routine CrewCrows work.
 * Runs the same checks as CI (and optionally UI QA + live VDO sync QA),
 * printing a compact summary and full output only for failures.
 *
 * Usage:
 *   node scripts/verify.mjs                 # lint + unit + electron + worker + build
 *   node scripts/verify.mjs --ui            # + isolated UI QA
 *   node scripts/verify.mjs --sync          # + two-peer sync QA, normal and Tiles
 *   node scripts/verify.mjs --no-build      # skip build step
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnOwned } from "./ui-qa/lifecycle.mjs";

const STEP_TIMEOUT_MS = 15 * 60 * 1000;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = new Set(process.argv.slice(2));
if (args.has("--help") || args.has("-h")) {
  console.log("Usage: node scripts/verify.mjs [--ui] [--sync] [--no-build]");
  process.exit(0);
}
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const steps = [
  { name: "lint", cmd: npm, argv: ["run", "lint"] },
  { name: "unit tests", cmd: npm, argv: ["test"] },
  { name: "electron checks", cmd: npm, argv: ["run", "test:electron"] },
  { name: "script checks", cmd: process.execPath, argv: ["--test", "scripts/ui-qa/isolation.check.mjs", "scripts/live-launch.check.mjs", "scripts/read-room.check.mjs"] },
  { name: "worker checks", cmd: npm, argv: ["--prefix", "cloudflare/whisper-worker", "test"] },
];
if (!args.has("--no-build")) steps.push({ name: "build", cmd: npm, argv: ["run", "build"] });
if (args.has("--ui")) steps.push({ name: "UI QA", cmd: process.execPath, argv: ["scripts/ui-qa.mjs"], env: { CI: "true" } });
if (args.has("--sync")) {
  steps.push({ name: "sync QA", cmd: process.execPath, argv: ["scripts/ui-qa/sync.mjs"] });
  steps.push({ name: "sync QA (peer tiles)", cmd: process.execPath, argv: ["scripts/ui-qa/sync.mjs", "--peer-tiles"] });
}

/** Run one step; it is stopped together with this script or on timeout. */
function runStep(step) {
  return new Promise((resolve) => {
    const child = spawnOwned(step.cmd, step.argv, {
      cwd: ROOT,
      env: { ...process.env, ...(step.env || {}) },
      stdio: ["ignore", "pipe", "pipe"],
      maxLifetimeMs: STEP_TIMEOUT_MS,
      // QA steps need time to stop their own apps first.
      graceMs: 6000,
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.setEncoding("utf8").on("data", (d) => (stdout += d));
    child.stderr?.setEncoding("utf8").on("data", (d) => (stderr += d));
    child.once("error", (error) => resolve({ status: null, stdout, stderr, error }));
    child.once("close", (status) => resolve({ status, stdout, stderr }));
  });
}

let failed = 0;
for (const step of steps) {
  const started = Date.now();
  const r = await runStep(step);
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  const ok = r.status === 0;
  console.log(`${ok ? "✓" : "✗"} ${step.name} (${secs}s)`);
  if (!ok) {
    failed += 1;
    const text = `${r.stdout || ""}\n${r.stderr || ""}`.trim();
    if (text) console.log(text.split("\n").slice(-80).join("\n"));
    if (r.error) console.log(String(r.error.message || r.error));
  }
}
console.log(`\n${failed === 0 ? "VERIFY PASS" : `VERIFY FAIL: ${failed} step(s)`}`);
process.exit(failed === 0 ? 0 : 1);

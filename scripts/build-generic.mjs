#!/usr/bin/env node
/**
 * Generic (friend) build: build the renderer with all baked-in secrets
 * cleared, verify none of the .env.local values leaked into dist/,
 * then package Windows NSIS + portable. Fails closed on any leak.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SECRET_KEYS = [
  "VITE_VDO_ROOM",
  "VITE_VDO_PASSWORD",
  "VITE_INVITE_HASHES",
  "VITE_GUEST_PASSWORD_HASH",
];

function readEnvValues() {
  const values = [];
  try {
    const text = readFileSync(join(ROOT, ".env.local"), "utf8");
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      if (!SECRET_KEYS.includes(key)) continue;
      const value = trimmed.slice(eq + 1).trim();
      for (const part of value.split(",").map((s) => s.trim()).filter(Boolean)) {
        values.push({ key, value: part });
      }
    }
  } catch {
    // No .env.local: nothing to leak-check.
  }
  return values;
}

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (entry.isFile()) yield full;
  }
}

function scanDist(values) {
  const distDir = join(ROOT, "dist");
  const hits = [];
  for (const file of walk(distDir)) {
    const buf = readFileSync(file);
    for (const { key, value } of values) {
      if (buf.includes(Buffer.from(value))) hits.push(`${key} in ${file}`);
    }
  }
  return hits;
}

const env = { ...process.env };
for (const key of SECRET_KEYS) env[key] = "";

const run = (cmd, args, opts = {}) => {
  const result = spawnSync(cmd, args, {
    stdio: "inherit",
    shell: process.platform === "win32",
    ...opts,
  });
  return result.status ?? 1;
};

let code = run("npm", ["run", "build"], { env, cwd: ROOT });
if (code !== 0) process.exit(code);

const values = readEnvValues();
const hits = scanDist(values);
if (hits.length > 0) {
  console.error("GENERIC BUILD ABORTED — secrets leaked into dist/:");
  for (const hit of hits) console.error(" -", hit);
  process.exit(1);
}
console.log(
  `Generic build clean: ${values.length} secret value(s) checked, none in dist/.`,
);

code = run(
  process.platform === "win32" ? "npx.cmd" : "npx",
  ["electron-builder", "--win", "nsis", "portable"],
  { cwd: ROOT },
);
process.exit(code);

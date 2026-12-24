#!/usr/bin/env node
/**
 * Dev launcher: start Vite, wait for it, then open the Electron app
 * pointed at the dev server (CREW_DEV_URL). Extra args go to Electron,
 * e.g. `npm run dev:electron -- --pin`.
 */
import { createRequire } from "node:module";
import { spawnOwned, stopAllOwned } from "./ui-qa/lifecycle.mjs";

const require = createRequire(import.meta.url);
const viteBin = require.resolve("vite/bin/vite.js");
const electronBin = require("electron");
const DEV_URL = "http://127.0.0.1:5173";

// Stopped together with this script, also on SIGINT and SIGTERM. The app gets
// time to save its profile before it is killed.
function run(command, args, opts = {}) {
  return spawnOwned(command, args, {
    stdio: "inherit",
    group: false,
    graceMs: 8000,
    ...opts,
  });
}

async function stopAndExit(code) {
  await stopAllOwned();
  process.exit(code);
}

const vite = run(process.execPath, [viteBin, "--port", "5173", "--host", "127.0.0.1"]);

async function waitForVite(timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(DEV_URL);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`Vite did not come up at ${DEV_URL}`);
}

try {
  await waitForVite();
} catch (error) {
  console.error(error.message);
  await stopAndExit(1);
}

const electron = run(electronBin, ["electron/main.cjs", ...process.argv.slice(2)], {
  env: { ...process.env, CREW_DEV_URL: DEV_URL },
});

electron.on("exit", (code) => void stopAndExit(code ?? 0));

vite.on("exit", (code) => {
  if (code !== null && code !== 0) void stopAndExit(code);
});

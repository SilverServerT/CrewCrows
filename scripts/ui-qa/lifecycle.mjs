/**
 * Child processes that never outlive the script that started them.
 *
 * Processes started with `spawnOwned` are stopped when this process exits,
 * throws, or gets SIGINT/SIGTERM/SIGHUP. On Linux the kernel also stops them
 * if this process is killed outright (`setpriv --pdeathsig`).
 */
import { spawn } from "node:child_process";
import fs from "node:fs";

const SETPRIV = "/usr/bin/setpriv";
const SIGNAL_EXIT_CODES = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 };
const GRACE_MS = 2500;
const MAX_TIMER_MS = 2 ** 31 - 1;

const owned = new Set();
let handlersInstalled = false;
let stopping = false;

const isRunning = (child) =>
  Boolean(child?.pid) && child.exitCode === null && child.signalCode === null;

function sendSignal(pid, signal) {
  try {
    process.kill(pid, signal);
  } catch {
    // Already gone.
  }
}

function killHard({ child, group }) {
  // A group outlives its leader while helpers are left, so signal it as a whole.
  if (group) sendSignal(-child.pid, "SIGKILL");
  else if (isRunning(child)) sendSignal(child.pid, "SIGKILL");
}

function waitForExit(child, timeoutMs) {
  if (!isRunning(child)) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      child.off("exit", done);
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    child.once("exit", done);
  });
}

/** SIGTERM first, SIGKILL for whatever is left after the grace time. */
export async function stopChild(child, graceMs) {
  if (!child?.pid) return;
  const entry = [...owned].find((e) => e.child === child) || {
    child,
    group: false,
    graceMs: GRACE_MS,
  };
  if (isRunning(child)) {
    sendSignal(child.pid, "SIGTERM");
    await waitForExit(child, graceMs ?? entry.graceMs);
  }
  if (isRunning(child) || owned.has(entry)) {
    killHard(entry);
    await waitForExit(child, 1000);
  }
  owned.delete(entry);
}

export async function stopAllOwned() {
  await Promise.all([...owned].map((e) => stopChild(e.child)));
}

async function onSignal(signal) {
  if (stopping) return;
  stopping = true;
  await stopAllOwned();
  process.exit(SIGNAL_EXIT_CODES[signal]);
}

function installHandlers() {
  if (handlersInstalled) return;
  handlersInstalled = true;
  for (const signal of Object.keys(SIGNAL_EXIT_CODES)) {
    process.on(signal, () => void onSignal(signal));
  }
  // Last resort: also runs after an uncaught error or process.exit().
  process.on("exit", () => {
    for (const entry of owned) killHard(entry);
  });
}

/**
 * Like `spawn`, but the child is stopped together with this process.
 * `maxLifetimeMs` stops it earlier, `graceMs` is the time between SIGTERM and
 * SIGKILL. `group: false` keeps the child in the
 * terminal's process group, for interactive use.
 */
export function spawnOwned(command, args, options = {}) {
  const {
    maxLifetimeMs = 0,
    graceMs = GRACE_MS,
    group = true,
    ...spawnOptions
  } = options;
  if (stopping) throw new Error("This script is stopping");
  installHandlers();
  const tied = process.platform === "linux" && fs.existsSync(SETPRIV);
  const child = spawn(
    tied ? SETPRIV : command,
    tied ? ["--pdeathsig", "TERM", "--", command, ...args] : args,
    { ...spawnOptions, detached: group && process.platform !== "win32" },
  );
  if (!child.pid) return child; // The caller gets the "error" event.
  const entry = {
    child,
    group: group && process.platform !== "win32",
    graceMs,
  };
  owned.add(entry);
  let timer = null;
  if (maxLifetimeMs > 0) {
    timer = setTimeout(() => {
      console.error(`Maximum lifetime reached, stopping pid ${child.pid}`);
      void stopChild(child);
    }, Math.min(maxLifetimeMs, MAX_TIMER_MS));
    timer.unref();
  }
  child.once("exit", () => {
    clearTimeout(timer);
    // Helpers of a child that ended by itself must not stay behind.
    if (entry.group && owned.has(entry)) killHard(entry);
    owned.delete(entry);
  });
  return child;
}

/** Read a positive number of minutes, for lifetime options. */
export function minutesToMs(value, name) {
  const minutes = Number(value);
  if (!Number.isFinite(minutes) || minutes <= 0) {
    throw new Error(`${name} needs a positive number of minutes`);
  }
  return minutes * 60000;
}

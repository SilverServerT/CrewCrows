const KILL_GRACE_MS = 2000;

/**
 * execFile's timeout sends SIGTERM only, so a command that ignores it would
 * never end and would keep its repo busy. Force it shortly after the timeout.
 */
function killIfStuck(child, timeoutMs) {
  setTimeout(() => child.kill("SIGKILL"), timeoutMs + KILL_GRACE_MS).unref();
}

module.exports = { killIfStuck };

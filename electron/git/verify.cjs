// Running the project's own verify command.

const { execFile } = require("node:child_process");
const { killIfStuck } = require("../killIfStuck.cjs");
const { envWithoutSecrets } = require("../commandEnv.cjs");
const {
  LANDING_MESSAGES,
  gitError,
  runGit,
} = require("./run.cjs");
const {
  validateRepoRootLite,
} = require("./status.cjs");

const DEPENDENCY_FILES = [
  "package.json",
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lock",
  "bun.lockb",
];

const VERIFY_MAX_ARGS = 16;
const VERIFY_MAX_ARG_LENGTH = 256;
const VERIFY_MIN_TIMEOUT_MS = 50;
const VERIFY_DEFAULT_TIMEOUT_MS = 300_000;
const VERIFY_MAX_TIMEOUT_MS = 600_000;
const VERIFY_OUTPUT_TAIL = 4000;
const VERIFY_MAX_BUFFER = 256 * 1024;

function validateVerifyArgv(argv) {
  if (!Array.isArray(argv) || argv.length === 0) {
    throw gitError("invalid-argv", LANDING_MESSAGES["invalid-argv"]);
  }
  if (argv.length > VERIFY_MAX_ARGS) {
    throw gitError("invalid-argv", LANDING_MESSAGES["invalid-argv"]);
  }
  const out = [];
  for (const arg of argv) {
    if (
      typeof arg !== "string" ||
      arg.length === 0 ||
      arg.length > VERIFY_MAX_ARG_LENGTH ||
      /[\0\r\n]/.test(arg)
    ) {
      throw gitError("invalid-argv", LANDING_MESSAGES["invalid-argv"]);
    }
    out.push(arg);
  }
  if (!out[0].trim()) {
    throw gitError("invalid-argv", LANDING_MESSAGES["invalid-argv"]);
  }
  return out;
}

function verifyTimeout(timeoutMs) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return VERIFY_DEFAULT_TIMEOUT_MS;
  }
  return Math.max(
    VERIFY_MIN_TIMEOUT_MS,
    Math.min(VERIFY_MAX_TIMEOUT_MS, Math.floor(timeoutMs)),
  );
}

function scrubVerifyEnv() {
  const env = {};
  for (const [key, value] of Object.entries(envWithoutSecrets())) {
    if (key.startsWith("GIT_")) continue;
    if (key === "SSH_ASKPASS" || key === "SSH_ASKPASS_REQUIRE") continue;
    env[key] = value;
  }
  env.GIT_TERMINAL_PROMPT = "0";
  return env;
}

/**
 * Run a local verify command in a repo/worktree cwd using execFile argv
 * only (never a shell). Captures a truncated output tail, exit code,
 * duration and timedOut flag. Empty/oversized argv refuses invalid-argv.
 * Timeout is never a pass.
 */
async function runVerify(cwd, argvRaw, timeoutMsRaw = VERIFY_DEFAULT_TIMEOUT_MS) {
  await validateRepoRootLite(cwd);
  const argv = validateVerifyArgv(argvRaw);
  const timeoutMs = verifyTimeout(timeoutMsRaw);
  const started = Date.now();
  const env = scrubVerifyEnv();
  return new Promise((resolve) => {
    const child = execFile(
      argv[0],
      argv.slice(1),
      {
        cwd,
        env,
        timeout: timeoutMs,
        maxBuffer: VERIFY_MAX_BUFFER,
        shell: false,
        windowsHide: true,
      },
      (error, stdoutRaw, stderrRaw) => {
        const durationMs = Date.now() - started;
        let exitCode = 0;
        let timedOut = false;
        let overflow = false;
        if (error) {
          if (
            error.killed &&
            (error.signal === "SIGTERM" || error.signal === "SIGKILL")
          ) {
            timedOut = true;
            exitCode = null;
          } else if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
            overflow = true;
            exitCode = 1;
          } else if (typeof error.code === "number") {
            exitCode = error.code;
          } else {
            exitCode = null;
          }
        }
        const stdout = String(stdoutRaw || "");
        const stderr = String(stderrRaw || "");
        const combined = stdout && stderr
          ? `${stdout}\n${stderr}`
          : stdout || stderr;
        const truncated = overflow || combined.length > VERIFY_OUTPUT_TAIL;
        const output = truncated
          ? combined.slice(combined.length - VERIFY_OUTPUT_TAIL)
          : combined;
        resolve({
          ok: !timedOut && !overflow && exitCode === 0,
          exitCode,
          timedOut,
          durationMs,
          output,
          truncated,
        });
      },
    );
    killIfStuck(child, timeoutMs);
  });
}

/** package.json and lock files tracked in a worktree, outside node_modules. */
async function listDependencyFiles(repoPath) {
  const out = await runGit(repoPath, [
    "ls-files",
    "-z",
    "--",
    ...DEPENDENCY_FILES.map((name) => `:(glob)**/${name}`),
  ]);
  return out
    .split("\0")
    .filter((file) => file && !file.split("/").includes("node_modules"));
}

module.exports = {
  runVerify,
  listDependencyFiles,
};

import path from "node:path";

/**
 * How the owner's app is started and found again. Pure helpers for
 * live-app.mjs. The debug port and the test hook let any local program act
 * as the owner, so both stay off unless `--debug` asks for them.
 */
export function launchArgs(mainFile, { debug, port }) {
  return debug
    ? [mainFile, `--remote-debugging-port=${port}`, "--test-hook"]
    : [mainFile];
}

/** The owner's environment, without a leftover switch that opens the hook. */
export function launchEnv(env) {
  return Object.fromEntries(
    Object.entries(env).filter(([key]) => key !== "CREW_TEST_HOOK"),
  );
}

/**
 * True for the starter of the owner's app from this checkout: `node
 * .bin/electron electron/main.cjs`. It passes a stop signal on to the app and
 * ends with it. Electron itself overwrites its arguments and environment.
 * Test rigs run the same file with their own HOME, and are never matched.
 */
export function isOwnerApp({ args, env, cwd }, { mainFile, home }) {
  return (
    /(^|\/)node$/.test(args[0] ?? "") &&
    /\/\.bin\/electron$/.test(args[1] ?? "") &&
    args.slice(2).some((a) => !a.startsWith("-") && path.resolve(cwd, a) === mainFile) &&
    !args.some((a) => a.startsWith("--user-data-dir")) &&
    env.includes(`HOME=${home}`)
  );
}

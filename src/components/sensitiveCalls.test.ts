import { describe, expect, it } from "vitest";

/**
 * The wiring tests read a fixed list of files, so a rule like "never happens"
 * stays green when code moves to a file they do not read. This sweep reads all
 * app source and pins which file may hold each sensitive call. Moving one of
 * these on purpose means changing this table in the same commit.
 */
const files = import.meta.glob<string>("../**/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
});

/** Tests, and helpers that only tests import. */
const isTestCode = (path: string) =>
  /\.test\.tsx?$/.test(path) || path === "../hooks/agentJobRig.ts";

const strip = (code: string) =>
  code
    .replace(/(^|[\s{])\/\*[\s\S]*?\*\//g, "$1")
    .replace(/(^|\s)\/\/.*$/gm, "$1")
    .replace(/\s+/g, "");

// The glob writes files in this folder as "./Name".
const app = Object.entries(files)
  .map(([path, text]) => [path.replace(/^\.\//, "../components/"), text] as const)
  .filter(([path]) => !isTestCode(path))
  .map(([path, text]) => [path.slice(3), strip(text)] as const);

const holders = (call: string) =>
  Object.fromEntries(
    app
      .map(([path, text]) => [path, text.split(strip(call)).length - 1] as const)
      .filter(([, count]) => count > 0),
  );

const SHELL = "components/AppShell.tsx";

describe("where sensitive calls may live", () => {
  it("reads the whole app", () => {
    expect(app.length).toBeGreaterThan(150);
    expect(app.map(([path]) => path)).toContain(SHELL);
  });

  it.each<[string, Record<string, number>]>([
    // The mic.
    ["setMicEnabled(", { [SHELL]: 4 }],
    ["setMicMuted(false)", { [SHELL]: 1 }],
    [".setMicMuted(", { [SHELL]: 2 }],
    ["enableMicForTalk(", { [SHELL]: 2 }],
    ["prefsRef.current.micMuted =", { [SHELL]: 4 }],
    ["prefsRef.current.micEnabled =", { [SHELL]: 2 }],
    // What the desktop side lets the call page open.
    ["setDevicesOn?.(", { "hooks/useDevicesOn.ts": 1 }],
    ["useDevicesOn(desktop, micEnabled, camEnabled || screenMode === \"obs\")", { [SHELL]: 1 }],
    // Pages that can publish.
    ["guestUrl(", { [SHELL]: 3, "lib/guestUrl.ts": 1 }],
    ["buildVdoUrl(", { "lib/guestUrl.ts": 1, "lib/vdoUrl.ts": 2 }],
    ["createVdoBridge(", { [SHELL]: 1, "lib/vdoBridge.ts": 1 }],
    // Who may run what.
    [".openRoot(", { "lib/peerMessages.ts": 1 }],
    [
      'provenance: "remote"',
      { "lib/agentJobAuth.ts": 1, "lib/peerMessages.ts": 1 },
    ],
    [
      "LOCAL_LINEAGE",
      {
        [SHELL]: 3,
        "hooks/useAgentChat.ts": 3,
        "hooks/useAgentDispatch.ts": 2,
        "lib/agentJobAuth.ts": 1,
      },
    ],
    ["createWhisperInbox(", { [SHELL]: 1, "lib/whisperInbox.ts": 1 }],
  ])("%s", (call, expected) => {
    expect(holders(call)).toEqual(expected);
  });
});

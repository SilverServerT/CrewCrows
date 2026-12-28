#!/usr/bin/env node
/**
 * Two-instance (two-peer) isolated Electron UI QA for cross-device flows
 * that the single-instance pipeline cannot cover.
 *
 *   - spawns its own private Xvfb display
 *   - launches TWO Electron app instances with separate isolated HOMEs and
 *     separate random CDP ports on the same private DISPLAY
 *   - uses only fake data / fake VDO rooms (`crew-ui-qa-sync-*`) and never
 *     touches the live app/profile/ports
 *   - saves screenshots + report.json into the output dir and exits non-zero
 *     on any failed check
 *
 * Usage:
 *   node scripts/ui-qa/sync.mjs
 *   node scripts/ui-qa/sync.mjs --out qa-out --only invite
 *   node scripts/ui-qa/sync.mjs --peer-tiles     # optional experimental scenario
 */
import fs from "node:fs";
import path from "node:path";
import {
  ROOT,
  assert,
  captureFull,
  connectCdp,
  freePort,
  launchApp,
  sleep,
  startFreeXvfb,
  stopChild,
  tempRoot,
  waitForDocument,
} from "./lib.mjs";
import lostConnection from "./sync/scenarios/lost-connection.mjs";
import connection from "./sync/scenarios/connection.mjs";
import chat from "./sync/scenarios/chat.mjs";
import agents from "./sync/scenarios/agents.mjs";
import devices from "./sync/scenarios/devices.mjs";
import screen from "./sync/scenarios/screen.mjs";
import roomReading from "./sync/scenarios/room-reading.mjs";
import rotate from "./sync/scenarios/rotate.mjs";
import versions from "./sync/scenarios/versions.mjs";
import layout from "./sync/scenarios/layout.mjs";

const USAGE = `Usage: node scripts/ui-qa/sync.mjs [options]

Two-instance (two-peer) isolated Electron UI QA for cross-device flows.

Options:
  --out <dir>           Artifact output dir (default: qa-out)
  --only <substring>    Run only scenarios whose id/title contains substring
  --keep-temp           Keep the isolated HOME profile dirs on exit
  --peer-tiles          Also run the optional experimental peer-tiles and
                        single-camera scenarios
  --help, -h            Show this help

Scenarios:
  sync-invite-join-rooms  Peer B joins Peer A's crew via invite; a new
                          room of A shows up at B
  sync-presence-chat      Both peers in General; sidebar roster presence and
                          chat delivery from A to B
  sync-chat-catchup       Peer A sends messages in General before Peer B joins;
                          B catches up missed text (stable uids, no duplicates)
  sync-chat-rooms         Two rooms at once: chat, typing and join notices stay in
                          their own room, a later joiner catches up only that
                          room and never a private command
  sync-agent-rename       Peer A shares a named agent, renames its connection
                          agentName, and Peer B replaces the old name with the
                          same single shared agent (stable connection id)
  sync-agent-job          B's request to A's shared agent runs once without MCP
                          tools; an unshared agent stays private
  sync-agent-one-answer   An answer finished while the owner is elsewhere stays
                          one row on both sides, also after a restart
  sync-agent-end          The owner ends B's request, refuses the next one and
                          answers again after Open again
  sync-rotate-room        After Rotate now the old invite reaches nobody, and a
                          new invite brings both peers back together
  sync-peer-versions      Both apps learn each other's version; an older one is
                          marked and its agent request refused until it updates
  sync-two-camera-layout  Two camera rows over two crows in Stack, two equal
                          half-height tiles in Tiles, and tile CSS for 0-4 tiles
  sync-lost-connection-*  A dropped camera shows the crow, returns or times out
  sync-peer-tiles         (optional, requires --peer-tiles) Remote camera tile
                          appears in Peer A's Tiles layout grid and its rows
                          adapt to the live tile count
  sync-single-camera-layout
                          (optional, requires --peer-tiles) A single remote
                          camera covers only the first crow in Stack

The suite always starts its own private Xvfb display and two isolated HOME
profiles with fake media devices. It never attaches to the live app profile,
display, or CDP ports.`;

const FORBIDDEN_PORTS = new Set([9321, 9226, 5173]);

function parseArgs(argv) {
  const out = {
    outDir: path.join(ROOT, "qa-out"),
    keepTemp: false,
    only: "",
    peerTiles: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      console.log(USAGE);
      process.exit(0);
    } else if (arg === "--keep-temp") {
      out.keepTemp = true;
    } else if (arg === "--peer-tiles") {
      out.peerTiles = true;
    } else if (arg === "--only") {
      const val = argv[++i];
      if (!val) throw new Error(`--only needs a substring\n${USAGE}`);
      out.only = val;
    } else if (arg === "--out") {
      const val = argv[++i];
      if (!val) throw new Error(`--out needs a directory\n${USAGE}`);
      out.outDir = path.resolve(ROOT, val);
    } else {
      throw new Error(`Unknown argument: ${arg}\n${USAGE}`);
    }
  }
  return out;
}

const OPTS = parseArgs(process.argv.slice(2));

function log(...args) {
  console.log(...args);
}

async function freeQaPort() {
  for (;;) {
    const port = await freePort();
    if (!FORBIDDEN_PORTS.has(port)) return port;
  }
}

// Peers keep their state from one scenario to the next, so the order is fixed.
const ORDER = [
  "sync-lost-connection-stack",
  "sync-lost-connection-tiles",
  "sync-invite-join-rooms",
  "sync-presence-chat",
  "sync-chat-catchup",
  "sync-chat-rooms",
  "sync-room-reading",
  "sync-agent-rename",
  "sync-agent-job",
  "sync-agent-one-answer",
  "sync-agent-end",
  "sync-devices-off",
  "sync-screen-share",
  "sync-rotate-room",
  "sync-peer-versions",
  "sync-two-camera-layout",
  "sync-peer-tiles",
  "sync-single-camera-layout",
];
const ALL = [lostConnection, connection, chat, roomReading, agents, devices, screen, rotate, versions, layout].flat();
const SCENARIOS = ORDER.map((id) => {
  const found = ALL.find((s) => s.id === id);
  if (!found) throw new Error(`No scenario ${id}`);
  return found;
});
if (ALL.length !== ORDER.length) throw new Error("A scenario is missing from ORDER");

async function main() {
  fs.mkdirSync(OPTS.outDir, { recursive: true });

  const only = OPTS.only.trim();
  const matched = only
    ? SCENARIOS.filter(
        (s) =>
          s.id.toLowerCase().includes(only.toLowerCase()) ||
          (s.title || "").toLowerCase().includes(only.toLowerCase()),
      )
    : SCENARIOS;
  if (matched.length === 0) {
    console.error(`Sync UI QA: no scenarios matched "${only}".`);
    process.exit(1);
  }
  const scenarios = matched.filter(
    (s) => !s.requiresPeerTiles || OPTS.peerTiles,
  );
  if (scenarios.length === 0) {
    console.error(
      `Sync UI QA: matching scenario requires --peer-tiles: ${matched
        .map((s) => s.id)
        .join(", ")}`,
    );
    process.exit(1);
  }
  if (!OPTS.peerTiles && matched.some((s) => s.requiresPeerTiles)) {
    log(
      "Sync UI QA: skipping optional sync-peer-tiles scenario (enable with --peer-tiles).",
    );
  }

  const { display, xvfb } = await startFreeXvfb();
  const homeA = tempRoot();
  const homeB = tempRoot();
  const portA = await freeQaPort();
  let portB = await freeQaPort();
  while (portB === portA || FORBIDDEN_PORTS.has(portB)) {
    portB = await freeQaPort();
  }

  let appA = null;
  let appB = null;
  let cdpA = null;
  let cdpB = null;
  // Fake media devices are always available (no camera starts until the
  // user/QA toggles it) so default scenarios can cover multi-camera layout.
  // Not --use-fake-ui-for-media-stream: it skips Electron's permission
  // question, and with it the rules in electron/mediaPermissions.cjs.
  const extraArgs = ["--use-fake-device-for-media-stream"];
  const report = {
    startedAt: new Date().toISOString(),
    mode: OPTS.peerTiles ? "peer-tiles-enabled" : "default",
    scenarios: [],
    ok: false,
  };
  let exitCode = 0;

  try {
    log(
      `Sync UI QA: display ${display}, HOME A ${homeA}, HOME B ${homeB}, CDP ${portA}/${portB}${OPTS.peerTiles ? " (--peer-tiles)" : ""} (fake media devices)`,
    );
    appA = await launchApp({
      display,
      home: homeA,
      port: portA,
      extraArgs,
      // Answers Crew's own "What do you want to share?" window, which nobody
      // can click here.
      testHook: true,
    });
    appB = await launchApp({
      display,
      home: homeB,
      port: portB,
      extraArgs,
      testHook: false,
    });
    cdpA = await connectCdp(appA.page.webSocketDebuggerUrl);
    cdpB = await connectCdp(appB.page.webSocketDebuggerUrl);
    for (const cdp of [cdpA, cdpB]) {
      await cdp.send("Page.enable");
      await cdp.send("Runtime.enable");
      await cdp.send("Log.enable");
    }
    await Promise.all([waitForDocument(cdpA), waitForDocument(cdpB)]);

    const exceptionsA = [];
    const exceptionsB = [];
    cdpA.on("Runtime.exceptionThrown", (params) => {
      const d = params.exceptionDetails;
      exceptionsA.push(
        d.exception?.description || d.text || "uncaught exception",
      );
    });
    cdpB.on("Runtime.exceptionThrown", (params) => {
      const d = params.exceptionDetails;
      exceptionsB.push(
        d.exception?.description || d.text || "uncaught exception",
      );
    });

    for (const def of scenarios) {
      log(`\n▶ ${def.id} — ${def.title || ""}`);
      exceptionsA.length = 0;
      exceptionsB.length = 0;
      const checks = [];
      const artifacts = [];
      const startedAt = Date.now();
      const ctx = {
        opts: OPTS,
        outDir: OPTS.outDir,
        cdpA,
        cdpB,
        appA,
        appB,
        homeA,
        homeB,
        checks,
        check: (c) => {
          checks.push(c);
          return c;
        },
        log,
        assert,
        sleep,
      };

      try {
        const result = await def.run(ctx);
        if (Array.isArray(result?.checks) && result.checks !== checks) {
          for (const c of result.checks) {
            if (!checks.includes(c)) checks.push(c);
          }
        }
        if (Array.isArray(result?.artifacts)) {
          artifacts.push(...result.artifacts.map(String));
        }
      } catch (err) {
        checks.push(
          assert(
            false,
            "scenario completed",
            String(err?.message || err),
          ),
        );
      }

      checks.push(
        assert(
          exceptionsA.length === 0,
          "no uncaught page exceptions (peer A)",
          exceptionsA.slice(0, 5),
        ),
      );
      checks.push(
        assert(
          exceptionsB.length === 0,
          "no uncaught page exceptions (peer B)",
          exceptionsB.slice(0, 5),
        ),
      );

      for (const [peer, cdp] of [
        ["peerA", cdpA],
        ["peerB", cdpB],
      ]) {
        try {
          const buf = await captureFull(cdp);
          const file = path.join(OPTS.outDir, `${def.id}-${peer}.png`);
          fs.writeFileSync(file, buf);
          const rel = path.relative(ROOT, file);
          artifacts.push(rel);
        } catch (err) {
          log(`  (screenshot ${peer} failed: ${err?.message || err})`);
        }
      }

      const failed = checks.filter((c) => !c.ok);
      const durationMs = Date.now() - startedAt;
      for (const check of checks) {
        log(`  ${check.ok ? "✓" : "✗"} ${check.name}`);
        if (!check.ok) log(`      ${JSON.stringify(check.detail)}`);
      }
      for (const art of [...new Set(artifacts)]) log(`  artifact: ${art}`);
      log(`  duration: ${(durationMs / 1000).toFixed(1)}s`);
      if (failed.length > 0) exitCode = 1;
      report.scenarios.push({
        id: def.id,
        title: def.title || "",
        ok: failed.length === 0,
        durationMs,
        checks,
        artifacts: [...new Set(artifacts)],
      });
    }

    const failedScenarios = report.scenarios.filter((s) => !s.ok);
    report.finishedAt = new Date().toISOString();
    report.ok = failedScenarios.length === 0;
    log(
      `\nSync UI QA ${report.ok ? "PASS" : "FAIL"}: ${report.scenarios.length - failedScenarios.length}/${report.scenarios.length} scenarios passed`,
    );
  } catch (err) {
    exitCode = 1;
    report.finishedAt = new Date().toISOString();
    report.ok = false;
    report.error = String(err?.message || err);
    console.error(`\nSync UI QA error: ${err?.message || err}`);
    if (appA?.logs?.()) {
      console.error(`Peer A Electron log tail:\n${appA.logs().slice(-1500)}`);
    }
    if (appB?.logs?.()) {
      console.error(`Peer B Electron log tail:\n${appB.logs().slice(-1500)}`);
    }
  } finally {
    try {
      cdpA?.ws?.close();
    } catch {}
    try {
      cdpB?.ws?.close();
    } catch {}
    await Promise.all([stopChild(appA?.child), stopChild(appB?.child)]);
    await stopChild(xvfb);
    if (!OPTS.keepTemp) {
      try {
        fs.rmSync(homeA, { recursive: true, force: true });
      } catch {}
      try {
        fs.rmSync(homeB, { recursive: true, force: true });
      } catch {}
    } else {
      log(`Kept temp profiles: ${homeA} ${homeB}`);
    }
    if (!report.finishedAt) report.finishedAt = new Date().toISOString();
    try {
      fs.writeFileSync(
        path.join(OPTS.outDir, "report.json"),
        JSON.stringify(report, null, 2),
      );
      log(`Report: ${path.relative(ROOT, path.join(OPTS.outDir, "report.json"))}`);
    } catch (err) {
      console.error(`Could not write report.json: ${err?.message || err}`);
    }
  }
  process.exit(exitCode);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

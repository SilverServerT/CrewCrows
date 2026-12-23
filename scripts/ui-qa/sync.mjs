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
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import {
  MAIN_PAGE,
  ROOT,
  VIEWPORT,
  applySeedAndReload,
  applySeedAny,
  assert,
  captureFull,
  clickByText,
  clickElement,
  connectCdp,
  fillInput,
  findFreeDisplay,
  freePort,
  launchApp,
  near,
  parseGridRows,
  readStageMetrics,
  readStorage,
  seedState,
  selectOption,
  sleep,
  startXvfb,
  tempRoot,
  waitFor,
  waitForDocument,
  waitForSelector,
} from "./lib.mjs";

const USAGE = `Usage: node scripts/ui-qa/sync.mjs [options]

Two-instance (two-peer) isolated Electron UI QA for cross-device flows.

Options:
  --out <dir>           Artifact output dir (default: qa-out)
  --only <substring>    Run only scenarios whose id/title contains substring
  --keep-temp           Keep the isolated HOME profile dirs on exit
  --peer-tiles          Also run the optional experimental peer-tiles scenario
                        (launches both apps with fake media devices)
  --help, -h            Show this help

Scenarios:
  sync-invite-join-rooms  Peer B joins Peer A's crew via invite; live room
                          catalog + project config sync from A to B
  sync-presence-chat      Both peers in General; sidebar roster presence and
                          chat delivery from A to B
  sync-peer-tiles         (optional, requires --peer-tiles) Remote camera tile
                          appears in Peer A's Tiles layout grid

The suite always starts its own private Xvfb display and two isolated HOME
profiles. It never attaches to the live app profile, display, or CDP ports.`;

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

/* ------------------------------------------------------------------ */
/* Fake sync seed / invite helpers                                     */
/* ------------------------------------------------------------------ */

function randomSuffix() {
  return crypto.randomBytes(4).toString("hex");
}

function basicChannels() {
  return [
    { id: "general", name: "General", mode: "video" },
    { id: "voice", name: "Voice", mode: "voice" },
    { id: "afk", name: "AFK", mode: "idle" },
  ];
}

function makeSyncCrewSeed({ layout = "stack", suffix = randomSuffix() } = {}) {
  const channels = basicChannels();
  const seed = seedState({ channels, layout, lastChannel: "general" });
  const crews = JSON.parse(seed["crew.crews.v1"]);
  crews[0] = {
    ...crews[0],
    name: "Sync QA Crew",
    room: `crew-ui-qa-sync-${suffix}`,
    password: `qa-sync-pass-${suffix}`,
    channels: channels.map((c) => ({ ...c })),
    customChannels: [],
  };
  seed["crew.crews.v1"] = JSON.stringify(crews);
  return seed;
}

function encodeInviteFromCrew(crew) {
  const payload = {
    v: 1,
    name: crew.name,
    room: crew.room,
    password: crew.password,
    channels: [...(crew.channels || []), ...(crew.customChannels || [])],
  };
  if (crew.project) payload.project = crew.project;
  return "crew1." + Buffer.from(JSON.stringify(payload)).toString("base64url");
}

/* ------------------------------------------------------------------ */
/* Two-instance launch (reuses lib launchApp unless extra args needed) */
/* ------------------------------------------------------------------ */

async function launchElectron({ display, home, port, extraArgs = [] }) {
  if (extraArgs.length === 0) {
    return launchApp({ display, home, port });
  }
  const electron = path.join(ROOT, "node_modules", ".bin", "electron");
  if (!fs.existsSync(electron)) {
    throw new Error("Electron binary not found — run npm install first.");
  }
  const args = [
    path.join(ROOT, "electron", "main.cjs"),
    `--width=${VIEWPORT.width}`,
    `--height=${VIEWPORT.height}`,
    "--disable-gpu",
    "--mute-audio",
    `--remote-debugging-port=${port}`,
    ...extraArgs,
  ];
  const child = spawn(electron, args, {
    cwd: ROOT,
    env: {
      ...process.env,
      HOME: home,
      XDG_CONFIG_HOME: path.join(home, ".config"),
      DISPLAY: display,
      CREW_OZONE: "x11",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout.on("data", (d) => (logs += String(d)));
  child.stderr.on("data", (d) => (logs += String(d)));

  const deadline = Date.now() + 15000;
  let page = null;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `Electron exited early (${child.exitCode}):\n${logs.slice(-2000)}`,
      );
    }
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json`);
      const targets = await res.json();
      page = targets.find(
        (t) =>
          t.type === "page" &&
          typeof t.url === "string" &&
          MAIN_PAGE.test(t.url),
      );
      if (page) break;
    } catch {
      // CDP not up yet.
    }
    await sleep(150);
  }
  if (!page) {
    try {
      child.kill("SIGTERM");
    } catch {}
    throw new Error(`Timed out waiting for app CDP page:\n${logs.slice(-2000)}`);
  }
  return { child, page, logs: () => logs };
}

async function stopChild(child) {
  if (!child || child.exitCode !== null) return;
  try {
    child.kill("SIGTERM");
  } catch {}
  const deadline = Date.now() + 2000;
  while (child.exitCode === null && Date.now() < deadline) {
    await sleep(100);
  }
  if (child.exitCode === null) {
    try {
      child.kill("SIGKILL");
    } catch {}
  }
}

async function freeQaPort() {
  for (;;) {
    const port = await freePort();
    if (!FORBIDDEN_PORTS.has(port)) return port;
  }
}

/* ------------------------------------------------------------------ */
/* Peer observation / diagnostics helpers                              */
/* ------------------------------------------------------------------ */

const CONNECTED_EXPR = `(() => {
  const live = document.querySelector(".controls__live");
  const meta = document.querySelector(".controls__meta");
  const txt = meta ? (meta.textContent || "") : "";
  return Boolean(live && live.getAttribute("data-on") === "true" && /Connected/.test(txt));
})()`;

async function isConnected(cdp) {
  try {
    return Boolean(await cdp.eval(CONNECTED_EXPR));
  } catch {
    return false;
  }
}

async function peerState(cdp) {
  const raw = await cdp.eval(`JSON.stringify((() => {
    const textOf = (el) => el ? (el.textContent || "").replace(/\\s+/g, " ").trim() : "";
    const active = document.querySelector(".sidebar .channel--active");
    const live = document.querySelector(".controls__live");
    const meta = document.querySelector(".controls__meta");
    const frame = document.querySelector(".stage__frame");
    const frameSrc = frame ? frame.getAttribute("src") : null;
    let frameInfo = null;
    if (frameSrc) {
      try {
        const u = new URL(frameSrc, location.href);
        frameInfo = {
          origin: u.origin,
          room: u.searchParams.get("room"),
          group: u.searchParams.get("group"),
          label: u.searchParams.get("label"),
          hasPassword: Boolean(u.searchParams.get("password")),
        };
      } catch {
        frameInfo = { src: String(frameSrc).slice(0, 120) };
      }
    }
    const members = [...document.querySelectorAll(".sidebar .member .member__name")].map(textOf);
    const channels = [...document.querySelectorAll(".sidebar .channel")].map((el) => ({
      text: textOf(el),
      ariaLabel: el.getAttribute("aria-label"),
      active: el.classList.contains("channel--active"),
    }));
    return {
      href: location.href,
      hasShell: Boolean(document.querySelector(".shell")),
      hasStartPanel: Boolean(document.querySelector(".start-panel")),
      activeChannel: textOf(active),
      liveOn: live ? live.getAttribute("data-on") : null,
      controlsText: textOf(meta),
      connected: Boolean(live && live.getAttribute("data-on") === "true" && /Connected/.test(textOf(meta))),
      frame: frameInfo,
      members,
      channels,
      mediaNotice: textOf(document.querySelector(".media-notice")),
      docWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    };
  })())`);
  return raw ? JSON.parse(raw) : null;
}

async function readActiveCrewInfo(cdp) {
  const crews = await readStorage(cdp, "crew.crews.v1");
  const activeId = await readStorage(cdp, "crew.activeCrew.v1");
  const session = await readStorage(cdp, "crew.session.v1");
  const list = Array.isArray(crews) ? crews : [];
  const crew =
    list.find((c) => c && c.id === activeId) ||
    list.find((c) => c && c.id === "qa-crew") ||
    list[0] ||
    null;
  return { crews: list, crew, activeId, session };
}

function summarizeCrew(crew) {
  if (!crew) return null;
  return {
    id: crew.id,
    name: crew.name,
    room: crew.room,
    owned: crew.owned,
    channels: (crew.channels || []).map((c) => ({
      id: c.id,
      name: c.name,
      mode: c.mode,
    })),
    customChannels: (crew.customChannels || []).map((c) => ({
      id: c.id,
      name: c.name,
      mode: c.mode,
      project: c.project || null,
    })),
  };
}

async function peerDiagnostics(cdp, app, label) {
  let state = null;
  try {
    state = await peerState(cdp);
  } catch (err) {
    state = { error: String(err?.message || err) };
  }
  let active = null;
  try {
    const info = await readActiveCrewInfo(cdp);
    active = {
      sessionName: info.session?.displayName ?? null,
      activeId: info.activeId,
      crewCount: info.crews.length,
      crew: summarizeCrew(info.crew),
    };
  } catch (err) {
    active = { error: String(err?.message || err) };
  }
  const logs = app?.logs?.() || "";
  return {
    peer: label,
    state,
    active,
    appLogTail: logs.slice(-1200),
  };
}

/* ------------------------------------------------------------------ */
/* Peer flow helpers                                                   */
/* ------------------------------------------------------------------ */

const ACTIVE_CHANNEL_EXPR = (name) =>
  `(() => {
    const el = document.querySelector(".sidebar .channel--active");
    return Boolean(el && (el.textContent || "").includes(${JSON.stringify(name)}));
  })()`;

async function joinChannelByName(cdp, name) {
  const active = await cdp.eval(ACTIVE_CHANNEL_EXPR(name));
  if (active) return true;
  await clickByText(cdp, ".sidebar .channel", name);
  return waitFor(cdp, ACTIVE_CHANNEL_EXPR(name), 5000);
}

async function waitConnectedPeer(
  ctx,
  cdp,
  app,
  label,
  channelName,
  timeoutMs = 25000,
) {
  const started = Date.now();
  let ok = false;
  while (Date.now() < started + timeoutMs) {
    ok = await isConnected(cdp);
    if (ok) break;
    await sleep(250);
  }
  const elapsedMs = Date.now() - started;
  const checkName = `Peer ${label} VDO bridge connected (${channelName})`;
  if (!ok) {
    const diag = await peerDiagnostics(cdp, app, label);
    ctx.check(assert(false, checkName, { elapsedMs, ...diag }));
    throw new Error(
      `Peer ${label} did not reach Connected in ${channelName} within ${timeoutMs}ms: ${JSON.stringify(diag)}`,
    );
  }
  ctx.check(assert(true, checkName, { elapsedMs }));
}

async function waitConnectedPair(
  ctx,
  { timeoutMs = 25000, channelName = "General" } = {},
) {
  const started = Date.now();
  let a = false;
  let b = false;
  while (Date.now() < started + timeoutMs) {
    if (!a) a = await isConnected(ctx.cdpA);
    if (!b) b = await isConnected(ctx.cdpB);
    if (a && b) break;
    await sleep(250);
  }
  const elapsedMs = Date.now() - started;
  let diagA = null;
  let diagB = null;
  if (a) {
    ctx.check(
      assert(true, `Peer A VDO bridge connected (${channelName})`, {
        elapsedMs,
      }),
    );
  } else {
    diagA = await peerDiagnostics(ctx.cdpA, ctx.appA, "A");
    ctx.check(
      assert(false, `Peer A VDO bridge connected (${channelName})`, {
        elapsedMs,
        ...diagA,
      }),
    );
  }
  if (b) {
    ctx.check(
      assert(true, `Peer B VDO bridge connected (${channelName})`, {
        elapsedMs,
      }),
    );
  } else {
    diagB = await peerDiagnostics(ctx.cdpB, ctx.appB, "B");
    ctx.check(
      assert(false, `Peer B VDO bridge connected (${channelName})`, {
        elapsedMs,
        ...diagB,
      }),
    );
  }
  if (!a || !b) {
    throw new Error(
      `VDO connection failed in ${channelName}: ${JSON.stringify({
        peerA: diagA,
        peerB: diagB,
      })}`,
    );
  }
}

/**
 * Seed Peer A's crew (basic channels only), join Peer B through the real
 * start-screen invite flow, then put both peers in General and wait for their
 * VDO bridges to report Connected. Returns the shared crew details.
 */
async function pairFresh(ctx, { layoutA = "stack", suffix = randomSuffix() } = {}) {
  const seedA = makeSyncCrewSeed({ layout: layoutA, suffix });
  await applySeedAndReload(ctx.cdpA, seedA, VIEWPORT);
  const aInfo = await readActiveCrewInfo(ctx.cdpA);
  const aCrew = aInfo.crew;
  const channelIds = (aCrew?.channels || []).map((c) => c.id);
  const channelModes = (aCrew?.channels || []).map((c) => c.mode);
  const onlyBasic =
    JSON.stringify(channelIds) === JSON.stringify(["general", "voice", "afk"]) &&
    JSON.stringify(channelModes) === JSON.stringify(["video", "voice", "idle"]);
  ctx.check(
    assert(
      Boolean(aCrew) &&
        onlyBasic &&
        typeof aCrew.room === "string" &&
        aCrew.room.startsWith("crew-ui-qa-sync-") &&
        typeof aCrew.password === "string" &&
        aCrew.password.startsWith("qa-sync-pass-"),
      "Peer A seeded crew has only basic channels and fake sync room",
      aCrew
        ? {
            id: aCrew.id,
            name: aCrew.name,
            room: aCrew.room,
            channels: aCrew.channels,
            hasFakePassword: aCrew.password.startsWith("qa-sync-pass-"),
          }
        : null,
    ),
  );
  if (!aCrew) {
    throw new Error("Peer A crew was not persisted by seedState/applySeedAndReload");
  }

  // Peer B starts from the fresh start screen and joins through the real UI.
  await applySeedAny(ctx.cdpB, {}, VIEWPORT);
  const startVisible = await waitForSelector(ctx.cdpB, ".start-panel", 5000);
  const startState = await peerState(ctx.cdpB);
  ctx.check(
    assert(
      startVisible && startState && !startState.hasShell,
      "Peer B starts on the fresh start screen (no shell)",
      startState,
    ),
  );
  if (!startVisible) {
    throw new Error(
      `Peer B start screen did not render: ${JSON.stringify(startState)}`,
    );
  }

  const invite = encodeInviteFromCrew(aCrew);
  await fillInput(
    ctx.cdpB,
    'input[placeholder="What should people call you?"]',
    "Bella",
  );
  await fillInput(ctx.cdpB, "textarea.start-join-input", invite);
  await clickByText(ctx.cdpB, "button", "Join crew", { exact: true });
  const shellReady = await waitForSelector(ctx.cdpB, ".shell", 8000);
  ctx.check(
    assert(
      shellReady,
      "Peer B app shell renders after joining with invite code",
      shellReady ? undefined : await peerDiagnostics(ctx.cdpB, ctx.appB, "B"),
    ),
  );
  if (!shellReady) {
    const state = await peerState(ctx.cdpB);
    throw new Error(
      `Peer B shell did not render after Join crew: ${JSON.stringify(state)}`,
    );
  }

  const bInfo = await readActiveCrewInfo(ctx.cdpB);
  const joined = bInfo.crews.find(
    (c) => c && c.room === aCrew.room && c.password === aCrew.password,
  );
  ctx.check(
    assert(
      Boolean(joined) &&
        joined.name === aCrew.name &&
        joined.owned === false &&
        bInfo.session?.displayName === "Bella",
      "Peer B crew.crews.v1 has joined crew with matching room/password",
      {
        joined: summarizeCrew(joined),
        expectedRoom: aCrew.room,
        passwordMatches: Boolean(joined && joined.password === aCrew.password),
        session: bInfo.session,
      },
    ),
  );
  if (!joined) {
    throw new Error(
      `Peer B localStorage did not contain the joined crew: ${JSON.stringify(
        summarizeCrew(bInfo.crew),
      )}`,
    );
  }

  // Peer A auto-joins General via crew.lastChannel.v1; Peer B joins General.
  const aAutoJoined = await waitFor(
    ctx.cdpA,
    ACTIVE_CHANNEL_EXPR("General"),
    5000,
  );
  ctx.check(
    assert(
      aAutoJoined,
      "Peer A auto-joined General from crew.lastChannel.v1",
      aAutoJoined ? undefined : await peerDiagnostics(ctx.cdpA, ctx.appA, "A"),
    ),
  );
  if (!aAutoJoined) {
    throw new Error(
      `Peer A did not auto-join General: ${JSON.stringify(
        await peerDiagnostics(ctx.cdpA, ctx.appA, "A"),
      )}`,
    );
  }
  const bJoinedGeneral = await joinChannelByName(ctx.cdpB, "General");
  ctx.check(
    assert(
      bJoinedGeneral,
      "Peer B joined General in the shared room",
      bJoinedGeneral ? undefined : await peerState(ctx.cdpB),
    ),
  );
  if (!bJoinedGeneral) {
    throw new Error(
      `Peer B did not join General: ${JSON.stringify(await peerState(ctx.cdpB))}`,
    );
  }

  await waitConnectedPair(ctx, { timeoutMs: 25000, channelName: "General" });
  return { suffix, seedA, aCrew, bCrew: joined, invite };
}

async function arePaired(ctx) {
  try {
    const aState = await peerState(ctx.cdpA);
    const bState = await peerState(ctx.cdpB);
    if (!aState?.hasShell || !bState?.hasShell) return false;
    const aInfo = await readActiveCrewInfo(ctx.cdpA);
    const bInfo = await readActiveCrewInfo(ctx.cdpB);
    if (!aInfo.crew || !bInfo.crew) return false;
    return (
      aInfo.crew.room === bInfo.crew.room &&
      aInfo.crew.password === bInfo.crew.password
    );
  } catch {
    return false;
  }
}

async function ensurePeersInGeneral(ctx) {
  if (!(await arePaired(ctx))) {
    await pairFresh(ctx, { layoutA: "stack" });
  }
  const aActive = await joinChannelByName(ctx.cdpA, "General");
  const bActive = await joinChannelByName(ctx.cdpB, "General");
  const aState = await peerState(ctx.cdpA);
  const bState = await peerState(ctx.cdpB);
  ctx.check(
    assert(
      aActive &&
        bActive &&
        Boolean(aState?.activeChannel?.includes("General")) &&
        Boolean(bState?.activeChannel?.includes("General")),
      "Both peers have General active",
      {
        peerAActive: aState?.activeChannel,
        peerBActive: bState?.activeChannel,
      },
    ),
  );
  if (!aActive || !bActive) {
    throw new Error(
      `Could not activate General on both peers: ${JSON.stringify({
        peerA: aState,
        peerB: bState,
      })}`,
    );
  }
  await waitConnectedPair(ctx, { timeoutMs: 25000, channelName: "General" });
}

async function ensureProjectDetailsOpen(cdp) {
  const open = await cdp.eval(
    `Boolean(document.querySelector(".codepanel__project")?.hasAttribute("open"))`,
  );
  if (open) return true;
  await clickElement(cdp, ".codepanel__project summary");
  return waitFor(
    cdp,
    `Boolean(document.querySelector(".codepanel__project")?.hasAttribute("open"))`,
    3000,
  );
}

/* ------------------------------------------------------------------ */
/* Scenarios                                                           */
/* ------------------------------------------------------------------ */

const SCENARIOS = [
  {
    id: "sync-invite-join-rooms",
    title:
      "Peer B joins Peer A's crew via start-screen invite; live room catalog and project config sync across peers",
    async run(ctx) {
      const { aCrew } = await pairFresh(ctx, { layoutA: "stack" });

      // Create a custom code room on Peer A through the sidebar "+ Room" form.
      await clickByText(ctx.cdpA, ".section-add-btn", "+ Room");
      const formReady = await waitForSelector(
        ctx.cdpA,
        'input[aria-label="Room name"]',
        3000,
      );
      if (!formReady) {
        throw new Error("Peer A room-create form did not appear");
      }
      await fillInput(ctx.cdpA, 'input[aria-label="Room name"]', "QA Build");
      await selectOption(ctx.cdpA, 'select[aria-label="Room type"]', "code");
      await clickElement(
        ctx.cdpA,
        '.sidebar form.room-create button[type="submit"]',
      );

      const aRoomPersisted = await waitFor(
        ctx.cdpA,
        `(() => {
          try {
            const crews = JSON.parse(localStorage.getItem("crew.crews.v1") || "[]");
            const crew = crews.find((c) => c && c.room === ${JSON.stringify(aCrew.room)});
            const list = crew && Array.isArray(crew.customChannels) ? crew.customChannels : [];
            return list.some((c) => c && c.name === "QA Build" && c.mode === "code");
          } catch { return false; }
        })()`,
        4000,
      );
      const aAfterCreate = await readActiveCrewInfo(ctx.cdpA);
      const createdChannel = (aAfterCreate.crew?.customChannels || []).find(
        (c) => c && c.name === "QA Build",
      );
      ctx.check(
        assert(
          aRoomPersisted &&
            createdChannel &&
            createdChannel.mode === "code" &&
            typeof createdChannel.id === "string",
          "Peer A created QA Build code room via sidebar form",
          createdChannel || summarizeCrew(aAfterCreate.crew),
        ),
      );
      if (!aRoomPersisted || !createdChannel) {
        throw new Error("Peer A custom QA Build room was not persisted");
      }

      const codePanelReady = await waitForSelector(
        ctx.cdpA,
        ".codepanel__project",
        5000,
      );
      if (!codePanelReady) {
        throw new Error(
          `Peer A code panel did not render for QA Build: ${JSON.stringify(
            await peerDiagnostics(ctx.cdpA, ctx.appA, "A"),
          )}`,
        );
      }
      const detailsOpen = await ensureProjectDetailsOpen(ctx.cdpA);
      ctx.check(
        assert(detailsOpen, "Peer A project details section expands", {
          detailsOpen,
        }),
      );

      await fillInput(
        ctx.cdpA,
        ".codepanel__project form input",
        "https://github.com/example/team-project",
        0,
      );
      await fillInput(
        ctx.cdpA,
        ".codepanel__project form input",
        "npm run build",
        2,
      );
      await fillInput(
        ctx.cdpA,
        ".codepanel__project form input",
        "dist",
        3,
      );
      await clickElement(
        ctx.cdpA,
        '.codepanel__project form button[type="submit"]',
      );

      const aProjectPersisted = await waitFor(
        ctx.cdpA,
        `(() => {
          try {
            const crews = JSON.parse(localStorage.getItem("crew.crews.v1") || "[]");
            const crew = crews.find((c) => c && c.room === ${JSON.stringify(aCrew.room)});
            const list = crew && Array.isArray(crew.customChannels) ? crew.customChannels : [];
            const ch = list.find((c) => c && c.name === "QA Build");
            const p = ch && ch.project;
            return Boolean(
              p &&
                p.repoUrl === "https://github.com/example/team-project" &&
                p.buildCommand === "npm run build" &&
                p.outputDir === "dist"
            );
          } catch { return false; }
        })()`,
        5000,
      );
      const aAfterSave = await readActiveCrewInfo(ctx.cdpA);
      const savedChannel = (aAfterSave.crew?.customChannels || []).find(
        (c) => c && c.name === "QA Build",
      );
      const savedProject = savedChannel?.project || null;
      const projectError = await ctx.cdpA.eval(
        `(document.querySelector(".codepanel__project .codepanel__error")?.textContent || "").trim()`,
      );
      ctx.check(
        assert(
          aProjectPersisted &&
            savedProject &&
            savedProject.repoUrl === "https://github.com/example/team-project" &&
            savedProject.buildCommand === "npm run build" &&
            savedProject.outputDir === "dist" &&
            typeof savedProject.updatedAt === "number" &&
            !projectError,
          "Peer A saved project config on QA Build (repoUrl/buildCommand/outputDir)",
          { project: savedProject, projectError },
        ),
      );

      // QA Build is a code channel with its own offscreen VDO transport; wait
      // for it to reconnect before expecting the catalog envelope to go out.
      await waitConnectedPeer(
        ctx,
        ctx.cdpA,
        ctx.appA,
        "A",
        "QA Build",
        25000,
      );

      // Wait for Peer B to receive the live room catalog + project config.
      const bSyncExpr = `(() => {
        try {
          const crews = JSON.parse(localStorage.getItem("crew.crews.v1") || "[]");
          const crew = crews.find((c) => c && c.room === ${JSON.stringify(aCrew.room)});
          if (!crew) return false;
          const list = Array.isArray(crew.customChannels) ? crew.customChannels : [];
          const ch = list.find((c) => c && c.name === "QA Build");
          const p = ch && ch.project;
          return Boolean(
            ch &&
              ch.mode === "code" &&
              p &&
              p.repoUrl === "https://github.com/example/team-project" &&
              p.buildCommand === "npm run build" &&
              p.outputDir === "dist"
          );
        } catch { return false; }
      })()`;
      const syncStarted = Date.now();
      const synced = await waitFor(ctx.cdpB, bSyncExpr, 25000);
      const syncElapsedMs = Date.now() - syncStarted;
      const bAfterSync = await readActiveCrewInfo(ctx.cdpB);
      let failureDiag = null;
      if (!synced) {
        const aState = await peerState(ctx.cdpA);
        const bState = await peerState(ctx.cdpB);
        failureDiag = {
          aFrameGroup: aState?.frame?.group,
          bFrameGroup: bState?.frame?.group,
          aConnected: aState?.connected,
          bConnected: bState?.connected,
          aChannels: aState?.channels?.map((c) => c.text),
          bChannels: bState?.channels?.map((c) => c.text),
          bLogTail: (ctx.appB.logs() || "").slice(-1000),
        };
      }
      const bCustom = (bAfterSync.crew?.customChannels || []).find(
        (c) => c && c.name === "QA Build",
      );
      ctx.check(
        assert(
          synced &&
            bCustom &&
            bCustom.mode === "code" &&
            bCustom.project?.repoUrl === "https://github.com/example/team-project" &&
            bCustom.project?.buildCommand === "npm run build" &&
            bCustom.project?.outputDir === "dist",
          "Peer B crew.crews.v1 receives QA Build room + project config (crewRooms sync)",
          {
            synced,
            elapsedMs: syncElapsedMs,
            bCrew: summarizeCrew(bAfterSync.crew),
            ...(failureDiag || {}),
          },
        ),
      );

      const bSidebarExpr = `(() => {
        const el = [...document.querySelectorAll(".sidebar .channel")].find(
          (b) => (b.textContent || "").includes("QA Build"),
        );
        return Boolean(
          el &&
            /QA Build/.test(el.getAttribute("aria-label") || "") &&
            /code/.test(el.getAttribute("aria-label") || "")
        );
      })()`;
      if (synced) {
        await waitFor(ctx.cdpB, bSidebarExpr, 3000);
      }
      const bSidebarInfo = await ctx.cdpB.eval(
        `JSON.stringify((() => {
          const els = [...document.querySelectorAll(".sidebar .channel")].map((b) => ({
            text: (b.textContent || "").replace(/\\s+/g, " ").trim(),
            ariaLabel: b.getAttribute("aria-label"),
            active: b.classList.contains("channel--active"),
          }));
          const qa = els.find((e) => e.text.includes("QA Build")) || null;
          return { qa, channels: els };
        })())`,
      );
      const bSidebar = JSON.parse(bSidebarInfo);
      ctx.check(
        assert(
          Boolean(bSidebar.qa) &&
            /QA Build/.test(bSidebar.qa.ariaLabel || "") &&
            /code/.test(bSidebar.qa.ariaLabel || ""),
          "Peer B sidebar shows QA Build room with code mode label",
          bSidebar.qa || bSidebar,
        ),
      );

      const bMetrics = await readStageMetrics(ctx.cdpB);
      ctx.check(
        assert(
          bMetrics.doc.scrollWidth <= bMetrics.viewport.width + 1,
          "Peer B viewport has no horizontal overflow after room sync",
          { doc: bMetrics.doc, viewport: bMetrics.viewport },
        ),
      );
    },
  },
  {
    id: "sync-presence-chat",
    title:
      "Both peers in General: Peer A sees Peer B in the In-channel roster and receives chat from A",
    async run(ctx) {
      await ensurePeersInGeneral(ctx);

      // Presence/roster: Peer A's sidebar "In channel" list shows Bella.
      const rosterStarted = Date.now();
      const rosterExpr = `[...document.querySelectorAll(".sidebar .member .member__name")].some(
        (el) => (el.textContent || "").trim() === "Bella"
      )`;
      const rosterSeen = await waitFor(ctx.cdpA, rosterExpr, 25000);
      const rosterElapsedMs = Date.now() - rosterStarted;
      const aStateAfterRoster = await peerState(ctx.cdpA);
      ctx.check(
        assert(
          rosterSeen,
          "Peer A sidebar In-channel roster shows B's display name (Bella)",
          {
            rosterSeen,
            elapsedMs: rosterElapsedMs,
            members: aStateAfterRoster?.members,
            peerAState: rosterSeen
              ? undefined
              : await peerDiagnostics(ctx.cdpA, ctx.appA, "A"),
            peerBState: rosterSeen ? undefined : await peerState(ctx.cdpB),
          },
        ),
      );

      // Chat via VDO from Peer A's composer -> appears on Peer B.
      const message = `Sync QA hello ${randomSuffix()} from Alex to Bella`;
      await fillInput(
        ctx.cdpA,
        '.chat__form input[aria-label="Chat message"]',
        message,
      );
      await waitFor(
        ctx.cdpA,
        `Boolean(document.querySelector(".chat__send") && !document.querySelector(".chat__send").disabled)`,
        2000,
      );
      await clickElement(ctx.cdpA, ".chat__send");
      const aSelfSeen = await waitFor(
        ctx.cdpA,
        `[...document.querySelectorAll(".chat__msg")].some((el) => (el.textContent || "").includes(${JSON.stringify(message)}))`,
        3000,
      );
      ctx.check(
        assert(aSelfSeen, "Peer A chat message renders locally after send", {
          message,
          selfSeen: aSelfSeen,
        }),
      );

      const bDeliveredExpr = `(() => {
        const text = ${JSON.stringify(message)};
        const dom = [...document.querySelectorAll(".chat__msg")].some(
          (el) => (el.textContent || "").includes(text),
        );
        if (!dom) return false;
        try {
          const all = JSON.parse(localStorage.getItem("crew.chatHistory.v1") || "{}");
          return Object.values(all).some(
            (list) =>
              Array.isArray(list) &&
              list.some((e) => e && e.text === text && e.from === "Alex" && e.self === false),
          );
        } catch {
          return false;
        }
      })()`;
      const chatStarted = Date.now();
      const delivered = await waitFor(ctx.cdpB, bDeliveredExpr, 25000);
      const chatElapsedMs = Date.now() - chatStarted;
      let bHistoryTail = null;
      if (!delivered) {
        try {
          const all = await readStorage(ctx.cdpB, "crew.chatHistory.v1");
          if (all && typeof all === "object") {
            const flat = [];
            for (const list of Object.values(all)) {
              if (Array.isArray(list)) {
                for (const e of list.slice(-5)) {
                  if (e && typeof e === "object") {
                    flat.push({
                      text: String(e.text || "").slice(0, 100),
                      from: e.from,
                      self: e.self,
                    });
                  }
                }
              }
            }
            bHistoryTail = flat.slice(-8);
          }
        } catch {}
      }
      ctx.check(
        assert(
          delivered,
          "Chat message from Peer A is delivered to Peer B via VDO",
          {
            delivered,
            elapsedMs: chatElapsedMs,
            message,
            bHistoryTail: delivered ? undefined : bHistoryTail,
            peerBState: delivered ? undefined : await peerState(ctx.cdpB),
            peerADiagnostics: delivered
              ? undefined
              : await peerDiagnostics(ctx.cdpA, ctx.appA, "A"),
            peerBDiagnostics: delivered
              ? undefined
              : await peerDiagnostics(ctx.cdpB, ctx.appB, "B"),
          },
        ),
      );
    },
  },
  {
    id: "sync-peer-tiles",
    title:
      "Optional/experimental: Peer B enables camera and Peer A's Tiles layout shows a remote peer tile",
    requiresPeerTiles: true,
    async run(ctx) {
      // Fresh pair with A in Tiles layout so both peers start clean in General.
      await pairFresh(ctx, { layoutA: "tiles" });

      const bDevicesReady = await waitFor(
        ctx.cdpB,
        `(() => {
          try {
            const raw = localStorage.getItem("crew.videoDevices.v1");
            if (!raw) return false;
            const list = JSON.parse(raw);
            return Array.isArray(list) && list.some((d) => d && d.kind === "videoinput");
          } catch { return false; }
        })()`,
        10000,
      );
      const bCamButton = await ctx.cdpB.eval(
        `JSON.stringify((() => {
          const btn = document.querySelector('.controls button[aria-label="Camera on"]');
          return {
            found: Boolean(btn),
            disabled: btn ? Boolean(btn.disabled) : null,
            ariaLabel: btn ? btn.getAttribute("aria-label") : null,
            devicesRaw: localStorage.getItem("crew.videoDevices.v1"),
          };
        })())`,
      );
      const bCamInfo = JSON.parse(bCamButton);
      if (!bDevicesReady || !bCamInfo.found || bCamInfo.disabled) {
        throw new Error(
          `Peer B camera control/device not ready: ${JSON.stringify({
            bDevicesReady,
            bCamInfo,
            peerB: await peerDiagnostics(ctx.cdpB, ctx.appB, "B"),
          })}`,
        );
      }

      await clickElement(
        ctx.cdpB,
        '.controls button[aria-label="Camera on"]',
      );
      const camEnabled = await waitFor(
        ctx.cdpB,
        `Boolean(document.querySelector('.controls button[aria-label="Camera off"]'))`,
        12000,
      );
      const bCamState = JSON.parse(
        await ctx.cdpB.eval(
          `JSON.stringify((() => {
            const btn = document.querySelector(".controls button[aria-label]");
            const cam = document.querySelector('.controls button[aria-label="Camera off"]') ||
              document.querySelector('.controls button[aria-label="Camera on"]');
            return {
              camFound: Boolean(cam),
              camAriaLabel: cam ? cam.getAttribute("aria-label") : null,
              pressed: cam ? cam.getAttribute("aria-pressed") : null,
              notice: (document.querySelector(".media-notice")?.textContent || "").trim(),
            };
          })())`,
        ),
      );
      ctx.check(
        assert(camEnabled, "Peer B enabled camera with fake media device", {
          camEnabled,
          bCamState,
          bDevicesReady,
        }),
      );
      if (!camEnabled) {
        throw new Error(
          `Peer B camera did not enable: ${JSON.stringify({
            bCamState,
            peerB: await peerDiagnostics(ctx.cdpB, ctx.appB, "B"),
          })}`,
        );
      }

      const peerTileExpr = `(() => {
        const stage = document.querySelector(".stage");
        if (!stage || !stage.classList.contains("stage--tiles")) return false;
        const tiles = [...document.querySelectorAll(".stage__tiles .stage__tile")];
        return tiles.some(
          (el) =>
            el.getAttribute("data-tile-self") !== "yes" &&
            el.getAttribute("data-tile-present") === "yes" &&
            el.getAttribute("data-tile-video") === "on"
        );
      })()`;
      const tileStarted = Date.now();
      const peerTileSeen = await waitFor(ctx.cdpA, peerTileExpr, 25000);
      const tileElapsedMs = Date.now() - tileStarted;
      const tileInfo = JSON.parse(
        await ctx.cdpA.eval(
          `JSON.stringify((() => {
            const stage = document.querySelector(".stage");
            const tiles = [...document.querySelectorAll(".stage__tiles .stage__tile")].map((el) => ({
              streamID: el.getAttribute("data-stream-id"),
              self: el.getAttribute("data-tile-self"),
              present: el.getAttribute("data-tile-present"),
              video: el.getAttribute("data-tile-video"),
              hasFrame: Boolean(el.querySelector(".stage__tile-frame")),
            }));
            return {
              stageClass: stage ? stage.className : null,
              tileCount: tiles.length,
              tiles,
              mediaNotice: (document.querySelector(".media-notice")?.textContent || "").trim(),
            };
          })())`,
        ),
      );
      ctx.check(
        assert(
          peerTileSeen,
          "Peer A Tiles stage renders remote peer tile with present+video on",
          {
            peerTileSeen,
            elapsedMs: tileElapsedMs,
            ...tileInfo,
            peerAState: peerTileSeen
              ? undefined
              : await peerDiagnostics(ctx.cdpA, ctx.appA, "A"),
            peerBState: peerTileSeen
              ? undefined
              : await peerDiagnostics(ctx.cdpB, ctx.appB, "B"),
          },
        ),
      );

      const aMetrics = await readStageMetrics(ctx.cdpA);
      const rows = parseGridRows(aMetrics.gridRows);
      ctx.check(
        assert(
          rows.length === 4 && rows.every((r) => near(r, rows[0], 2)),
          "Peer A Tiles grid keeps 4 equal row tracks",
          {
            gridRows: aMetrics.gridRows,
            parsed: rows,
            tiles: aMetrics.tiles,
          },
        ),
      );
    },
  },
];

/* ------------------------------------------------------------------ */
/* Runner                                                              */
/* ------------------------------------------------------------------ */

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

  const display = findFreeDisplay();
  const xvfb = await startXvfb(display);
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
  const extraArgs = OPTS.peerTiles
    ? ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"]
    : [];
  const report = {
    startedAt: new Date().toISOString(),
    mode: OPTS.peerTiles ? "peer-tiles-enabled" : "default",
    scenarios: [],
    ok: false,
  };
  let exitCode = 0;

  try {
    log(
      `Sync UI QA: display ${display}, HOME A ${homeA}, HOME B ${homeB}, CDP ${portA}/${portB}${OPTS.peerTiles ? " (--peer-tiles, fake media devices)" : ""}`,
    );
    appA = await launchElectron({
      display,
      home: homeA,
      port: portA,
      extraArgs,
    });
    appB = await launchElectron({
      display,
      home: homeB,
      port: portB,
      extraArgs,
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

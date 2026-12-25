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
import http from "node:http";
import path from "node:path";
import {
  ROOT,
  VIEWPORT,
  applySeedAndReload,
  applySeedAny,
  assert,
  captureElement,
  captureFull,
  clickByText,
  clickElement,
  connectCdp,
  decodePng,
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
  stopChild,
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
  --peer-tiles          Also run the optional experimental peer-tiles and
                        single-camera scenarios
  --help, -h            Show this help

Scenarios:
  sync-invite-join-rooms  Peer B joins Peer A's crew via invite; live room
                          catalog + project config sync from A to B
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
  sync-agent-job          B's request to A's shared agent runs once without write
                          or MCP tools; an unshared agent stays private
  sync-agent-one-answer   An answer finished while the owner is elsewhere stays
                          one row on both sides, also after a restart
  sync-agent-end          The owner ends B's request, refuses the next one and
                          answers again after Open again
  sync-peer-versions      Both apps learn each other's version; an older one is
                          marked and its agent request refused until it updates
  sync-hot-build          Live builds: B gets one chat line and tab for A's build,
                          opens its own matching copy, and sees A stop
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

/* ------------------------------------------------------------------ */
/* Fake sync seed / invite helpers                                     */
/* ------------------------------------------------------------------ */

function randomSuffix() {
  return crypto.randomBytes(4).toString("hex");
}

function basicChannels() {
  return [
    { id: "general", name: "General", mode: "video" },
    { id: "hangout", name: "Hangout", mode: "video" },
    { id: "afk", name: "AFK", mode: "idle" },
    { id: "build-room", name: "Build Room", mode: "code", preset: "build-room" },
    { id: "image-gen", name: "ImageGen", mode: "video", preset: "image-gen" },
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
/* Two-instance launch                                                 */
/* ------------------------------------------------------------------ */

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
 * Put Peer B on a fresh start screen and join Peer A's crew through the real
 * invite UI. Returns Peer B's joined crew record + active crew info.
 */
async function joinPeerBFromStart(ctx, aCrew) {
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

  // First-run onboarding can overlay a freshly joined crew; these sync
  // scenarios don't cover it, so dismiss it when it is present.
  if (await waitForSelector(ctx.cdpB, ".wizard__skip", 1200)) {
    await clickElement(ctx.cdpB, ".wizard__skip");
    await waitFor(ctx.cdpB, `!document.querySelector(".wizard")`, 3000);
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
  return { invite, joined, bInfo };
}

/**
 * Seed Peer A's crew (basic channels only), join Peer B through the real
 * start-screen invite flow, then put both peers in General and wait for their
 * VDO bridges to report Connected. Returns the shared crew details.
 */
async function pairFresh(
  ctx,
  { layoutA = "stack", suffix = randomSuffix(), extraSeedA = {} } = {},
) {
  const seedA = { ...makeSyncCrewSeed({ layout: layoutA, suffix }), ...extraSeedA };
  await applySeedAndReload(ctx.cdpA, seedA, VIEWPORT);
  const aInfo = await readActiveCrewInfo(ctx.cdpA);
  const aCrew = aInfo.crew;
  const expectedChannels = basicChannels();
  const onlyBasic =
    JSON.stringify(aCrew?.channels || []) === JSON.stringify(expectedChannels);
  ctx.check(
    assert(
      Boolean(aCrew) &&
        onlyBasic &&
        typeof aCrew.room === "string" &&
        aCrew.room.startsWith("crew-ui-qa-sync-") &&
        typeof aCrew.password === "string" &&
        aCrew.password.startsWith("qa-sync-pass-"),
      "Peer A seeded crew has current default channels and fake sync room",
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
  const { invite, joined } = await joinPeerBFromStart(ctx, aCrew);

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

/**
 * Turn on a peer's fake-media camera and verify the control flips. Shared by
 * the peer-tiles, single-camera and multi-camera layout scenarios.
 */
async function enablePeerCamera(ctx, { cdp, app, label }) {
  const devicesReady = await waitFor(
    cdp,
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
  const camButton = await cdp.eval(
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
  const camInfo = JSON.parse(camButton);
  if (!devicesReady || !camInfo.found || camInfo.disabled) {
    throw new Error(
      `Peer ${label} camera control/device not ready: ${JSON.stringify({
        devicesReady,
        camInfo,
        peer: await peerDiagnostics(cdp, app, label),
      })}`,
    );
  }

  await clickElement(cdp, '.controls button[aria-label="Camera on"]');
  const camEnabled = await waitFor(
    cdp,
    `Boolean(document.querySelector('.controls button[aria-label="Camera off"]'))`,
    12000,
  );
  const camState = JSON.parse(
    await cdp.eval(
      `JSON.stringify((() => {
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
    assert(camEnabled, `Peer ${label} enabled camera with fake media device`, {
      camEnabled,
      camState,
      devicesReady,
    }),
  );
  if (!camEnabled) {
    throw new Error(
      `Peer ${label} camera did not enable: ${JSON.stringify({
        camState,
        peer: await peerDiagnostics(cdp, app, label),
      })}`,
    );
  }
  return { devicesReady, camState };
}

async function enablePeerBCamera(ctx) {
  return enablePeerCamera(ctx, {
    cdp: ctx.cdpB,
    app: ctx.appB,
    label: "B",
  });
}

/**
 * Compare two element screenshots and locate changed pixels. Used to prove a
 * cross-origin VDO iframe camera covers the stage (parent JS cannot inspect
 * the iframe internals).
 */
function diffPixelBounds(aBuf, bBuf, tolerance = 30) {
  const a = decodePng(aBuf);
  const b = decodePng(bBuf);
  if (a.width !== b.width || a.height !== b.height) {
    return {
      sameSize: false,
      detail: `${a.width}x${a.height} vs ${b.width}x${b.height}`,
    };
  }
  const { width, height } = a;
  let changed = 0;
  // Allow a few pixels of scaling and shadow at the edge of each crow row
  // when the artwork moves from the parent overlay into the iframe.
  const rowChanges = [0, 0, 0, 0];
  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const ia = (y * width + x) * a.channels;
      const ib = (y * width + x) * b.channels;
      const d = Math.max(
        Math.abs(a.data[ia] - b.data[ib]),
        Math.abs(a.data[ia + 1] - b.data[ib + 1]),
        Math.abs(a.data[ia + 2] - b.data[ib + 2]),
      );
      if (d > tolerance) {
        changed++;
        rowChanges[Math.floor((y * 4) / height)]++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const total = width * height;
  const bboxW = maxX >= 0 ? maxX - minX + 1 : 0;
  const bboxH = maxY >= 0 ? maxY - minY + 1 : 0;
  return {
    sameSize: true,
    width,
    height,
    changedPixels: changed,
    changedPct: (changed / total) * 100,
    rowChangePct: rowChanges.map((count) => (count * 400) / total),
    bbox: maxX >= 0 ? { x: minX, y: minY, width: bboxW, height: bboxH } : null,
    bboxWidthPct: (bboxW / width) * 100,
    bboxHeightPct: (bboxH / height) * 100,
  };
}

/**
 * Fake-media camera frames are bright saturated green; locate them in a
 * stage screenshot so the assertion measures the camera itself, not just
 * any pixel change (e.g. a backdrop swap or placeholder tile).
 */
function cameraGreenCoverage(buf) {
  const img = decodePng(buf);
  const { width, height } = img;
  let count = 0;
  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * img.channels;
      const r = img.data[i];
      const g = img.data[i + 1];
      const b = img.data[i + 2];
      if (g >= 120 && g >= r * 1.8 && g >= b * 1.8) {
        count++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const bboxW = maxX >= 0 ? maxX - minX + 1 : 0;
  const bboxH = maxY >= 0 ? maxY - minY + 1 : 0;
  return {
    width,
    height,
    greenPixels: count,
    greenPct: (count / (width * height)) * 100,
    bboxWidthPct: (bboxW / width) * 100,
    bboxHeightPct: (bboxH / height) * 100,
  };
}

/**
 * Analyze a stage screenshot for N stacked camera rows: every expected row
 * band must be dominated by fake-camera green, and each internal row boundary
 * must show a low-green gap (the dark grid gap between holders/tiles). This
 * distinguishes real N-row splitting from a single camera stretched full-height.
 */
function cameraGreenRowAnalysis(buf, expectedRows, totalRows = expectedRows) {
  const img = decodePng(buf);
  const { width, height, channels, data } = img;
  const rowFrac = new Float64Array(height);
  let greenCount = 0;
  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    let rowGreen = 0;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * channels;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      // Fake camera is saturated green across a brightness gradient; the
      // backdrop/crow art and dark gaps are desaturated and fail this.
      if (g >= 45 && g >= r * 2 && g >= b * 2) {
        rowGreen++;
        greenCount++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    rowFrac[y] = rowGreen / width;
  }
  const bands = [];
  for (let i = 0; i < expectedRows; i++) {
    // Sample the central 60% of each row band so the inter-row gaps do not
    // dilute the coverage measurement.
    const top = Math.max(0, Math.floor(((i + 0.2) * height) / totalRows));
    const bottom = Math.min(
      height,
      Math.floor(((i + 0.8) * height) / totalRows),
    );
    let sum = 0;
    let samples = 0;
    let minRow = 1;
    for (let y = top; y < bottom; y++) {
      sum += rowFrac[y];
      samples++;
      if (rowFrac[y] < minRow) minRow = rowFrac[y];
    }
    bands.push({
      index: i,
      top,
      bottom,
      meanGreenPct: samples > 0 ? (sum / samples) * 100 : 0,
      minRowGreenPct: minRow * 100,
    });
  }
  const boundaries = [];
  for (let k = 1; k < expectedRows; k++) {
    const expectedY = (k / totalRows) * height;
    const radius = Math.max(4, Math.round(height * 0.045));
    const from = Math.max(0, Math.floor(expectedY - radius));
    const to = Math.min(height - 1, Math.ceil(expectedY + radius));
    let minYBoundary = -1;
    let minGreen = 1;
    let lowRows = 0;
    for (let y = from; y <= to; y++) {
      if (rowFrac[y] < minGreen) {
        minGreen = rowFrac[y];
        minYBoundary = y;
      }
      if (rowFrac[y] < 0.25) lowRows++;
    }
    boundaries.push({
      boundary: k,
      expectedY: Math.round(expectedY),
      minGreenRowY: minYBoundary,
      minGreenPct: minGreen * 100,
      lowRows,
    });
  }
  const bboxW = maxX >= 0 ? maxX - minX + 1 : 0;
  const bboxH = maxY >= 0 ? maxY - minY + 1 : 0;
  const greenPct = (greenCount / (width * height)) * 100;
  const bboxWidthPct = (bboxW / width) * 100;
  const bboxHeightPct = (bboxH / height) * 100;
  const cameraFraction = expectedRows / totalRows;
  const ok =
    greenPct >= 45 * cameraFraction &&
    bboxWidthPct >= 80 &&
    bboxHeightPct >= 75 * cameraFraction &&
    bboxHeightPct <= 100 * cameraFraction + 3 &&
    bands.every((b) => b.meanGreenPct >= 50) &&
    boundaries.every((b) => b.minGreenPct <= 15 && b.lowRows >= 3);
  return {
    width,
    height,
    expectedRows,
    ok,
    greenPct,
    bboxWidthPct,
    bboxHeightPct,
    bands,
    boundaries,
  };
}

/**
 * Poll the peer's .stage screenshot until it shows N stable green camera rows.
 * Used for stack layouts where the VDO grid is a cross-origin iframe.
 */
async function waitForGreenStageRows(cdp, expectedRows, timeoutMs = 30000, totalRows = expectedRows) {
  const started = Date.now();
  let shot = null;
  let analysis = null;
  let okSince = 0;
  while (Date.now() < started + timeoutMs) {
    const next = await captureElement(cdp, ".stage");
    if (next) {
      const nextAnalysis = cameraGreenRowAnalysis(next.buf, expectedRows, totalRows);
      shot = next;
      analysis = nextAnalysis;
      if (nextAnalysis.ok) {
        if (!okSince) okSince = Date.now();
        if (Date.now() - okSince >= 1200) break;
      } else {
        okSince = 0;
      }
    }
    await sleep(450);
  }
  return { shot, analysis, elapsedMs: Date.now() - started };
}

async function ensureProjectDetailsOpen(cdp) {
  // Main tabs (Project | Build | Agent | Preview): open Project, then
  // click "Edit project" when the saved summary is collapsed.
  if (await waitForSelector(cdp, '.codepanel__main-tab[data-tab="project"]', 3000)) {
    await clickElement(cdp, '.codepanel__main-tab[data-tab="project"]');
    await waitFor(
      cdp,
      `document.querySelector('.codepanel__main-tab[data-tab="project"]')?.getAttribute("aria-selected") === "true"`,
      3000,
    );
  }
  const hasForm = await cdp.eval(
    `Boolean(document.querySelector(".codepanel__project form"))`,
  );
  if (hasForm) return true;
  if (!(await waitForSelector(cdp, ".codepanel__project-edit", 3000))) {
    return false;
  }
  await clickElement(cdp, ".codepanel__project-edit");
  return waitFor(
    cdp,
    `Boolean(document.querySelector(".codepanel__project form"))`,
    3000,
  );
}

/* ------------------------------------------------------------------ */
/* Live build (hotload) helpers                                        */
/* ------------------------------------------------------------------ */

/** A tiny static build in the isolated HOME, where "Hotload this build" looks. */
function writeHotBuild(home, slug, title = slug) {
  const dir = path.join(home, "crew-builds", slug);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "index.html"),
    `<!doctype html><title>${slug}</title><h1>${title}</h1>\n`,
  );
}

/** Join the Build Room, open its Preview tab and save the topic slug. */
async function openBuildPreview(cdp, slug) {
  await joinChannelByName(cdp, "Build Room");
  const tab = '.codepanel__main-tab[data-tab="preview"]';
  if (!(await waitForSelector(cdp, tab, 8000))) {
    throw new Error("Build Room panel did not render");
  }
  await clickElement(cdp, tab);
  await fillInput(cdp, "#codepanel-topic", slug);
  await clickElement(cdp, ".codepanel__save");
  await waitFor(
    cdp,
    `(localStorage.getItem("crew.livepreview.v1") || "").includes(${JSON.stringify(slug)})`,
    3000,
  );
}

/** Count messages of one kind arriving from the guest page; changes nothing. */
async function countHotMessages(cdp, kind) {
  await cdp.eval(`(() => {
    window.__qaHotSeen = 0;
    window.addEventListener("message", (event) => {
      if (JSON.stringify(event.data ?? null).includes(${JSON.stringify(kind)})) {
        window.__qaHotSeen += 1;
      }
    });
  })()`);
}

/** What one peer shows for live builds. */
const HOT_VIEW_EXPR = `JSON.stringify((() => {
  const text = (el) => el ? (el.textContent || "").replace(/\\s+/g, " ").trim() : "";
  const all = (sel) => [...document.querySelectorAll(sel)];
  return {
    cards: all(".chat__hotcard").map((el) => ({
      from: el.getAttribute("data-hot-from"),
      topic: el.getAttribute("data-hot-topic"),
      state: text(el.querySelector(".chat__hotstate")),
    })),
    stoppedLines: all(".chat__msg").filter((el) => /stopped hotloading/.test(text(el))).length,
    tabs: all(".codepanel__tab-wrap").map((el) => ({
      label: text(el.querySelector(".codepanel__tab")),
      pill: text(el.querySelector(".codepanel__hotpill")),
      following: text(el.querySelector(".codepanel__follow")),
    })),
    selected: text(document.querySelector('.codepanel__tab[aria-selected="true"]')),
    frame: document.querySelector(".codepanel__frame")?.getAttribute("src") || "",
    received: window.__qaHotSeen || 0,
  };
})())`;

async function hotView(cdp) {
  return JSON.parse(await cdp.eval(HOT_VIEW_EXPR));
}

/** Poll until `ok(view)` holds, then record it as one check. */
async function checkHotView(ctx, cdp, name, ok, timeoutMs = 8000) {
  const started = Date.now();
  let view = await hotView(cdp);
  while (!ok(view) && Date.now() - started < timeoutMs) {
    await sleep(250);
    view = await hotView(cdp);
  }
  ctx.check(assert(ok(view), name, view));
}

/* ------------------------------------------------------------------ */
/* Scenarios                                                           */
/* ------------------------------------------------------------------ */

/**
 * Model (Ollama API) and MCP server on this machine only. Records the prompt
 * and tool names of every model request.
 */
async function startFakeAgentServer() {
  const requests = [];
  // While held, model answers wait, so a test can act during a run.
  let gate = null;
  let release = () => {};
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += String(d)));
    req.on("end", async () => {
      const body = raw ? JSON.parse(raw) : {};
      const reply = (value) => {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(value));
      };
      if (req.url === "/mcp") {
        if (body.id === undefined) return res.writeHead(202).end();
        const result =
          body.method === "tools/list"
            ? { tools: [{ name: "qa_mcp_tool", inputSchema: { type: "object" } }] }
            : { protocolVersion: "2025-03-26", capabilities: {}, serverInfo: { name: "qa" } };
        return reply({ jsonrpc: "2.0", id: body.id, result });
      }
      const users = (body.messages ?? []).filter((m) => m.role === "user");
      const prompt = String(users.at(-1)?.content ?? "");
      requests.push({
        prompt,
        tools: (body.tools ?? []).map((t) => t.function.name).sort(),
      });
      const token = prompt.match(/qa-[a-z]+/)?.[0] ?? "unknown";
      if (gate) await gate;
      reply({ message: { role: "assistant", content: `QA answer for ${token}` }, done: true });
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    requests,
    hold: () => {
      gate = new Promise((resolve) => (release = resolve));
    },
    release: () => {
      release();
      gate = null;
    },
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

/** Send one chat line through the composer. */
async function typeChat(cdp, text) {
  await fillInput(cdp, '.chat__form textarea[aria-label="Chat message"]', text);
  await waitFor(
    cdp,
    `Boolean(document.querySelector(".chat__send") && !document.querySelector(".chat__send").disabled)`,
    2000,
  );
  await clickElement(cdp, ".chat__send");
}

const CHAT_ROWS = (needle) =>
  `[...document.querySelectorAll(".chat__msg")].filter((el) =>
    (el.textContent || "").includes(${JSON.stringify(needle)})).length`;

/**
 * Two fresh peers in General, Peer A sharing one agent ("Sharedbot") that
 * answers through the fake model server.
 */
async function pairWithSharedAgent(ctx, fake) {
  await pairFresh(ctx, {
    extraSeedA: {
      "crew.connections.v1": JSON.stringify([
        {
          id: "conn-qa-shared",
          name: "Sharedbot",
          agentName: "Sharedbot",
          kind: "llm",
          url: `${fake.url}/`,
          templateId: "ollama",
          model: "qa",
          enabled: true,
          shared: true,
        },
      ]),
    },
  });
  await waitConnectedPair(ctx);
  const seen = await waitFor(
    ctx.cdpB,
    `[...document.querySelectorAll(".sidebar .member--agent")].some(
      (el) => (el.textContent || "").includes("Sharedbot"))`,
    20000,
  );
  ctx.check(assert(seen, "Peer B sees the shared agent of Peer A"));
}

async function until(check, timeoutMs = 10000) {
  const started = Date.now();
  while (!(await check())) {
    if (Date.now() - started > timeoutMs) return false;
    await sleep(250);
  }
  return true;
}

/** Freeze or wake a whole app, like a phone that loses signal. */
function signalApp(app, signal) {
  const parents = fs
    .readdirSync("/proc")
    .filter((d) => /^\d+$/.test(d))
    .flatMap((d) => {
      try {
        const stat = fs.readFileSync(`/proc/${d}/stat`, "utf8");
        return [[Number(d), Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1])]];
      } catch {
        return []; // Ended meanwhile.
      }
    });
  const tree = [app.child.pid];
  for (const pid of tree) {
    for (const [child, parent] of parents) if (parent === pid) tree.push(child);
  }
  for (const pid of tree) {
    try {
      process.kill(pid, signal);
    } catch {
      // Ended meanwhile.
    }
  }
}

const CROW = `Boolean(document.querySelector(".stage .lost-connection"))`;
const BELLA_ROWS = `[...document.querySelectorAll(".sidebar .member")].filter((m) => m.querySelector(".member__name")?.textContent === "Bella")`;
const BELLA_RECONNECTING = `${BELLA_ROWS}.length === 1 && ${BELLA_ROWS}[0].textContent.includes("reconnecting")`;

/** Pair up with B's camera on, and prove a healthy call shows no crow. */
async function healthyCamera(ctx, layoutA) {
  await pairFresh(ctx, { layoutA });
  await enablePeerBCamera(ctx);
  const picture = layoutA === "tiles" ? '.stage__tile[data-tile-video="on"]' : ".stage__stack-slot";
  ctx.check(assert(await waitForSelector(ctx.cdpA, picture, 30000), "Peer A shows Bella's camera"));
  ctx.check(assert(!(await waitFor(ctx.cdpA, CROW, 10000)), "no crow during a healthy call"));
}

async function dropBella(ctx, name) {
  signalApp(ctx.appB, "SIGSTOP");
  const at = Date.now();
  const shown = await waitFor(ctx.cdpA, CROW, 11000);
  ctx.check(assert(shown, "the crow covers Bella's picture after she drops", { afterMs: Date.now() - at }));
  ctx.check(assert(await waitFor(ctx.cdpA, BELLA_RECONNECTING, 2000), "the member list says reconnecting"));
  await sleep(600);
  const shot = await captureElement(ctx.cdpA, ".stage");
  if (shot) fs.writeFileSync(path.join(ctx.outDir, `${name}.png`), shot.buf);
  return at;
}

const SCENARIOS = [
  {
    id: "sync-lost-connection-stack",
    title: "A dropped camera shows the crow, survives VDO's hang-up, and clears on return or a real goodbye",
    async run(ctx) {
      await healthyCamera(ctx, "stack");
      const pictureBack = `!${CROW} && Boolean(document.querySelector(".stage__stack-slot")) && ${BELLA_ROWS}.length === 1`;
      try {
        await dropBella(ctx, "sync-lost-connection-stack");
      } finally {
        signalApp(ctx.appB, "SIGCONT");
      }
      ctx.check(assert(await waitFor(ctx.cdpA, pictureBack, 12000), "after a short drop her picture replaces the crow"));
      await sleep(6000);
      try {
        const at = await dropBella(ctx, "sync-lost-connection-stack");
        // VDO closes the connection itself after about 13 s.
        await sleep(Math.max(0, at + 17000 - Date.now()));
        ctx.check(assert(await ctx.cdpA.eval(`${CROW} && ${BELLA_RECONNECTING}`), "the crow and one member row are still there after VDO hung up"));
      } finally {
        signalApp(ctx.appB, "SIGCONT");
      }
      // VDO itself needs about half a minute to bring this picture back.
      ctx.check(assert(await waitFor(ctx.cdpA, pictureBack, 60000), "after a long drop her picture replaces the crow"));
      await sleep(4000);
      await clickByText(ctx.cdpB, "button", "Leave channel");
      ctx.check(assert(!(await waitFor(ctx.cdpA, CROW, 9000)), "leaving on purpose shows no crow"));
    },
  },
  {
    id: "sync-lost-connection-tiles",
    title: "Tiles shows the crow too, and gives the seat up after 34 seconds",
    async run(ctx) {
      await healthyCamera(ctx, "tiles");
      try {
        const at = await dropBella(ctx, "sync-lost-connection-tiles");
        await sleep(Math.max(0, at + 28000 - Date.now()));
        ctx.check(assert(await ctx.cdpA.eval(CROW), "the crow is still there after 28 s"));
        ctx.check(assert(await waitFor(ctx.cdpA, `!${CROW} && ${BELLA_ROWS}.length === 0`, 11000), "then the seat and the member row are gone", { afterMs: Date.now() - at }));
      } finally {
        signalApp(ctx.appB, "SIGCONT");
      }
    },
  },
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
        'form.room-create button[type="submit"]',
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
              p.outputDir === "dist" &&
              !p.buildCommand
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
            bCustom.project?.outputDir === "dist" &&
            !bCustom.project?.buildCommand,
          "Peer B receives QA Build room + project metadata; peer buildCommand stays a suggestion (not applied)",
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
        '.chat__form textarea[aria-label="Chat message"]',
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

      if (delivered) {
        const liveInfo = JSON.parse(
          await ctx.cdpB.eval(
            `JSON.stringify((() => {
              const text = ${JSON.stringify(message)};
              const domCount = [...document.querySelectorAll(".chat__msg")].filter(
                (el) => (el.textContent || "").includes(text),
              ).length;
              let histCount = 0;
              let entry = null;
              try {
                const all = JSON.parse(localStorage.getItem("crew.chatHistory.v1") || "{}");
                for (const list of Object.values(all)) {
                  if (!Array.isArray(list)) continue;
                  for (const e of list) {
                    if (e && e.text === text) {
                      histCount += 1;
                      entry = e;
                    }
                  }
                }
              } catch {}
              return {
                domCount,
                histCount,
                self: entry ? entry.self : null,
                uid: entry && typeof entry.uid === "string" ? entry.uid : null,
              };
            })())`,
          ),
        );
        let aUid = null;
        try {
          const aAll = await readStorage(ctx.cdpA, "crew.chatHistory.v1");
          for (const list of Object.values(aAll || {})) {
            if (!Array.isArray(list)) continue;
            const hit = list.find((e) => e && e.text === message);
            if (hit && typeof hit.uid === "string") aUid = hit.uid;
          }
        } catch {}
        ctx.check(
          assert(
            liveInfo.domCount === 1 &&
              liveInfo.histCount === 1 &&
              liveInfo.self === false &&
              typeof liveInfo.uid === "string" &&
              liveInfo.uid === aUid,
            "Live chat appears once on Peer B and preserves Peer A's stable uid",
            { ...liveInfo, aUid },
          ),
        );
      }
    },
  },
  {
    id: "sync-chat-catchup",
    title:
      "Peer A chats in General before Peer B joins; Peer B catches up missed text via crewChatSync with stable uids and no duplicates",
    async run(ctx) {
      const suffix = randomSuffix();
      const seedA = makeSyncCrewSeed({ layout: "stack", suffix });
      await applySeedAndReload(ctx.cdpA, seedA, VIEWPORT);
      const aInfo = await readActiveCrewInfo(ctx.cdpA);
      const aCrew = aInfo.crew;
      if (!aCrew) {
        throw new Error("Peer A crew missing after sync seed");
      }
      const aAutoJoined = await waitFor(
        ctx.cdpA,
        ACTIVE_CHANNEL_EXPR("General"),
        5000,
      );
      ctx.check(
        assert(
          aAutoJoined,
          "Peer A auto-joined General for catch-up seed",
          aAutoJoined ? undefined : await peerDiagnostics(ctx.cdpA, ctx.appA, "A"),
        ),
      );
      if (!aAutoJoined) {
        throw new Error("Peer A did not auto-join General for catch-up");
      }
      await waitConnectedPeer(
        ctx,
        ctx.cdpA,
        ctx.appA,
        "A",
        "General",
        25000,
      );

      // Keep Peer B on the fresh start screen (not in the room) while A chats.
      await applySeedAny(ctx.cdpB, {}, VIEWPORT);
      const bFresh = await waitForSelector(ctx.cdpB, ".start-panel", 5000);
      ctx.check(
        assert(
          bFresh,
          "Peer B is on the fresh start screen while Peer A chats",
          bFresh ? undefined : await peerState(ctx.cdpB),
        ),
      );
      if (!bFresh) {
        throw new Error("Peer B start screen did not render for catch-up seed");
      }

      const messages = [
        `Catch-up alpha ${suffix}`,
        `Catch-up beta ${suffix}`,
        `Catch-up gamma ${suffix}`,
      ];
      for (const msg of messages) {
        await fillInput(
          ctx.cdpA,
          '.chat__form textarea[aria-label="Chat message"]',
          msg,
        );
        const ready = await waitFor(
          ctx.cdpA,
          `Boolean(document.querySelector(".chat__send") && !document.querySelector(".chat__send").disabled)`,
          3000,
        );
        if (!ready) {
          throw new Error(`Peer A composer send button not ready for: ${msg}`);
        }
        await clickElement(ctx.cdpA, ".chat__send");
        const selfSeen = await waitFor(
          ctx.cdpA,
          `[...document.querySelectorAll(".chat__msg")].some((el) => (el.textContent || "").includes(${JSON.stringify(msg)}))`,
          4000,
        );
        if (!selfSeen) {
          throw new Error(`Peer A message did not render locally: ${msg}`);
        }
      }

      const aSeededExpr = `(() => {
        try {
          const all = JSON.parse(localStorage.getItem("crew.chatHistory.v1") || "{}");
          const msgs = ${JSON.stringify(messages)};
          const flat = Object.values(all).flatMap((l) => (Array.isArray(l) ? l : []));
          return msgs.every((t) => {
            const hits = flat.filter((e) => e && e.text === t);
            return hits.length === 1 && typeof hits[0].uid === "string" && hits[0].uid.length > 0;
          });
        } catch { return false; }
      })()`;
      const aSeeded = await waitFor(ctx.cdpA, aSeededExpr, 5000);
      ctx.check(
        assert(
          aSeeded,
          "Peer A persisted the 3 messages locally with stable uids before Peer B joins",
          aSeeded ? undefined : await readStorage(ctx.cdpA, "crew.chatHistory.v1"),
        ),
      );
      if (!aSeeded) {
        throw new Error("Peer A did not persist the seeded messages");
      }

      // Now Peer B joins the crew via invite and enters General.
      const { joined } = await joinPeerBFromStart(ctx, aCrew);
      const bJoinedGeneral = await joinChannelByName(ctx.cdpB, "General");
      ctx.check(
        assert(
          bJoinedGeneral,
          "Peer B joined General after Peer A seeded messages",
          bJoinedGeneral ? undefined : await peerState(ctx.cdpB),
        ),
      );
      if (!bJoinedGeneral) {
        throw new Error("Peer B did not join General for catch-up");
      }
      await waitConnectedPair(ctx, { timeoutMs: 25000, channelName: "General" });

      const bCatchupExpr = `(() => {
        const msgs = ${JSON.stringify(messages)};
        const dom = [...document.querySelectorAll(".chat__msg")].map(
          (el) => (el.textContent || ""),
        );
        if (!msgs.every((t) => dom.some((x) => x.includes(t)))) return false;
        try {
          const all = JSON.parse(localStorage.getItem("crew.chatHistory.v1") || "{}");
          const flat = Object.values(all).flatMap((l) => (Array.isArray(l) ? l : []));
          return msgs.every((t) => {
            const hits = flat.filter((e) => e && e.text === t);
            return (
              hits.length === 1 &&
              hits[0].self === false &&
              typeof hits[0].uid === "string" &&
              hits[0].uid.length > 0
            );
          });
        } catch { return false; }
      })()`;
      const catchupStarted = Date.now();
      const caughtUp = await waitFor(ctx.cdpB, bCatchupExpr, 25000);
      const catchupElapsedMs = Date.now() - catchupStarted;

      const bCountsInfo = JSON.parse(
        await ctx.cdpB.eval(
          `JSON.stringify((() => {
            const msgs = ${JSON.stringify(messages)};
            const dom = [...document.querySelectorAll(".chat__msg")].map(
              (el) => (el.textContent || "").trim(),
            );
            let hist = {};
            try {
              hist = JSON.parse(localStorage.getItem("crew.chatHistory.v1") || "{}");
            } catch {}
            const flat = Object.values(hist).flatMap((l) => (Array.isArray(l) ? l : []));
            const domCounts = {};
            const historyCounts = {};
            for (const m of msgs) {
              domCounts[m] = dom.filter((x) => x.includes(m)).length;
              historyCounts[m] = flat.filter((e) => e && e.text === m).length;
            }
            return { domCounts, historyCounts };
          })())`,
        ),
      );
      ctx.check(
        assert(
          caughtUp,
          "Peer B receives all 3 missed messages via crewChatSync catch-up",
          {
            caughtUp,
            elapsedMs: catchupElapsedMs,
            messages,
            ...bCountsInfo,
            peerA: caughtUp
              ? undefined
              : await peerDiagnostics(ctx.cdpA, ctx.appA, "A"),
            peerB: caughtUp
              ? undefined
              : await peerDiagnostics(ctx.cdpB, ctx.appB, "B"),
          },
        ),
      );
      ctx.check(
        assert(
          messages.every(
            (m) => bCountsInfo.domCounts[m] === 1 && bCountsInfo.historyCounts[m] === 1,
          ),
          "Peer B shows each caught-up message exactly once (DOM + history)",
          bCountsInfo,
        ),
      );

      let uidMatch = false;
      let uidDetail = null;
      try {
        const aHist = await readStorage(ctx.cdpA, "crew.chatHistory.v1");
        const bHist = await readStorage(ctx.cdpB, "crew.chatHistory.v1");
        const flat = (h) =>
          Object.values(h && typeof h === "object" ? h : {}).flatMap((l) =>
            Array.isArray(l) ? l : [],
          );
        const aEntries = flat(aHist);
        const bEntries = flat(bHist);
        const pairs = messages.map((m) => ({
          text: m,
          a: aEntries.find((e) => e && e.text === m)?.uid ?? null,
          b: bEntries.find((e) => e && e.text === m)?.uid ?? null,
        }));
        uidMatch = pairs.every(
          (p) =>
            typeof p.a === "string" &&
            p.a.length > 0 &&
            p.a === p.b,
        );
        uidDetail = { pairs, peerBJoined: Boolean(joined) };
      } catch (err) {
        uidDetail = { error: String(err?.message || err) };
      }
      ctx.check(
        assert(
          uidMatch,
          "Caught-up messages preserve Peer A's stable uids",
          uidDetail,
        ),
      );
    },
  },
  {
    id: "sync-chat-rooms",
    title:
      "Peer A in General and Peer B in Hangout see nothing of each other's chat; B later catches up General without A's private command",
    async run(ctx) {
      const suffix = randomSuffix();
      await pairFresh(ctx, { layoutA: "stack" });
      await ctx.cdpA.eval(`(() => {
        localStorage.setItem("crew.connections.v1", JSON.stringify([{
          id: "conn-qa-rooms", name: "Roomsbot", kind: "llm",
          url: "http://127.0.0.1:9/", templateId: "ollama", model: "qwen3:8b", enabled: true,
        }]));
        window.dispatchEvent(new Event("crew-connections-changed"));
      })()`);
      const say = async (cdp, text) => {
        await fillInput(cdp, '.chat__form textarea[aria-label="Chat message"]', text);
        await waitFor(cdp, `document.querySelector(".chat__send")?.disabled === false`, 3000);
        await clickElement(cdp, ".chat__send");
        return waitFor(
          cdp,
          `[...document.querySelectorAll(".chat__msg")].some((el) => el.textContent.includes(${JSON.stringify(text)}))`,
          4000,
        );
      };
      const chat = async (cdp) =>
        JSON.parse(
          await cdp.eval(`JSON.stringify({
            shown: document.querySelector(".chat")?.innerText || "",
            stored: JSON.parse(localStorage.getItem("crew.chatHistory.v1") || "{}"),
          })`),
        );
      const count = (state, text) => ({
        shown: state.shown.split(text).length - 1,
        rooms: Object.entries(state.stored).flatMap(([key, list]) =>
          list.filter((e) => e.text.includes(text)).map(() => key.split(":").pop()),
        ),
      });
      const others = (cdp) =>
        cdp.eval(`document.querySelectorAll(".sidebar .member:not(.member--agent)").length`);

      const moved = await joinChannelByName(ctx.cdpB, "Hangout");
      await waitConnectedPeer(ctx, ctx.cdpB, ctx.appB, "B", "Hangout", 25000);
      // Presence reports the rooms every few seconds.
      const apart = await waitFor(
        ctx.cdpA,
        `document.querySelectorAll(".sidebar .member:not(.member--agent)").length === 1`,
        25000,
      );
      ctx.check(
        assert(moved && apart, "Both people are in their own room", {
          a: await others(ctx.cdpA),
          b: await others(ctx.cdpB),
        }),
      );

      const inGeneral = `General only ${suffix}`;
      const inHangout = `Hangout only ${suffix}`;
      const command = "@roomsbot help";
      const typed = [
        await say(ctx.cdpA, inGeneral),
        await say(ctx.cdpB, inHangout),
        await say(ctx.cdpA, command),
      ];
      // While both type, neither may see the other's typing line.
      let sawTyping = false;
      for (let i = 0; i < 4; i += 1) {
        for (const cdp of [ctx.cdpA, ctx.cdpB]) {
          await fillInput(cdp, '.chat__form textarea[aria-label="Chat message"]', `draft ${i}`);
        }
        await sleep(1000);
        for (const cdp of [ctx.cdpA, ctx.cdpB]) {
          sawTyping ||= await cdp.eval(`/is typing|are typing/i.test(document.querySelector(".chat")?.innerText || "")`);
        }
      }
      let a = await chat(ctx.cdpA);
      let b = await chat(ctx.cdpB);
      ctx.check(
        assert(
          typed.every(Boolean) &&
            count(a, inHangout).rooms.length === 0 && count(a, inHangout).shown === 0 &&
            count(b, inGeneral).rooms.length === 0 && count(b, inGeneral).shown === 0,
          "No message crosses to the other room",
          { typed, a: count(a, inHangout), b: count(b, inGeneral) },
        ),
      );
      ctx.check(assert(!sawTyping, "Typing doesn't show in the other room"));
      ctx.check(
        assert(!/joined Hangout/.test(b.shown), "Hangout announces nobody from General", b.shown.slice(-300)),
      );

      const back = await joinChannelByName(ctx.cdpB, "General");
      await waitConnectedPair(ctx, { timeoutMs: 25000, channelName: "General" });
      const caughtUp = await waitFor(
        ctx.cdpB,
        `(document.querySelector(".chat")?.innerText || "").includes(${JSON.stringify(inGeneral)})`,
        25000,
      );
      const live = `Together ${suffix}`;
      await say(ctx.cdpA, live);
      const liveSeen = await waitFor(
        ctx.cdpB,
        `(document.querySelector(".chat")?.innerText || "").includes(${JSON.stringify(live)})`,
        8000,
      );
      await sleep(1500);
      a = await chat(ctx.cdpA);
      b = await chat(ctx.cdpB);
      const missed = count(b, inGeneral);
      const together = count(b, live);
      ctx.check(
        assert(
          back && caughtUp && liveSeen &&
            missed.shown === 1 && missed.rooms.join() === "general" &&
            together.shown === 1 && together.rooms.join() === "general",
          "Back in General, B has the missed and the new message exactly once",
          { back, caughtUp, liveSeen, missed, together },
        ),
      );
      ctx.check(
        assert(
          count(a, inHangout).rooms.length === 0 && count(b, inHangout).rooms.join() === "hangout",
          "Hangout's message stays in Hangout's history",
          { a: count(a, inHangout), b: count(b, inHangout) },
        ),
      );
      ctx.check(
        assert(
          count(a, command).rooms.length === 1 &&
            !/roomsbot/i.test(b.shown) && !/roomsbot/i.test(JSON.stringify(b.stored)),
          "A's private command and its answer stay on A's device",
          { a: count(a, command) },
        ),
      );
    },
  },
  {
    id: "sync-agent-rename",
    title:
      "Peer A shares a custom-named agent, renames it, and Peer B shows the new name once with the old name gone",
    async run(ctx) {
      await pairFresh(ctx, { layoutA: "stack" });

      const seedConnectionsExpr = (agentName) => `(() => {
        const conns = [{
          id: "conn-qa-ollama",
          name: "Ollama12gb",
          agentName: ${JSON.stringify(agentName)},
          kind: "llm",
          url: "http://localhost:11434/",
          templateId: "ollama",
          model: "qwen3:8b",
          enabled: true,
          shared: true,
        }];
        localStorage.setItem("crew.connections.v1", JSON.stringify(conns));
        window.dispatchEvent(new Event("crew-connections-changed"));
        return localStorage.getItem("crew.connections.v1");
      })()`;

      const peerSharedAgentSnapshotExpr = `(() => {
        const members = [...document.querySelectorAll(".sidebar .member--agent")].map((el) => ({
          name: (el.querySelector(".member__name")?.textContent || "").trim(),
          sub: (el.querySelector(".member__sub")?.textContent || "").replace(/\\s+/g, " ").trim(),
          shared: Boolean(el.querySelector(".member__agent--shared")),
        }));
        return JSON.stringify({
          members,
          names: members.map((m) => m.name),
          hasBuilder: members.some((m) => m.name === "Builder"),
          hasCrowbert: members.some((m) => m.name === "Crowbert"),
        });
      })()`;

      // Wait until both VDO peers know each other in the roster before the
      // first shared-agent announcement; otherwise the early sendData can be
      // dropped and only the 15s re-announce interval delivers it.
      const bSeesA = await waitFor(
        ctx.cdpB,
        `[...document.querySelectorAll(".sidebar .member .member__name")].some(
          (el) => (el.textContent || "").trim() === "Alex"
        )`,
        20000,
      );
      const aSeesB = await waitFor(
        ctx.cdpA,
        `[...document.querySelectorAll(".sidebar .member .member__name")].some(
          (el) => (el.textContent || "").trim() === "Bella"
        )`,
        20000,
      );
      ctx.check(
        assert(
          bSeesA && aSeesB,
          "Both peers see each other in the In-channel roster before sharing an agent",
          {
            bSeesA,
            aSeesB,
            peerA: aSeesB
              ? undefined
              : await peerDiagnostics(ctx.cdpA, ctx.appA, "A"),
            peerB: bSeesA
              ? undefined
              : await peerDiagnostics(ctx.cdpB, ctx.appB, "B"),
          },
        ),
      );

      // Seed Peer A's shared agent while already connected; the event makes
      // AppShell reload connections and announce immediately.
      await ctx.cdpA.eval(seedConnectionsExpr("Builder"));
      const persistedBuilder = JSON.parse(
        await ctx.cdpA.eval(`JSON.stringify(JSON.parse(localStorage.getItem("crew.connections.v1") || "[]"))`),
      );
      ctx.check(
        assert(
          Array.isArray(persistedBuilder) &&
            persistedBuilder.length === 1 &&
            persistedBuilder[0]?.id === "conn-qa-ollama" &&
            persistedBuilder[0]?.agentName === "Builder" &&
            persistedBuilder[0]?.shared === true,
          "Peer A seeded one shared connection with custom agentName Builder",
          persistedBuilder,
        ),
      );

      const builderSidebarExpr = `(() => {
        const snap = JSON.parse(${peerSharedAgentSnapshotExpr});
        return snap.hasBuilder && snap.members.length === 1;
      })()`;
      const builderStarted = Date.now();
      const bSawBuilder = await waitFor(ctx.cdpB, builderSidebarExpr, 15000);
      const bBuilderElapsedMs = Date.now() - builderStarted;
      const bBuilderSnap = JSON.parse(
        await ctx.cdpB.eval(peerSharedAgentSnapshotExpr),
      );
      ctx.check(
        assert(
          bSawBuilder &&
            bBuilderSnap.members.length === 1 &&
            bBuilderSnap.members[0]?.name === "Builder" &&
            bBuilderSnap.members[0]?.sub === "@builder · via Alex" &&
            bBuilderSnap.members[0]?.shared === true,
          "Peer B In-channel roster shows shared agent Builder (@builder · via Alex) once",
          {
            bSawBuilder,
            elapsedMs: bBuilderElapsedMs,
            ...bBuilderSnap,
            peerB: bSawBuilder
              ? undefined
              : await peerDiagnostics(ctx.cdpB, ctx.appB, "B"),
          },
        ),
      );

      // Open Agents & models on Peer B and verify the Crew agents list too.
      await clickByText(ctx.cdpB, ".sidebar__agents-room", "Agents & models");
      await waitForSelector(ctx.cdpB, ".agents-room__panel", 3000);
      await waitFor(
        ctx.cdpB,
        `Boolean(document.querySelector(".agents-room__crew-row"))`,
        3000,
      );
      const bRoomBefore = JSON.parse(
        await ctx.cdpB.eval(
          `JSON.stringify((() => {
            const rows = [...document.querySelectorAll(".agents-room__crew-row")].map((row) => ({
              name: (row.querySelector(".agents-room__name")?.textContent || "").trim(),
              handle: (row.querySelector(".agents-room__handle")?.textContent || "").replace(/\\s+/g, " ").trim(),
              model: (row.querySelector(".agents-room__model-chip")?.textContent || "").trim(),
            }));
            return {
              rows,
              count: (document.querySelector('.agents-room__section[aria-label="Crew agents"] .agents-room__count')?.textContent || "").trim(),
              body: (document.querySelector('.agents-room__section[aria-label="Crew agents"]')?.textContent || "").replace(/\\s+/g, " ").trim(),
            };
          })())`,
        ),
      );
      ctx.check(
        assert(
          bRoomBefore.rows.length === 1 &&
            bRoomBefore.rows[0]?.name === "Builder" &&
            bRoomBefore.rows[0]?.handle === "@builder · via Alex" &&
            bRoomBefore.rows[0]?.model === "qwen3:8b" &&
            bRoomBefore.count === "1",
          "Peer B Agents & models Crew agents shows Builder once with handle/model/owner",
          bRoomBefore,
        ),
      );
      await clickElement(ctx.cdpB, ".agents-room__close");
      await waitFor(ctx.cdpB, `!document.querySelector(".agents-room")`, 3000);

      // Rename on Peer A (same connection id) and dispatch the save event.
      await ctx.cdpA.eval(seedConnectionsExpr("Crowbert"));
      const persistedCrowbert = JSON.parse(
        await ctx.cdpA.eval(`JSON.stringify(JSON.parse(localStorage.getItem("crew.connections.v1") || "[]"))`),
      );
      ctx.check(
        assert(
          persistedCrowbert[0]?.agentName === "Crowbert" &&
            persistedCrowbert[0]?.id === "conn-qa-ollama",
          "Peer A renamed the same shared connection to agentName Crowbert",
          persistedCrowbert,
        ),
      );

      const crowdSidebarExpr = `(() => {
        const snap = JSON.parse(${peerSharedAgentSnapshotExpr});
        return (
          snap.hasCrowbert &&
          !snap.hasBuilder &&
          snap.members.length === 1 &&
          snap.members[0]?.sub === "@crowbert · via Alex"
        );
      })()`;
      const renameStarted = Date.now();
      const bSawCrowbert = await waitFor(ctx.cdpB, crowdSidebarExpr, 15000);
      const bRenameElapsedMs = Date.now() - renameStarted;
      const bAfterSnap = JSON.parse(
        await ctx.cdpB.eval(peerSharedAgentSnapshotExpr),
      );
      ctx.check(
        assert(
          bSawCrowbert &&
            bAfterSnap.members.length === 1 &&
            bAfterSnap.members[0]?.name === "Crowbert" &&
            bAfterSnap.members[0]?.sub === "@crowbert · via Alex" &&
            !bAfterSnap.hasBuilder,
          "Peer B roster replaces Builder with Crowbert (no duplicate old name)",
          {
            bSawCrowbert,
            elapsedMs: bRenameElapsedMs,
            ...bAfterSnap,
            peerB: bSawCrowbert
              ? undefined
              : await peerDiagnostics(ctx.cdpB, ctx.appB, "B"),
          },
        ),
      );

      // Peer B Agents & models must also show only the new name.
      await clickByText(ctx.cdpB, ".sidebar__agents-room", "Agents & models");
      await waitForSelector(ctx.cdpB, ".agents-room__panel", 3000);
      await waitFor(
        ctx.cdpB,
        `Boolean(document.querySelector(".agents-room__crew-row"))`,
        3000,
      );
      const bRoomAfter = JSON.parse(
        await ctx.cdpB.eval(
          `JSON.stringify((() => {
            const rows = [...document.querySelectorAll(".agents-room__crew-row")].map((row) => ({
              name: (row.querySelector(".agents-room__name")?.textContent || "").trim(),
              handle: (row.querySelector(".agents-room__handle")?.textContent || "").replace(/\\s+/g, " ").trim(),
              model: (row.querySelector(".agents-room__model-chip")?.textContent || "").trim(),
            }));
            return {
              rows,
              count: (document.querySelector('.agents-room__section[aria-label="Crew agents"] .agents-room__count')?.textContent || "").trim(),
              body: (document.querySelector('.agents-room__section[aria-label="Crew agents"]')?.textContent || "").replace(/\\s+/g, " ").trim(),
            };
          })())`,
        ),
      );
      ctx.check(
        assert(
          bRoomAfter.rows.length === 1 &&
            bRoomAfter.rows[0]?.name === "Crowbert" &&
            bRoomAfter.rows[0]?.handle === "@crowbert · via Alex" &&
            bRoomAfter.rows[0]?.model === "qwen3:8b" &&
            bRoomAfter.count === "1" &&
            !bRoomAfter.body.includes("Builder"),
          "Peer B Agents & models replaces Builder with Crowbert (single crew agent)",
          bRoomAfter,
        ),
      );
      await clickElement(ctx.cdpB, ".agents-room__close");
      await waitFor(ctx.cdpB, `!document.querySelector(".agents-room")`, 3000);

      // Peer A still shows its own renamed agent once.
      const aOwnExpr = `(() => {
        const snap = JSON.parse(${peerSharedAgentSnapshotExpr});
        return snap.hasCrowbert && !snap.hasBuilder && snap.members.length === 1;
      })()`;
      const aOwnSeen = await waitFor(ctx.cdpA, aOwnExpr, 5000);
      const aOwnSnap = JSON.parse(await ctx.cdpA.eval(peerSharedAgentSnapshotExpr));
      ctx.check(
        assert(
          aOwnSeen,
          "Peer A sidebar shows its own agent under the new name Crowbert once",
          { aOwnSeen, ...aOwnSnap },
        ),
      );
    },
  },
  {
    id: "sync-agent-job",
    title:
      "Peer B's agent request runs once on Peer A, only for a shared agent and without write or MCP tools",
    async run(ctx) {
      const fake = await startFakeAgentServer();
      try {
        const connection = (id, agentName, shared) => ({
          id,
          name: agentName,
          agentName,
          kind: "llm",
          url: `${fake.url}/`,
          templateId: "ollama",
          model: "qa",
          enabled: true,
          shared,
        });
        // Peer A: a code room agents may read and write, one shared agent,
        // one private agent and an MCP server not allowed for others.
        const suffix = randomSuffix();
        const [crew] = JSON.parse(makeSyncCrewSeed({ suffix })["crew.crews.v1"]);
        await pairFresh(ctx, {
          suffix,
          extraSeedA: {
            // A second crew of Peer A's, to switch to.
            "crew.crews.v1": JSON.stringify([
              crew,
              { ...crew, id: "qa-other", name: "QA Other", room: `${crew.room}-other` },
            ]),
            "crew.connections.v1": JSON.stringify([
              connection("conn-qa-shared", "Sharedbot", true),
              connection("conn-qa-private", "Privatebot", false),
              {
                id: "conn-qa-mcp",
                name: "QA tools",
                kind: "mcp",
                url: `${fake.url}/mcp`,
                enabled: true,
              },
            ]),
            "crew.buildroom.access.v1": JSON.stringify({
              "qa-crew:build-room": {
                read: true,
                write: true,
                allowRemoteWrite: false,
              },
            }),
          },
        });
        await joinChannelByName(ctx.cdpA, "Build Room");
        await joinChannelByName(ctx.cdpB, "Build Room");
        await waitConnectedPair(ctx, { channelName: "Build Room" });
        const agentSeen = await waitFor(
          ctx.cdpB,
          `[...document.querySelectorAll(".sidebar .member--agent")].some(
            (el) => (el.textContent || "").includes("Sharedbot"))`,
          20000,
        );
        ctx.check(assert(agentSeen, "Peer B sees the shared agent of Peer A"));

        const answers = (cdp, token) =>
          cdp.eval(
            `[...document.querySelectorAll(".chat__msg")].filter((el) =>
              (el.textContent || "").includes(${JSON.stringify(`QA answer for ${token}`)})).length`,
          );
        const answered = (cdp, token) =>
          waitFor(
            cdp,
            `[...document.querySelectorAll(".chat__msg")].some((el) =>
              (el.textContent || "").includes(${JSON.stringify(`QA answer for ${token}`)}))`,
            12000,
          );
        const type = async (cdp, text) => {
          await fillInput(cdp, '.chat__form textarea[aria-label="Chat message"]', text);
          await waitFor(
            cdp,
            `Boolean(document.querySelector(".chat__send") && !document.querySelector(".chat__send").disabled)`,
            2000,
          );
          await clickElement(cdp, ".chat__send");
        };

        await type(ctx.cdpB, "@sharedbot qa-remote");
        const remoteAnswered = await answered(ctx.cdpB, "qa-remote");

        // Peer B's app never addresses an agent it was not told about, so
        // these two jobs go over the real data channel by hand. The shared
        // one follows the private one and proves that the channel delivers.
        const send = (jobId, agent, prompt) =>
          ctx.cdpB.eval(`document.querySelector(".stage__frame").contentWindow
            .postMessage(${JSON.stringify({
              sendData: {
                crewAgentJob: {
                  jobId,
                  from: "Alex",
                  origin: "Alex",
                  agent,
                  channelId: "build-room",
                  prompt,
                  hops: 0,
                  ts: Date.now(),
                },
              },
            })}, "https://vdo.ninja")`);
        await send("job-qaprivate", "Privatebot", "qa-unshared");
        await send("job-qashared", "Sharedbot", "qa-control");
        const controlAnswered = await answered(ctx.cdpB, "qa-control");

        await type(ctx.cdpA, "@privatebot qa-own");
        const ownAnswered = await answered(ctx.cdpA, "qa-own");
        // Time for a second run or a second row to show up.
        await sleep(3000);

        const runs = (token) => fake.requests.filter((r) => r.prompt.includes(token));
        const remote = runs("qa-remote");
        ctx.check(
          assert(
            remoteAnswered &&
              remote.length === 1 &&
              (await answers(ctx.cdpB, "qa-remote")) === 1 &&
              (await answers(ctx.cdpA, "qa-remote")) === 1,
            "Peer B's request runs once on Peer A and both see one answer",
            { remoteAnswered, runs: remote.length },
          ),
        );
        ctx.check(
          assert(
            controlAnswered && runs("qa-control").length === 1 && runs("qa-unshared").length === 0,
            "An agent that is not shared does not run for Peer B",
            {
              controlAnswered,
              control: runs("qa-control").length,
              unshared: runs("qa-unshared").length,
            },
          ),
        );
        const readTools = [
          "crew_chat",
          "knowledge_read",
          "repo_list",
          "repo_log",
          "repo_read",
          "repo_status",
        ];
        const writeTools = [
          "knowledge_write",
          "repo_branch",
          "repo_build",
          "repo_commit",
          "repo_pull",
          "repo_push",
          "repo_write",
        ];
        const same = (got, want) =>
          JSON.stringify(got) === JSON.stringify([...want].sort());
        ctx.check(
          assert(
            same(remote[0]?.tools, readTools),
            "Peer B's job gets the read tools only, no write or MCP tools",
            remote[0]?.tools,
          ),
        );
        const own = runs("qa-own");
        ctx.check(
          assert(
            ownAnswered && own.length === 1 && (await answers(ctx.cdpA, "qa-own")) === 1,
            "Peer A's own request to its own agent runs exactly once",
            { ownAnswered, runs: own.length },
          ),
        );
        ctx.check(
          assert(
            same(own[0]?.tools, [...readTools, ...writeTools, "qa_mcp_tool"]),
            "Peer A's own job gets the write and MCP tools",
            own[0]?.tools,
          ),
        );

        // Peer A leaves the crew while one request runs and one waits.
        fake.hold();
        await type(ctx.cdpB, "@sharedbot qa-held");
        const heldRuns = async (n) => {
          for (let i = 0; i < 40 && runs("qa-held").length < n; i++) await sleep(250);
          return runs("qa-held").length === n;
        };
        const running = await heldRuns(1);
        await type(ctx.cdpB, "@sharedbot qa-waiting");
        // Without this the check below would pass if it never got there.
        const queued = await waitFor(
          ctx.cdpA,
          `(document.querySelector(".agent-work")?.textContent || "").includes("1 waiting")`,
          10000,
        );
        await clickElement(ctx.cdpA, '.crew-tile[aria-label^="QA Other"]');
        await sleep(1000);
        fake.release();
        await sleep(3000);
        ctx.check(
          assert(
            running && queued && runs("qa-waiting").length === 0,
            "A request still waiting when Peer A switches crew never runs",
            { running, queued, waiting: runs("qa-waiting").length },
          ),
        );
      } finally {
        await fake.close();
      }
    },
  },
  {
    id: "sync-agent-one-answer",
    title:
      "An answer that finishes while the owner is in another room stays one row on both sides, also after a restart",
    async run(ctx) {
      const fake = await startFakeAgentServer();
      try {
        await pairWithSharedAgent(ctx, fake);
        const answer = "QA answer for qa-away";
        const rows = async () => [
          await ctx.cdpA.eval(CHAT_ROWS(answer)),
          await ctx.cdpB.eval(CHAT_ROWS(answer)),
        ];
        fake.hold();
        await typeChat(ctx.cdpB, "@sharedbot qa-away");
        const running = await until(() => fake.requests.length === 1);
        await joinChannelByName(ctx.cdpA, "Hangout");
        await sleep(1500);
        fake.release();
        const live = await waitFor(ctx.cdpB, `${CHAT_ROWS(answer)} === 1`, 10000);
        await joinChannelByName(ctx.cdpA, "General");
        await waitFor(ctx.cdpA, `${CHAT_ROWS(answer)} >= 1`, 15000);
        // Time for catch-up in both directions.
        await sleep(3000);
        const back = await rows();
        ctx.check(
          assert(
            running && live && back[0] === 1 && back[1] === 1,
            "One answer row on each side after the owner returns",
            { running, live, rows: back },
          ),
        );
        for (const cdp of [ctx.cdpA, ctx.cdpB]) {
          await cdp.eval("location.reload()");
        }
        await sleep(1000);
        await waitConnectedPair(ctx);
        await sleep(3000);
        const restarted = await rows();
        ctx.check(
          assert(
            restarted[0] === 1 && restarted[1] === 1,
            "Still one row on each side after both apps restart",
            { rows: restarted },
          ),
        );
      } finally {
        await fake.close();
      }
    },
  },
  {
    id: "sync-agent-end",
    title:
      "The owner ends a peer's request, turns the next one away and takes questions again",
    async run(ctx) {
      const fake = await startFakeAgentServer();
      try {
        await pairWithSharedAgent(ctx, fake);
        const rows = (needle) => ctx.cdpB.eval(CHAT_ROWS(needle));
        const seen = (needle) =>
          waitFor(ctx.cdpB, `${CHAT_ROWS(needle)} >= 1`, 10000);
        const press = (label) =>
          clickByText(ctx.cdpA, ".agent-work button", label, { exact: true });
        const ENDED = "Ended by the owner before it finished.";
        const CLOSED = "Not taking questions right now.";

        fake.hold();
        await typeChat(ctx.cdpB, "@sharedbot qa-end");
        const line = await waitFor(
          ctx.cdpA,
          `(document.querySelector(".agent-work")?.textContent || "").includes("is answering")`,
          10000,
        );
        await press("End now");
        const ended = await seen(ENDED);
        fake.release();
        await sleep(2000);
        ctx.check(
          assert(
            line && ended && (await rows(ENDED)) === 1 &&
              (await rows("QA answer for")) === 0 && fake.requests.length === 1,
            "End now: Peer B reads the ended text once, gets no answer, and the model gets no second turn",
            { line, ended, rows: await rows(ENDED), requests: fake.requests.length },
          ),
        );

        await typeChat(ctx.cdpB, "@sharedbot qa-closed");
        const refused = await seen(CLOSED);
        await sleep(2000);
        ctx.check(
          assert(
            refused && (await rows(CLOSED)) === 1 && fake.requests.length === 1,
            "A new request is refused once and never reaches the model",
            { refused, rows: await rows(CLOSED), requests: fake.requests.length },
          ),
        );

        await press("Open again");
        await typeChat(ctx.cdpB, "@sharedbot qa-open");
        const answered = await seen("QA answer for qa-open");
        ctx.check(
          assert(
            answered && fake.requests.length === 2,
            "After Open again Peer B gets an answer",
            { answered, requests: fake.requests.length },
          ),
        );
      } finally {
        await fake.close();
      }
    },
  },
  {
    id: "sync-screen-share",
    title: "Share window reaches the other app live and stops again; a still arrives in chat",
    async run(ctx) {
      await pairFresh(ctx, { layoutA: "stack" });
      // A real click: Crew only shares the screen right after one.
      const clickAt = async (find) => {
        const spot = await ctx.cdpA.eval(`(() => {
          const el = ${find};
          if (!el || el.disabled) return null;
          el.scrollIntoView({ block: "nearest" });
          const r = el.getBoundingClientRect();
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        })()`);
        if (!spot) return false;
        for (const type of ["mousePressed", "mouseReleased"]) {
          await ctx.cdpA.send("Input.dispatchMouseEvent", {
            type, ...spot, button: "left", clickCount: 1,
          });
        }
        return true;
      };
      const click = (label) =>
        clickAt(`[...document.querySelectorAll("button")].find(
          (el) => (el.getAttribute("aria-label") || el.textContent).trim() === ${JSON.stringify(label)})`);
      const until = async (cdp, expr, ms) => {
        const end = Date.now() + ms;
        while (Date.now() < end) {
          if (await cdp.eval(expr)) return true;
          await sleep(250);
        }
        return false;
      };
      const seen = 'Boolean(document.querySelector(".chat__screenshare"))';
      await sleep(2500);
      const faked = await ctx.cdpA.eval('window.crewDesktop.armScreenShare("still")');
      ctx.check(assert(faked === false, "A script can't pretend the owner clicked", faked));
      ctx.check(assert(await click("Share window"), "Peer A clicks Share window", null));
      const live = await until(ctx.cdpB, seen, 30000);
      ctx.check(assert(live, "Peer B sees the shared screen", {
        a: await ctx.cdpA.eval('[...document.querySelectorAll(".shell__notices, .ctrl")].map((e) => e.textContent).join(" | ")'),
      }));
      await sleep(17000);
      ctx.check(assert(await ctx.cdpB.eval(seen), "The share is still there after the cancel check", null));
      ctx.check(assert(await click("Stop sharing"), "Peer A stops sharing", null));
      ctx.check(assert(await until(ctx.cdpB, `!${seen}`, 25000), "Peer B no longer sees it", null));
      const images = 'document.querySelectorAll(".chat__messages img").length';
      // Peer B's window covers A's, and a covered window takes stills slowly.
      await ctx.cdpA.send("Page.bringToFront");
      const before = await ctx.cdpB.eval(images);
      await ctx.cdpA.eval(`document.querySelector('[title="Image, AI image or Screenshot"]').click()`);
      await sleep(300);
      await clickAt(`document.querySelector('.chat__plus-item[aria-label="Screenshot"]')`);
      ctx.check(assert(await until(ctx.cdpB, `${images} > ${before}`, 20000), "A still of the screen arrives in Peer B's chat", {
        a: await ctx.cdpA.eval('document.querySelector(".shell__notices")?.textContent ?? ""'),
      }));
    },
  },
  {
    id: "sync-peer-versions",
    title:
      "Both apps learn each other's version; an older one is marked and its agent request refused",
    async run(ctx) {
      // Record what arrives over the real data channel, from page load on.
      const recorder = `window.__qaVersions = [];
        window.addEventListener("message", (e) => {
          const v = e.data?.dataReceived?.crewVersion;
          if (v) window.__qaVersions.push({ uuid: e.data.UUID, ...v });
        });`;
      const scripts = [];
      for (const cdp of [ctx.cdpA, ctx.cdpB]) {
        const added = await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
          source: recorder,
        });
        scripts.push([cdp, added.identifier]);
      }
      const requests = [];
      const model = http.createServer((req, res) => {
        requests.push(req.url);
        req.resume();
        res.setHeader("content-type", "application/json");
        res.end(
          JSON.stringify({
            message: { role: "assistant", content: "QA model answer" },
            done: true,
          }),
        );
      });
      await new Promise((resolve) => model.listen(0, "127.0.0.1", resolve));
      try {
        await pairFresh(ctx, { layoutA: "stack" });
        const read = async (cdp) =>
          JSON.parse(await cdp.eval("JSON.stringify(window.__qaVersions || [])"));
        const expected = JSON.parse(
          fs.readFileSync(path.join(ROOT, "package.json"), "utf8"),
        ).version;
        for (const [name, cdp] of [
          ["A", ctx.cdpA],
          ["B", ctx.cdpB],
        ]) {
          await waitFor(cdp, "(window.__qaVersions || []).length > 0", 25000);
          const got = await read(cdp);
          ctx.check(
            assert(
              got.length > 0 &&
                got.every(
                  (v) => v.app === expected && v.compat >= 1 && Boolean(v.uuid),
                ),
              `Peer ${name} received the other app's version with its connection`,
              got,
            ),
          );
        }
        await sleep(17000);
        const before = [await read(ctx.cdpA), await read(ctx.cdpB)];
        await sleep(5000);
        const after = [await read(ctx.cdpA), await read(ctx.cdpB)];
        ctx.check(
          assert(
            after[0].length === before[0].length &&
              after[1].length === before[1].length &&
              after.every((list) => list.length <= 12),
            "The version exchange ends after a few messages",
            after.map((list) => list.length),
          ),
        );
        const markExpr = `document.querySelector(".sidebar .member__agent--outdated")?.title || ""`;
        ctx.check(
          assert(
            (await ctx.cdpA.eval(markExpr)) === "" &&
              (await ctx.cdpB.eval(markExpr)) === "",
            "Equal versions show no mark",
          ),
        );

        await ctx.cdpA.eval(`(() => {
          localStorage.setItem("crew.connections.v1", JSON.stringify([{
            id: "conn-qa-version",
            name: "QA model",
            agentName: "Versionbot",
            kind: "llm",
            url: "http://127.0.0.1:${model.address().port}/",
            templateId: "ollama",
            model: "qa",
            enabled: true,
            shared: true,
          }]));
          window.dispatchEvent(new Event("crew-connections-changed"));
        })()`);
        const agentSeen = await waitFor(
          ctx.cdpB,
          `[...document.querySelectorAll(".sidebar .member--agent")].some(
            (el) => (el.textContent || "").includes("Versionbot"))`,
          20000,
        );
        ctx.check(assert(agentSeen, "Peer B sees the shared agent of Peer A"));

        // Peer B's guest claims another version, over the real channel.
        const claim = (crewVersion) =>
          ctx.cdpB.eval(`document.querySelector(".stage__frame").contentWindow
            .postMessage(${JSON.stringify({ sendData: { crewVersion } })}, "https://vdo.ninja")`);
        const ask = async (text) => {
          await fillInput(
            ctx.cdpB,
            '.chat__form textarea[aria-label="Chat message"]',
            `@versionbot ${text}`,
          );
          await waitFor(
            ctx.cdpB,
            `Boolean(document.querySelector(".chat__send") && !document.querySelector(".chat__send").disabled)`,
            2000,
          );
          await clickElement(ctx.cdpB, ".chat__send");
        };
        const chatHas = (text) =>
          `[...document.querySelectorAll(".chat__msg")].some((el) => (el.textContent || "").includes(${JSON.stringify(text)}))`;

        await claim({ app: "1.0.0", compat: 0 });
        const marked = await waitFor(
          ctx.cdpA,
          `(${markExpr}).includes("older CrewCrows version")`,
          8000,
        );
        ctx.check(
          assert(marked, "Peer A marks Peer B as outdated, with a tooltip", {
            title: await ctx.cdpA.eval(markExpr),
          }),
        );
        ctx.check(
          assert(
            /older CrewCrows version/.test(
              (await peerState(ctx.cdpA))?.mediaNotice || "",
            ),
            "Peer A shows one short notice",
          ),
        );
        const shot = path.join(OPTS.outDir, "sync-peer-versions-marked.png");
        fs.writeFileSync(shot, await captureFull(ctx.cdpA));

        await ask("are you there?");
        const refused = await waitFor(
          ctx.cdpB,
          chatHas("Update CrewCrows to use shared agents here."),
          10000,
        );
        ctx.check(
          assert(
            refused && requests.length === 0,
            "The outdated peer's request is refused and never reaches the model",
            { refused, requests },
          ),
        );

        await claim({ app: expected, compat: 1 });
        const cleared = await waitFor(ctx.cdpA, `(${markExpr}) === ""`, 8000);
        ctx.check(assert(cleared, "The mark goes away after an update"));
        await ask("and now?");
        const answered = await waitFor(ctx.cdpB, chatHas("QA model answer"), 15000);
        ctx.check(
          assert(
            answered && requests.length > 0,
            "The updated peer's request runs",
            { answered, requests },
          ),
        );
        return { artifacts: [path.relative(ROOT, shot)] };
      } finally {
        model.closeAllConnections();
        await new Promise((resolve) => model.close(resolve));
        for (const [cdp, identifier] of scripts) {
          await cdp.send("Page.removeScriptToEvaluateOnNewDocument", {
            identifier,
          });
        }
      }
    },
  },
  {
    id: "sync-hot-build",
    title:
      "Peer A hotloads a build; Peer B gets one chat line and tab, opens its own matching copy, and sees it stop",
    async run(ctx) {
      await ensurePeersInGeneral(ctx);
      const slug = `qa/hot-${randomSuffix()}`;
      writeHotBuild(ctx.homeA, slug);
      await openBuildPreview(ctx.cdpA, slug);
      await openBuildPreview(ctx.cdpB, slug);
      await waitConnectedPair(ctx, { channelName: "Build Room" });
      // A build sent before the peers know each other would be dropped.
      const waitForEachOther = async () => {
        for (const [cdp, other] of [[ctx.cdpA, "Bella"], [ctx.cdpB, "Alex"]]) {
          await waitFor(
            cdp,
            `[...document.querySelectorAll(".sidebar .member .member__name")].some(
              (el) => (el.textContent || "").trim() === ${JSON.stringify(other)})`,
            10000,
          );
        }
      };
      await waitForEachOther();
      await countHotMessages(ctx.cdpA, "crewHotViewing");
      await countHotMessages(ctx.cdpB, "crewHotBuild");

      await clickByText(ctx.cdpA, ".codepanel__hotrow button", "Hotload this build");

      const theirs = (view) => view.tabs.filter((t) => t.label.startsWith("Alex's build"));
      const oneCard = (view, state) =>
        view.cards.length === 1 &&
        view.cards[0].from === "Alex" &&
        view.cards[0].topic === slug &&
        view.cards[0].state === state;
      await checkHotView(
        ctx,
        ctx.cdpB,
        "Peer B gets one chat line and one tab, both asking for a sync",
        (view) =>
          oneCard(view, "sync needed") &&
          theirs(view).length === 1 &&
          theirs(view)[0].label === "Alex's build · ⚠ not on this device" &&
          theirs(view)[0].pill === "↑ sync needed" &&
          !view.frame.includes("/hot/"),
      );
      const firstSeen = (await hotView(ctx.cdpB)).received;

      writeHotBuild(ctx.homeB, slug);
      await clickElement(ctx.cdpB, ".chat__hotopen");
      await checkHotView(
        ctx,
        ctx.cdpB,
        "Peer B opens its own matching copy from the chat line",
        (view) =>
          oneCard(view, "current on this device") &&
          theirs(view)[0]?.label === "Alex's build · ● current" &&
          theirs(view)[0].pill === "" &&
          theirs(view)[0].following === "Following" &&
          view.frame.startsWith("http://127.0.0.1:"),
      );
      // The names are not drawn on A's own tab, so check what reaches A.
      await checkHotView(
        ctx,
        ctx.cdpA,
        "Peer A is told that Peer B is viewing its build",
        (view) => view.received > 0,
      );

      await checkHotView(
        ctx,
        ctx.cdpB,
        "A re-announce of the same build adds no second chat line or tab",
        (view) =>
          view.received > firstSeen && view.cards.length === 1 && theirs(view).length === 1,
        17000,
      );

      await clickByText(ctx.cdpA, ".codepanel__hotrow button", "Stop publishing");
      await checkHotView(
        ctx,
        ctx.cdpB,
        "After Peer A stops, Peer B shows the build as stopped",
        (view) =>
          oneCard(view, "stopped") &&
          view.stoppedLines === 1 &&
          theirs(view).length === 1 &&
          theirs(view)[0].label === "Alex's build · stopped" &&
          theirs(view)[0].pill === "",
      );

      // Same topic, different build: B's own preview must stay in B's tab.
      // The row notices the new build by itself. If that moves the buttons, a
      // click can miss the one it was meant for.
      const buttonSpot = `(() => {
        const b = [...document.querySelectorAll(".codepanel__hotrow button")].find((x) => x.textContent.includes("Hotload"));
        const r = b?.getBoundingClientRect();
        return r ? [r.x, r.y].map(Math.round).join() : "";
      })()`;
      const spotBefore = await ctx.cdpB.eval(buttonSpot);
      writeHotBuild(ctx.homeB, slug, "Bella's own build");
      const noticed = await waitFor(
        ctx.cdpB,
        `document.querySelector(".codepanel__hotrow")?.textContent.includes("New build detected")`,
        10000,
      );
      const spotAfter = await ctx.cdpB.eval(buttonSpot);
      ctx.check(
        assert(
          noticed && spotBefore !== "" && spotBefore === spotAfter,
          "Noticing a new build leaves the button in its place",
          { noticed, spotBefore, spotAfter },
        ),
      );
      await clickByText(ctx.cdpB, ".codepanel__hotrow button", "Hotload new build");
      await checkHotView(
        ctx,
        ctx.cdpB,
        "Peer B publishes its own build under the same topic",
        // The new tab, not the frame Alex's tab may still show.
        (view) =>
          view.selected.startsWith(`Mine · ${slug}`) &&
          view.frame.startsWith("http://127.0.0.1:"),
      );
      await clickByText(ctx.cdpB, ".codepanel__tab", "Alex's build");
      await checkHotView(
        ctx,
        ctx.cdpB,
        "Peer A's tab on Peer B shows no preview of Peer B's build",
        (view) => theirs(view).length === 1 && view.frame === "",
      );
      await clickByText(ctx.cdpB, ".codepanel__tab", `Mine · ${slug}`);
      await checkHotView(
        ctx,
        ctx.cdpB,
        "Peer B's own tab keeps working",
        (view) => view.frame.startsWith("http://127.0.0.1:"),
      );

      // Leaving with a live build on asks what to do with it.
      const askToLeave = async () => {
        await clickByText(ctx.cdpB, ".ctrl", "Leave channel");
        return waitForSelector(ctx.cdpB, ".confirm-popup", 3000);
      };
      const inChannel = `[...document.querySelectorAll(".ctrl")].some((b) => b.textContent.includes("Leave channel") && !b.disabled)`;
      const asked = await askToLeave();
      const popup = await ctx.cdpB.eval(
        `document.querySelector(".confirm-popup")?.innerText || ""`,
      );
      const shot = path.join(OPTS.outDir, "sync-hot-build-leave-popup.png");
      fs.writeFileSync(shot, await captureFull(ctx.cdpB));
      ctx.check(
        assert(
          asked && popup.includes(slug) && popup.includes("ends your live build"),
          "Leave channel warns that it ends the live build",
          { popup },
        ),
      );
      await clickByText(ctx.cdpB, ".confirm-popup button", "Cancel");
      ctx.check(
        assert(
          (await waitFor(ctx.cdpB, `!document.querySelector(".confirm-popup")`, 2000)) &&
            (await ctx.cdpB.eval(inChannel)),
          "Cancel stays in the channel",
        ),
      );
      await askToLeave();
      await clickByText(ctx.cdpB, ".confirm-popup button", "Keep it running");
      const left = await waitFor(ctx.cdpB, `!(${inChannel})`, 5000);
      // Peer A keeps showing the old tab, so count what it hears from now on.
      await countHotMessages(ctx.cdpA, "crewHotBuild");
      await openBuildPreview(ctx.cdpB, slug);
      await waitConnectedPair(ctx, { channelName: "Build Room" });
      await waitForEachOther();
      ctx.check(assert(left, "Keep it running leaves the channel"));
      await checkHotView(
        ctx,
        ctx.cdpB,
        "The kept build is still live after coming back",
        (view) => view.tabs.some((t) => t.label.startsWith(`Mine · ${slug}`)),
      );
      const bellas = (view) => view.tabs.filter((t) => t.label.startsWith("Bella's build"));
      await checkHotView(
        ctx,
        ctx.cdpA,
        "Peer A hears of the kept build again and shows it as live",
        (view) =>
          view.received > 0 &&
          bellas(view).length === 1 && !bellas(view)[0].label.includes("stopped"),
        20000,
      );
      await askToLeave();
      await clickByText(ctx.cdpB, ".confirm-popup button", "End build");
      await waitFor(ctx.cdpB, `!(${inChannel})`, 5000);
      await checkHotView(
        ctx,
        ctx.cdpA,
        "End build shows Peer A that it stopped",
        (view) => bellas(view)[0]?.label.includes("stopped"),
      );
    },
  },
  {
    id: "sync-two-camera-layout",
    title:
      "Stack shows two camera rows over two crows and Tiles shows two half-height tiles",
    async run(ctx) {
      await pairFresh(ctx, { layoutA: "stack" });
      const empty = await captureElement(ctx.cdpA, ".stage");
      if (!empty) throw new Error("Missing empty camera stage");

      // Enable both cameras (A self + B remote). A enabling its camera
      // reloads A's guest iframe to publish, so wait until the stage settles.
      await enablePeerBCamera(ctx);
      await enablePeerCamera(ctx, {
        cdp: ctx.cdpA,
        app: ctx.appA,
        label: "A",
      });

      const stack = await waitForGreenStageRows(ctx.cdpA, 2, 35000, 4);
      if (!stack.shot) {
        throw new Error("Peer A .stage not found for two-camera stack layout");
      }
      const stackPath = path.join(
        ctx.outDir,
        "sync-two-camera-layout-stack-stage.png",
      );
      fs.writeFileSync(stackPath, stack.shot.buf);
      ctx.check(
        assert(
          Boolean(stack.analysis?.ok),
          "Peer A stack shows two quarter-height cameras with a gap between them",
          {
            elapsedMs: stack.elapsedMs,
            analysis: stack.analysis,
            clip: stack.shot.clip,
            peerAState: await peerDiagnostics(ctx.cdpA, ctx.appA, "A"),
            peerBState: await peerDiagnostics(ctx.cdpB, ctx.appB, "B"),
          },
        ),
      );

      const lowerRows = diffPixelBounds(empty.buf, stack.shot.buf);
      ctx.check(
        assert(
          lowerRows.sameSize && lowerRows.rowChangePct.slice(2).every((pct) => pct < 8),
          "Rows 3 and 4 still match the empty crow backdrop",
          lowerRows,
        ),
      );

      // Switch Peer A to the Tiles layout via the real Settings radio group.
      await clickByText(ctx.cdpA, "button", "Settings");
      const settingsOpen = await waitForSelector(
        ctx.cdpA,
        '.settings-popup[role="dialog"][aria-label="Settings"]',
        3000,
      );
      if (!settingsOpen) {
        throw new Error("Peer A Settings dialog did not open");
      }
      await clickByText(
        ctx.cdpA,
        '[role="radiogroup"][aria-label="Mixer layout"] button',
        "Tiles",
        { exact: true },
      );
      const tilesActive = await waitFor(
        ctx.cdpA,
        `localStorage.getItem("crew.layoutPreset.v1") === "tiles" && Boolean(document.querySelector(".stage--tiles"))`,
        5000,
      );
      await clickElement(ctx.cdpA, ".settings-close");
      await waitFor(ctx.cdpA, `!document.querySelector(".settings-popup")`, 2000);
      if (!tilesActive) {
        throw new Error("Peer A did not switch to Tiles layout");
      }

      const twoTilesExpr = `(() => {
        const grid = document.querySelector(".stage__tiles");
        if (!grid || grid.getAttribute("data-tile-count") !== "2") return false;
        const tiles = [...grid.querySelectorAll(".stage__tile")];
        if (tiles.length !== 2) return false;
        return (
          tiles.every(
            (t) =>
              t.getAttribute("data-tile-video") === "on" &&
              t.getAttribute("data-tile-present") === "yes",
          ) &&
          tiles.some((t) => t.getAttribute("data-tile-self") === "yes") &&
          tiles.some((t) => t.getAttribute("data-tile-self") !== "yes")
        );
      })()`;
      const twoTilesSeen = await waitFor(ctx.cdpA, twoTilesExpr, 35000);
      if (twoTilesSeen) {
        await waitFor(
          ctx.cdpA,
          `(() => {
            const frames = [...document.querySelectorAll(".stage__tiles .stage__tile-frame")];
            return (
              frames.length === 2 &&
              frames.every((f) => f.classList.contains("stage__tile-frame--ready"))
            );
          })()`,
          10000,
        );
      }

      // Tile pages connect as nameless viewers, and turning a camera on reloads
      // the guest: neither may add a line to the member list.
      const memberNames = JSON.parse(
        await ctx.cdpA.eval(
          `JSON.stringify([...document.querySelectorAll(".sidebar .member-list .member__name")].map((el) => el.textContent.trim()))`,
        ),
      );
      if (memberNames.length !== 2 || new Set(memberNames).size !== 2) {
        throw new Error(
          `Member list should show 2 people once each, got ${JSON.stringify(memberNames)}`,
        );
      }

      const tilesGreen = await waitForGreenStageRows(ctx.cdpA, 2, 20000);
      if (!tilesGreen.shot) {
        throw new Error("Peer A .stage not found for two-camera tiles layout");
      }
      const tilesPath = path.join(
        ctx.outDir,
        "sync-two-camera-layout-tiles-stage.png",
      );
      fs.writeFileSync(tilesPath, tilesGreen.shot.buf);

      const tilesDom = JSON.parse(
        await ctx.cdpA.eval(
          `JSON.stringify((() => {
            const grid = document.querySelector(".stage__tiles");
            const stage = document.querySelector(".stage");
            if (!grid) return null;
            const cs = getComputedStyle(grid);
            const gr = grid.getBoundingClientRect();
            const tiles = [...grid.querySelectorAll(".stage__tile")].map((el) => {
              const r = el.getBoundingClientRect();
              const frame = el.querySelector(".stage__tile-frame");
              const fr = frame ? frame.getBoundingClientRect() : null;
              return {
                self: el.getAttribute("data-tile-self"),
                present: el.getAttribute("data-tile-present"),
                video: el.getAttribute("data-tile-video"),
                frameReady: Boolean(
                  frame && frame.classList.contains("stage__tile-frame--ready"),
                ),
                rect: { x: r.x, y: r.y, width: r.width, height: r.height },
                frameRect: fr
                  ? { x: fr.x, y: fr.y, width: fr.width, height: fr.height }
                  : null,
              };
            });
            return {
              stageClass: stage ? stage.className : null,
              dataTileCount: grid.getAttribute("data-tile-count"),
              gridRows: cs.gridTemplateRows,
              gridCols: cs.gridTemplateColumns,
              rowGap: parseFloat(cs.rowGap) || 0,
              paddingTop: parseFloat(cs.paddingTop) || 0,
              paddingBottom: parseFloat(cs.paddingBottom) || 0,
              grid: { x: gr.x, y: gr.y, width: gr.width, height: gr.height },
              tiles,
            };
          })())`,
        ),
      );
      const rows = parseGridRows(tilesDom?.gridRows);
      const [tileTop, tileBottom] = tilesDom?.tiles || [];
      const expectedTileHeight =
        tilesDom &&
        (tilesDom.grid.height -
          2 * tilesDom.paddingTop -
          tilesDom.rowGap) /
          2;
      ctx.check(
        assert(
          twoTilesSeen &&
            tilesDom &&
            tilesDom.dataTileCount === "2" &&
            tilesDom.tiles.length === 2 &&
            tilesDom.tiles.every(
              (t) =>
                t.present === "yes" &&
                t.video === "on" &&
                t.frameReady &&
                t.frameRect &&
                near(t.frameRect.height, t.rect.height, 2) &&
                near(t.frameRect.width, t.rect.width, 2),
            ) &&
            tilesDom.tiles.filter((t) => t.self === "yes").length === 1 &&
            rows.length === 2 &&
            near(rows[0], rows[1], 2) &&
            near(rows[0], expectedTileHeight, 3) &&
            tileTop &&
            tileBottom &&
            near(tileTop.rect.height, rows[0], 3) &&
            near(tileBottom.rect.height, rows[1], 3) &&
            near(tileTop.rect.x, tileBottom.rect.x, 2) &&
            near(tileTop.rect.width, tileBottom.rect.width, 2) &&
            tileBottom.rect.y > tileTop.rect.y + tileTop.rect.height - 2 &&
            near(
              tileTop.rect.height +
                tileBottom.rect.height +
                tilesDom.rowGap +
                tilesDom.paddingTop +
                tilesDom.paddingBottom,
              tilesDom.grid.height,
              4,
            ),
          "Peer A Tiles layout with 2 live cameras: data-tile-count=2, two equal half-height rows (self + remote)",
          {
            twoTilesSeen,
            elapsedMs: tilesGreen.elapsedMs,
            tilesDom,
            parsedRows: rows,
            expectedTileHeight,
          },
        ),
      );
      // Narrow locked stage (380px) makes 2-row tiles roughly square; the
      // 16:9 view-only video is letterboxed vertically inside each tile, so
      // require a strong green camera band in BOTH row halves rather than
      // full tile-height coverage.
      const tilesBands = tilesGreen.analysis?.bands ?? [];
      const tilesVideoOk =
        Boolean(tilesGreen.analysis) &&
        tilesBands.length === 2 &&
        tilesBands.every((band) => band.meanGreenPct >= 45) &&
        (tilesGreen.analysis.greenPct ?? 0) >= 25 &&
        (tilesGreen.analysis.bboxWidthPct ?? 0) >= 60 &&
        Array.isArray(tilesGreen.analysis.boundaries) &&
        tilesGreen.analysis.boundaries.some((b) => b.minGreenPct <= 20);
      ctx.check(
        assert(
          tilesVideoOk,
          "Peer A two-camera Tiles stage shows green camera video in both equal row halves (letterboxed in locked 380px stage)",
          {
            analysis: tilesGreen.analysis,
            clip: tilesGreen.shot.clip,
          },
        ),
      );

      // CSS fixture for 0/1/2/3/4 tile counts (3/4 are covered without the
      // cost/flake of four concurrent Electron peers): append a temporary
      // .stage__tiles grid to the live stage, read computed row tracks, and
      // remove it synchronously before paint.
      const tileFixture = JSON.parse(
        await ctx.cdpA.eval(
          `JSON.stringify((() => {
            const stage = document.querySelector(".stage");
            const specs = [
              { key: "none", count: null, expect: 4, children: 0 },
              { key: "1", count: "1", expect: 4, children: 1 },
              { key: "2", count: "2", expect: 2, children: 2 },
              { key: "3", count: "3", expect: 3, children: 3 },
              { key: "4", count: "4", expect: 4, children: 4 },
            ];
            const out = {};
            for (const spec of specs) {
              const grid = document.createElement("div");
              grid.className = "stage__tiles";
              if (spec.count) grid.setAttribute("data-tile-count", spec.count);
              for (let i = 0; i < spec.children; i++) {
                const tile = document.createElement("div");
                tile.className = "stage__tile";
                grid.appendChild(tile);
              }
              stage.appendChild(grid);
              const cs = getComputedStyle(grid);
              const rows = cs.gridTemplateRows
                .trim()
                .split(/\\s+/)
                .map(parseFloat)
                .filter(Number.isFinite);
              const children = [...grid.children].map((el) => {
                const r = el.getBoundingClientRect();
                return { height: r.height, width: r.width, top: r.top };
              });
              grid.remove();
              out[spec.key] = {
                expectedRows: spec.expect,
                rows,
                rowCount: rows.length,
                maxRowDiff:
                  rows.length > 0 ? Math.max(...rows) - Math.min(...rows) : null,
                children,
              };
            }
            return out;
          })())`,
        ),
      );
      const fixtureOk = ["none", "1", "2", "3", "4"].every((key) => {
        const entry = tileFixture[key];
        if (!entry) return false;
        if (entry.rowCount !== entry.expectedRows) return false;
        if (!(entry.maxRowDiff <= 1.5)) return false;
        if (key !== "none" && entry.children.length > 0) {
          return entry.children.every(
            (c) => Math.abs(c.height - entry.rows[0]) <= 2,
          );
        }
        return true;
      });
      ctx.check(
        assert(
          fixtureOk,
          "Tile grid CSS resolves 4 fixed rows for 0-1 live tiles (single tile in row 1) and equal 2/3/4 rows (live stage fixture)",
          tileFixture,
        ),
      );

      return {
        artifacts: [
          path.relative(ROOT, stackPath),
          path.relative(ROOT, tilesPath),
        ],
      };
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

      await enablePeerBCamera(ctx);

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

      // Let the view iframe finish loading before the final screenshot and
      // geometry snapshot (the frame fades in once ready).
      const frameReady = await waitFor(
        ctx.cdpA,
        `Boolean(document.querySelector(".stage__tiles .stage__tile-frame.stage__tile-frame--ready"))`,
        6000,
      );
      await sleep(450);
      const aMetrics = await readStageMetrics(ctx.cdpA);
      const rows = parseGridRows(aMetrics.gridRows);
      const tileRectsInfo = JSON.parse(
        await ctx.cdpA.eval(
          `JSON.stringify((() => {
            const grid = document.querySelector(".stage__tiles");
            const tile = document.querySelector(".stage__tiles .stage__tile");
            const frame = document.querySelector(".stage__tiles .stage__tile-frame");
            const gr = grid ? grid.getBoundingClientRect() : null;
            const tr = tile ? tile.getBoundingClientRect() : null;
            const fr = frame ? frame.getBoundingClientRect() : null;
            return {
              dataTileCount: grid ? grid.getAttribute("data-tile-count") : null,
              tileChildren: grid ? grid.children.length : 0,
              frameReady: Boolean(frame && frame.classList.contains("stage__tile-frame--ready")),
              grid: gr ? { x: gr.x, y: gr.y, width: gr.width, height: gr.height } : null,
              firstTile: tr ? { x: tr.x, y: tr.y, width: tr.width, height: tr.height } : null,
              frame: fr ? { x: fr.x, y: fr.y, width: fr.width, height: fr.height } : null,
            };
          })())`,
        ),
      );
      const expectedRows = 4;
      const tileRowHeight = rows.length > 0 ? rows[0] : 0;
      const rowsEqual =
        rows.length === 4 &&
        Math.max(...rows) - Math.min(...rows) <= 1.5;
      ctx.check(
        assert(
          tileInfo.tileCount === 1 &&
            rowsEqual &&
            tileRectsInfo.grid &&
            tileRectsInfo.firstTile &&
            near(tileRowHeight, tileRectsInfo.firstTile.height, 2) &&
            tileRectsInfo.firstTile.height <
              tileRectsInfo.grid.height * 0.35 &&
            tileRectsInfo.firstTile.height >
              tileRectsInfo.grid.height * 0.2 &&
            frameReady &&
            tileRectsInfo.frameReady &&
            tileRectsInfo.frame &&
            near(tileRectsInfo.frame.height, tileRectsInfo.firstTile.height, 2),
          "Peer A Tiles grid keeps a single live tile in row 1 over the crow backdrop",
          {
            gridRows: aMetrics.gridRows,
            parsed: rows,
            tiles: aMetrics.tiles,
            tileInfo,
            tileRectsInfo,
            expectedRows,
            frameReady,
          },
        ),
      );
    },
  },
  {
    id: "sync-single-camera-layout",
    title:
      "Optional/experimental: a single remote camera stays in row 1 over Peer A's 3-row crow backdrop",
    requiresPeerTiles: true,
    async run(ctx) {
      await pairFresh(ctx, { layoutA: "stack" });

      // Let the empty 4-crow backdrop settle before the baseline stage shot.
      await sleep(1500);
      const beforeShot = await captureElement(ctx.cdpA, ".stage");
      if (!beforeShot) {
        throw new Error("Peer A .stage not found before camera enable");
      }
      const beforePath = path.join(
        ctx.outDir,
        "sync-single-camera-layout-before-stage.png",
      );
      fs.writeFileSync(beforePath, beforeShot.buf);

      await enablePeerBCamera(ctx);

      // Presence video updates arrive asynchronously; poll A's stage until the
      // remote camera visibly changes it (or time out for diagnostics).
      const started = Date.now();
      let afterShot = null;
      let diff = null;
      while (Date.now() < started + 25000) {
        await sleep(700);
        const shot = await captureElement(ctx.cdpA, ".stage");
        if (!shot) continue;
        const d = diffPixelBounds(beforeShot.buf, shot.buf);
        if (d.sameSize && d.changedPct > 5) {
          // Let the VDO resize/video settle, then take the final shot.
          await sleep(1500);
          const settled = await captureElement(ctx.cdpA, ".stage");
          if (settled) {
            afterShot = settled;
            diff = diffPixelBounds(beforeShot.buf, settled.buf);
          } else {
            afterShot = shot;
            diff = d;
          }
          break;
        }
        afterShot = shot;
        diff = d;
      }
      const elapsedMs = Date.now() - started;
      if (!afterShot) {
        throw new Error("Peer A .stage not found after camera enable");
      }
      const afterPath = path.join(
        ctx.outDir,
        "sync-single-camera-layout-after-stage.png",
      );
      fs.writeFileSync(afterPath, afterShot.buf);

      const green = cameraGreenCoverage(afterShot.buf);
      ctx.check(
        assert(
          Boolean(diff) &&
            diff.sameSize &&
            diff.changedPct >= 5 &&
            green.greenPct >= 6 &&
            green.bboxHeightPct >= 10 &&
            green.bboxHeightPct <= 35 &&
            green.bboxWidthPct >= 65 &&
            diff.rowChangePct.slice(1).every((pct) => pct < 8),
          "Single remote camera stays in row 1 over 3 crow backdrop rows",
          {
            elapsedMs,
            diff,
            green,
            beforeClip: beforeShot.clip,
            afterClip: afterShot.clip,
            peerAState: await peerDiagnostics(ctx.cdpA, ctx.appA, "A"),
          },
        ),
      );

      return {
        artifacts: [
          path.relative(ROOT, beforePath),
          path.relative(ROOT, afterPath),
        ],
      };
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
  // Fake media devices are always available (no camera starts until the
  // user/QA toggles it) so default scenarios can cover multi-camera layout.
  const extraArgs = [
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
  ];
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
      testHook: false,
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

import crypto from "node:crypto";
import {
  VIEWPORT,
  applySeedAndReload,
  applySeedAny,
  assert,
  clickByText,
  clickElement,
  fillInput,
  readStorage,
  seedState,
  sleep,
  waitFor,
  waitForSelector,
} from "../lib.mjs";

export function randomSuffix() {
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

export function makeSyncCrewSeed({ layout = "stack", suffix = randomSuffix() } = {}) {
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

export async function peerState(cdp) {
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

export async function readActiveCrewInfo(cdp) {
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

export function summarizeCrew(crew) {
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

export async function peerDiagnostics(cdp, app, label) {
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

export const ACTIVE_CHANNEL_EXPR = (name) =>
  `(() => {
    const el = document.querySelector(".sidebar .channel--active");
    return Boolean(el && (el.textContent || "").includes(${JSON.stringify(name)}));
  })()`;

export async function joinChannelByName(cdp, name) {
  const active = await cdp.eval(ACTIVE_CHANNEL_EXPR(name));
  if (active) return true;
  await clickByText(cdp, ".sidebar .channel", name);
  return waitFor(cdp, ACTIVE_CHANNEL_EXPR(name), 5000);
}

export async function waitConnectedPeer(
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

export async function waitConnectedPair(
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
export async function joinPeerBFromStart(ctx, aCrew) {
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
export async function pairFresh(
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

export async function ensurePeersInGeneral(ctx) {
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

export async function until(check, timeoutMs = 10000) {
  const started = Date.now();
  while (!(await check())) {
    if (Date.now() - started > timeoutMs) return false;
    await sleep(250);
  }
  return true;
}

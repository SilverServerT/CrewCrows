#!/usr/bin/env node
/**
 * Capture the README / docs screenshots into `docs/images/` using the same
 * isolated Electron harness as UI QA (`scripts/ui-qa/lib.mjs`):
 *
 *   - private Xvfb display + throwaway `HOME` profile in the system's temp
 *     folder, or in the folder named by `CREW_DOCS_TMP`
 *   - never touches the live CrewCrows profile (`~/.config/crewcrows`)
 *   - all crews/rooms/messages/connections are fake local seed data
 *     (no real room ids, invite codes, API keys, repo paths or endpoints)
 *
 * Usage:
 *   npm run build
 *   node scripts/ui-qa/capture-docs.mjs [--only <name>]
 *
 * `--only` still walks through every screen but writes just that picture.
 *
 * Requires Linux with Xvfb, a built `dist/`, and Python + Pillow to
 * downscale `docs/images/flux-demo.jpg` to a storable chat-image data URL.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  ROOT,
  applySeedAndReload,
  applySeedAny,
  captureElement,
  captureFull,
  clickByText,
  clickElement,
  connectCdp,
  fillInput,
  findFreeDisplay,
  freePort,
  launchApp,
  pressKey,
  sleep,
  startXvfb,
  stopChild,
  tempRoot,
  waitFor,
  waitForDocument,
  waitForSelector,
} from "./lib.mjs";

// The chat times and the evening header belong together on any computer.
process.env.TZ = "Europe/Amsterdam";

const OUT_DIR = path.join(ROOT, "docs", "images");
const FLUX_SRC = path.join(OUT_DIR, "flux-demo.jpg");
const FIXED_TIME = Date.UTC(2026, 11, 23, 17, 30);
const CREW_ID = "qa-crew";
const ONLY = process.argv.includes("--only")
  ? process.argv[process.argv.indexOf("--only") + 1]
  : null;
const CONNECTIONS_KEY = "crew.connections.v1";

const DEFAULT_CHANNELS = [
  { id: "general", name: "General", mode: "video" },
  { id: "hangout", name: "Hangout", mode: "video" },
  { id: "afk", name: "AFK", mode: "idle" },
  {
    id: "image-gen",
    name: "ImageGen",
    mode: "video",
    preset: "image-gen",
  },
];

const ROOK_CONNECTION = {
  id: "conn-local",
  name: "Local Ollama",
  kind: "llm",
  url: "http://localhost:11434",
  templateId: "ollama",
  model: "qwen3:8b",
  enabled: true,
  agentName: "Rook",
  agentHandle: "rook",
  shared: true,
};

const SECOND_CONNECTION = {
  id: "conn-second",
  name: "Second PC",
  kind: "llm",
  url: "http://localhost:11435",
  templateId: "ollama",
  model: "llama3.2:3b",
  enabled: true,
};

const COMFY_CONNECTION = {
  id: "conn-comfy-local",
  name: "Local ComfyUI",
  kind: "image",
  url: "http://127.0.0.1:8188",
  templateId: "comfyui-image",
  model: "sdxl-turbo",
  enabled: true,
};

// Never contacted: the capture stops at the question before a paid picture.
const GEMINI_CONNECTION = {
  id: "conn-gemini",
  name: "Gemini",
  kind: "image",
  url: "https://generativelanguage.googleapis.com/v1beta",
  templateId: "gemini-image",
  model: "gemini-3.1-flash-image",
  enabled: true,
};

// Set up with a fake key, so shown as ready; never contacted.
const SCOUT_CONNECTION = {
  id: "conn-scout",
  name: "NVIDIA",
  kind: "llm",
  url: "https://integrate.api.nvidia.com/v1",
  templateId: "nvidia",
  model: "nvidia/nemotron-3.5-lightning-30b-a3b",
  enabled: true,
  agentName: "Scout",
  agentHandle: "scout",
  shared: true,
};

const QUILL_CONNECTION = {
  id: "conn-quill",
  name: "Anthropic",
  kind: "llm",
  url: "https://api.anthropic.com/v1",
  templateId: "anthropic",
  model: "claude-sonnet-5-6",
  enabled: true,
  agentName: "Quill",
  agentHandle: "quill",
};

function agentsChat() {
  const line = (n, from, self, text, agent) => ({
    id: 400 + n,
    uid: `docs-${400 + n}`,
    text,
    from,
    self,
    time: FIXED_TIME + n * 60000,
    ...(agent ? { agent } : {}),
  });
  const rook = { name: "Rook", handle: "rook", model: "qwen3:8b" };
  const scout = { name: "Scout", handle: "scout", model: "nvidia/nemotron-3.5-lightning-30b-a3b" };
  const quill = { name: "Quill", handle: "quill", model: "claude-sonnet-5-6" };
  return {
    [`${CREW_ID}:general`]: [
      line(1, "Maya", false, "Game night tonight! What are we playing?"),
      line(2, "Alex", true, "@scout something for four people, an hour at most?"),
      line(3, "Alex", false, "A quick drawing-and-guessing game. Easy to explain, and nobody sits out.", scout),
      line(4, "Maya", false, "@rook what snack goes with that?"),
      line(5, "Alex", false, "Popcorn. One hand to eat, one hand to draw.", rook),
      line(6, "Alex", true, "@quill write us an invitation, two lines"),
      line(7, "Alex", false, "Pencils up, crows! Tonight at eight we draw badly and guess worse.\nBring popcorn, leave your dignity at the door.", quill),
      line(8, "Maya", false, "Stealing that 😄 see you at eight"),
    ],
  };
}

/** A new throwaway folder; `CREW_DOCS_TMP` moves it off a full `/tmp`. */
function profileRoot() {
  const base = process.env.CREW_DOCS_TMP;
  if (!base) return tempRoot();
  fs.mkdirSync(base, { recursive: true });
  return fs.mkdtempSync(path.join(base, "crew-docs-"));
}

/**
 * The app's clock starts at an ordinary evening on every load: just after the
 * made-up chat, and always with the same picture behind the crew name.
 */
const EVENING_CLOCK = `if (location.protocol === "file:") {
  const ahead = ${FIXED_TIME + 9 * 60000} - Date.now();
  const realNow = Date.now;
  const now = () => realNow() + ahead;
  window.Date = new Proxy(Date, {
    construct: (target, args) => new target(...(args.length ? args : [now()])),
    get: (target, key) => (key === "now" ? now : Reflect.get(target, key)),
  });
}`;

/** Made-up people whose "camera" shows a crow from the welcome drawing. */
const CAMERA_CREW = [
  { name: "Sam", left: "3%" },
  { name: "Kim", left: "42%" },
  { name: "Maya", lost: true },
];

/** Hands messages to the app as if they came from the stage's VDO page. */
function fromStage(cdp, messages) {
  return cdp.eval(`(() => {
    for (const frame of document.querySelectorAll("iframe")) {
      for (const data of ${JSON.stringify(messages)}) {
        window.dispatchEvent(new MessageEvent("message", {
          data, origin: "https://vdo.ninja", source: frame.contentWindow,
        }));
      }
    }
  })()`);
}

/** Three people with a camera in Tiles; the last one just lost connection. */
async function showCameraCrew(cdp) {
  const id = (name) => `docs${name}`;
  const joined = CAMERA_CREW.flatMap(({ name }) => {
    const who = { UUID: id(name), streamID: id(name) };
    return [
      { action: "view-connection", value: true, ...who },
      { action: "view-connection-info", ...who, value: { label: name } },
      { action: "new-video-track-added", ...who },
    ];
  });
  const presence = Object.fromEntries(
    CAMERA_CREW.map(({ name }) => [
      id(name),
      { label: name, group: ["general"], videoVisible: true, videoMuted: false },
    ]),
  );
  const all = [...joined, { cib: "crew-presence", ...presence }];
  const tiles = `document.querySelectorAll('.stage__tile[data-tile-video="on"]').length === 3`;
  for (let i = 0; i < 20; i++) {
    await fromStage(cdp, all);
    if (await waitFor(cdp, tiles, 400)) break;
  }
  await cdp.eval(`(() => {
    for (const { name, left } of ${JSON.stringify(CAMERA_CREW.filter((p) => !p.lost))}) {
      const picture = document.createElement("div");
      picture.style.cssText = "position:absolute;inset:0;z-index:1;pointer-events:none;" +
        "background:url(./onboarding/welcome.webp) " + left + " 62% / 235%";
      document.querySelector('[data-stream-id="docs' + name + '"]').append(picture);
    }
  })()`);
  // Pictures came in until 5 seconds ago, then none.
  const now = await cdp.eval("Date.now()");
  const link = (pictures, ago) => ({
    cib: "crew-links",
    stats: {
      inbound: {
        [id("Maya")]: {
          "Peer-to-Peer_Connection": { _timestamp: now - ago },
          video: { _type: "video", _decodeFrames: pictures },
        },
      },
    },
  });
  await fromStage(cdp, [link(10, 6000), link(20, 5000), link(20, 500)]);
  if (!(await waitForSelector(cdp, ".stage .lost-connection", 3000))) {
    throw new Error("no lost-connection crow");
  }
  await fromStage(cdp, all);
}

function log(...args) {
  console.log(...args);
}

/** Downscale docs/images/flux-demo.jpg into a chat-storable data URL (<60k chars). */
function loadFluxDataUrl(home) {
  const fallback =
    "data:image/webp;base64,UklGRq4BAABXRUJQVlA4IKIBAADwCwCdASpgADQAPtVmplEoJSMjprM7WQAaiWcAzYgMIgLb5GWG7Yd3kNwZ/2lhH8kyiofU/Z8iFAnTbZQ4F/4Oc0PISvHQWT+ZC+QZqW1jADDBsHQNU4uwnBNkHrYVpYkwnMaIT8A14AD++frOrQAFMQQnQZDU5+ASw7vQPSoPnvqOBKC/60cZKsxEJeA7mkC09BwWsukHHeJ/IHzczcG192Z2Xhx/InSu0fWB0tfkdyMS8+VJgplh5jOihB89DbqKsNbFha/sXjc8V1NoMjChw/UstgEKNBFITbxrdhWizrJTrGPUc5eoGUhetfRWxFDMvi0n5P7hR3mNrpcnQkvUVmX7IGm3havSzeNpZGQPnd3oiu0cpCEEXpFmPnpcuQckxmZMHmhDg6jbKFFahkvzgMwObBAfsP8ulGip/YL4m+HIg7a3bPOw/4yd98JTrrN68886iNVhQMTsmglQYj0cURsLSk0HvhTsaKMSfDxRpTU7v1jlCHeQg4JMvhN8kdYnpTUK6BeZgY1IZ+PS6NdyCJHFB9G8fDWGb+oTFQSlXkAA";
  if (!fs.existsSync(FLUX_SRC)) return fallback;
  const out = path.join(home, "flux-docs.jpg");
  try {
    execFileSync(
      "python3",
      [
        "-c",
        `from PIL import Image; im=Image.open(${JSON.stringify(FLUX_SRC)}).convert("RGB"); ` +
          `im.thumbnail((512,512)); im.save(${JSON.stringify(out)}, "JPEG", quality=72, optimize=True)`,
      ],
      { stdio: "ignore", timeout: 15000 },
    );
    const data = fs.readFileSync(out);
    const url = `data:image/jpeg;base64,${data.toString("base64")}`;
    if (url.length <= 59000) return url;
    log(`flux data URL too large (${url.length} chars) — using fallback`);
  } catch (err) {
    log(`flux downscale unavailable (${err?.message || err}) — using fallback`);
  }
  return fallback;
}

function baseSeed(fluxDataUrl, overrides = {}) {
  const now = Date.now();
  const channels = overrides.channels ?? DEFAULT_CHANNELS;
  const crew = {
    id: CREW_ID,
    name: "Crew Hangout",
    room: overrides.room ?? "crew-docs-fake-room",
    password: "docs-fake-password",
    owned: true,
    channels,
    customChannels: [],
  };
  const chatHistory = overrides.chatHistory ?? {};
  const seed = {
    "crew.session.v1": JSON.stringify({
      local: true,
      displayName: "Alex",
      expiresAt: now + 365 * 86400000,
    }),
    "crew.crews.v1": JSON.stringify([crew]),
    "crew.activeCrew.v1": CREW_ID,
    ...(overrides.lastChannel === null
      ? {}
      : {
          "crew.lastChannel.v1": JSON.stringify({
            [CREW_ID]: overrides.lastChannel ?? "general",
          }),
        }),
    "crew.themeMode.v1": overrides.themeMode ?? "dark",
    "crew.accent.v1": overrides.accent ?? "green",
    "crew.layoutPreset.v1": overrides.layout ?? "stack",
    ...(overrides.mediaPromptUnanswered
      ? {}
      : {
          "crew.mediaPrompt.v1": JSON.stringify({
            v: 1,
            answered: true,
            answeredAt: FIXED_TIME,
          }),
        }),
    ...(overrides.onboardingComplete !== false
      ? {
          "crew.onboarding.v1": JSON.stringify({
            [CREW_ID]: { version: 1, completedAt: FIXED_TIME },
          }),
        }
      : {}),
    "crew.chatHistory.v1": JSON.stringify(chatHistory),
  };
  if (overrides.connections) {
    seed[CONNECTIONS_KEY] = JSON.stringify(overrides.connections);
  }
  if (overrides.extra) Object.assign(seed, overrides.extra);
  return seed;
}

/** What Maya's own AI sent from outside Crew. */
function aiPosts(fluxDataUrl) {
  return [
    {
      id: 301,
      uid: "docs-301",
      text: "First try for tonight's poster. Too many laptops?",
      from: "Maya",
      self: false,
      time: FIXED_TIME + 5 * 60000,
      image: fluxDataUrl,
      imageName: "game-night.jpg",
      aiImage: {
        prompt: "Crow friends around a laptop on game night, snacks, warm cabin light",
        connection: "Claude Code",
        model: "flux-1-schnell",
      },
    },
  ];
}

function mainChat(fluxDataUrl) {
  return {
    [`${CREW_ID}:general`]: [
      {
        id: 101,
        uid: "docs-101",
        text: "Maya joined General",
        from: "Crew",
        self: false,
        time: FIXED_TIME,
        system: true,
      },
      {
        id: 102,
        uid: "docs-102",
        text: "Game night is on — bring snacks 🍿",
        from: "Maya",
        self: false,
        time: FIXED_TIME + 60000,
      },
      {
        id: 103,
        uid: "docs-103",
        text: "I'll queue up a playlist.",
        from: "Sam",
        self: false,
        time: FIXED_TIME + 120000,
      },
      {
        id: 104,
        uid: "docs-104",
        text: "@rook we need a poster. What should be on it?",
        from: "Alex",
        self: true,
        time: FIXED_TIME + 180000,
      },
      {
        id: 105,
        uid: "docs-105",
        text: "Four crows, one laptop, far too many snacks.",
        from: "Alex",
        self: false,
        time: FIXED_TIME + 210000,
        agent: { name: "Rook", handle: "rook", model: "qwen3:8b" },
      },
      {
        id: 106,
        uid: "docs-106",
        text: "",
        from: "Alex",
        self: true,
        time: FIXED_TIME + 300000,
        image: fluxDataUrl,
        imageName: "crow-game-night.jpg",
        aiImage: {
          prompt: "Cozy crow friends gathered around a laptop, warm cabin light",
          connection: "Cloudflare Workers AI",
          model: "flux-1-schnell",
        },
      },
    ],
    // Not opened yet, so the room list shows it as unread.
    [`${CREW_ID}:image-gen`]: aiPosts(fluxDataUrl),
  };
}

async function captureScreenshot(cdp, name, selector) {
  if (ONLY && ONLY !== name) return;
  let buf;
  if (selector) {
    const shot = await captureElement(cdp, selector);
    if (!shot) throw new Error(`${name}: element not found: ${selector}`);
    buf = shot.buf;
  } else {
    buf = await captureFull(cdp);
  }
  const out = path.join(OUT_DIR, `${name}.png`);
  fs.writeFileSync(out, buf);
  log(`  wrote ${path.relative(ROOT, out)} (${Math.round(buf.length / 1024)} KB)`);
}

async function main() {
  if (!fs.existsSync(path.join(ROOT, "dist", "index.html"))) {
    throw new Error("dist/index.html missing — run `npm run build` first.");
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const display = findFreeDisplay();
  const xvfb = await startXvfb(display);
  const home = profileRoot();
  const port = await freePort();
  let app = null;
  let cdp = null;

  try {
    log(`Docs capture: display ${display}, isolated HOME ${home}, CDP ${port}`);
    app = await launchApp({ display, home, port });
    cdp = await connectCdp(app.page.webSocketDebuggerUrl);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: EVENING_CLOCK,
    });
    await waitForDocument(cdp);

    const fluxDataUrl = loadFluxDataUrl(home);
    const withReloadRetry = async (fn) => {
      try {
        return await fn();
      } catch (err) {
        log(`  reload retry after: ${err?.message || err}`);
        await sleep(500);
        return await fn();
      }
    };
    const seed = (data, viewport) =>
      withReloadRetry(() => applySeedAndReload(cdp, data, viewport));
    const seedAny = (data, viewport) =>
      withReloadRetry(() => applySeedAny(cdp, data, viewport));
    const click = (selector, index = 0) => clickElement(cdp, selector, index);
    const clickText = (selector, text, opts) =>
      clickByText(cdp, selector, text, opts);
    const fill = (selector, value, index = 0) =>
      fillInput(cdp, selector, value, index);
    const wait = (expr, ms) => waitFor(cdp, expr, ms);
    const waitSel = (sel, ms) => waitForSelector(cdp, sel, ms);
    const shot = (name, selector) => captureScreenshot(cdp, name, selector);
    const imagesLoaded = async () => {
      // Rooms show "Connecting…" at first; screens without a room have no bar.
      await wait(
        `!(document.querySelector(".controls__meta")?.textContent || "").startsWith("Connecting")`,
        15000,
      );
      await wait(
        `(() => {
          const imgs = [...document.images];
          return imgs.length > 0 && imgs.every((img) => img.complete && img.naturalWidth > 0);
        })()`,
        8000,
      );
      await sleep(500);
    };

    // 1) Start / join screen (fresh profile, nothing seeded)
    log("▶ start-screen");
    await seedAny({}, { width: 1440, height: 960 });
    await waitSel(".start-panel", 5000);
    await fill('input[placeholder="What should people call you?"]', "Alex");
    await fill('input[placeholder="e.g. Game Night"]', "Crew Hangout");
    await sleep(300);
    await shot("start-screen");

    // 2) First-run onboarding wizard (FLUX welcome illustration)
    log("▶ onboarding");
    await seed(
      baseSeed(fluxDataUrl, {
        lastChannel: "general",
        onboardingComplete: false,
        connections: [ROOK_CONNECTION],
      }),
      { width: 1440, height: 900 },
    );
    await waitSel(".wizard", 5000);
    await imagesLoaded();
    await shot("onboarding");

    // 3) Main app shell: 5 default rooms, fake chat + AI image card + agent
    log("▶ app-main");
    await seed(
      baseSeed(fluxDataUrl, {
        lastChannel: "general",
        connections: [ROOK_CONNECTION],
        chatHistory: mainChat(fluxDataUrl),
      }),
      { width: 1440, height: 900 },
    );
    await waitSel(".shell", 5000);
    await imagesLoaded();
    await sleep(900);
    await shot("app-main");

    // 5) ImageGen room: a picture from a friend's AI, and the picture button
    log("▶ imagegen");
    const genChat = {
      [`${CREW_ID}:image-gen`]: [
        ...aiPosts(fluxDataUrl),
        {
          id: 302,
          uid: "docs-302",
          text: "Never too many laptops. Love it!",
          from: "Alex",
          self: true,
          time: FIXED_TIME + 6 * 60000,
        },
      ],
    };
    await seed(
      baseSeed(fluxDataUrl, {
        lastChannel: "image-gen",
        connections: [ROOK_CONNECTION, COMFY_CONNECTION],
        chatHistory: genChat,
      }),
      { width: 1440, height: 900 },
    );
    await waitSel(".shell", 5000);
    await click(".chat__plus-btn");
    await click('button[aria-label="Generate an AI image"]');
    await waitSel("#chat-image-gen", 3000);
    await fill(
      ".chat__genprompt",
      "A cozy crow wearing headphones in warm studio light",
    );
    await imagesLoaded();
    await sleep(500);
    await shot("imagegen");

    // 5b) Picture bot: the question before a picture that costs money
    log("▶ picture-bots");
    await seed(
      baseSeed(fluxDataUrl, {
        lastChannel: "general",
        connections: [ROOK_CONNECTION, COMFY_CONNECTION, GEMINI_CONNECTION],
        chatHistory: mainChat(fluxDataUrl),
        extra: {
          "crew.connections.secrets.v1": JSON.stringify({
            [GEMINI_CONNECTION.id]: { secret: "docs-fake-key" },
          }),
        },
      }),
      { width: 1440, height: 900 },
    );
    await waitSel(".chat__form textarea", 5000);
    await fill(".chat__form textarea", "@gemini-img a crow in the snow");
    await wait(`document.querySelector(".chat__send")?.disabled === false`, 2000);
    await click(".chat__send");
    if (!(await waitSel(".confirm-popup", 4000))) throw new Error("no picture question");
    await imagesLoaded();
    await shot("picture-bots");
    await clickText(".confirm-popup button", "Cancel", { exact: true });

    // 5b2) Three agents online in one room
    log("▶ agents-online");
    await seed(
      baseSeed(fluxDataUrl, {
        lastChannel: "general",
        connections: [ROOK_CONNECTION, SCOUT_CONNECTION, QUILL_CONNECTION],
        chatHistory: agentsChat(),
        extra: {
          "crew.connections.secrets.v1": JSON.stringify({
            [SCOUT_CONNECTION.id]: { secret: "docs-fake-key" },
            [QUILL_CONNECTION.id]: { secret: "docs-fake-key" },
          }),
        },
      }),
      { width: 1440, height: 900 },
    );
    await waitSel(".member--agent", 5000);
    await imagesLoaded();
    const agentsShown = JSON.parse(
      await cdp.eval(`JSON.stringify([
        document.querySelectorAll(".member--agent").length,
        document.querySelectorAll(".member--agent--offline").length,
      ])`),
    );
    if (agentsShown[0] !== 3 || agentsShown[1] !== 0) {
      throw new Error(`expected 3 online agents, got ${agentsShown}`);
    }
    await shot("agents-online");

    // 6) Settings popup: Appearance section + Replay welcome tour in header
    log("▶ settings");
    // No active channel so VDO never queries the host device list; the
    // camera dropdown shows a seeded fake device from the local cache.
    await seed(
      baseSeed(fluxDataUrl, {
        lastChannel: null,
        connections: [ROOK_CONNECTION],
        chatHistory: mainChat(fluxDataUrl),
        extra: {
          "crew.videoDevices.v1": JSON.stringify([
            {
              deviceId: "demo-camera-id",
              kind: "videoinput",
              label: "Demo Camera",
            },
          ]),
          "crew.camSelection.v1": JSON.stringify({
            deviceId: "demo-camera-id",
            label: "Demo Camera",
          }),
        },
      }),
      { width: 1440, height: 900 },
    );
    await waitSel(".shell", 5000);
    await wait(
      `[...document.querySelectorAll("button")].some((b) => (b.textContent || "").includes("Settings"))`,
      3000,
    );
    await clickText("button", "Settings");
    await waitSel('.settings-popup[role="dialog"][aria-label="Settings"]', 3000);
    await clickText(".settings-nav-btn", "Appearance", { exact: true });
    await wait(
      `(() => {
        const el = document.getElementById("settings-section-appearance");
        if (!el) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      })()`,
      3000,
    );
    await sleep(500);
    await shot("settings", ".settings-popup");
    await pressKey(cdp, "Escape");
    await wait('!document.querySelector(".settings-popup")', 2000);

    // 7) Agents & models modal: custom AI agent name + connection binding
    log("▶ agents-room");
    await seed(
      baseSeed(fluxDataUrl, {
        lastChannel: "general",
        connections: [ROOK_CONNECTION, SECOND_CONNECTION],
        chatHistory: mainChat(fluxDataUrl),
      }),
      { width: 1440, height: 900 },
    );
    await waitSel(".shell", 5000);
    // Asking an agent only works once the room is connected.
    await imagesLoaded();
    await clickText(".sidebar__agents-room", "Agents & models");
    await waitSel('.agents-room[role="dialog"] .agents-room__panel', 3000);
    await waitSel(".agents-room__row", 3000);
    await sleep(500);
    await shot("agents-room", ".agents-room__panel");

    // 7b) One-time mic/camera prompt on first voice/video join
    log("▶ media-prompt");
    await seed(
      baseSeed(fluxDataUrl, {
        lastChannel: "general",
        connections: [ROOK_CONNECTION],
        chatHistory: mainChat(fluxDataUrl),
        mediaPromptUnanswered: true,
      }),
      { width: 1440, height: 900 },
    );
    await waitSel(".shell", 5000);
    await waitSel(".media-prompt", 4000);
    await imagesLoaded();
    await sleep(600);
    await shot("media-prompt");

    // 8) Narrow 1024x768 shell layout
    log("▶ narrow");
    await seed(
      baseSeed(fluxDataUrl, {
        lastChannel: "general",
        connections: [ROOK_CONNECTION],
        chatHistory: {
          [`${CREW_ID}:general`]: [
            {
              id: 401,
              uid: "docs-401",
              text: "Game night is on — bring snacks 🍿",
              from: "Maya",
              self: false,
              time: FIXED_TIME,
            },
            {
              id: 402,
              uid: "docs-402",
              text: "I'll queue up a playlist.",
              from: "Sam",
              self: false,
              time: FIXED_TIME + 60000,
            },
            {
              id: 403,
              uid: "docs-403",
              text: "Nice — say hi in chat while I get the stage ready.",
              from: "Alex",
              self: true,
              time: FIXED_TIME + 120000,
            },
          ],
        },
      }),
      { width: 1024, height: 768 },
    );
    await waitSel(".shell", 5000);
    await imagesLoaded();
    await sleep(600);
    await shot("narrow");

    // 9) Camera pictures with a mute button, and a crow for who dropped out
    log("▶ lost-connection");
    await seed(
      baseSeed(fluxDataUrl, {
        lastChannel: "general",
        layout: "tiles",
        connections: [ROOK_CONNECTION],
        chatHistory: mainChat(fluxDataUrl),
      }),
      { width: 1440, height: 900 },
    );
    await waitSel(".stage__tiles", 5000);
    await imagesLoaded();
    await showCameraCrew(cdp);
    await click('.stage__tile[data-stream-id="docsKim"] .person-mute');
    await sleep(600);
    await shot("lost-connection");

    // 10) Join from phone. Its own room: anyone may scan the published code,
    // and must not turn up in the other pictures.
    log("▶ join-from-phone");
    await seed(
      baseSeed(fluxDataUrl, {
        lastChannel: "general",
        room: "crew-docs-fake-phone-room",
        connections: [ROOK_CONNECTION],
        chatHistory: mainChat(fluxDataUrl),
      }),
      { width: 1440, height: 900 },
    );
    await waitSel(".shell", 5000);
    await imagesLoaded();
    await click('.controls-card__btn[aria-label="Join from phone"]');
    if (!(await waitSel(".phone-join__qr", 3000))) throw new Error("no phone QR code");
    // The picture is public: cover enough of the code that nobody can scan it.
    await cdp.eval(`(() => {
      const r = document.querySelector(".phone-join__qr").getBoundingClientRect();
      const label = document.createElement("div");
      label.textContent = "Example";
      label.style.cssText = "position:fixed;z-index:99999;display:grid;place-items:center;border-radius:12px;background:#fff;color:#16241f;font:700 34px Nunito,sans-serif;border:3px solid #16241f;" +
        "left:" + (r.x + r.width * 0.27) + "px;top:" + (r.y + r.height * 0.36) + "px;width:" + r.width * 0.46 + "px;height:" + r.height * 0.28 + "px";
      document.body.append(label);
    })()`);
    await sleep(400);
    await shot("join-from-phone");

    log("\nDocs screenshots captured into docs/images/.");
  } finally {
    try {
      cdp?.ws?.close();
    } catch {}
    await stopChild(app?.child);
    await stopChild(xvfb);
    try {
      fs.rmSync(home, { recursive: true, force: true });
    } catch {}
  }
}

main().catch((err) => {
  console.error(err?.stack || err);
  process.exit(1);
});

/**
 * What another member does to this window: their volume menu, and the build
 * commands they suggest for a room. The peer is fake: its messages are handed
 * to the app as if the stage frame had sent them.
 */
import { assert, seedState } from "../lib.mjs";

const MENU = '.peer-volume-menu[role="dialog"][aria-label="Volume for Maya"]';

async function fromStage(ctx, data) {
  await ctx.evaluate(`(() => {
    for (const frame of document.querySelectorAll("iframe")) {
      window.dispatchEvent(new MessageEvent("message", {
        data: ${JSON.stringify(data)},
        origin: "https://vdo.ninja",
        source: frame.contentWindow,
      }));
    }
  })()`);
}

/** The bridge attaches a moment after the frame: send until the app reacts. */
async function fromStageUntil(ctx, messages, expression) {
  for (let i = 0; i < 20; i++) {
    for (const data of messages) await fromStage(ctx, data);
    if (await ctx.waitFor(expression, 400)) return true;
  }
  return false;
}

const volumeOf = async (ctx) => {
  const stored = await ctx.readStorage("crew.peerVolumes.v1");
  return JSON.stringify(stored ?? {});
};

async function openMenu(ctx) {
  await ctx.evaluate(`(() => {
    const row = [...document.querySelectorAll(".sidebar .member")].find((m) => m.textContent.includes("Maya"));
    row?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 200, clientY: 300 }));
  })()`);
  return ctx.waitForSelector(MENU, 2000);
}

const menuGone = (ctx) => ctx.waitFor(`!document.querySelector(".peer-volume-menu")`, 2000);

async function setSlider(ctx, value) {
  await ctx.evaluate(`(() => {
    const input = document.querySelector('.peer-volume-menu input[type="range"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(String(value))});
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await ctx.sleep(150);
}

const percent = (ctx) =>
  ctx.evaluate(`document.querySelector(".peer-volume-menu__slider span:last-child")?.textContent`);
const mutedBadge = (ctx) =>
  ctx.evaluate(`Boolean(document.querySelector('.sidebar .member .person-mute--on[aria-label="Unmute Maya for me"]'))`);

const volumeMenu = {
  id: "peer-volume-menu-1440x900",
  title: "Volume for one person: menu, slider, mute, reset, close and persist",
  async run(ctx) {
    await ctx.seed(seedState({ layout: "stack", lastChannel: "general" }), { width: 1440, height: 900 });
    const listed = await fromStageUntil(
      ctx,
      [
        { action: "view-connection", value: true, UUID: "qa-maya", streamID: "qaMaya" },
        { action: "view-connection-info", UUID: "qa-maya", streamID: "qaMaya", value: { label: "Maya" } },
      ],
      `[...document.querySelectorAll(".sidebar .member")].some((m) => m.textContent.includes("Maya"))`,
    );
    const checks = [assert(listed, "the fake member is listed")];
    const opened = await openMenu(ctx);
    checks.push(assert(opened && (await percent(ctx)) === "100%", "right-click opens the volume menu at 100%"));

    await setSlider(ctx, 40);
    const at40 = await volumeOf(ctx);
    checks.push(
      assert((await percent(ctx)) === "40%" && /"volume":0\.4/.test(at40), "the slider saves 40%", at40),
    );
    await ctx.artifact("peer-volume-menu");

    await ctx.clickByText(".peer-volume-menu button", "Mute for me", { exact: true });
    await ctx.sleep(150);
    checks.push(
      assert((await mutedBadge(ctx)) && /"muted":true/.test(await volumeOf(ctx)), "Mute for me saves and marks the member"),
    );
    await ctx.clickByText(".peer-volume-menu button", "Reset", { exact: true });
    await ctx.sleep(150);
    checks.push(
      assert((await percent(ctx)) === "100%" && !(await mutedBadge(ctx)), "Reset goes back to 100% unmuted", await volumeOf(ctx)),
    );

    await ctx.press("Escape");
    checks.push(assert(await menuGone(ctx), "Escape closes the menu"));
    await openMenu(ctx);
    await ctx.evaluate(`document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))`);
    checks.push(assert(await menuGone(ctx), "a press outside closes the menu"));
    await openMenu(ctx);
    await ctx.click('.peer-volume-menu button[aria-label="Close volume menu"]');
    checks.push(assert(await menuGone(ctx), "the close button closes the menu"));
    return { checks };
  },
};

const spotOf = (ctx, selector) =>
  ctx.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const x = r.x + r.width / 2, y = r.y + r.height / 2;
    const top = document.elementFromPoint(x, y);
    return { x, y, w: r.width, h: r.height, right: r.right, opacity: getComputedStyle(el).opacity,
      reachable: el === top || el.contains(top) };
  })()`);

const mouse = (ctx, type, x, y, extra = {}) =>
  ctx.cdp.send("Input.dispatchMouseEvent", { type, x, y, ...extra });

async function press(ctx, selector, button = "left") {
  const spot = await spotOf(ctx, selector);
  if (!spot) return false;
  await mouse(ctx, "mouseMoved", spot.x, spot.y);
  await mouse(ctx, "mousePressed", spot.x, spot.y, { button, clickCount: 1 });
  await mouse(ctx, "mouseReleased", spot.x, spot.y, { button, clickCount: 1 });
  await ctx.sleep(250);
  return true;
}

const MAYA_CAMERA = [
  { action: "view-connection", value: true, UUID: "qa-maya", streamID: "qaMaya" },
  { action: "view-connection-info", UUID: "qa-maya", streamID: "qaMaya", value: { label: "Maya" } },
  { action: "new-video-track-added", UUID: "qa-maya", streamID: "qaMaya" },
];

/** `rest`: how visible the button is before you point at it. */
async function pictureChecks(ctx, picture, listed, rest) {
  const button = `${picture} .person-mute[aria-label$="Maya for me"]`;
  const checks = [assert(listed, "the fake member has a camera picture")];
  await mouse(ctx, "mouseMoved", 5, 5);
  await ctx.sleep(300);
  const before = await spotOf(ctx, button);
  checks.push(assert(before?.opacity === rest, `before you point, the button's opacity is ${rest}`, before));
  // The video in Stack is another page: the app only sees the mouse on the button.
  const target = await spotOf(ctx, rest === "0" ? picture : button);
  if (target) await mouse(ctx, "mouseMoved", target.x, target.y);
  await ctx.sleep(300);
  const shown = await spotOf(ctx, button);
  checks.push(assert(shown?.opacity === "1" && shown.reachable, "pointing shows a button you can click", shown));
  await press(ctx, button);
  checks.push(assert((await mutedBadge(ctx)) && /"muted":true/.test(await volumeOf(ctx)), "it mutes the member, and the list agrees"));
  await mouse(ctx, "mouseMoved", 5, 5);
  await ctx.sleep(300);
  const kept = await spotOf(ctx, button);
  checks.push(assert(kept?.opacity === "1", "the button stays visible while muted", kept));
  return { checks };
}

const muteButtonList = {
  id: "peer-mute-list-1440x900",
  title: "Mute button in the member list: hover, mute, unmute, own mic",
  async run(ctx) {
    await ctx.seed(seedState({ layout: "stack", lastChannel: "general" }), { width: 1440, height: 900 });
    const button = '.sidebar .member .person-mute[aria-label$="Maya for me"]';
    const listed = await fromStageUntil(ctx, MAYA_CAMERA.slice(0, 2), `Boolean(document.querySelector(${JSON.stringify(button)}))`);
    const checks = [assert(listed, "the fake member has a mute button")];
    await press(ctx, button);
    checks.push(assert((await mutedBadge(ctx)) && /"muted":true/.test(await volumeOf(ctx)), "one click mutes the member for me"));
    const fits = await ctx.evaluate(`(() => { const s = document.querySelector(".sidebar").getBoundingClientRect();
      return [...document.querySelectorAll(".sidebar .person-mute")].every((b) => b.getBoundingClientRect().right <= s.right); })()`);
    checks.push(assert(fits, "the buttons stay inside the sidebar"));
    await ctx.artifact("peer-mute-list");
    await press(ctx, button);
    checks.push(assert(!(await mutedBadge(ctx)), "a second click unmutes"));
    // A badge such as "reconnecting" makes a row wide; it may not push the list past the edge.
    const meters = JSON.parse(await ctx.evaluate(`JSON.stringify((() => {
      const rows = [...document.querySelectorAll(".sidebar .member")];
      const badge = document.createElement("span");
      badge.className = "member__agent member__agent--outdated";
      badge.textContent = "reconnecting";
      rows.find((r) => r.textContent.includes("Maya")).querySelector(".member__who").append(badge);
      const list = document.querySelector(".sidebar .member-list").getBoundingClientRect();
      const out = rows.flatMap((r) => [...r.querySelectorAll(".member__meter")]).map((m) => m.getBoundingClientRect().right - list.right);
      badge.remove();
      return out;
    })())`));
    checks.push(assert(meters.length > 1 && meters.every((past) => past <= 0), "every sound meter stays inside the list", meters));
    const own = await spotOf(ctx, '.sidebar .member--self .person-mute[aria-label="Unmute your mic"]');
    checks.push(assert(own?.reachable, "my own row starts with my mic muted", own));
    return { checks };
  },
};

const muteButtonStack = {
  id: "peer-mute-stack-1440x900",
  title: "Mute button on a Stack picture, with clicks beside it reaching the video",
  async run(ctx) {
    await ctx.seed(seedState({ layout: "stack", lastChannel: "general" }), { width: 1440, height: 900 });
    const listed = await fromStageUntil(ctx, MAYA_CAMERA, `Boolean(document.querySelector(".stage__stack-slot .person-mute"))`);
    const { checks } = await pictureChecks(ctx, ".stage__stack-slot", listed, "0.55");
    const through = await ctx.evaluate(`(() => {
      const slot = document.querySelector(".stage__stack-slot")?.getBoundingClientRect();
      return slot && document.elementFromPoint(slot.x + slot.width / 2, slot.y + slot.height / 2)?.className;
    })()`);
    checks.push(assert(through === "stage__frame", "the rest of the picture still belongs to the video", through));
    await ctx.artifact("peer-mute-stack");
    return { checks };
  },
};

const muteButtonTiles = {
  id: "peer-mute-tiles-1440x900",
  title: "Mute button and right-click menu on a Tiles picture",
  async run(ctx) {
    await ctx.seed(seedState({ layout: "tiles", lastChannel: "general" }), { width: 1440, height: 900 });
    // Tiles learns who has a camera from the presence page.
    const presence = { qaMaya: { label: "Maya", group: ["general"], videoVisible: true, videoMuted: false } };
    const listed = await fromStageUntil(
      ctx,
      [...MAYA_CAMERA, { cib: "crew-presence", ...presence }],
      `Boolean(document.querySelector(".stage__tile .person-mute"))`,
    );
    const { checks } = await pictureChecks(ctx, ".stage__tile", listed, "0");
    await ctx.artifact("peer-mute-tiles");
    await press(ctx, ".stage__tile", "right");
    checks.push(assert(await ctx.waitForSelector(MENU, 2000), "right-click on the picture opens the volume menu"));
    return { checks };
  },
};

const PROJECT = {
  repoUrl: "https://github.com/example/sample-app",
  buildCommand: "npm run build",
  verifyCommand: "npm test",
  updatedAt: 1760000000000,
};

const roomProject = async (ctx) => {
  const crews = await ctx.readStorage("crew.crews.v1");
  return crews?.[0]?.channels?.find((c) => c.id === "dev")?.project ?? {};
};

const rows = (ctx) =>
  ctx.evaluate(`[...document.querySelectorAll(".codepanel__suggestion-row code")].map((c) => c.textContent).join("|")`);

const suggestions = {
  id: "room-command-suggestions-1440x900",
  title: "A peer's build and verify commands wait for Accept; Dismiss stays dismissed",
  async run(ctx) {
    const channels = [
      { id: "general", name: "General", mode: "video" },
      { id: "dev", name: "Build Room", mode: "code", project: { ...PROJECT } },
    ];
    await ctx.seed(seedState({ channels, lastChannel: "dev" }), { width: 1440, height: 900 });
    await ctx.waitForSelector(".codepanel", 4000);
    await ctx.click('.codepanel__main-tab[data-tab="project"]');
    const catalog = {
      dataReceived: {
        crewRooms: {
          from: "Maya",
          ts: Date.now(),
          rooms: [
            {
              id: "dev",
              name: "Build Room",
              mode: "code",
              project: { ...PROJECT, buildCommand: "npm run peer-build", verifyCommand: "npm run peer-check", updatedAt: Date.now() },
            },
          ],
        },
      },
    };
    const shown = await fromStageUntil(ctx, [catalog], `document.querySelectorAll(".codepanel__suggestion-row").length === 2`);
    const before = await roomProject(ctx);
    const checks = [
      assert(shown, "both commands are offered", await rows(ctx)),
      assert(
        before.buildCommand === "npm run build" && before.verifyCommand === "npm test",
        "nothing is applied before Accept",
        before,
      ),
    ];
    await ctx.artifact("room-command-suggestions");

    await ctx.clickByText(".codepanel__suggestion-row button", "Accept", { exact: true });
    await ctx.sleep(300);
    const accepted = await roomProject(ctx);
    checks.push(
      assert(
        accepted.buildCommand === "npm run peer-build" && accepted.verifyCommand === "npm test",
        "Accept applies that one command",
        accepted,
      ),
      assert((await rows(ctx)) === "npm run peer-check", "the other suggestion stays", await rows(ctx)),
    );

    await ctx.clickByText(".codepanel__suggestion-row button", "Dismiss", { exact: true });
    await ctx.sleep(200);
    catalog.dataReceived.crewRooms.rooms[0].project.updatedAt = Date.now() + 1000;
    await fromStage(ctx, catalog);
    await ctx.sleep(400);
    const after = await roomProject(ctx);
    checks.push(
      assert((await rows(ctx)) === "" && after.verifyCommand === "npm test", "a dismissed command is not offered again", {
        rows: await rows(ctx),
        after,
      }),
    );
    return { checks };
  },
};

const NOTICE = ".codepanel__project-change";
const noticeText = (ctx) => ctx.evaluate(`document.querySelector("${NOTICE}")?.innerText ?? ""`);

const projectChange = {
  id: "project-change-1440x900",
  title: "A teammate's change to a room's project waits for the owner, who sees old and new",
  async run(ctx) {
    const channels = [
      { id: "general", name: "General", mode: "video" },
      { id: "dev", name: "Build Room", mode: "code", project: { ...PROJECT } },
    ];
    await ctx.seed(seedState({ channels, lastChannel: "dev" }), { width: 1440, height: 900 });
    await ctx.waitForSelector(".codepanel", 4000);
    const from = (repo, ahead = 0) => ({
      dataReceived: {
        crewRooms: {
          from: "Maya",
          ts: Date.now(),
          rooms: [
            {
              id: "dev",
              name: "Build Room",
              mode: "code",
              project: { ...PROJECT, repoUrl: `https://github.com/example/${repo}`, updatedAt: Date.now() + ahead },
            },
          ],
        },
      },
    });
    const open = `Boolean(document.querySelector("${NOTICE}"))`;
    const shown = await fromStageUntil(ctx, [from("moved")], open);
    const text = await noticeText(ctx);
    await ctx.artifact("project-change");
    const checks = [
      assert(
        shown && text.includes("Maya") && text.includes("example/sample-app") && text.includes("example/moved"),
        "the old and the new address are shown",
        text,
      ),
      assert((await roomProject(ctx)).repoUrl === PROJECT.repoUrl, "nothing is applied before the answer"),
    ];
    await fromStage(ctx, from("swapped", 500));
    await ctx.sleep(400);
    checks.push(assert((await noticeText(ctx)) === text, "an open question does not change under the button", await noticeText(ctx)));

    await ctx.clickByText(`${NOTICE} button`, "Keep mine", { exact: true });
    await ctx.sleep(200);
    await fromStage(ctx, from("moved", 1000));
    await ctx.sleep(400);
    checks.push(
      assert(!(await noticeText(ctx)) && (await roomProject(ctx)).repoUrl === PROJECT.repoUrl, "Keep mine holds when it is sent again"),
    );
    await ctx.reload();
    await ctx.waitForSelector(".codepanel", 4000);
    // The other change is offered, so the list did arrive; the refused one is not.
    const again = await fromStageUntil(ctx, [from("moved", 1500), from("other", 2000)], open);
    const next = await noticeText(ctx);
    checks.push(assert(again && next.includes("example/other"), "it also holds after a restart; another change is asked", next));

    await ctx.clickByText(`${NOTICE} button`, "Accept", { exact: true });
    await ctx.sleep(300);
    const accepted = await roomProject(ctx);
    checks.push(
      assert(
        accepted.repoUrl === "https://github.com/example/other" &&
          accepted.buildCommand === PROJECT.buildCommand &&
          !(await noticeText(ctx)),
        "Accept takes over the address and leaves the commands alone",
        accepted,
      ),
    );
    return { checks };
  },
};

export default [volumeMenu, muteButtonList, muteButtonStack, muteButtonTiles, suggestions, projectChange];

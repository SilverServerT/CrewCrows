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
  ctx.evaluate(`Boolean(document.querySelector('.sidebar .member [aria-label="Muted for you"]'))`);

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

export default [volumeMenu, suggestions];

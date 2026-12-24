/**
 * Picture links in chat: a card until the viewer clicks. The first load goes
 * through the real preload and main handler with an address main refuses (no
 * network); the rest use a stubbed loader, so nothing leaves this machine.
 */
import { assert, seedState } from "../lib.mjs";

const CHAT_KEY = "crew.chatHistory.v1";
const CHANNEL_KEY = "qa-crew:general";
const FIXED_TIME = Date.UTC(2026, 0, 15, 18, 30);

const CARD = ".chat__picture";

async function open(ctx, theme) {
  const seed = seedState({ layout: "stack", lastChannel: "general", themeMode: theme });
  seed[CHAT_KEY] = JSON.stringify({
    [CHANNEL_KEY]: [
      {
        id: 1,
        from: "Maya",
        text: "Here is your crow ![A crow on a fence](https://pictures.example.com/crow_(1).png)",
        self: false,
        time: FIXED_TIME,
      },
      {
        id: 2,
        from: "Ben",
        text: "![Not reachable](https://127.0.0.1/secret.png)",
        self: false,
        time: FIXED_TIME + 1,
      },
      {
        id: 3,
        from: "Ben",
        text: "![Old one](https://pictures.example.com/gone.png) and a plain link https://example.com/page",
        self: false,
        time: FIXED_TIME + 2,
      },
    ],
  });
  await ctx.seed(seed, { width: 1440, height: 900 });
  await ctx.waitFor(`document.querySelectorAll(${JSON.stringify(CARD)}).length === 3`, 4000);
}

/** A green square, made in the page, served as the stubbed loader's bytes. */
const installStub = (ctx) =>
  ctx.evaluate(`(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 180;
    const paint = canvas.getContext("2d");
    paint.fillStyle = "#3dba8c";
    paint.fillRect(0, 0, 320, 180);
    const blob = await new Promise((done) => canvas.toBlob(done, "image/png"));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    window.__qaPictureCalls = [];
    window.__crewTestPictureLoad = async (url) => {
      window.__qaPictureCalls.push(url);
      return url.endsWith("gone.png")
        ? { ok: false, error: "This picture doesn't exist (any more)." }
        : { ok: true, mime: "image/png", bytes };
    };
  })()`);

const click = (ctx, index) =>
  ctx.evaluate(
    `document.querySelectorAll(${JSON.stringify(CARD)})[${index}].querySelector("button").click()`,
  );
const cardText = (ctx, index) =>
  ctx.evaluate(`document.querySelectorAll(${JSON.stringify(CARD)})[${index}].textContent`);
const remoteImages = (ctx) =>
  ctx.evaluate(`[...document.images].filter((img) => img.src.includes("example.com")).length`);

export default ["dark", "light"].map((theme) => ({
  id: `picture-links-${theme}`,
  title: `picture-links: loads only on a click, shows the picture or why not (${theme})`,
  async run(ctx) {
    const requested = [];
    await ctx.cdp.send("Network.enable");
    ctx.cdp.on("Network.requestWillBeSent", (p) => requested.push(p.request.url));
    await open(ctx, theme);
    await installStub(ctx);
    await ctx.sleep(500);

    const checks = [];
    const before = await ctx.evaluate(`({
      calls: window.__qaPictureCalls.length,
      pictures: document.querySelectorAll(".chat__picture-img").length,
      raw: document.querySelector(".chat__messages").textContent.includes("!["),
      label: document.querySelector(".chat__picture button").getAttribute("aria-label"),
    })`);
    checks.push(
      assert(
        before.calls === 0 && before.pictures === 0 && (await remoteImages(ctx)) === 0,
        "nothing loads before the click",
        before,
      ),
      assert(!before.raw, "no raw picture markdown"),
      assert(before.label === "Show picture from pictures.example.com", "button is named", before.label),
    );
    await ctx.artifact(`picture-cards-${theme}`, ".chat");

    await click(ctx, 0);
    const shown = await ctx.waitFor(
      `(() => {
        const img = document.querySelector(".chat__picture-img");
        return Boolean(img) && img.complete && img.naturalWidth === 320 && img.src.startsWith("data:image/jpeg");
      })()`,
      4000,
    );
    checks.push(
      assert(shown, "the picture appears after the click as a local bitmap"),
      assert((await cardText(ctx, 0)).includes("From pictures.example.com"), "says where it is from"),
      assert(
        await ctx.evaluate(`!document.querySelector(".chat__picture").closest(".chat__msg").textContent.includes("AI image")`),
        "no AI image mark",
      ),
      assert((await ctx.evaluate(`window.__qaPictureCalls.length`)) === 1, "one click, one load"),
    );

    await click(ctx, 2);
    checks.push(
      assert(
        await ctx.waitFor(`document.body.textContent.includes("This picture doesn't exist (any more).")`, 2000),
        "a missing picture says so",
      ),
    );

    // Real loader in main for the refused address.
    await ctx.evaluate(`delete window.__crewTestPictureLoad`);
    await click(ctx, 1);
    checks.push(
      assert(
        await ctx.waitFor(`document.body.textContent.includes("This address isn't allowed.")`, 4000),
        "main refuses a loopback address",
        await cardText(ctx, 1),
      ),
    );
    await ctx.sleep(300);
    const pinned = await ctx.evaluate(`(() => {
      const list = document.querySelector(".chat__messages");
      return list.scrollHeight - list.scrollTop - list.clientHeight;
    })()`);
    checks.push(
      assert(pinned < 4, "chat stays at the bottom as cards grow", pinned),
      assert(
        !requested.some((url) => url.includes("pictures.example.com") || url.includes("127.0.0.1/secret")),
        "the page itself never asked for a linked address",
      ),
    );
    await ctx.artifact(`picture-shown-${theme}`, ".chat");
    return { checks };
  },
}));

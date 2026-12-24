/**
 * Small windows, AFK rooms and a guest page that fails to reload.
 * The guest is stubbed: its messages are handed to the app as if the stage
 * frame had sent them.
 */
import { assert, seedState } from "../lib.mjs";

const SMALL = { width: 1020, height: 520 };

const afk = {
  id: "stage-afk-no-sharing-1440x900",
  title: "AFK: share buttons disabled, no media limit warning, devices off",
  async run(ctx) {
    await ctx.seed(seedState({ layout: "stack", lastChannel: "afk" }), { width: 1440, height: 900 });
    await ctx.waitForSelector(".stage__frame", 4000);
    await ctx.sleep(600);
    const state = await ctx.evaluate(`(() => {
      const find = (name) => [...document.querySelectorAll(".controls button")].find((b) => b.textContent.trim() === name);
      const url = new URL(document.querySelector(".stage__frame").src);
      return {
        buttons: ["Share window", "Share via OBS"].map((n) => ({ n, disabled: find(n)?.disabled, title: find(n)?.title })),
        notice: document.querySelector(".media-notice")?.textContent ?? null,
        video: url.searchParams.get("videodevice"),
        audio: url.searchParams.get("audiodevice"),
      };
    })()`);
    return {
      checks: [
        assert(state.buttons.every((b) => b.disabled === true), "both share buttons are disabled", state.buttons),
        assert(state.buttons.every((b) => /AFK|[Ii]dle/.test(b.title ?? "")), "tooltips say why", state.buttons),
        assert(state.notice === null, "no media warning", state.notice),
        assert(state.video === "0" && state.audio === "0", "guest URL has both devices off", state),
      ],
    };
  },
};

const sayJoined = (ctx) =>
  ctx.evaluate(`(() => {
    const frame = document.querySelector(".stage__frame");
    window.dispatchEvent(new MessageEvent("message", {
      data: { action: "joined-room-complete" },
      origin: "https://vdo.ninja",
      source: frame.contentWindow,
    }));
  })()`);

const footer = `document.querySelector(".controls__meta")?.textContent ?? ""`;
const isConnected = `(${footer}).startsWith("Connected")`;

async function joinUntilConnected(ctx) {
  for (let i = 0; i < 20; i++) {
    await sayJoined(ctx);
    if (await ctx.waitFor(isConnected, 400)) return true;
  }
  return false;
}

const failedReload = {
  id: "stage-failed-reload-1440x900",
  title: "A reload that fails shows Retry, and Retry restores Connected",
  async run(ctx) {
    await ctx.seed(seedState({ layout: "stack", lastChannel: "general" }), { width: 1440, height: 900 });
    await ctx.waitForSelector(".stage__frame", 4000);
    const first = await joinUntilConnected(ctx);
    // From here every new guest address fails to load.
    await ctx.evaluate(`(() => {
      const native = Element.prototype.setAttribute;
      window.__qaRestore = () => { Element.prototype.setAttribute = native; };
      Element.prototype.setAttribute = function (name, value) {
        const fail = this.tagName === "IFRAME" && name === "src" && String(value).startsWith("https://vdo.ninja");
        return native.call(this, name, fail ? "data:text/html,failed" : value);
      };
    })()`);
    await ctx.click('[aria-label="Turn microphone on"]');
    const dropped = await ctx.waitFor(`!(${isConnected})`, 2000);
    const retry = await ctx.waitForSelector(".ctrl--retry", 11000);
    await ctx.evaluate(`window.__qaRestore()`);
    if (retry) await ctx.click(".ctrl--retry");
    await ctx.sleep(1500);
    const restored = retry ? await joinUntilConnected(ctx) : false;
    return {
      checks: [
        assert(first, "connected at first", first),
        assert(dropped, "the reload drops Connected", await ctx.evaluate(footer)),
        assert(retry, "Retry appears", await ctx.evaluate(footer)),
        assert(restored, "Retry restores Connected", await ctx.evaluate(footer)),
      ],
    };
  },
};

export default [afk, failedReload];

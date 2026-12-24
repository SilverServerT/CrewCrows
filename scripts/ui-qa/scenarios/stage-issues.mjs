/**
 * Small windows, AFK rooms and a guest page that fails to reload.
 * The guest is stubbed: its messages are handed to the app as if the stage
 * frame had sent them.
 */
import { assert, seedState } from "../lib.mjs";

const SMALL = { width: 1020, height: 520 };

/** Frame against footer, and whether clicks on the two buttons reach them. */
const fit = (ctx) =>
  ctx.evaluate(`(() => {
    const rect = (s) => document.querySelector(s)?.getBoundingClientRect();
    const frame = rect(".stage .stage__frame:not(.stage__frame--transport)") ?? rect(".stage__tiles");
    const overlay = rect(".stage__slots-bg") ?? rect(".stage__row-backdrop") ?? rect(".stage__tiles");
    const buttons = ["Share via OBS", "Pin"].map((name) => {
      const el = [...document.querySelectorAll(".controls button")].find((b) => b.textContent.trim() === name);
      if (!el) return { name, found: false };
      const r = el.getBoundingClientRect();
      const points = [[0.5, 0.5], [0.5, 0.12], [0.5, 0.88], [0.15, 0.5], [0.85, 0.5]];
      const covered = points.filter(([x, y]) => {
        const hit = document.elementFromPoint(r.left + r.width * x, r.top + r.height * y);
        return !(hit && el.contains(hit));
      }).length;
      return { name, found: true, covered };
    });
    return {
      frame: frame && { top: frame.top, bottom: frame.bottom, left: frame.left, right: frame.right },
      overlay: overlay && { top: overlay.top, bottom: overlay.bottom, left: overlay.left, right: overlay.right },
      controlsTop: rect(".controls")?.top,
      buttons,
    };
  })()`);

const smallWindow = (layout) => ({
  id: `stage-small-window-${layout}-1020x520`,
  title: `Small window (${layout}): the stage ends above the controls`,
  async run(ctx) {
    await ctx.seed(seedState({ layout, lastChannel: "general" }), SMALL);
    await ctx.waitForSelector(".stage__frame", 4000);
    await ctx.sleep(600);
    const m = await fit(ctx);
    const aligned =
      m.overlay &&
      m.frame &&
      ["top", "bottom", "left", "right"].every((k) => Math.abs(m.overlay[k] - m.frame[k]) <= 1.5);
    return {
      checks: [
        assert(m.frame && m.frame.bottom <= m.controlsTop + 0.5, "stage ends above the controls", m),
        assert(m.buttons.every((b) => b.found && b.covered === 0), "Share via OBS and Pin are fully clickable", m.buttons),
        assert(!m.overlay || aligned, "backdrop or tiles line up with the frame", m),
      ],
    };
  },
});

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

export default [...["stack", "grid", "tiles"].map(smallWindow), afk, failedReload];

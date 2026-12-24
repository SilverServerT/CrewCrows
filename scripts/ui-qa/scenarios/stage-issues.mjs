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

export default [afk];

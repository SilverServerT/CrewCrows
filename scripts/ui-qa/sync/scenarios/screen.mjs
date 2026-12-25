import {
  assert,
  sleep,
} from "../../lib.mjs";
import { pairFresh } from "../pairing.mjs";

export default [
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
];

import {
  assert,
  clickByText,
  sleep,
  waitFor,
} from "../../lib.mjs";
import { signalApp, CROW, BELLA_ROWS, BELLA_RECONNECTING, healthyCamera, dropBella } from "../lost-connection.mjs";

export default [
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
      // VDO itself needs over half a minute; Crew asks again as soon as she is back.
      const woke = Date.now();
      const back = await waitFor(ctx.cdpA, pictureBack, 60000);
      ctx.check(assert(back, "after a long drop her picture replaces the crow", { afterMs: Date.now() - woke }));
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
];

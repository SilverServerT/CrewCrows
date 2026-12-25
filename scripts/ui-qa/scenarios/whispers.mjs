/**
 * A picture sent by an outside agent lands in the room it was meant for, and
 * nowhere when this crew has no such room. Uses the real intake on a free port.
 */
import { assert, freePort, seedState, sleep } from "../lib.mjs";

const PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const setIntake = (ctx, enabled, port) =>
  ctx.evaluate(`window.crewDesktop.setWhisperIntake(${JSON.stringify({ enabled, port })})`);

/** Captions of the pictures kept on this device, with the place they are in. */
const kept = async (ctx) =>
  JSON.parse(
    await ctx.evaluate(`JSON.stringify(Object.entries(localStorage)
      .filter(([, value]) => value.includes("qa picture"))
      .map(([key, value]) => key + " " + value))`),
  ).join("\n");

export default [
  {
    id: "whispers-only-real-rooms",
    title: "A picture for a room this crew doesn't have is not kept or shown",
    async run(ctx) {
      const checks = [];
      await ctx.seed(seedState({ layout: "stack", lastChannel: "general" }));
      const port = await freePort();
      const intake = await setIntake(ctx, true, port);
      const send = (body) =>
        fetch(`http://127.0.0.1:${port}/whisper`, {
          method: "POST",
          headers: { "x-whisper-token": intake.token },
          body: JSON.stringify({ image: PIXEL, sender: "QA agent", ...body }),
        }).then((res) => res.status);
      try {
        checks.push(assert((await send({ text: "qa picture lost", channelId: "no-such-room" })) === 200, "The intake takes the picture"));
        checks.push(assert(await ctx.waitFor(`document.body.innerText.includes("room this crew doesn't have")`, 4000), "Crew says the room does not exist"));
        await send({ text: "qa picture found", channelId: "general" });
        for (let i = 0; i < 20 && !(await kept(ctx)).includes("qa picture found"); i += 1) await sleep(200);
        const stored = await kept(ctx);
        checks.push(assert(stored.includes("qa picture found"), "A picture for a real room is kept"));
        checks.push(assert(!stored.includes("qa picture lost"), "The other one is not"));
      } finally {
        await setIntake(ctx, false, port);
      }
      return { checks };
    },
  },
];

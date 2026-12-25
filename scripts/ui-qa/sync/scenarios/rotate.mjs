import {
  assert,
  clickByText,
  clickElement,
  fillInput,
  sleep,
  waitFor,
  waitForSelector,
} from "../../lib.mjs";
import {
  encodeInviteFromCrew,
  joinChannelByName,
  pairFresh,
  randomSuffix,
  readActiveCrewInfo,
  waitConnectedPair,
  waitConnectedPeer,
} from "../pairing.mjs";

const rosterHas = (name) =>
  `[...document.querySelectorAll(".sidebar .member .member__name")].some((el) => el.textContent.trim() === ${JSON.stringify(name)})`;
const chatHas = (text) =>
  `[...document.querySelectorAll(".chat__msg")].some((el) => el.textContent.includes(${JSON.stringify(text)}))`;

async function say(cdp, text) {
  await fillInput(cdp, '.chat__form textarea[aria-label="Chat message"]', text);
  await waitFor(cdp, `document.querySelector(".chat__send")?.disabled === false`, 3000);
  await clickElement(cdp, ".chat__send");
  return waitFor(cdp, chatHas(text), 5000);
}

/** Frames that still carry the given room or password. Counts only, no values. */
const framesWith = (crew) => `[...document.querySelectorAll("iframe")].filter((f) => {
  const src = decodeURIComponent(f.src);
  return src.includes(${JSON.stringify(crew.room)}) || src.includes(${JSON.stringify(crew.password)});
}).length`;

export default [
  {
    id: "sync-rotate-room",
    title: "After Rotate now the old invite reaches nobody; a new invite brings the crew back together",
    async run(ctx) {
      const { aCrew: old } = await pairFresh(ctx, { layoutA: "stack" });
      const check = (ok, name, detail) => ctx.check(assert(ok, name, detail));
      const tag = randomSuffix();

      check(
        (await waitFor(ctx.cdpA, rosterHas("Bella"), 25000)) &&
          (await waitFor(ctx.cdpB, rosterHas("Alex"), 25000)),
        "Before: both see each other",
      );
      const before = `before ${tag}`;
      await say(ctx.cdpA, before);
      check(await waitFor(ctx.cdpB, chatHas(before), 20000), "Before: chat arrives");

      await clickByText(ctx.cdpA, ".sidebar button", "Server settings", { exact: true });
      await waitForSelector(ctx.cdpA, ".server-settings-popup", 3000);
      await clickByText(ctx.cdpA, ".server-settings-popup button", "Rotate");
      await waitForSelector(ctx.cdpA, '.server-settings-popup input[type="checkbox"]', 3000);
      await clickElement(ctx.cdpA, '.server-settings-popup input[type="checkbox"]');
      await clickByText(ctx.cdpA, ".server-settings-popup button", "Rotate now", { exact: true });
      const changed = await waitFor(
        ctx.cdpA,
        `!localStorage.getItem("crew.crews.v1").includes(${JSON.stringify(old.password)})`,
        4000,
      );
      const { crew: fresh } = await readActiveCrewInfo(ctx.cdpA);
      check(
        changed && fresh.id === old.id && fresh.room !== old.room && fresh.password !== old.password,
        "Peer A keeps the crew, with a new room and password",
      );
      check((await ctx.cdpA.eval(framesWith(old))) === 0, "No frame of Peer A still uses the old room");
      check(await waitFor(ctx.cdpB, `!${rosterHas("Alex")}`, 25000), "Peer B sees Peer A leave the old room");

      await ctx.cdpA.eval(`document.querySelector('[aria-label="Close server settings"]')?.click()`);
      await joinChannelByName(ctx.cdpA, "General");
      await waitConnectedPeer(ctx, ctx.cdpA, ctx.appA, "A", "General");
      // Peer B still sits in the old room with the old invite, like someone who saw the leak.
      const secret = `secret ${tag}`;
      const outside = `outside ${tag}`;
      check(await say(ctx.cdpA, secret), "Peer A writes in the new room");
      check(await say(ctx.cdpB, outside), "Peer B writes in the old room");
      let mixed = null;
      for (let i = 0; i < 40 && !mixed; i += 1) {
        const [aSees, aReads, bSees, bReads] = await Promise.all([
          ctx.cdpA.eval(rosterHas("Bella")),
          ctx.cdpA.eval(chatHas(outside)),
          ctx.cdpB.eval(rosterHas("Alex")),
          ctx.cdpB.eval(chatHas(secret)),
        ]);
        if (aSees || aReads || bSees || bReads) mixed = { aSees, aReads, bSees, bReads };
        await sleep(500);
      }
      check(!mixed, "For 20 seconds the old invite sees, reads and reaches nobody", mixed);

      await clickByText(ctx.cdpB, ".sidebar button", "Server settings", { exact: true });
      await fillInput(
        ctx.cdpB,
        'textarea[aria-label="Server invite code or link"]',
        encodeInviteFromCrew(fresh),
      );
      await clickByText(ctx.cdpB, ".server-settings-popup button", "Join server", { exact: true });
      const joined = await waitFor(
        ctx.cdpB,
        `localStorage.getItem("crew.crews.v1").includes(${JSON.stringify(fresh.password)})`,
        5000,
      );
      check(joined, "Peer B takes the new invite");
      if (await waitForSelector(ctx.cdpB, ".wizard__skip", 1500)) {
        await clickElement(ctx.cdpB, ".wizard__skip");
      }
      await joinChannelByName(ctx.cdpB, "General");
      await waitConnectedPair(ctx);
      check(
        (await waitFor(ctx.cdpA, rosterHas("Bella"), 25000)) &&
          (await waitFor(ctx.cdpB, rosterHas("Alex"), 25000)),
        "After: both see each other again",
      );
      const after = `after ${tag}`;
      await say(ctx.cdpA, after);
      check(await waitFor(ctx.cdpB, chatHas(after), 20000), "After: chat arrives");
      check((await ctx.cdpB.eval(framesWith(old))) === 0, "No frame of Peer B still uses the old room");
      const list = (await readActiveCrewInfo(ctx.cdpB)).crews;
      ctx.log?.(`Peer B now lists ${list.length} crews`);
    },
  },
];

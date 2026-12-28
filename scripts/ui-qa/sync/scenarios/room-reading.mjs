/** PixelCrow reads along: off by default, told to friends, saved for reading. */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  ROOT,
  assert,
  clickByText,
  clickElement,
  fillInput,
  sleep,
  waitFor,
} from "../../lib.mjs";
import { pairFresh, randomSuffix } from "../pairing.mjs";

const SWITCH = ".room-reading";
const isOn = `document.querySelector("${SWITCH}")?.getAttribute("aria-pressed") === "true"`;

const readingFolder = (home) =>
  fs.readdirSync(path.join(home, ".config")).find((name) => name.endsWith("-reading"));

/** Every saved line under this app's own config folder. */
function savedLines(home) {
  const config = path.join(home, ".config");
  const file = fs
    .readdirSync(config, { recursive: true })
    .find((name) => /-reading[\\/][^\\/]+\.general\.jsonl$/.test(name));
  if (!file) return [];
  const text = fs.readFileSync(path.join(config, file), "utf8");
  return text.trim().split("\n").map((line) => JSON.parse(line));
}

export default [
  {
    id: "sync-room-reading",
    title:
      "Peer A lets PixelCrow read General: B sees the notice, and only messages sent while it is on are saved",
    async run(ctx) {
      const suffix = randomSuffix();
      await pairFresh(ctx, { layoutA: "stack" });
      const sees = (cdp, text, ms = 15000) =>
        waitFor(cdp, `document.querySelector(".chat")?.innerText.includes(${JSON.stringify(text)})`, ms);
      const say = async (from, to, text) => {
        await fillInput(from, '.chat__form textarea[aria-label="Chat message"]', text);
        await waitFor(from, `document.querySelector(".chat__send")?.disabled === false`, 3000);
        await clickElement(from, ".chat__send");
        return sees(to, text);
      };
      const { cdpA, cdpB } = ctx;

      const before = await say(cdpB, cdpA, `before ${suffix}`);
      await sleep(3000);
      ctx.check(
        assert(
          before && !(await cdpA.eval(isOn)) && savedLines(ctx.homeA).length === 0,
          "Off by default: nothing is saved",
        ),
      );

      await clickElement(cdpA, SWITCH);
      const asked = await waitFor(cdpA, `Boolean(document.querySelector(".confirm-popup"))`, 3000);
      const onlyAsked = !(await cdpA.eval(isOn));
      await clickByText(cdpA, ".confirm-popup button", "Turn on", { exact: true });
      const on = await waitFor(cdpA, isOn, 3000);
      ctx.check(assert(asked && onlyAsked && on, "Turning on asks first"));
      ctx.check(assert(await sees(cdpB, "I read along in this room"), "The friend sees the notice"));

      const heard = [
        await say(cdpB, cdpA, `friend ${suffix}`),
        await say(cdpA, cdpB, `mine ${suffix}`),
      ];
      await sleep(5000);
      const saved = savedLines(ctx.homeA);
      ctx.check(
        assert(
          heard.every(Boolean) &&
            saved.length === 2 &&
            saved[0].from === "Bella" &&
            saved[0].text === `friend ${suffix}` &&
            saved[0].here === undefined &&
            saved[1].from === "Alex" &&
            saved[1].here === true,
          "Both messages are saved once, with who said them",
          { heard, saved },
        ),
      );
      ctx.check(
        assert(savedLines(ctx.homeB).length === 0, "Nothing is saved at the friend's"),
      );

      const said = spawnSync(process.execPath, [
        path.join(ROOT, "scripts", "say-room.mjs"), "general", `from the crow ${suffix}`,
        "--dir", path.join(ctx.homeA, ".config", readingFolder(ctx.homeA)),
      ], { encoding: "utf8" });
      const row = `[...document.querySelectorAll(".chat__msg")].filter((el) => el.innerText.includes("from the crow ${suffix}"))`;
      const heardCrow = await sees(cdpB, `from the crow ${suffix}`);
      const rows = [];
      for (const cdp of [cdpA, cdpB]) {
        rows.push(JSON.parse(await cdp.eval(`JSON.stringify(${row}.map((el) => ({
          from: el.querySelector(".chat__from")?.textContent.trim(),
          ai: Boolean(el.querySelector(".chat__ai-badge")),
          owner: el.querySelector(".chat__agent-meta")?.textContent.trim(),
        })))`)));
      }
      await sleep(3000);
      const crow = [{ from: "PixelCrow:", ai: true, owner: "Alex's AI · Claude" }];
      ctx.check(
        assert(
          said.status === 0 && heardCrow && rows.every((r) => JSON.stringify(r) === JSON.stringify(crow)),
          "PixelCrow answers once under its own name, marked as Alex's AI, for both",
          { said: said.stderr, rows },
        ),
      );
      ctx.check(assert(savedLines(ctx.homeA).length === 2, "Its own words are not saved for it"));

      await clickElement(cdpA, SWITCH);
      const told = await sees(cdpB, "I no longer read along");
      await say(cdpB, cdpA, `after ${suffix}`);
      await sleep(4000);
      ctx.check(
        assert(
          told && !(await cdpA.eval(isOn)) && savedLines(ctx.homeA).length === 2,
          "Turning off tells the friend and stops the saving",
        ),
      );
    },
  },
];

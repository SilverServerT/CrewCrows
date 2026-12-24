/**
 * The owner's line for running agent work: End now, End after queue and Open
 * again, against a local model server that holds its answers.
 */
import http from "node:http";
import { assert, seedState } from "../lib.mjs";

/** Holds every answer until `release`; counts requests the app dropped. */
async function heldModel() {
  const stats = { requests: 0, dropped: 0 };
  let waiting = [];
  const server = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      stats.requests += 1;
      res.on("close", () => {
        if (!res.writableEnded) stats.dropped += 1;
      });
      waiting.push(res);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    stats,
    url: `http://127.0.0.1:${server.address().port}/`,
    release: () => {
      for (const res of waiting) {
        if (res.destroyed) continue;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ message: { content: "QA held answer" }, done: true }));
      }
      waiting = [];
    },
    close: () => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

/** The line as the user sees it, and whether it is clear of chat and controls. */
const LINE = `JSON.stringify((() => {
  const line = document.querySelector(".agent-work");
  if (!line) return { open: false, text: "", buttons: [] };
  const box = line.getBoundingClientRect();
  const clear = (selector) => {
    const other = document.querySelector(selector)?.getBoundingClientRect();
    return !other || other.bottom <= box.top + 0.5 || other.top >= box.bottom - 0.5 ||
      other.right <= box.left + 0.5 || other.left >= box.right - 0.5;
  };
  const buttons = [...line.querySelectorAll("button")];
  const text = line.querySelector(".agent-work__text");
  return {
    open: true,
    text: text.textContent.trim(),
    buttons: buttons.map((b) => b.textContent.trim()),
    fits: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
    clear: [".chat", ".chat__form", ".controls", ".stage-row", ".stage-wrap", ".stage"].every(clear),
    whole: text.scrollWidth <= text.clientWidth,
    reachable: buttons.every((b) => {
      const r = b.getBoundingClientRect();
      return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    }),
    height: Math.round(box.height),
  };
})())`;

function lineScenario(width, height) {
  return {
    id: `agent-work-${width}x${height}`,
    title: `Running agent work can be ended from every room at ${width}x${height}`,
    async run(ctx) {
      const model = await heldModel();
      const checks = [];
      const line = async () => JSON.parse(await ctx.evaluate(LINE));
      const until = async (ok, timeoutMs = 6000) => {
        const started = Date.now();
        let value = await line();
        while (!ok(value) && Date.now() - started < timeoutMs) {
          await ctx.sleep(150);
          value = await line();
        }
        return value;
      };
      const laidOut = (v) => v.fits && v.clear && v.whole && v.reachable && v.height <= 48;
      const press = (label) => ctx.clickByText(".agent-work button", label, { exact: true });
      const ask = async (text) => {
        await ctx.fill('.chat__form textarea[aria-label="Chat message"]', `@sharedbot ${text}`);
        await ctx.waitFor(`document.querySelector(".chat__send")?.disabled === false`, 2000);
        await ctx.click(".chat__send");
      };
      const requests = async (n) => {
        for (let i = 0; i < 40 && model.stats.requests < n; i++) await ctx.sleep(150);
        return model.stats.requests;
      };
      try {
        await ctx.seed(
          {
            ...seedState({ layout: "stack", lastChannel: "general" }),
            "crew.connections.v1": JSON.stringify([
              {
                id: "conn-qa-held",
                name: "Sharedbot",
                agentName: "Sharedbot",
                kind: "llm",
                url: model.url,
                templateId: "ollama",
                model: "qa",
                enabled: true,
              },
            ]),
          },
          { width, height },
        );
        await ctx.waitForSelector('.chat__form textarea[aria-label="Chat message"]', 5000);
        checks.push(assert(!(await line()).open, "no line while nothing runs"));

        await ask("first");
        await requests(1);

        await ask("second");
        const running = await until((v) => v.text.includes("1 waiting"));
        checks.push(
          assert(
            running.text === "Sharedbot is answering you · 1 waiting" &&
              running.buttons.join() === "End now,End after queue",
            "the line names the agent, who asked and how many wait, with both buttons",
            running,
          ),
          assert(laidOut(running), "it covers neither chat nor controls", running),
        );
        await ctx.artifact(`agent-work-running-${width}x${height}`);

        await ctx.clickByText(".sidebar .channel", "Hangout");
        await ctx.sleep(500);
        const elsewhere = await line();
        await ctx.clickByText(".ctrl", "Leave channel");
        await ctx.sleep(500);
        const nowhere = await line();
        checks.push(
          assert(
            elsewhere.text === running.text && nowhere.text === running.text && laidOut(nowhere),
            "it stays in another room and in no room",
            { elsewhere, nowhere },
          ),
        );
        await ctx.clickByText(".sidebar .channel", "General");
        await ctx.waitForSelector('.chat__form textarea[aria-label="Chat message"]', 5000);

        await press("End after queue");
        const finishing = await until((v) => v.buttons.includes("Open again"));
        checks.push(
          assert(
            finishing.text === "Sharedbot is answering you · 1 waitingClosed to others" &&
              finishing.buttons.join() === "End now,Open again" &&
              laidOut(finishing),
            "End after queue keeps the jobs and says the agents are closed",
            finishing,
          ),
        );

        await press("End now");
        const ended = await until((v) => !v.buttons.includes("End now"));
        for (let i = 0; i < 20 && model.stats.dropped < 1; i++) await ctx.sleep(100);
        model.release();
        await ctx.sleep(1500);
        const answers = await ctx.evaluate(
          `[...document.querySelectorAll(".chat__msg")].filter((el) => el.textContent.includes("QA held answer")).length`,
        );
        checks.push(
          assert(
            ended.text === "Your agents are closed to others." &&
              ended.buttons.join() === "Open again" &&
              laidOut(ended),
            "End now leaves the closed line with Open again",
            ended,
          ),
          assert(
            model.stats.requests === 1 && model.stats.dropped === 1 && answers === 0,
            "the model request is cancelled, the waiting one never runs and no answer shows",
            { ...model.stats, answers },
          ),
        );
        await ctx.artifact(`agent-work-closed-${width}x${height}`);

        await ask("while closed");
        const own = await until((v) => v.buttons.includes("End now"));
        await requests(2);
        model.release();
        const answered = await ctx.waitFor(
          `[...document.querySelectorAll(".chat__msg")].some((el) => el.textContent.includes("QA held answer"))`,
          6000,
        );
        checks.push(
          assert(
            own.text === "Sharedbot is answering youClosed to others" && answered,
            "the owner's own question still runs while closed",
            { own, answered },
          ),
        );

        await press("Open again");
        const reopened = await until((v) => !v.open);
        checks.push(assert(!reopened.open, "Open again removes the line", reopened));
      } finally {
        await model.close();
      }
      return { checks };
    },
  };
}

export default [lineScenario(1440, 900), lineScenario(900, 600)];

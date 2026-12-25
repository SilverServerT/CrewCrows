/**
 * Pages inside a frame (a live preview, a teammate's build) stay where they
 * belong and open your browser only after a click. Real frames, fake browser.
 */
import http from "node:http";
import { assert, openedLinks, seedState, sleep } from "../lib.mjs";

const BUILD = `/hot/${"0a".repeat(16)}/`;
const DEV_SANDBOX = "allow-scripts allow-forms allow-popups";

function pages(origin) {
  return {
    "/opens": `<script>window.open("https://example.com/by-itself")</script>`,
    "/link": `<a style="position:fixed;inset:0" target="_blank" href="https://example.com/clicked">x</a>
      <script>addEventListener("click", () => setTimeout(() => window.open("https://example.com/second"), 300))</script>`,
    "/moves": `<script>location.href = "/moved"</script>`,
    [BUILD]: `<script>location.href = "${BUILD}level2"</script>`,
    [`${BUILD}level2`]: `<script>location.href = "${origin}/elsewhere"</script>`,
  };
}

async function startServer() {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push(req.url);
    // The other host name makes it another address on the same server.
    const other = `http://localhost:${server.address().port}`;
    res.setHeader("content-type", "text/html");
    res.end(pages(other)[req.url] ?? "page");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    seen,
    origin: `http://127.0.0.1:${server.address().port}`,
    stop: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

const show = (ctx, src, sandbox) =>
  ctx.evaluate(`(() => {
    document.querySelector("#qa-frame")?.remove();
    const f = document.createElement("iframe");
    f.id = "qa-frame";
    f.style.cssText = "position:fixed;inset:0 auto auto 0;width:400px;height:300px;z-index:99999;background:#fff";
    f.setAttribute("sandbox", ${JSON.stringify(sandbox)});
    f.src = ${JSON.stringify(src)};
    document.body.append(f);
  })()`);

export default [
  {
    id: "frames-stay-put",
    title: "A page in a frame can't open the browser by itself or turn into another site",
    async run(ctx) {
      await ctx.seed(seedState({ layout: "stack" }));
      const checks = [];
      const web = await startServer();
      const opened = () => openedLinks(ctx.home).filter((url) => url.startsWith("https://example.com/"));
      try {
        // A click of the scenario before this one still counts for 2 seconds.
        await sleep(2500);
        await show(ctx, `${web.origin}/opens`, DEV_SANDBOX);
        await sleep(1000);
        checks.push(assert(web.seen.includes("/opens") && opened().length === 0, "Without a click nothing opens in the browser", opened()));

        await show(ctx, `${web.origin}/link`, DEV_SANDBOX);
        await sleep(800);
        for (const type of ["mousePressed", "mouseReleased"]) {
          await ctx.cdp.send("Input.dispatchMouseEvent", { type, x: 200, y: 150, button: "left", clickCount: 1 });
        }
        await sleep(1500);
        checks.push(assert(opened().join() === "https://example.com/clicked", "One click opens one link", opened()));

        await show(ctx, `${web.origin}/moves`, DEV_SANDBOX);
        await sleep(800);
        checks.push(assert(web.seen.includes("/moved"), "A preview may move on by itself", web.seen));

        await show(ctx, `${web.origin}${BUILD}`, "allow-scripts");
        await sleep(1200);
        checks.push(assert(web.seen.includes(`${BUILD}level2`), "A build may open its own pages", web.seen));
        checks.push(assert(!web.seen.includes("/elsewhere"), "A build can't go to another address", web.seen));

        await show(ctx, `${web.origin}/last`, "allow-scripts");
        await sleep(800);
        checks.push(assert(web.seen.includes("/last"), "Crew itself may still change the frame", web.seen));
      } finally {
        web.stop();
        await ctx.evaluate(`document.querySelector("#qa-frame")?.remove()`);
      }
      return { checks };
    },
  },
];

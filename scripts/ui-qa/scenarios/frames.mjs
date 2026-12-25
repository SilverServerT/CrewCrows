/**
 * A page inside a frame opens your browser only after a click. Real frames,
 * fake browser.
 */
import http from "node:http";
import { assert, openedLinks, seedState, sleep } from "../lib.mjs";

const SANDBOX = "allow-scripts allow-forms allow-popups";

const PAGES = {
  "/opens": `<script>window.open("https://example.com/by-itself")</script>`,
  "/link": `<a style="position:fixed;inset:0" target="_blank" href="https://example.com/clicked">x</a>
    <script>addEventListener("click", () => setTimeout(() => window.open("https://example.com/second"), 300))</script>`,
  "/moves": `<script>location.href = "/moved"</script>`,
};

async function startServer() {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push(req.url);
    res.setHeader("content-type", "text/html");
    res.end(PAGES[req.url] ?? "page");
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
    title: "A page in a frame can't open the browser by itself",
    async run(ctx) {
      await ctx.seed(seedState({ layout: "stack" }));
      const checks = [];
      const web = await startServer();
      const opened = () => openedLinks(ctx.home).filter((url) => url.startsWith("https://example.com/"));
      try {
        await show(ctx, `${web.origin}/other-site`, SANDBOX);
        // A click of the scenario before this one still counts for 2 seconds.
        await sleep(2500);
        checks.push(assert(!web.seen.includes("/other-site"), "Crew shows only the call service in a frame", web.seen));

        // The rules below come on top of that one, so they are tried without it.
        await ctx.cdp.send("Page.setBypassCSP", { enabled: true });
        await ctx.reload();
        await show(ctx, `${web.origin}/opens`, SANDBOX);
        await sleep(1000);
        checks.push(assert(web.seen.includes("/opens") && opened().length === 0, "Without a click nothing opens in the browser", opened()));

        await show(ctx, `${web.origin}/link`, SANDBOX);
        await sleep(800);
        for (const type of ["mousePressed", "mouseReleased"]) {
          await ctx.cdp.send("Input.dispatchMouseEvent", { type, x: 200, y: 150, button: "left", clickCount: 1 });
        }
        await sleep(1500);
        checks.push(assert(opened().join() === "https://example.com/clicked", "One click opens one link", opened()));

        await show(ctx, `${web.origin}/moves`, SANDBOX);
        await sleep(800);
        checks.push(assert(web.seen.includes("/moved"), "A page in a frame may move on by itself", web.seen));

        await show(ctx, `${web.origin}/last`, "allow-scripts");
        await sleep(800);
        checks.push(assert(web.seen.includes("/last"), "Crew itself may still change the frame", web.seen));
      } finally {
        web.stop();
        await ctx.cdp.send("Page.setBypassCSP", { enabled: false });
        await ctx.evaluate(`document.querySelector("#qa-frame")?.remove()`);
      }
      return { checks };
    },
  },
];

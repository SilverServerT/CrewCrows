import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import {
  ROOT,
  assert,
  captureFull,
  clickElement,
  fillInput,
  sleep,
  waitFor,
} from "../../lib.mjs";
import { peerState, pairFresh } from "../pairing.mjs";

export default [
  {
    id: "sync-peer-versions",
    title:
      "Both apps learn each other's version; an older one is marked and its agent request refused",
    async run(ctx) {
      // Record what arrives over the real data channel, from page load on.
      const recorder = `window.__qaVersions = [];
        window.addEventListener("message", (e) => {
          const v = e.data?.dataReceived?.crewVersion;
          if (v) window.__qaVersions.push({ uuid: e.data.UUID, ...v });
        });`;
      const scripts = [];
      for (const cdp of [ctx.cdpA, ctx.cdpB]) {
        const added = await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
          source: recorder,
        });
        scripts.push([cdp, added.identifier]);
      }
      const requests = [];
      const model = http.createServer((req, res) => {
        requests.push(req.url);
        req.resume();
        res.setHeader("content-type", "application/json");
        res.end(
          JSON.stringify({
            message: { role: "assistant", content: "QA model answer" },
            done: true,
          }),
        );
      });
      await new Promise((resolve) => model.listen(0, "127.0.0.1", resolve));
      try {
        await pairFresh(ctx, { layoutA: "stack" });
        const read = async (cdp) =>
          JSON.parse(await cdp.eval("JSON.stringify(window.__qaVersions || [])"));
        const expected = JSON.parse(
          fs.readFileSync(path.join(ROOT, "package.json"), "utf8"),
        ).version;
        for (const [name, cdp] of [
          ["A", ctx.cdpA],
          ["B", ctx.cdpB],
        ]) {
          await waitFor(cdp, "(window.__qaVersions || []).length > 0", 25000);
          const got = await read(cdp);
          ctx.check(
            assert(
              got.length > 0 &&
                got.every(
                  (v) => v.app === expected && v.compat >= 1 && Boolean(v.uuid),
                ),
              `Peer ${name} received the other app's version with its connection`,
              got,
            ),
          );
        }
        await sleep(17000);
        const before = [await read(ctx.cdpA), await read(ctx.cdpB)];
        await sleep(5000);
        const after = [await read(ctx.cdpA), await read(ctx.cdpB)];
        ctx.check(
          assert(
            after[0].length === before[0].length &&
              after[1].length === before[1].length &&
              after.every((list) => list.length <= 12),
            "The version exchange ends after a few messages",
            after.map((list) => list.length),
          ),
        );
        const markExpr = `document.querySelector(".sidebar .member__agent--outdated")?.title || ""`;
        ctx.check(
          assert(
            (await ctx.cdpA.eval(markExpr)) === "" &&
              (await ctx.cdpB.eval(markExpr)) === "",
            "Equal versions show no mark",
          ),
        );

        await ctx.cdpA.eval(`(() => {
          localStorage.setItem("crew.connections.v1", JSON.stringify([{
            id: "conn-qa-version",
            name: "QA model",
            agentName: "Versionbot",
            kind: "llm",
            url: "http://127.0.0.1:${model.address().port}/",
            templateId: "ollama",
            model: "qa",
            enabled: true,
            shared: true,
          }]));
          window.dispatchEvent(new Event("crew-connections-changed"));
        })()`);
        const agentSeen = await waitFor(
          ctx.cdpB,
          `[...document.querySelectorAll(".sidebar .member--agent")].some(
            (el) => (el.textContent || "").includes("Versionbot"))`,
          20000,
        );
        ctx.check(assert(agentSeen, "Peer B sees the shared agent of Peer A"));

        // Peer B's guest claims another version, over the real channel.
        const claim = (crewVersion) =>
          ctx.cdpB.eval(`document.querySelector(".stage__frame").contentWindow
            .postMessage(${JSON.stringify({ sendData: { crewVersion } })}, "https://vdo.ninja")`);
        const ask = async (text) => {
          await fillInput(
            ctx.cdpB,
            '.chat__form textarea[aria-label="Chat message"]',
            `@versionbot ${text}`,
          );
          await waitFor(
            ctx.cdpB,
            `Boolean(document.querySelector(".chat__send") && !document.querySelector(".chat__send").disabled)`,
            2000,
          );
          await clickElement(ctx.cdpB, ".chat__send");
        };
        const chatHas = (text) =>
          `[...document.querySelectorAll(".chat__msg")].some((el) => (el.textContent || "").includes(${JSON.stringify(text)}))`;

        await claim({ app: "1.0.0", compat: 0 });
        const marked = await waitFor(
          ctx.cdpA,
          `(${markExpr}).includes("older CrewCrows version")`,
          8000,
        );
        ctx.check(
          assert(marked, "Peer A marks Peer B as outdated, with a tooltip", {
            title: await ctx.cdpA.eval(markExpr),
          }),
        );
        ctx.check(
          assert(
            /older CrewCrows version/.test(
              (await peerState(ctx.cdpA))?.mediaNotice || "",
            ),
            "Peer A shows one short notice",
          ),
        );
        const shot = path.join(ctx.outDir, "sync-peer-versions-marked.png");
        fs.writeFileSync(shot, await captureFull(ctx.cdpA));

        await ask("are you there?");
        const refused = await waitFor(
          ctx.cdpB,
          chatHas("Update CrewCrows to use shared agents here."),
          10000,
        );
        ctx.check(
          assert(
            refused && requests.length === 0,
            "The outdated peer's request is refused and never reaches the model",
            { refused, requests },
          ),
        );

        await claim({ app: expected, compat: 1 });
        const cleared = await waitFor(ctx.cdpA, `(${markExpr}) === ""`, 8000);
        ctx.check(assert(cleared, "The mark goes away after an update"));
        await ask("and now?");
        const answered = await waitFor(ctx.cdpB, chatHas("QA model answer"), 15000);
        ctx.check(
          assert(
            answered && requests.length > 0,
            "The updated peer's request runs",
            { answered, requests },
          ),
        );
        return { artifacts: [path.relative(ROOT, shot)] };
      } finally {
        model.closeAllConnections();
        await new Promise((resolve) => model.close(resolve));
        for (const [cdp, identifier] of scripts) {
          await cdp.send("Page.removeScriptToEvaluateOnNewDocument", {
            identifier,
          });
        }
      }
    },
  },
];

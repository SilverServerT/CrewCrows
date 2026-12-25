import fs from "node:fs";
import path from "node:path";
import {
  assert,
  captureFull,
  clickByText,
  clickElement,
  waitFor,
  waitForSelector,
} from "../../lib.mjs";
import { randomSuffix, waitConnectedPair, ensurePeersInGeneral } from "../pairing.mjs";
import { writeHotBuild, openBuildPreview, countHotMessages, hotView, checkHotView } from "../hot-build.mjs";

export default [
  {
    id: "sync-hot-build",
    title:
      "Peer A hotloads a build; Peer B gets one chat line and tab, opens its own matching copy, and sees it stop",
    async run(ctx) {
      await ensurePeersInGeneral(ctx);
      const slug = `qa/hot-${randomSuffix()}`;
      writeHotBuild(ctx.homeA, slug);
      await openBuildPreview(ctx.cdpA, slug);
      await openBuildPreview(ctx.cdpB, slug);
      await waitConnectedPair(ctx, { channelName: "Build Room" });
      // A build sent before the peers know each other would be dropped.
      const waitForEachOther = async () => {
        for (const [cdp, other] of [[ctx.cdpA, "Bella"], [ctx.cdpB, "Alex"]]) {
          await waitFor(
            cdp,
            `[...document.querySelectorAll(".sidebar .member .member__name")].some(
              (el) => (el.textContent || "").trim() === ${JSON.stringify(other)})`,
            10000,
          );
        }
      };
      await waitForEachOther();
      await countHotMessages(ctx.cdpA, "crewHotViewing");
      await countHotMessages(ctx.cdpB, "crewHotBuild");

      await clickByText(ctx.cdpA, ".codepanel__hotrow button", "Hotload this build");

      const theirs = (view) => view.tabs.filter((t) => t.label.startsWith("Alex's build"));
      const oneCard = (view, state) =>
        view.cards.length === 1 &&
        view.cards[0].from === "Alex" &&
        view.cards[0].topic === slug &&
        view.cards[0].state === state;
      await checkHotView(
        ctx,
        ctx.cdpB,
        "Peer B gets one chat line and one tab, both asking for a sync",
        (view) =>
          oneCard(view, "sync needed") &&
          theirs(view).length === 1 &&
          theirs(view)[0].label === "Alex's build · ⚠ not on this device" &&
          theirs(view)[0].pill === "↑ sync needed" &&
          !view.frame.includes("/hot/"),
      );
      const firstSeen = (await hotView(ctx.cdpB)).received;

      writeHotBuild(ctx.homeB, slug);
      await clickElement(ctx.cdpB, ".chat__hotopen");
      await checkHotView(
        ctx,
        ctx.cdpB,
        "Peer B opens its own matching copy from the chat line",
        (view) =>
          oneCard(view, "current on this device") &&
          theirs(view)[0]?.label === "Alex's build · ● current" &&
          theirs(view)[0].pill === "" &&
          theirs(view)[0].following === "Following" &&
          view.frame.startsWith("http://127.0.0.1:"),
      );
      // The names are not drawn on A's own tab, so check what reaches A.
      await checkHotView(
        ctx,
        ctx.cdpA,
        "Peer A is told that Peer B is viewing its build",
        (view) => view.received > 0,
      );

      await checkHotView(
        ctx,
        ctx.cdpB,
        "A re-announce of the same build adds no second chat line or tab",
        (view) =>
          view.received > firstSeen && view.cards.length === 1 && theirs(view).length === 1,
        17000,
      );

      await clickByText(ctx.cdpA, ".codepanel__hotrow button", "Stop publishing");
      await checkHotView(
        ctx,
        ctx.cdpB,
        "After Peer A stops, Peer B shows the build as stopped",
        (view) =>
          oneCard(view, "stopped") &&
          view.stoppedLines === 1 &&
          theirs(view).length === 1 &&
          theirs(view)[0].label === "Alex's build · stopped" &&
          theirs(view)[0].pill === "",
      );

      // Same topic, different build: B's own preview must stay in B's tab.
      // The row notices the new build by itself. If that moves the buttons, a
      // click can miss the one it was meant for.
      const buttonSpot = `(() => {
        const b = [...document.querySelectorAll(".codepanel__hotrow button")].find((x) => x.textContent.includes("Hotload"));
        const r = b?.getBoundingClientRect();
        return r ? [r.x, r.y].map(Math.round).join() : "";
      })()`;
      const spotBefore = await ctx.cdpB.eval(buttonSpot);
      writeHotBuild(ctx.homeB, slug, "Bella's own build");
      const noticed = await waitFor(
        ctx.cdpB,
        `document.querySelector(".codepanel__hotrow")?.textContent.includes("New build detected")`,
        10000,
      );
      const spotAfter = await ctx.cdpB.eval(buttonSpot);
      ctx.check(
        assert(
          noticed && spotBefore !== "" && spotBefore === spotAfter,
          "Noticing a new build leaves the button in its place",
          { noticed, spotBefore, spotAfter },
        ),
      );
      await clickByText(ctx.cdpB, ".codepanel__hotrow button", "Hotload new build");
      await checkHotView(
        ctx,
        ctx.cdpB,
        "Peer B publishes its own build under the same topic",
        // The new tab, not the frame Alex's tab may still show.
        (view) =>
          view.selected.startsWith(`Mine · ${slug}`) &&
          view.frame.startsWith("http://127.0.0.1:"),
      );
      await clickByText(ctx.cdpB, ".codepanel__tab", "Alex's build");
      await checkHotView(
        ctx,
        ctx.cdpB,
        "Peer A's tab on Peer B shows no preview of Peer B's build",
        (view) => theirs(view).length === 1 && view.frame === "",
      );
      await clickByText(ctx.cdpB, ".codepanel__tab", `Mine · ${slug}`);
      await checkHotView(
        ctx,
        ctx.cdpB,
        "Peer B's own tab keeps working",
        (view) => view.frame.startsWith("http://127.0.0.1:"),
      );

      // Leaving with a live build on asks what to do with it.
      const askToLeave = async () => {
        await clickByText(ctx.cdpB, ".ctrl", "Leave channel");
        return waitForSelector(ctx.cdpB, ".confirm-popup", 3000);
      };
      const inChannel = `[...document.querySelectorAll(".ctrl")].some((b) => b.textContent.includes("Leave channel") && !b.disabled)`;
      const asked = await askToLeave();
      const popup = await ctx.cdpB.eval(
        `document.querySelector(".confirm-popup")?.innerText || ""`,
      );
      const shot = path.join(ctx.outDir, "sync-hot-build-leave-popup.png");
      fs.writeFileSync(shot, await captureFull(ctx.cdpB));
      ctx.check(
        assert(
          asked && popup.includes(slug) && popup.includes("ends your live build"),
          "Leave channel warns that it ends the live build",
          { popup },
        ),
      );
      await clickByText(ctx.cdpB, ".confirm-popup button", "Cancel");
      ctx.check(
        assert(
          (await waitFor(ctx.cdpB, `!document.querySelector(".confirm-popup")`, 2000)) &&
            (await ctx.cdpB.eval(inChannel)),
          "Cancel stays in the channel",
        ),
      );
      await askToLeave();
      await clickByText(ctx.cdpB, ".confirm-popup button", "Keep it running");
      const left = await waitFor(ctx.cdpB, `!(${inChannel})`, 5000);
      // Peer A keeps showing the old tab, so count what it hears from now on.
      await countHotMessages(ctx.cdpA, "crewHotBuild");
      await openBuildPreview(ctx.cdpB, slug);
      await waitConnectedPair(ctx, { channelName: "Build Room" });
      await waitForEachOther();
      ctx.check(assert(left, "Keep it running leaves the channel"));
      await checkHotView(
        ctx,
        ctx.cdpB,
        "The kept build is still live after coming back",
        (view) => view.tabs.some((t) => t.label.startsWith(`Mine · ${slug}`)),
      );
      const bellas = (view) => view.tabs.filter((t) => t.label.startsWith("Bella's build"));
      await checkHotView(
        ctx,
        ctx.cdpA,
        "Peer A hears of the kept build again and shows it as live",
        (view) =>
          view.received > 0 &&
          bellas(view).length === 1 && !bellas(view)[0].label.includes("stopped"),
        20000,
      );
      await askToLeave();
      await clickByText(ctx.cdpB, ".confirm-popup button", "End build");
      await waitFor(ctx.cdpB, `!(${inChannel})`, 5000);
      await checkHotView(
        ctx,
        ctx.cdpA,
        "End build shows Peer A that it stopped",
        (view) => bellas(view)[0]?.label.includes("stopped"),
      );
    },
  },
];

import {
  assert,
  clickByText,
  clickElement,
  fillInput,
  readStageMetrics,
  selectOption,
  waitFor,
  waitForSelector,
} from "../../lib.mjs";
import { peerState, readActiveCrewInfo, summarizeCrew, waitConnectedPeer, pairFresh } from "../pairing.mjs";

export default [
  {
    id: "sync-invite-join-rooms",
    title:
      "Peer B joins Peer A's crew via start-screen invite; a new room of Peer A shows up at Peer B",
    async run(ctx) {
      const { aCrew } = await pairFresh(ctx, { layoutA: "stack" });

      // Create a custom voice room on Peer A through the sidebar "+ Room" form.
      await clickByText(ctx.cdpA, ".section-add-btn", "+ Room");
      const formReady = await waitForSelector(
        ctx.cdpA,
        'input[aria-label="Room name"]',
        3000,
      );
      if (!formReady) {
        throw new Error("Peer A room-create form did not appear");
      }
      await fillInput(ctx.cdpA, 'input[aria-label="Room name"]', "QA Lounge");
      await selectOption(ctx.cdpA, 'select[aria-label="Room type"]', "voice");
      await clickElement(
        ctx.cdpA,
        'form.room-create button[type="submit"]',
      );

      const aRoomPersisted = await waitFor(
        ctx.cdpA,
        `(() => {
          try {
            const crews = JSON.parse(localStorage.getItem("crew.crews.v1") || "[]");
            const crew = crews.find((c) => c && c.room === ${JSON.stringify(aCrew.room)});
            const list = crew && Array.isArray(crew.customChannels) ? crew.customChannels : [];
            return list.some((c) => c && c.name === "QA Lounge" && c.mode === "voice");
          } catch { return false; }
        })()`,
        4000,
      );
      const aAfterCreate = await readActiveCrewInfo(ctx.cdpA);
      const createdChannel = (aAfterCreate.crew?.customChannels || []).find(
        (c) => c && c.name === "QA Lounge",
      );
      ctx.check(
        assert(
          aRoomPersisted &&
            createdChannel &&
            createdChannel.mode === "voice" &&
            typeof createdChannel.id === "string",
          "Peer A created QA Lounge voice room via sidebar form",
          createdChannel || summarizeCrew(aAfterCreate.crew),
        ),
      );
      if (!aRoomPersisted || !createdChannel) {
        throw new Error("Peer A custom QA Lounge room was not persisted");
      }

      // Peer A moves to the new room; wait until it is connected there before
      // expecting its room list to go out.
      await waitConnectedPeer(
        ctx,
        ctx.cdpA,
        ctx.appA,
        "A",
        "QA Lounge",
        25000,
      );

      // Wait for Peer B to receive the room list.
      const bSyncExpr = `(() => {
        try {
          const crews = JSON.parse(localStorage.getItem("crew.crews.v1") || "[]");
          const crew = crews.find((c) => c && c.room === ${JSON.stringify(aCrew.room)});
          if (!crew) return false;
          const list = Array.isArray(crew.customChannels) ? crew.customChannels : [];
          const ch = list.find((c) => c && c.name === "QA Lounge");
          return Boolean(ch && ch.mode === "voice");
        } catch { return false; }
      })()`;
      const syncStarted = Date.now();
      const synced = await waitFor(ctx.cdpB, bSyncExpr, 25000);
      const syncElapsedMs = Date.now() - syncStarted;
      const bAfterSync = await readActiveCrewInfo(ctx.cdpB);
      let failureDiag = null;
      if (!synced) {
        const aState = await peerState(ctx.cdpA);
        const bState = await peerState(ctx.cdpB);
        failureDiag = {
          aFrameGroup: aState?.frame?.group,
          bFrameGroup: bState?.frame?.group,
          aConnected: aState?.connected,
          bConnected: bState?.connected,
          aChannels: aState?.channels?.map((c) => c.text),
          bChannels: bState?.channels?.map((c) => c.text),
          bLogTail: (ctx.appB.logs() || "").slice(-1000),
        };
      }
      const bCustom = (bAfterSync.crew?.customChannels || []).find(
        (c) => c && c.name === "QA Lounge",
      );
      ctx.check(
        assert(
          synced &&
            bCustom &&
            bCustom.mode === "voice",
          "Peer B receives the QA Lounge room",
          {
            synced,
            elapsedMs: syncElapsedMs,
            bCrew: summarizeCrew(bAfterSync.crew),
            ...(failureDiag || {}),
          },
        ),
      );

      const bSidebarExpr = `(() => {
        const el = [...document.querySelectorAll(".sidebar .channel")].find(
          (b) => (b.textContent || "").includes("QA Lounge"),
        );
        return Boolean(
          el &&
            /QA Lounge/.test(el.getAttribute("aria-label") || "") &&
            /voice/.test(el.getAttribute("aria-label") || "")
        );
      })()`;
      if (synced) {
        await waitFor(ctx.cdpB, bSidebarExpr, 3000);
      }
      const bSidebarInfo = await ctx.cdpB.eval(
        `JSON.stringify((() => {
          const els = [...document.querySelectorAll(".sidebar .channel")].map((b) => ({
            text: (b.textContent || "").replace(/\\s+/g, " ").trim(),
            ariaLabel: b.getAttribute("aria-label"),
            active: b.classList.contains("channel--active"),
          }));
          const qa = els.find((e) => e.text.includes("QA Lounge")) || null;
          return { qa, channels: els };
        })())`,
      );
      const bSidebar = JSON.parse(bSidebarInfo);
      ctx.check(
        assert(
          Boolean(bSidebar.qa) &&
            /QA Lounge/.test(bSidebar.qa.ariaLabel || "") &&
            /voice/.test(bSidebar.qa.ariaLabel || ""),
          "Peer B sidebar shows QA Lounge room with voice mode label",
          bSidebar.qa || bSidebar,
        ),
      );

      const bMetrics = await readStageMetrics(ctx.cdpB);
      ctx.check(
        assert(
          bMetrics.doc.scrollWidth <= bMetrics.viewport.width + 1,
          "Peer B viewport has no horizontal overflow after room sync",
          { doc: bMetrics.doc, viewport: bMetrics.viewport },
        ),
      );
    },
  },
];

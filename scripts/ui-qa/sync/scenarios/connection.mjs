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
import { peerState, readActiveCrewInfo, summarizeCrew, peerDiagnostics, waitConnectedPeer, pairFresh } from "../pairing.mjs";
import { ensureProjectDetailsOpen } from "../hot-build.mjs";

export default [
  {
    id: "sync-invite-join-rooms",
    title:
      "Peer B joins Peer A's crew via start-screen invite; live room catalog and project config sync across peers",
    async run(ctx) {
      const { aCrew } = await pairFresh(ctx, { layoutA: "stack" });

      // Create a custom code room on Peer A through the sidebar "+ Room" form.
      await clickByText(ctx.cdpA, ".section-add-btn", "+ Room");
      const formReady = await waitForSelector(
        ctx.cdpA,
        'input[aria-label="Room name"]',
        3000,
      );
      if (!formReady) {
        throw new Error("Peer A room-create form did not appear");
      }
      await fillInput(ctx.cdpA, 'input[aria-label="Room name"]', "QA Build");
      await selectOption(ctx.cdpA, 'select[aria-label="Room type"]', "code");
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
            return list.some((c) => c && c.name === "QA Build" && c.mode === "code");
          } catch { return false; }
        })()`,
        4000,
      );
      const aAfterCreate = await readActiveCrewInfo(ctx.cdpA);
      const createdChannel = (aAfterCreate.crew?.customChannels || []).find(
        (c) => c && c.name === "QA Build",
      );
      ctx.check(
        assert(
          aRoomPersisted &&
            createdChannel &&
            createdChannel.mode === "code" &&
            typeof createdChannel.id === "string",
          "Peer A created QA Build code room via sidebar form",
          createdChannel || summarizeCrew(aAfterCreate.crew),
        ),
      );
      if (!aRoomPersisted || !createdChannel) {
        throw new Error("Peer A custom QA Build room was not persisted");
      }

      const codePanelReady = await waitForSelector(
        ctx.cdpA,
        ".codepanel__project",
        5000,
      );
      if (!codePanelReady) {
        throw new Error(
          `Peer A code panel did not render for QA Build: ${JSON.stringify(
            await peerDiagnostics(ctx.cdpA, ctx.appA, "A"),
          )}`,
        );
      }
      const detailsOpen = await ensureProjectDetailsOpen(ctx.cdpA);
      ctx.check(
        assert(detailsOpen, "Peer A project details section expands", {
          detailsOpen,
        }),
      );

      await fillInput(
        ctx.cdpA,
        ".codepanel__project form input",
        "https://github.com/example/team-project",
        0,
      );
      await fillInput(
        ctx.cdpA,
        ".codepanel__project form input",
        "npm run build",
        2,
      );
      await fillInput(
        ctx.cdpA,
        ".codepanel__project form input",
        "dist",
        3,
      );
      await clickElement(
        ctx.cdpA,
        '.codepanel__project form button[type="submit"]',
      );

      const aProjectPersisted = await waitFor(
        ctx.cdpA,
        `(() => {
          try {
            const crews = JSON.parse(localStorage.getItem("crew.crews.v1") || "[]");
            const crew = crews.find((c) => c && c.room === ${JSON.stringify(aCrew.room)});
            const list = crew && Array.isArray(crew.customChannels) ? crew.customChannels : [];
            const ch = list.find((c) => c && c.name === "QA Build");
            const p = ch && ch.project;
            return Boolean(
              p &&
                p.repoUrl === "https://github.com/example/team-project" &&
                p.buildCommand === "npm run build" &&
                p.outputDir === "dist"
            );
          } catch { return false; }
        })()`,
        5000,
      );
      const aAfterSave = await readActiveCrewInfo(ctx.cdpA);
      const savedChannel = (aAfterSave.crew?.customChannels || []).find(
        (c) => c && c.name === "QA Build",
      );
      const savedProject = savedChannel?.project || null;
      const projectError = await ctx.cdpA.eval(
        `(document.querySelector(".codepanel__project .codepanel__error")?.textContent || "").trim()`,
      );
      ctx.check(
        assert(
          aProjectPersisted &&
            savedProject &&
            savedProject.repoUrl === "https://github.com/example/team-project" &&
            savedProject.buildCommand === "npm run build" &&
            savedProject.outputDir === "dist" &&
            typeof savedProject.updatedAt === "number" &&
            !projectError,
          "Peer A saved project config on QA Build (repoUrl/buildCommand/outputDir)",
          { project: savedProject, projectError },
        ),
      );

      // QA Build is a code channel with its own offscreen VDO transport; wait
      // for it to reconnect before expecting the catalog envelope to go out.
      await waitConnectedPeer(
        ctx,
        ctx.cdpA,
        ctx.appA,
        "A",
        "QA Build",
        25000,
      );

      // Wait for Peer B to receive the live room catalog + project config.
      const bSyncExpr = `(() => {
        try {
          const crews = JSON.parse(localStorage.getItem("crew.crews.v1") || "[]");
          const crew = crews.find((c) => c && c.room === ${JSON.stringify(aCrew.room)});
          if (!crew) return false;
          const list = Array.isArray(crew.customChannels) ? crew.customChannels : [];
          const ch = list.find((c) => c && c.name === "QA Build");
          const p = ch && ch.project;
          return Boolean(
            ch &&
              ch.mode === "code" &&
              p &&
              p.repoUrl === "https://github.com/example/team-project" &&
              p.outputDir === "dist" &&
              !p.buildCommand
          );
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
        (c) => c && c.name === "QA Build",
      );
      ctx.check(
        assert(
          synced &&
            bCustom &&
            bCustom.mode === "code" &&
            bCustom.project?.repoUrl === "https://github.com/example/team-project" &&
            bCustom.project?.outputDir === "dist" &&
            !bCustom.project?.buildCommand,
          "Peer B receives QA Build room + project metadata; peer buildCommand stays a suggestion (not applied)",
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
          (b) => (b.textContent || "").includes("QA Build"),
        );
        return Boolean(
          el &&
            /QA Build/.test(el.getAttribute("aria-label") || "") &&
            /code/.test(el.getAttribute("aria-label") || "")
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
          const qa = els.find((e) => e.text.includes("QA Build")) || null;
          return { qa, channels: els };
        })())`,
      );
      const bSidebar = JSON.parse(bSidebarInfo);
      ctx.check(
        assert(
          Boolean(bSidebar.qa) &&
            /QA Build/.test(bSidebar.qa.ariaLabel || "") &&
            /code/.test(bSidebar.qa.ariaLabel || ""),
          "Peer B sidebar shows QA Build room with code mode label",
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

      // Peer A moves the project: Peer B is asked, and keeps the old one until then.
      const repoOf = (url) => `(() => {
        const crews = JSON.parse(localStorage.getItem("crew.crews.v1") || "[]");
        const crew = crews.find((c) => c && c.room === ${JSON.stringify(aCrew.room)});
        const ch = (crew?.customChannels || []).find((c) => c && c.name === "QA Build");
        return ch?.project?.repoUrl === ${JSON.stringify(url)};
      })()`;
      const oldRepo = "https://github.com/example/team-project";
      const newRepo = "https://github.com/example/team-project-moved";
      await ensureProjectDetailsOpen(ctx.cdpA);
      await fillInput(ctx.cdpA, ".codepanel__project form input", newRepo, 0);
      await clickElement(ctx.cdpA, '.codepanel__project form button[type="submit"]');
      await waitFor(ctx.cdpA, repoOf(newRepo), 5000);
      await ctx.cdpB.eval(
        `[...document.querySelectorAll(".sidebar .channel")].find((b) => b.textContent.includes("QA Build"))?.click()`,
      );
      const asked = await waitForSelector(ctx.cdpB, ".codepanel__project-change", 25000);
      ctx.check(
        assert(asked && (await ctx.cdpB.eval(repoOf(oldRepo))), "Peer B is asked about the moved project and still has the old address"),
      );
      if (asked) await clickByText(ctx.cdpB, ".codepanel__project-change button", "Accept");
      const taken = await waitFor(ctx.cdpB, repoOf(newRepo), 5000);
      const askedBack = await waitForSelector(ctx.cdpA, ".codepanel__project-change", 3000);
      ctx.check(assert(taken && !askedBack, "After Accept both have the new address, and Peer A is asked nothing", { taken, askedBack }));
    },
  },
];

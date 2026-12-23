/**
 * Stage / 4-crow backdrop scenarios (the regression that triggered this
 * pipeline): stack and tiles presets at multiple viewport sizes.
 */
import {
  assert,
  backdropCoverage,
  near,
  parseGridRows,
  seedState,
} from "../lib.mjs";

function seedWithCodeRoom(extra = {}) {
  const channels = [
    { id: "general", name: "General", mode: "video" },
    { id: "voice", name: "Voice", mode: "voice" },
    { id: "afk", name: "AFK", mode: "idle" },
    {
      id: "dev",
      name: "Build Room",
      mode: "code",
      project: {
        repoUrl: "https://github.com/example/sample-app",
        defaultBranch: "main",
        buildCommand: "npm run build",
        outputDir: "dist",
        verifyCommand: "npm test",
        updatedAt: 1760000000000,
      },
    },
  ];
  return seedState({ ...extra, channels });
}

export default [
  {
    id: "stage-stack-1440x900",
    title: "Stage stack: 4-crow backdrop fills stage, all 4 rows visible",
    async run(ctx) {
      await ctx.seed(
        seedState({ layout: "stack", lastChannel: "general" }),
        { width: 1440, height: 900 },
      );
      const m = await ctx.stageMetrics();
      const c = backdropCoverage(m);
      const checks = [
        assert(m.stage, "stage rendered", m.stage),
        assert(
          m.frame && m.frame.width > 300 && m.frame.height > 300,
          "VDO stage frame present inside stage",
          m.frame,
        ),
        assert(
          c.ok && c.fills && c.visibleRowsV >= 3.95 && c.visibleCols >= 0.99,
          "backdrop fills stage and shows all 4 crow rows uncropped",
          c,
        ),
        assert(
          m.bg &&
            m.bg.width > 0 &&
            m.bg.height > 0 &&
            m.stage &&
            near(m.bg.x, m.stage.x + 16) &&
            near(m.bg.y, m.stage.y + 16) &&
            near(m.bg.right, m.stage.right - 16) &&
            near(m.bg.bottom, m.stage.bottom - 16),
          "backdrop rect matches stage inset (1rem)",
          { bg: m.bg, stage: m.stage },
        ),
        assert(
          m.bgIndex > m.frameIndex && m.bgStyle?.pointerEvents === "none",
          "backdrop sits over the guest and ignores pointer events",
          { bgIndex: m.bgIndex, frameIndex: m.frameIndex, style: m.bgStyle },
        ),
        assert(
          m.doc.scrollWidth <= m.viewport.width + 1 &&
            m.controls &&
            m.controls.bottom <= m.viewport.height + 1,
          "no horizontal overflow and controls fit in viewport",
          { doc: m.doc, viewport: m.viewport, controls: m.controls },
        ),
        assert(
          m.sidebar &&
            m.chat &&
            m.stage &&
            m.sidebar.right <= m.chat.x + 1 &&
            m.chat.x < m.stage.x,
          "sidebar / chat / stage columns do not overlap",
          { sidebar: m.sidebar, chat: m.chat, stage: m.stage },
        ),
      ];
      checks.push(
        await ctx.baseline("stage-stack-1440x900", ".stage"),
      );
      return { checks };
    },
  },
  {
    id: "stage-tiles-1440x900",
    title: "Stage tiles preset: 4 equal slot rows over uncropped crow backdrop",
    async run(ctx) {
      await ctx.seed(
        seedState({ layout: "tiles", lastChannel: "general" }),
        { width: 1440, height: 900 },
      );
      const m = await ctx.stageMetrics();
      const c = backdropCoverage(m);
      const rows = parseGridRows(m.gridRows);
      const checks = [
        assert(
          typeof m.stageClass === "string" &&
            m.stageClass.includes("stage--tiles"),
          "stage rendered in tiles mode",
          { stageClass: m.stageClass },
        ),
        assert(
          c.ok && c.fills && c.visibleRowsV >= 3.95 && c.visibleCols >= 0.99,
          "tiles backdrop fills stage and shows all 4 crow rows uncropped",
          c,
        ),
        assert(
          rows.length === 4 && rows.every((r) => near(r, rows[0], 2)),
          "tiles grid has 4 equal row tracks",
          { gridRows: m.gridRows, parsed: rows },
        ),
        assert(
          m.transport && m.transport.width <= 4,
          "transport guest stays hidden offscreen",
          m.transport,
        ),
        assert(
          m.bg &&
            m.tiles &&
            near(m.bg.x, m.tiles.x) &&
            near(m.bg.y, m.tiles.y) &&
            near(m.bg.width, m.tiles.width) &&
            near(m.bg.height, m.tiles.height),
          "tiles grid overlays the backdrop box",
          { bg: m.bg, tiles: m.tiles },
        ),
      ];
      checks.push(await ctx.baseline("stage-tiles-1440x900", ".stage"));
      return { checks };
    },
  },
  {
    id: "stage-stack-1920x1080",
    title: "Stage stack wide viewport keeps 4 crow rows uncropped",
    async run(ctx) {
      await ctx.seed(
        seedState({ layout: "stack", lastChannel: "general" }),
        { width: 1920, height: 1080 },
      );
      const m = await ctx.stageMetrics();
      const c = backdropCoverage(m);
      return {
        checks: [
          assert(
            c.ok && c.fills && c.visibleRowsV >= 3.95 && c.visibleCols >= 0.99,
            "wide viewport backdrop fills stage with all 4 rows visible",
            c,
          ),
          assert(
            m.doc.scrollWidth <= m.viewport.width + 1,
            "no horizontal overflow",
            m.doc,
          ),
        ],
      };
    },
  },
  {
    id: "stage-stack-1180x760",
    title: "Stage stack default window keeps 4 crow rows uncropped",
    async run(ctx) {
      await ctx.seed(
        seedState({ layout: "stack", lastChannel: "general" }),
        { width: 1180, height: 760 },
      );
      const m = await ctx.stageMetrics();
      const c = backdropCoverage(m);
      return {
        checks: [
          assert(
            c.ok && c.fills && c.visibleRowsV >= 3.95 && c.visibleCols >= 0.99,
            "default window backdrop fills stage with all 4 rows visible",
            c,
          ),
          assert(
            m.doc.scrollWidth <= m.viewport.width + 1 &&
              m.controls &&
              m.controls.bottom <= m.viewport.height + 1,
            "no overflow at default window size",
            { doc: m.doc, controls: m.controls },
          ),
        ],
      };
    },
  },
  {
    id: "code-room-1440x900",
    title:
      "Build room panel renders tabs, saved project summary, and keeps layout inside viewport",
    async run(ctx) {
      await ctx.seed(seedWithCodeRoom({ lastChannel: "dev" }), {
        width: 1440,
        height: 900,
      });
      const tabs = JSON.parse(
        await ctx.evaluate(
          `JSON.stringify([...document.querySelectorAll(".codepanel__main-tab")].map((el) => ({
            tab: el.getAttribute("data-tab"),
            label: (el.textContent || "").trim(),
            selected: el.getAttribute("aria-selected") === "true",
          })))`,
        ),
      );
      const defaultSelected = tabs.find((t) => t.selected)?.tab ?? null;

      await ctx.click('.codepanel__main-tab[data-tab="project"]');
      await ctx.waitForSelector(".codepanel__project-summary", 3000);
      const summaryText = await ctx.evaluate(
        `(document.querySelector(".codepanel__project-summary")?.textContent || "").replace(/\\s+/g, " ").trim()`,
      );
      await ctx.click(".codepanel__project-edit");
      await ctx.waitForSelector(".codepanel__project form", 3000);
      const projectValues = JSON.parse(
        await ctx.evaluate(
          `JSON.stringify([...document.querySelectorAll(".codepanel__project form input")].map((el) => el.value))`,
        ),
      );
      const m = await ctx.stageMetrics();
      return {
        checks: [
          assert(m.codepanel, "code panel rendered", m.codepanel),
          assert(
            tabs.length === 4 &&
              tabs.map((t) => t.label).join("|") ===
                "Project|Build|Agent|Preview" &&
              defaultSelected === "preview",
            "build room tabs render and default to Preview when a project exists",
            { tabs, defaultSelected },
          ),
          assert(
            summaryText.includes("https://github.com/example/sample-app") &&
              summaryText.includes("main") &&
              summaryText.includes("npm run build") &&
              summaryText.includes("dist") &&
              summaryText.includes("npm test"),
            "Project tab shows compact saved project summary",
            summaryText,
          ),
          assert(
            projectValues.length === 5 &&
              projectValues[0] === "https://github.com/example/sample-app" &&
              projectValues[2] === "npm run build" &&
              projectValues[3] === "dist",
            "Edit project opens form with saved room config",
            projectValues,
          ),
          assert(
            m.codepanel &&
              m.codepanel.x >= m.stageRow.x - 1 &&
              m.codepanel.right <= m.viewport.width + 1,
            "code panel stays inside the stage column",
            { panel: m.codepanel, viewport: m.viewport },
          ),
          assert(
            m.doc.scrollWidth <= m.viewport.width + 1,
            "no horizontal overflow in code room",
            m.doc,
          ),
        ],
      };
    },
  },
  {
    id: "chat-general-1440x900",
    title: "Chat room shows seeded history, composer, and stable column widths",
    async run(ctx) {
      await ctx.seed(seedState({ layout: "stack", lastChannel: "general" }), {
        width: 1440,
        height: 900,
      });
      const m = await ctx.stageMetrics();
      return {
        checks: [
          assert(m.chatMessages >= 2, "seeded chat messages render", {
            count: m.chatMessages,
          }),
          assert(
            m.chat && m.chat.width >= 300 && m.chat.width > 500,
            "chat column flexes to fill space beside the locked stage",
            m.chat,
          ),
          assert(
            m.stage && Math.abs(m.stage.width - 380) <= 2,
            "camera stage column stays locked at 380px",
            m.stage,
          ),
          assert(
            m.composer && m.composer.bottom <= m.viewport.height + 1,
            "composer fits within viewport",
            m.composer,
          ),
          assert(
            m.doc.scrollWidth <= m.viewport.width + 1,
            "no horizontal overflow",
            m.doc,
          ),
        ],
      };
    },
  },
];

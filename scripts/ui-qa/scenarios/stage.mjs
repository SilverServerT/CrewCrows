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
            m.chat && m.chat.width > 500,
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

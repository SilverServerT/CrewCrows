/**
 * Settings/agents modal, light theme, and narrow viewport layout scenarios.
 * All data is seeded fake local state; no network/API actions are triggered.
 */
import { assert, backdropCoverage, near, seedState } from "../lib.mjs";

const SETTINGS_SECTIONS = [
  {
    id: "appearance",
    label: "Appearance",
    heading: "Accent color",
    control: '[role="radiogroup"][aria-label="Theme mode"] button[role="radio"]',
  },
  {
    id: "video",
    label: "Video",
    heading: "Video crop",
    control: 'select[aria-label="Camera quality"]',
  },
  {
    id: "audio",
    label: "Audio",
    heading: "Microphone",
    control: 'select[aria-label="Microphone"]',
  },
  {
    id: "connections",
    label: "Connections",
    heading: "Connections",
    control: 'form[aria-label="Add a connection"]',
  },
  {
    id: "skills",
    label: "Skills",
    heading: "Skill library",
    control: 'input[aria-label="Skill repo"]',
  },
  {
    id: "whisper",
    label: "Whisper",
    heading: "Whisper",
    control: 'input[type="checkbox"]',
  },
  {
    id: "agents",
    label: "Agent share",
    heading: "Agent share",
    control: 'select[aria-label="Shared agent connection"]',
  },
  {
    id: "crew",
    label: "Crew",
    heading: "Crew settings",
    control: ".crew-rotate-btn",
  },
];

function sectionSnapshotExpression(section) {
  const sectionId = JSON.stringify(`settings-section-${section.id}`);
  const heading = JSON.stringify(section.heading);
  const controlSel = JSON.stringify(section.control);
  return `JSON.stringify((() => {
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
    };
    const popup = document.querySelector(".settings-popup");
    const scroller = document.querySelector(".settings-scroll");
    const sectionEl = document.getElementById(${sectionId});
    const headingEl = sectionEl
      ? [...sectionEl.querySelectorAll("h2, h3")].find(
          (h) => (h.textContent || "").replace(/\\s+/g, " ").trim() === ${heading},
        )
      : null;
    const controlEl = sectionEl ? sectionEl.querySelector(${controlSel}) : null;
    const popupRect = rect(popup);
    const scrollRect = rect(scroller);
    const headingRect = rect(headingEl);
    const controlRect = rect(controlEl);
    const visibleIn = (r, clip) =>
      Boolean(
        r &&
          clip &&
          r.width > 0 &&
          r.height > 0 &&
          r.bottom > clip.y + 1 &&
          r.y < clip.bottom - 1 &&
          r.right > clip.x + 1 &&
          r.x < clip.right - 1,
      );
    return {
      popup: popupRect,
      popupFits: Boolean(
        popupRect &&
          popupRect.x >= -1 &&
          popupRect.right <= window.innerWidth + 1 &&
          popupRect.y >= -1 &&
          popupRect.bottom <= window.innerHeight + 1,
      ),
      scroll: scrollRect,
      section: rect(sectionEl),
      heading: headingRect,
      control: controlRect,
      headingVisible: visibleIn(headingRect, scrollRect),
      controlVisible: visibleIn(controlRect, scrollRect),
      sectionText: sectionEl
        ? (sectionEl.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 120)
        : null,
      doc: {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      },
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };
  })())`;
}

function agentsRoomSnapshotExpression() {
  return `JSON.stringify((() => {
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
    };
    const dialog = document.querySelector('.agents-room[role="dialog"]');
    const panel = document.querySelector(".agents-room__panel");
    const titleEl = document.querySelector(".agents-room__title");
    const panelRect = rect(panel);
    return {
      dialogPresent: Boolean(dialog),
      dialog: rect(dialog),
      panel: panelRect,
      panelFits: Boolean(
        panelRect &&
          panelRect.x >= -1 &&
          panelRect.right <= window.innerWidth + 1 &&
          panelRect.y >= -1 &&
          panelRect.bottom <= window.innerHeight + 1,
      ),
      title: titleEl ? (titleEl.textContent || "").trim() : null,
      sectionTitles: [...document.querySelectorAll(".agents-room__section-title")].map(
        (el) => (el.textContent || "").trim(),
      ),
      doc: {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      },
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };
  })())`;
}

function parseColorBrightness(value) {
  if (typeof value !== "string") return NaN;
  const v = value.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(v);
  if (hex) {
    const h = hex[1];
    const full =
      h.length === 3
        ? h
            .split("")
            .map((c) => c + c)
            .join("")
        : h;
    const r = parseInt(full.slice(0, 2), 16);
    const g = parseInt(full.slice(2, 4), 16);
    const b = parseInt(full.slice(4, 6), 16);
    return (r + g + b) / 3;
  }
  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(v);
  if (rgb) {
    return (
      (Number(rgb[1]) + Number(rgb[2]) + Number(rgb[3])) / 3
    );
  }
  const srgb = /^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(v);
  if (srgb) {
    return (
      ((Number(srgb[1]) + Number(srgb[2]) + Number(srgb[3])) / 3) * 255
    );
  }
  return NaN;
}

export default [
  {
    id: "settings-panels-1440x900",
    title:
      "Settings sections and Agents & models modal render inside viewport and close cleanly",
    async run(ctx) {
      await ctx.seed(
        seedState({ layout: "stack", lastChannel: "general" }),
        { width: 1440, height: 900 },
      );

      const checks = [];

      // --- Open Settings from the sidebar footer ---
      await ctx.clickByText("button", "Settings");
      const opened = await ctx.waitForSelector(
        '.settings-popup[role="dialog"][aria-label="Settings"]',
        3000,
      );
      checks.push(
        assert(opened, "Settings dialog opens from sidebar footer"),
      );
      await ctx.sleep(150);
      await ctx.artifact("settings-open", ".settings-popup");

      // --- Walk each section nav tab ---
      for (const section of SETTINGS_SECTIONS) {
        const navIndex = await ctx.evaluate(
          `(() => {
            const want = ${JSON.stringify(section.label)};
            return [...document.querySelectorAll(".settings-nav-btn")].findIndex(
              (el) => (el.textContent || "").replace(/\\s+/g, " ").trim() === want,
            );
          })()`,
        );
        if (navIndex >= 0) {
          await ctx.click(".settings-nav-btn", navIndex);
          await ctx.waitFor(
            `(() => {
              const scroller = document.querySelector(".settings-scroll");
              const el = document.getElementById(${JSON.stringify(`settings-section-${section.id}`)});
              if (!scroller || !el) return false;
              const sr = scroller.getBoundingClientRect();
              const r = el.getBoundingClientRect();
              return r.top < sr.bottom - 40 && r.bottom > sr.top + 40;
            })()`,
            2500,
          );
          await ctx.sleep(250);
        }
        const snap = JSON.parse(
          await ctx.evaluate(sectionSnapshotExpression(section)),
        );
        checks.push(
          assert(
            navIndex >= 0,
            `Settings nav has "${section.label}" section`,
            { navIndex },
          ),
        );
        checks.push(
          assert(
            snap.headingVisible && snap.controlVisible,
            `Settings ${section.label}: heading "${section.heading}" and control are visible`,
            {
              heading: snap.heading,
              control: snap.control,
              headingVisible: snap.headingVisible,
              controlVisible: snap.controlVisible,
              section: snap.section,
              scroll: snap.scroll,
            },
          ),
        );
        checks.push(
          assert(
            snap.popupFits &&
              snap.doc.scrollWidth <= snap.viewport.width + 1,
            `Settings ${section.label}: dialog stays in viewport with no horizontal overflow`,
            {
              popup: snap.popup,
              viewport: snap.viewport,
              doc: snap.doc,
              popupFits: snap.popupFits,
            },
          ),
        );
      }

      // --- Close via Escape ---
      await ctx.press("Escape");
      const closedByEscape = await ctx.waitFor(
        '!document.querySelector(".settings-popup")',
        2000,
      );
      checks.push(
        assert(
          closedByEscape &&
            (await ctx.evaluate(
              '!document.querySelector(".settings-backdrop")',
            )),
          "Settings closes with Escape and removes backdrop",
        ),
      );

      // --- Reopen and close via close button ---
      await ctx.clickByText("button", "Settings");
      await ctx.waitForSelector(".settings-popup", 3000);
      await ctx.click(".settings-close");
      const closedByButton = await ctx.waitFor(
        '!document.querySelector(".settings-popup")',
        2000,
      );
      checks.push(
        assert(closedByButton, "Settings closes with the close button"),
      );

      // --- Agents & models modal ---
      await ctx.clickByText(".sidebar__agents-room", "Agents & models");
      const agentsOpened = await ctx.waitForSelector(
        '.agents-room[role="dialog"] .agents-room__panel',
        3000,
      );
      await ctx.sleep(150);
      const agents = JSON.parse(
        await ctx.evaluate(agentsRoomSnapshotExpression()),
      );
      checks.push(
        assert(
          agentsOpened && agents.dialogPresent,
          "Agents & models dialog opens from sidebar",
        ),
      );
      checks.push(
        assert(
          agents.title === "Agents & models" &&
            agents.sectionTitles.includes("Your agents") &&
            agents.sectionTitles.includes("Crew agents") &&
            agents.sectionTitles.includes("Ask an agent"),
          "Agents & models heading and sections render",
          { title: agents.title, sections: agents.sectionTitles },
        ),
      );
      checks.push(
        assert(
          agents.panelFits && agents.doc.scrollWidth <= agents.viewport.width + 1,
          "Agents & models modal stays inside viewport with no horizontal overflow",
          {
            panel: agents.panel,
            viewport: agents.viewport,
            doc: agents.doc,
            panelFits: agents.panelFits,
          },
        ),
      );
      await ctx.artifact("agents-room-open", ".agents-room__panel");

      await ctx.click(".agents-room__close");
      const agentsClosedByButton = await ctx.waitFor(
        '!document.querySelector(".agents-room")',
        2000,
      );
      checks.push(
        assert(
          agentsClosedByButton,
          "Agents & models closes with the close button",
        ),
      );

      // Reopen and verify Escape closes it too.
      await ctx.clickByText(".sidebar__agents-room", "Agents & models");
      await ctx.waitForSelector(".agents-room__panel", 3000);
      await ctx.press("Escape");
      const agentsClosedByEscape = await ctx.waitFor(
        '!document.querySelector(".agents-room")',
        2000,
      );
      checks.push(
        assert(
          agentsClosedByEscape,
          "Agents & models closes with Escape",
        ),
      );

      return { checks };
    },
  },
  {
    id: "light-theme-stage-1440x900",
    title:
      "Light theme applies data-theme=light palette and keeps 4-crow stage invariants",
    async run(ctx) {
      await ctx.seed(
        seedState({
          themeMode: "light",
          layout: "stack",
          lastChannel: "general",
        }),
        { width: 1440, height: 900 },
      );

      const theme = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const root = document.documentElement;
          const rootCs = getComputedStyle(root);
          const bodyCs = getComputedStyle(document.body);
          const sidebar = document.querySelector(".sidebar");
          const sidebarCs = sidebar ? getComputedStyle(sidebar) : null;
          const stage = document.querySelector(".stage");
          const stageCs = stage ? getComputedStyle(stage) : null;
          return {
            dataTheme: root.dataset.theme ?? null,
            attrTheme: root.getAttribute("data-theme"),
            colorScheme: rootCs.colorScheme,
            bgDeep: rootCs.getPropertyValue("--bg-deep").trim(),
            bgGrad1: rootCs.getPropertyValue("--bg-grad-1").trim(),
            textToken: rootCs.getPropertyValue("--text").trim(),
            bodyColor: bodyCs.color,
            bodyBg: bodyCs.backgroundColor,
            sidebarBg: sidebarCs ? sidebarCs.backgroundColor : null,
            stageBg: stageCs ? stageCs.backgroundColor : null,
            storedMode: localStorage.getItem("crew.themeMode.v1"),
          };
        })())`),
      );

      const bgBrightness = parseColorBrightness(theme.bgDeep);
      const bodyTextBrightness = parseColorBrightness(theme.bodyColor);
      const sidebarBrightness = parseColorBrightness(theme.sidebarBg);

      const checks = [
        assert(
          theme.dataTheme === "light" && theme.attrTheme === "light",
          'Light theme sets data-theme="light" on document root',
          {
            dataTheme: theme.dataTheme,
            attrTheme: theme.attrTheme,
            storedMode: theme.storedMode,
          },
        ),
        assert(
          String(theme.colorScheme).includes("light") &&
            bgBrightness > 180 &&
            sidebarBrightness > 180 &&
            bodyTextBrightness < 100,
          "Light theme palette is light background with dark text",
          {
            colorScheme: theme.colorScheme,
            bgDeep: theme.bgDeep,
            bgBrightness,
            sidebarBg: theme.sidebarBg,
            sidebarBrightness,
            bodyColor: theme.bodyColor,
            bodyTextBrightness,
            bgGrad1: theme.bgGrad1,
            textToken: theme.textToken,
          },
        ),
      ];

      const m = await ctx.stageMetrics();
      const c = backdropCoverage(m);
      checks.push(
        assert(m.stage, "stage rendered in light theme", m.stage),
        assert(
          m.frame && m.frame.width > 300 && m.frame.height > 300,
          "VDO stage frame present in light theme",
          m.frame,
        ),
        assert(
          c.ok && c.fills && c.visibleRowsV >= 3.95 && c.visibleCols >= 0.99,
          "light theme backdrop fills stage and shows all 4 crow rows",
          c,
        ),
        assert(
          m.bg &&
            m.stage &&
            m.bg.width > 0 &&
            m.bg.height > 0 &&
            near(m.bg.x, m.stage.x + 16) &&
            near(m.bg.y, m.stage.y + 16) &&
            near(m.bg.right, m.stage.right - 16) &&
            near(m.bg.bottom, m.stage.bottom - 16),
          "light theme backdrop rect matches stage inset (1rem)",
          { bg: m.bg, stage: m.stage },
        ),
        assert(
          m.doc.scrollWidth <= m.viewport.width + 1 &&
            m.controls &&
            m.controls.bottom <= m.viewport.height + 1,
          "no horizontal overflow and controls fit in viewport (light theme)",
          { doc: m.doc, viewport: m.viewport, controls: m.controls },
        ),
        assert(
          m.sidebar &&
            m.chat &&
            m.stage &&
            m.sidebar.right <= m.chat.x + 1 &&
            m.chat.x < m.stage.x &&
            m.chat.right <= m.stage.x + 1,
          "sidebar / chat / stage columns do not overlap (light theme)",
          { sidebar: m.sidebar, chat: m.chat, stage: m.stage },
        ),
      );

      checks.push(
        await ctx.baseline("stage-light-1440x900", ".stage"),
      );

      return { checks };
    },
  },
  {
    id: "stage-narrow-1024x768",
    title:
      "Narrow 1024x768 layout keeps columns non-overlapping and 4-crow backdrop visible",
    async run(ctx) {
      await ctx.seed(
        seedState({ layout: "stack", lastChannel: "general" }),
        { width: 1024, height: 768 },
      );

      const m = await ctx.stageMetrics();
      const c = backdropCoverage(m);
      const checks = [
        assert(
          near(m.viewport.width, 1024) && near(m.viewport.height, 768),
          "narrow viewport is 1024x768",
          m.viewport,
        ),
        assert(
          m.doc.scrollWidth <= m.viewport.width + 1,
          "narrow viewport has no horizontal overflow",
          { doc: m.doc, viewport: m.viewport },
        ),
        assert(
          m.sidebar &&
            m.chat &&
            m.stage &&
            m.sidebar.width > 0 &&
            m.chat.width > 0 &&
            m.stage.width > 0,
          "sidebar, chat, and stage are all rendered at 1024x768",
          { sidebar: m.sidebar, chat: m.chat, stage: m.stage },
        ),
        assert(
          m.sidebar &&
            m.chat &&
            m.stage &&
            m.sidebar.right <= m.chat.x + 1 &&
            m.chat.x < m.stage.x &&
            m.chat.right <= m.stage.x + 1,
          "sidebar / chat / stage columns do not overlap at 1024x768",
          { sidebar: m.sidebar, chat: m.chat, stage: m.stage },
        ),
        assert(
          m.controls && m.controls.bottom <= m.viewport.height + 1,
          "controls fit within viewport height at 1024x768",
          { controls: m.controls, viewport: m.viewport },
        ),
        assert(
          m.stage && m.frame && m.frame.width > 200 && m.frame.height > 200,
          "stage frame present inside narrow stage column",
          { stage: m.stage, frame: m.frame },
        ),
        assert(
          c.ok && c.fills && c.visibleRowsV >= 3.95 && c.visibleCols >= 0.99,
          "narrow viewport backdrop fills stage and shows all 4 crow rows",
          c,
        ),
      ];

      return { checks };
    },
  },
];

/**
 * Visual baseline coverage for high-risk UI surfaces beyond the stage:
 * chat cards (text, shared image, AI image), the Settings appearance
 * section, and the build-room project form in the CodePanel.
 * All data is fake/local.
 */
import { assert, seedState } from "../lib.mjs";

// 96x52 WebP (src/assets/brand/slot-1.webp, 438 bytes) as a tiny data URL.
// Accepted by isValidStoredImage (data:image/…, under 60k chars).
const IMAGE_DATA_URL =
  "data:image/webp;base64,UklGRq4BAABXRUJQVlA4IKIBAADwCwCdASpgADQAPtVmplEoJSMjprM7WQAaiWcAzYgMIgLb5GWG7Yd3kNwZ/2lhH8kyiofU/Z8iFAnTbZQ4F/4Oc0PISvHQWT+ZC+QZqW1jADDBsHQNU4uwnBNkHrYVpYkwnMaIT8A14AD++frOrQAFMQQnQZDU5+ASw7vQPSoPnvqOBKC/60cZKsxEJeA7mkC09BwWsukHHeJ/IHzczcG192Z2Xhx/InSu0fWB0tfkdyMS8+VJgplh5jOihB89DbqKsNbFha/sXjc8V1NoMjChw/UstgEKNBFITbxrdhWizrJTrGPUc5eoGUhetfRWxFDMvi0n5P7hR3mNrpcnQkvUVmX7IGm3havSzeNpZGQPnd3oiu0cpCEEXpFmPnpcuQckxmZMHmhDg6jbKFFahkvzgMwObBAfsP8ulGip/YL4m+HIg7a3bPOw/4yd98JTrrN68886iNVhQMTsmglQYj0cURsLSk0HvhTsaKMSfDxRpTU7v1jlCHeQg4JMvhN8kdYnpTUK6BeZgY1IZ+PS6NdyCJHFB9G8fDWGb+oTFQSlXkAA";

const CHANNEL_KEY = "qa-crew:general";
const FIXED_TIME = Date.UTC(2026, 0, 15, 18, 30);

const SEEDED_PROJECT = {
  repoUrl: "https://github.com/example/sample-app",
  defaultBranch: "main",
  buildCommand: "npm run build",
  outputDir: "dist",
  verifyCommand: "npm test",
  updatedAt: 1760000000000,
};

function seedCodeRoom(extra = {}) {
  const channels = [
    { id: "general", name: "General", mode: "video" },
    { id: "voice", name: "Voice", mode: "voice" },
    { id: "afk", name: "AFK", mode: "idle" },
    {
      id: "dev",
      name: "Build Room",
      mode: "code",
      project: { ...SEEDED_PROJECT },
    },
  ];
  return seedState({ ...extra, channels });
}

export default [
  {
    id: "visual-chat-cards-1440x900",
    title:
      "Visual: chat message list with text, shared image, and AI image cards",
    async run(ctx) {
      const messages = [
        {
          id: 301,
          text: "Game night pics are in!",
          from: "Maya",
          self: false,
          time: FIXED_TIME,
        },
        {
          id: 302,
          text: "",
          from: "Maya",
          self: false,
          time: FIXED_TIME + 1000,
          image: IMAGE_DATA_URL,
          imageName: "cabin.webp",
        },
        {
          id: 303,
          text: "",
          from: "Alex",
          self: true,
          time: FIXED_TIME + 2000,
          image: IMAGE_DATA_URL,
          imageName: "ai-crow.webp",
          aiImage: {
            prompt: "A cozy crow wearing headphones in warm studio light",
            connection: "Local ComfyUI",
            model: "sdxl-turbo",
          },
        },
      ];
      await ctx.seed(
        seedState({
          layout: "stack",
          lastChannel: "general",
          chatHistory: { [CHANNEL_KEY]: messages },
        }),
        { width: 1440, height: 900 },
      );

      const cardRendered = await ctx.waitForSelector(".chat__media", 4000);
      const imgsLoaded = await ctx.waitFor(
        `(() => {
          const imgs = [...document.querySelectorAll(".chat .chat__img")];
          return imgs.length >= 2 && imgs.every((img) => img.complete && img.naturalWidth > 0);
        })()`,
        5000,
      );

      const m = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const r = (el) => {
            if (!el) return null;
            const b = el.getBoundingClientRect();
            return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height };
          };
          const list = document.querySelector(".chat__messages");
          const chat = document.querySelector(".chat");
          const imgs = [...document.querySelectorAll(".chat .chat__img")];
          return {
            list: r(list),
            chat: r(chat),
            msgCount: document.querySelectorAll(".chat__msg").length,
            mediaCount: document.querySelectorAll(".chat__media").length,
            aigenCount: document.querySelectorAll(".chat__media--aigen").length,
            imgsLoaded:
              imgs.length >= 2 &&
              imgs.every((img) => img.complete && img.naturalWidth > 0),
            listScrollWidth: list ? list.scrollWidth : null,
            listClientWidth: list ? list.clientWidth : null,
            docScrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          };
        })())`),
      );

      const checks = [
        assert(
          cardRendered &&
            m.msgCount === 3 &&
            m.mediaCount === 2 &&
            m.aigenCount === 1,
          "chat renders seeded text, shared image, and AI image cards",
          {
            cardRendered,
            msgCount: m.msgCount,
            mediaCount: m.mediaCount,
            aigenCount: m.aigenCount,
          },
        ),
        assert(
          imgsLoaded && m.imgsLoaded,
          "chat card images loaded with natural dimensions",
          { imgsLoaded: m.imgsLoaded },
        ),
        assert(
          m.list &&
            m.chat &&
            m.list.width > 0 &&
            m.list.height > 0 &&
            m.list.left >= m.chat.left - 1 &&
            m.list.right <= m.chat.right + 1,
          "chat message list fits inside its column",
          { list: m.list, chat: m.chat },
        ),
        assert(
          m.listScrollWidth !== null &&
            m.listClientWidth !== null &&
            m.listScrollWidth <= m.listClientWidth + 1 &&
            m.docScrollWidth <= m.innerWidth + 1,
          "no horizontal overflow in chat message list or page",
          {
            listScrollWidth: m.listScrollWidth,
            listClientWidth: m.listClientWidth,
            docScrollWidth: m.docScrollWidth,
            innerWidth: m.innerWidth,
          },
        ),
      ];

      checks.push(
        await ctx.baseline(
          "visual-chat-cards-1440x900",
          ".chat__messages",
          "chat message list crop matches baseline",
          // Small text crops vary slightly with host FreeType/font hinting
          // (CI Ubuntu vs local); allow sub-pixel anti-aliasing drift.
          { thresholdPct: 0.6 },
        ),
      );
      return { checks };
    },
  },
  {
    id: "visual-settings-appearance-1440x900",
    title:
      "Visual: Settings popup appearance section (accent, theme, 24-hour time)",
    async run(ctx) {
      await ctx.seed(
        seedState({ layout: "stack", lastChannel: "general" }),
        { width: 1440, height: 900 },
      );

      await ctx.clickByText("button", "Settings");
      const opened = await ctx.waitForSelector(
        '.settings-popup[role="dialog"][aria-label="Settings"]',
        3000,
      );
      await ctx.clickByText(".settings-nav-btn", "Appearance", {
        exact: true,
      });
      const sectionVisible = await ctx.waitFor(
        `(() => {
          const scroller = document.querySelector(".settings-scroll");
          const el = document.getElementById("settings-section-appearance");
          if (!scroller || !el) return false;
          const sr = scroller.getBoundingClientRect();
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.top >= sr.top - 1 && r.bottom <= sr.bottom + 1;
        })()`,
        2500,
      );
      await ctx.sleep(150);

      const m = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const r = (el) => {
            if (!el) return null;
            const b = el.getBoundingClientRect();
            return { x: b.x, y: b.y, left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height };
          };
          const popup = document.querySelector(".settings-popup");
          const section = document.getElementById("settings-section-appearance");
          const popupRect = r(popup);
          return {
            popup: popupRect,
            popupFits: Boolean(
              popupRect &&
                popupRect.left >= -1 &&
                popupRect.right <= window.innerWidth + 1 &&
                popupRect.top >= -1 &&
                popupRect.bottom <= window.innerHeight + 1,
            ),
            popupIframes: document.querySelectorAll(".settings-popup iframe").length,
            section: r(section),
            themeModes: document.querySelectorAll(
              '#settings-section-appearance [aria-label="Theme mode"] button[role="radio"]',
            ).length,
            accents: document.querySelectorAll(
              '#settings-section-appearance [aria-label="Accent color"] button[role="radio"]',
            ).length,
            docScrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          };
        })())`),
      );

      const checks = [
        assert(opened, "Settings dialog opens from sidebar footer"),
        assert(
          sectionVisible &&
            m.section &&
            m.section.width > 0 &&
            m.section.height > 0 &&
            m.themeModes === 3 &&
            m.accents > 0,
          "Appearance section renders theme, accent, and time controls",
          {
            sectionVisible,
            section: m.section,
            themeModes: m.themeModes,
            accents: m.accents,
          },
        ),
        assert(
          m.popupFits && m.popupIframes === 0,
          "Settings popup fits inside viewport and contains no iframe",
          {
            popup: m.popup,
            popupFits: m.popupFits,
            popupIframes: m.popupIframes,
          },
        ),
        assert(
          m.docScrollWidth <= m.innerWidth + 1,
          "no horizontal page overflow with Settings open",
          { docScrollWidth: m.docScrollWidth, innerWidth: m.innerWidth },
        ),
      ];

      checks.push(
        await ctx.baseline(
          "visual-settings-appearance-1440x900",
          "#settings-section-appearance",
          "Settings appearance section crop matches baseline",
        ),
      );
      return { checks };
    },
  },
  {
    id: "visual-code-panel-1440x900",
    title:
      "Visual: CodePanel Project tab saved summary and edit form with saved config",
    async run(ctx) {
      await ctx.seed(
        seedCodeRoom({ layout: "stack", lastChannel: "dev" }),
        // Taller, so the whole form fits above the control bar in any font.
        { width: 1440, height: 1000 },
      );

      const panelPresent = await ctx.waitForSelector(".codepanel", 4000);
      await ctx.click('.codepanel__main-tab[data-tab="project"]');
      const summaryPresent = await ctx.waitForSelector(
        ".codepanel__project-summary",
        3000,
      );
      const summaryText = await ctx.evaluate(
        `(document.querySelector(".codepanel__project-summary")?.textContent || "").replace(/\\s+/g, " ").trim()`,
      );
      await ctx.click(".codepanel__project-edit");
      const detailsPresent = await ctx.waitForSelector(
        ".codepanel__project form",
        3000,
      );

      const m = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const r = (el) => {
            if (!el) return null;
            const b = el.getBoundingClientRect();
            return { x: b.x, y: b.y, left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height };
          };
          const panelEl = document.querySelector(".codepanel");
          const details = document.querySelector(".codepanel__project");
          if (details) {
            details.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
            // System fonts above the form differ per computer: start it on a
            // whole pixel, or its text is drawn differently.
            const top = details.getBoundingClientRect().top;
            details.style.position = "relative";
            details.style.top = (Math.round(top) - top) + "px";
          }
          const panel = r(panelEl);
          const detailsRect = r(details);
          const values = [...document.querySelectorAll(".codepanel__project form input")].map(
            (el) => el.value,
          );
          return {
            panel,
            details: detailsRect,
            detailsInsidePanel: Boolean(
              detailsRect &&
                panel &&
                detailsRect.left >= panel.left - 1 &&
                detailsRect.right <= panel.right + 1,
            ),
            detailsFitsViewport: Boolean(
              detailsRect &&
                detailsRect.left >= -1 &&
                detailsRect.right <= window.innerWidth + 1 &&
                detailsRect.top >= -1 &&
                detailsRect.bottom <= window.innerHeight + 1,
            ),
            detailsOpen: Boolean(details?.querySelector("form")),
            detailsIframes: details ? details.querySelectorAll("iframe").length : null,
            detailsScrollWidth: details ? details.scrollWidth : null,
            detailsClientWidth: details ? details.clientWidth : null,
            values,
            docScrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          };
        })())`),
      );

      const checks = [
        assert(
          panelPresent &&
            summaryPresent &&
            summaryText.includes(SEEDED_PROJECT.repoUrl) &&
            summaryText.includes(SEEDED_PROJECT.buildCommand) &&
            summaryText.includes(SEEDED_PROJECT.outputDir),
          "Project tab shows compact saved project summary",
          { panelPresent, summaryPresent, summaryText },
        ),
        assert(
          detailsPresent &&
            m.detailsOpen &&
            m.values.length === 5 &&
            m.values[0] === SEEDED_PROJECT.repoUrl &&
            m.values[1] === SEEDED_PROJECT.defaultBranch &&
            m.values[2] === SEEDED_PROJECT.buildCommand &&
            m.values[3] === SEEDED_PROJECT.outputDir &&
            m.values[4] === SEEDED_PROJECT.verifyCommand,
          "Edit project opens form with saved config",
          { detailsPresent, detailsOpen: m.detailsOpen, values: m.values },
        ),
        assert(
          m.details &&
            m.detailsInsidePanel &&
            m.detailsFitsViewport &&
            m.detailsIframes === 0,
          "project form crop stays inside panel and viewport without iframes",
          {
            details: m.details,
            panel: m.panel,
            detailsInsidePanel: m.detailsInsidePanel,
            detailsFitsViewport: m.detailsFitsViewport,
            detailsIframes: m.detailsIframes,
          },
        ),
        assert(
          m.detailsScrollWidth !== null &&
            m.detailsClientWidth !== null &&
            m.detailsScrollWidth <= m.detailsClientWidth + 1 &&
            m.docScrollWidth <= m.innerWidth + 1,
          "no horizontal overflow in CodePanel project form or page",
          {
            detailsScrollWidth: m.detailsScrollWidth,
            detailsClientWidth: m.detailsClientWidth,
            docScrollWidth: m.docScrollWidth,
            innerWidth: m.innerWidth,
          },
        ),
      ];

      checks.push(
        await ctx.baseline(
          "visual-code-panel-1440x900",
          ".codepanel__project",
          "CodePanel project form crop matches baseline",
        ),
      );
      return { checks };
    },
  },
];

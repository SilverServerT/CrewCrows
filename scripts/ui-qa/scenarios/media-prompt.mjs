/**
 * One-time mic/camera join prompt: media always starts off, the prompt asks
 * once on the first voice/video join per device, and "Keep everything off"
 * persists so it never returns; idle rooms never show it.
 */
import { assert, seedState } from "../lib.mjs";

export default [
  {
    id: "media-prompt-one-time",
    title:
      "First voice/video join asks to turn on mic/camera while media stays off; Keep everything off persists and hides it after reload",
    async run(ctx) {
      await ctx.seed(
        seedState({
          layout: "stack",
          lastChannel: "general",
          mediaPromptUnanswered: true,
        }),
        { width: 1440, height: 900 },
      );

      const promptShown = await ctx.waitForSelector(".media-prompt", 5000);
      const snapshot = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const card = document.querySelector(".media-prompt");
          const mic = document.querySelector(".controls button[data-tooltip*='microphone'], .controls button[aria-label*='microphone']");
          const cam = document.querySelector(".controls button[aria-label='Camera on'], .controls button[aria-label='Camera off']");
          return {
            present: Boolean(card),
            role: card ? card.getAttribute("role") : null,
            title: card ? (card.querySelector(".media-prompt__title")?.textContent || "").trim() : "",
            buttons: card
              ? [...card.querySelectorAll("button")].map((b) => (b.textContent || "").trim())
              : [],
            micLabel: mic ? mic.getAttribute("aria-label") : null,
            camLabel: cam ? cam.getAttribute("aria-label") : null,
            stored: localStorage.getItem("crew.mediaPrompt.v1"),
          };
        })())`),
      );
      const checks = [
        assert(
          promptShown &&
            snapshot.present &&
            snapshot.role === "dialog" &&
            snapshot.title === "Microphone & camera",
          "One-time mic/camera prompt appears on first video join",
          { promptShown, snapshot },
        ),
        assert(
          snapshot.buttons.includes("Turn on mic") &&
            snapshot.buttons.includes("Turn on camera") &&
            snapshot.buttons.includes("Keep everything off"),
          "Prompt offers mic, camera, and keep-off choices",
          { buttons: snapshot.buttons },
        ),
        assert(
          snapshot.micLabel === "Turn microphone on" &&
            snapshot.camLabel === "Camera on" &&
            snapshot.stored === null,
          "Media stays off until the user chooses; prompt not yet marked answered",
          {
            micLabel: snapshot.micLabel,
            camLabel: snapshot.camLabel,
            stored: snapshot.stored,
          },
        ),
      ];

      await ctx.clickByText(".media-prompt button", "Keep everything off", {
        exact: true,
      });
      const dismissed = await ctx.waitFor(
        `!document.querySelector(".media-prompt")`,
        3000,
      );
      const storedRaw = await ctx.evaluate(
        `localStorage.getItem("crew.mediaPrompt.v1")`,
      );
      let stored = null;
      try {
        stored = JSON.parse(storedRaw);
      } catch {}
      checks.push(
        assert(
          dismissed &&
            stored &&
            stored.v === 1 &&
            stored.answered === true &&
            typeof stored.answeredAt === "number",
          "Keep everything off dismisses the prompt and persists the answer",
          { dismissed, stored },
        ),
      );

      await ctx.cdp.send("Page.reload");
      const shellAgain = await ctx.waitFor(
        `document.readyState === "complete" && Boolean(document.querySelector(".shell"))`,
        8000,
      );
      const activeAgain = await ctx.waitFor(
        `Boolean(document.querySelector(".sidebar .channel--active"))`,
        5000,
      );
      const promptAfterReload = await ctx.evaluate(
        `Boolean(document.querySelector(".media-prompt"))`,
      );
      checks.push(
        assert(
          shellAgain && activeAgain && !promptAfterReload,
          "Prompt is not shown again after reload (asked once per device)",
          { shellAgain, activeAgain, promptAfterReload },
        ),
      );

      return { checks };
    },
  },
  {
    id: "media-prompt-idle-hidden",
    title: "Idle (AFK) room never shows the mic/camera prompt",
    async run(ctx) {
      await ctx.seed(
        seedState({
          layout: "stack",
          lastChannel: "afk",
          mediaPromptUnanswered: true,
        }),
        { width: 1440, height: 900 },
      );
      const shell = await ctx.waitForSelector(".shell", 6000);
      const activeIdle = await ctx.waitFor(
        `Boolean(document.querySelector(".sidebar .channel--active")?.textContent?.includes("AFK"))`,
        4000,
      );
      const promptPresent = await ctx.evaluate(
        `Boolean(document.querySelector(".media-prompt"))`,
      );
      const stored = await ctx.evaluate(
        `localStorage.getItem("crew.mediaPrompt.v1")`,
      );
      return {
        checks: [
          assert(
            shell && activeIdle && !promptPresent && stored === null,
            "Idle room joins without the mic/camera prompt",
            { shell, activeIdle, promptPresent, stored },
          ),
        ],
      };
    },
  },
];

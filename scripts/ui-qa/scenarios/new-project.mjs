/**
 * "New project" in a build room. The native folder window is never opened:
 * the base folder choice is written into the isolated profile, as main would
 * remember it, and "Choose…" is never clicked.
 */
import fs from "node:fs";
import path from "node:path";
import { assert, seedState } from "../lib.mjs";

const DIALOG = '.new-project-popup[role="dialog"]';
const INPUT = `${DIALOG} input`;
const SUBMIT = `${DIALOG} button[type=submit]`;

const textOf = (ctx, selector) =>
  ctx.evaluate(
    `(document.querySelector(${JSON.stringify(selector)})?.textContent || "").replace(/\\s+/g, " ").trim()`,
  );

const shows = (ctx, selector, part) =>
  ctx.waitFor(
    `(document.querySelector(${JSON.stringify(selector)})?.textContent || "").includes(${JSON.stringify(part)})`,
    4000,
  );

/** A real Enter: only one that carries its character submits a form. */
async function pressEnter(ctx) {
  const key = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 };
  await ctx.cdp.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    text: "\r",
    ...key,
  });
  await ctx.cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
}

async function openPopup(ctx) {
  // The panel can still shift while the room connects, so a click may miss.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await ctx.sleep(300);
    await ctx.click(".codepanel__new-project");
    if (await ctx.waitForSelector(DIALOG, 1500)) return;
  }
  throw new Error("New project popup did not open");
}

export default [
  {
    id: "new-project-1440x900",
    title: "New project: popup, folder preview, errors, create and bind",
    async run(ctx) {
      const userData = path.join(ctx.home, ".config", "crewcrows");
      const base = path.join(ctx.home, "projects");
      const setting = path.join(userData, "newproject.json");
      fs.mkdirSync(path.join(base, "Taken"), { recursive: true });
      fs.rmSync(setting, { force: true });
      fs.rmSync(path.join(userData, "projectbinds.json"), { force: true });
      await ctx.seed(
        seedState({
          layout: "stack",
          lastChannel: "dev",
          channels: [
            { id: "general", name: "General", mode: "video" },
            { id: "dev", name: "Build Room", mode: "code" },
          ],
        }),
        { width: 1440, height: 900 },
      );
      await ctx.click('.codepanel__main-tab[data-tab="project"]');
      const checks = [];
      checks.push(
        assert(
          await ctx.waitForSelector(".codepanel__new-project", 3000),
          "unbound room without a repo address offers New project",
        ),
      );

      await openPopup(ctx);
      await ctx.fill(INPUT, "My QA App");
      checks.push(
        assert(
          await shows(ctx, `${DIALOG} .new-project-folder`, "My-QA-App"),
          "popup previews the folder name",
        ),
      );
      checks.push(
        assert(
          (await textOf(ctx, `${DIALOG} .new-project-choose`)) === "Choose…",
          "without a base folder the button says Choose",
        ),
      );
      await pressEnter(ctx);
      checks.push(
        assert(
          await shows(ctx, `${DIALOG} .codepanel__error`, "base folder first"),
          "Enter without a base folder explains what is missing",
        ),
      );
      await ctx.press("Escape");
      checks.push(
        assert(
          await ctx.waitFor(`!document.querySelector('.new-project-popup')`, 3000),
          "Escape closes the popup",
        ),
      );

      fs.writeFileSync(setting, JSON.stringify({ base: fs.realpathSync(base) }));
      await openPopup(ctx);
      await ctx.fill(INPUT, "Taken");
      await shows(ctx, `${DIALOG} .new-project-base`, "projects");
      const popup = await textOf(ctx, DIALOG);
      checks.push(
        assert(
          popup.includes("Base folder: projects") &&
            popup.includes("Change…") &&
            !popup.includes(ctx.home),
          "popup names the base folder without its path",
          { popup },
        ),
      );
      await ctx.click(SUBMIT);
      checks.push(
        assert(
          await shows(ctx, `${DIALOG} .codepanel__error`, "already exists"),
          "an existing folder is refused in plain words",
        ),
      );

      await ctx.fill(INPUT, "My QA App");
      await shows(ctx, `${DIALOG} .new-project-folder`, "My-QA-App");
      await ctx.artifact("new-project-popup");
      await ctx.click(SUBMIT);
      const bound = await shows(ctx, ".codepanel__repo", "My-QA-App · main");
      checks.push(
        assert(bound, "room shows the new repo on main", {
          row: await textOf(ctx, ".codepanel__repo"),
        }),
      );
      checks.push(
        assert(
          await shows(ctx, ".codepanel__local-only", "only on this computer"),
          "note says the project is only on this computer",
        ),
      );
      checks.push(
        assert(
          fs.existsSync(path.join(base, "My-QA-App", ".git", "HEAD")) &&
            fs.readdirSync(path.join(base, "Taken")).length === 0,
          "project made in the base folder, existing folder untouched",
        ),
      );

      // For comparison by eye with the popup above.
      await ctx.clickByText(".section-add-btn", "+ Room");
      await ctx.waitForSelector('[role="dialog"][aria-label="New room"]', 3000);
      await ctx.artifact("new-project-compare-new-room");
      await ctx.press("Escape");
      return { checks };
    },
  },
];

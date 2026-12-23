/**
 * Skill library settings UI: clear 3-step setup flow, no-network validation
 * errors, token field never echoes a saved secret, and off/empty states.
 */
import { assert, seedState } from "../lib.mjs";

async function openSkillsSection(ctx) {
  await ctx.seed(seedState({ layout: "stack", lastChannel: "general" }), {
    width: 1440,
    height: 900,
  });
  await ctx.clickByText("button", "Settings");
  const opened = await ctx.waitForSelector(
    '.settings-popup[role="dialog"][aria-label="Settings"]',
    3000,
  );
  const navExists = await ctx.evaluate(
    `[...document.querySelectorAll(".settings-nav-btn")].some(
      (el) => (el.textContent || "").trim() === "Skills"
    )`,
  );
  const navIndex = await ctx.evaluate(
    `[...document.querySelectorAll(".settings-nav-btn")].findIndex(
      (el) => (el.textContent || "").trim() === "Skills"
    )`,
  );
  if (navIndex >= 0) await ctx.click(".settings-nav-btn", navIndex);
  const sectionVisible = await ctx.waitFor(
    `(() => {
      const el = document.getElementById("settings-section-skills");
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    })()`,
    3000,
  );
  return { opened, navExists, sectionVisible };
}

export default [
  {
    id: "skills-ui-setup-1440x900",
    title:
      "Settings → Skills shows easy setup guide, repo/branch/token fields, and clear not-set-up state",
    async run(ctx) {
      const { opened, navExists, sectionVisible } = await openSkillsSection(ctx);
      const snap = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const sec = document.getElementById("settings-section-skills");
          if (!sec) return null;
          const text = (el) => (el?.textContent || "").replace(/\\s+/g, " ").trim();
          const guide = sec.querySelector(".skill-library__guide");
          const links = guide
            ? [...guide.querySelectorAll("a")].map((a) => ({
                text: text(a),
                href: a.getAttribute("href"),
                target: a.getAttribute("target"),
              }))
            : [];
          const button = [...sec.querySelectorAll("button")].find((b) =>
            /Save/.test(text(b)),
          );
          const checkbox = sec.querySelector('.skill-library__form input[type="checkbox"]');
          return {
            heading: text(sec.querySelector("h2")),
            explainer: text(sec.querySelector(".connections__hint")),
            guideSummary: text(guide?.querySelector("summary")),
            guideSteps: guide ? guide.querySelectorAll("li").length : 0,
            links,
            repoLabel: text(sec.querySelector('label:has(input[aria-label="Skill repo"]) > span')),
            repoPlaceholder: sec.querySelector('input[aria-label="Skill repo"]')?.getAttribute("placeholder"),
            branch: sec.querySelector('input[aria-label="Skill branch"]')?.value,
            tokenType: sec.querySelector('input[aria-label="Skill repo token"]')?.getAttribute("type"),
            checkboxChecked: checkbox ? checkbox.checked : null,
            checkboxLabel: text(
              checkbox?.closest("label")?.querySelector("span"),
            ),
            buttonText: text(button),
            status: text(sec.querySelector(".skill-library__status")),
            docWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          };
        })())`),
      );

      const checks = [
        assert(opened && navExists && sectionVisible, "Settings nav opens the Skills section", {
          opened,
          navExists,
          sectionVisible,
        }),
        assert(
          snap &&
            snap.heading === "Skill library" &&
            /Optional reusable AI playbooks/.test(snap.explainer) &&
            /Read-only/.test(snap.explainer),
          "Skill library heading and plain-language read-only explainer render",
          { heading: snap?.heading, explainer: snap?.explainer },
        ),
        assert(
          snap?.guideSummary === "How to set up a skill repo (3 steps)" &&
            snap.guideSteps === 3 &&
            snap.links.some(
              (l) =>
                l.href === "https://github.com/lanyijianke/AnySkill/generate" &&
                l.target === "_blank",
            ) &&
            snap.links.some(
              (l) =>
                l.href === "https://github.com/settings/personal-access-tokens/new" &&
                l.target === "_blank",
            ),
          "3-step guide links to AnySkill repo template and GitHub fine-grained token page",
          { summary: snap?.guideSummary, steps: snap?.guideSteps, links: snap?.links },
        ),
        assert(
          snap?.repoLabel === "GitHub repo (owner/repo)" &&
            snap.repoPlaceholder === "yourname/my-skills" &&
            snap.branch === "main" &&
            snap.tokenType === "password" &&
            snap.checkboxChecked === false &&
            /Enable skill library/.test(snap.checkboxLabel || "") &&
            snap.buttonText === "Save",
          "Repo, branch, password token field, enable toggle, and primary action render",
          {
            repoLabel: snap?.repoLabel,
            branch: snap?.branch,
            tokenType: snap?.tokenType,
            checkboxChecked: snap?.checkboxChecked,
            buttonText: snap?.buttonText,
          },
        ),
        assert(
          /Not set up yet/.test(snap?.status || "") &&
            snap.docWidth <= snap.innerWidth + 1,
          "Not-set-up state is clear and settings has no horizontal overflow",
          { status: snap?.status, docWidth: snap?.docWidth, innerWidth: snap?.innerWidth },
        ),
      ];
      return { checks };
    },
  },
  {
    id: "skills-ui-validation-1440x900",
    title:
      "Skill library validates repo and token in the UI without network calls, and token input clears after save",
    async run(ctx) {
      const { sectionVisible } = await openSkillsSection(ctx);
      const checks = [
        assert(sectionVisible, "Skills section visible for validation flow"),
      ];

      // Enabling with an empty repo is blocked client-side with a clear hint.
      await ctx.click('.skill-library__form input[type="checkbox"]');
      await ctx.waitFor(
        `document.querySelector('.skill-library__form input[type="checkbox"]')?.checked === true`,
        1500,
      );
      await ctx.clickByText(".skill-library__form button", "Save", {
        exact: true,
      });
      const emptyError = await ctx.waitFor(
        `Boolean(document.querySelector("#settings-section-skills .gate__error"))`,
        2500,
      );
      const emptyErrorText = await ctx.evaluate(
        `(document.querySelector("#settings-section-skills .gate__error")?.textContent || "").trim()`,
      );
      checks.push(
        assert(
          emptyError && /owner\/my-skills/.test(emptyErrorText),
          "Enable with empty repo shows actionable repo hint without syncing",
          { emptyError, emptyErrorText },
        ),
      );

      // Invalid repo format is rejected by main before any network request.
      await ctx.fill('input[aria-label="Skill repo"]', "bad repo");
      const btnText = await ctx.evaluate(
        `[...document.querySelectorAll("#settings-section-skills button")].find((b) => /Save/.test(b.textContent || ""))?.textContent?.trim()`,
      );
      const btnIndex = await ctx.evaluate(
        `[...document.querySelectorAll("#settings-section-skills button")].findIndex((b) => /Save/.test(b.textContent || ""))`,
      );
      await ctx.click("#settings-section-skills button", btnIndex);
      const badRepoWait = await ctx.waitFor(
        `(() => {
          const err = document.querySelector("#settings-section-skills .gate__error");
          return Boolean(err && /owner\\/my-skills/.test(err.textContent || ""));
        })()`,
        3000,
      );
      const badRepoError = await ctx.evaluate(
        `(document.querySelector("#settings-section-skills .gate__error")?.textContent || "").trim()`,
      );
      checks.push(
        assert(
          badRepoWait && /owner\/my-skills/.test(badRepoError),
          "Invalid repo format shows friendly validation error (no network)",
          { btnText, badRepoError },
        ),
      );

      // Valid repo + token with whitespace is rejected before sealing/syncing.
      await ctx.fill('input[aria-label="Skill repo"]', "owner/my-skills");
      await ctx.fill('input[aria-label="Skill repo token"]', "bad token");
      await ctx.click("#settings-section-skills button", btnIndex);
      const badTokenWait = await ctx.waitFor(
        `(() => {
          const err = document.querySelector("#settings-section-skills .gate__error");
          return Boolean(err && /token/i.test(err.textContent || ""));
        })()`,
        3000,
      );
      const badTokenError = await ctx.evaluate(
        `(document.querySelector("#settings-section-skills .gate__error")?.textContent || "").trim()`,
      );
      checks.push(
        assert(
          badTokenWait && /token/i.test(badTokenError),
          "Invalid token format shows friendly error (no network)",
          { badTokenError },
        ),
      );

      // Disable + clear fields + Save stores empty disabled config cleanly.
      await ctx.click('.skill-library__form input[type="checkbox"]');
      await ctx.fill('input[aria-label="Skill repo"]', "");
      await ctx.fill('input[aria-label="Skill repo token"]', "");
      const saveBtnIndex = await ctx.evaluate(
        `[...document.querySelectorAll("#settings-section-skills button")].findIndex((b) => /Save/.test(b.textContent || ""))`,
      );
      await ctx.click("#settings-section-skills button", saveBtnIndex);
      const savedOff = await ctx.waitFor(
        `(() => {
          const status = document.querySelector("#settings-section-skills .skill-library__status");
          return Boolean(status && /Not set up yet/.test(status.textContent || ""));
        })()`,
        3000,
      );
      const tokenValue = await ctx.evaluate(
        `document.querySelector('input[aria-label="Skill repo token"]')?.value`,
      );
      checks.push(
        assert(
          savedOff && tokenValue === "",
          "Saving disabled empty config returns to clean not-set-up state; token input empty",
          { savedOff, tokenValue },
        ),
      );

      return { checks };
    },
  },
  {
    id: "skills-ui-demo-1440x900",
    title:
      "Try demo skills loads 3 built-in AnySkill-style skills with no repo or token and agents can read them",
    async run(ctx) {
      const { sectionVisible } = await openSkillsSection(ctx);
      const checks = [
        assert(sectionVisible, "Skills section visible for demo flow"),
      ];
      const demoVisible = await ctx.waitForSelector(
        ".skill-library__demo button",
        2500,
      );
      await ctx.clickByText(".skill-library__demo button", "Try demo skills", {
        exact: true,
      });
      const demoActive = await ctx.waitFor(
        `(() => {
          const status = document.querySelector("#settings-section-skills .skill-library__status");
          return Boolean(status && /Demo/.test(status.textContent || "") && /3 sample skills/.test(status.textContent || ""));
        })()`,
        4000,
      );
      const demoState = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const sec = document.getElementById("settings-section-skills");
          const text = (el) => (el?.textContent || "").replace(/\\s+/g, " ").trim();
          return {
            notice: text(sec?.querySelector(".skill-library__notice")),
            checkboxChecked: sec?.querySelector('.skill-library__form input[type="checkbox"]')?.checked,
            skills: [...(sec?.querySelectorAll(".skill-library__name") || [])].map(text),
            demoButtonStill: Boolean(sec?.querySelector(".skill-library__demo button")),
          };
        })())`),
      );
      checks.push(
        assert(
          demoVisible && demoActive && demoState.checkboxChecked === true,
          "Try demo skills activates the built-in demo library without a repo or token",
          { demoVisible, demoActive, demoState },
        ),
      );
      checks.push(
        assert(
          demoState.skills.includes("code-review") &&
            demoState.skills.includes("release-notes") &&
            demoState.skills.includes("project-kickoff") &&
            demoState.demoButtonStill === false,
          "Demo status lists the three sample skills and hides the Try demo button",
          { skills: demoState.skills, demoButtonStill: demoState.demoButtonStill },
        ),
      );
      const bridge = JSON.parse(
        await ctx.evaluate(`(async () => {
          try {
            const status = await window.crewDesktop.getSkillLibrary();
            const read = await window.crewDesktop.readSkill("code-review");
            return JSON.stringify({
              enabled: status.enabled,
              demo: status.demo,
              count: status.skills.length,
              readOk: read.ok,
              readName: read.ok ? read.name : null,
              readText: read.ok ? read.text.slice(0, 700) : read.error,
              readCommit: read.ok ? read.commitSha : null,
            });
          } catch (err) {
            return JSON.stringify({ error: String(err) });
          }
        })()`),
      );
      checks.push(
        assert(
          bridge.enabled === true &&
            bridge.demo === true &&
            bridge.count === 3 &&
            bridge.readOk === true &&
            bridge.readName === "code-review" &&
            /repo_build/.test(bridge.readText || "") &&
            bridge.readCommit === "demo",
          "Main-process demo library returns status and readable skill markdown over IPC",
          bridge,
        ),
      );

      // Uncheck Enable and Save clears the demo back to a clean unconfigured state.
      await ctx.click('.skill-library__form input[type="checkbox"]');
      await ctx.waitFor(
        `document.querySelector('.skill-library__form input[type="checkbox"]')?.checked === false`,
        1500,
      );
      const saveIdx = await ctx.evaluate(
        `[...document.querySelectorAll("#settings-section-skills button")].findIndex((b) => /Save/.test(b.textContent || ""))`,
      );
      await ctx.click("#settings-section-skills button", saveIdx);
      const cleared = await ctx.waitFor(
        `(() => {
          const status = document.querySelector("#settings-section-skills .skill-library__status");
          return Boolean(status && /Not set up yet/.test(status.textContent || ""));
        })()`,
        3000,
      );
      const demoAvailableAgain = await ctx.waitForSelector(
        ".skill-library__demo button",
        2000,
      );
      checks.push(
        assert(
          cleared && demoAvailableAgain,
          "Disabling and saving clears demo mode and restores the Try demo option",
          { cleared, demoAvailableAgain },
        ),
      );
      return { checks };
    },
  },
];

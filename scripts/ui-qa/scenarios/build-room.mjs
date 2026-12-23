/**
 * Build-room UI QA scenarios: project edit/validation, agent access
 * toggles, end-to-end build & publish (fake local fixture repo), and
 * creating a code room from the sidebar.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { assert, seedState } from "../lib.mjs";

const SEEDED_PROJECT = {
  repoUrl: "https://github.com/example/sample-app",
  defaultBranch: "main",
  buildCommand: "npm run build",
  outputDir: "dist",
  verifyCommand: "npm test",
  updatedAt: 1760000000000,
};

function seedCodeRoom(extra = {}, project = SEEDED_PROJECT) {
  const channels = [
    { id: "general", name: "General", mode: "video" },
    { id: "voice", name: "Voice", mode: "voice" },
    { id: "afk", name: "AFK", mode: "idle" },
    {
      id: "dev",
      name: "Build Room",
      mode: "code",
      project: { ...project },
    },
  ];
  return seedState({ ...extra, channels });
}

async function openMainTab(ctx, tab) {
  await ctx.click(`.codepanel__main-tab[data-tab="${tab}"]`);
  const ok = await ctx.waitFor(
    `document.querySelector('.codepanel__main-tab[data-tab="${tab}"]')?.getAttribute("aria-selected") === "true"`,
    3000,
  );
  if (!ok) throw new Error(`main tab did not activate: ${tab}`);
}

async function ensureProjectEditOpen(ctx) {
  await openMainTab(ctx, "project");
  const hasForm = await ctx.evaluate(
    `Boolean(document.querySelector(".codepanel__project form"))`,
  );
  if (!hasForm) {
    const editVisible = await ctx.waitForSelector(".codepanel__project-edit", 3000);
    if (!editVisible) throw new Error("Edit project button not found");
    await ctx.click(".codepanel__project-edit");
    const opened = await ctx.waitFor(
      `Boolean(document.querySelector(".codepanel__project form"))`,
      3000,
    );
    if (!opened) throw new Error("project form did not open");
  }
  return hasForm;
}

function readCrew(crews, crewId = "qa-crew") {
  if (!Array.isArray(crews)) return null;
  return crews.find((c) => c && c.id === crewId) ?? null;
}

function devProject(crews) {
  const crew = readCrew(crews);
  if (!crew || !Array.isArray(crew.channels)) return null;
  const dev = crew.channels.find((c) => c && c.id === "dev");
  return dev?.project ?? null;
}

async function readProjectGeometry(ctx) {
  const json = await ctx.evaluate(
    `JSON.stringify((() => {
      const rect = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
      };
      const panel = document.querySelector(".codepanel");
      const details = document.querySelector(".codepanel__project");
      const form = details ? details.querySelector("form") : null;
      return { panel: rect(panel), details: rect(details), form: rect(form) };
    })())`,
  );
  return JSON.parse(json);
}

export default [
  {
    id: "build-room-project-edit-1440x900",
    title:
      "Build room project form validates errors, saves valid edits, and toggles agent access",
    async run(ctx) {
      await ctx.seed(seedCodeRoom({ lastChannel: "dev", layout: "stack" }), {
        width: 1440,
        height: 900,
      });
      const defaultTab = await ctx.evaluate(
        `document.querySelector(".codepanel__main-tab[aria-selected='true']")?.getAttribute("data-tab") || null`,
      );
      await ensureProjectEditOpen(ctx);

      const checks = [];
      checks.push(
        assert(
          defaultTab === "preview",
          "seeded build room defaults to Preview tab",
          { defaultTab },
        ),
      );

      // Invalid repo URL must show an error and leave stored project untouched.
      await ctx.fill(
        ".codepanel__project form input",
        "ftp://not-allowed",
        0,
      );
      await ctx.click(".codepanel__project form button[type=submit]");
      await ctx.waitFor(
        `Boolean(document.querySelector(".codepanel__project .codepanel__error"))`,
        3000,
      );
      const errText = await ctx.evaluate(
        `(document.querySelector(".codepanel__project .codepanel__error")?.textContent || "").trim()`,
      );
      const afterInvalid = devProject(await ctx.readStorage("crew.crews.v1"));
      checks.push(
        assert(
          typeof errText === "string" &&
            errText.length > 0 &&
            /Repo URL/i.test(errText),
          "invalid repo URL shows project form error",
          { errorText: errText },
        ),
      );
      checks.push(
        assert(
          afterInvalid &&
            afterInvalid.repoUrl === SEEDED_PROJECT.repoUrl,
          "invalid save leaves stored room project unchanged",
          afterInvalid,
        ),
      );

      // Valid save updates room metadata with a newer updatedAt.
      await ctx.fill(
        ".codepanel__project form input",
        "https://github.com/example/other-app",
        0,
      );
      await ctx.fill(".codepanel__project form input", "main", 1);
      await ctx.fill(
        ".codepanel__project form input",
        "node build.mjs",
        2,
      );
      await ctx.fill(".codepanel__project form input", "out", 3);
      await ctx.fill(".codepanel__project form input", "npm test", 4);
      await ctx.click(".codepanel__project form button[type=submit]");
      await ctx.waitFor(
        `(() => {
          try {
            const crews = JSON.parse(localStorage.getItem("crew.crews.v1") || "[]");
            const crew = crews.find((c) => c && c.id === "qa-crew");
            const dev = crew && crew.channels && crew.channels.find((c) => c.id === "dev");
            return Boolean(dev && dev.project && dev.project.repoUrl === "https://github.com/example/other-app");
          } catch { return false; }
        })()`,
        4000,
      );
      const saved = devProject(await ctx.readStorage("crew.crews.v1"));
      const summaryAfterSave = await ctx.evaluate(
        `(document.querySelector(".codepanel__project-summary")?.textContent || "").replace(/\\s+/g, " ").trim()`,
      );
      const formAfterSave = await ctx.evaluate(
        `Boolean(document.querySelector(".codepanel__project form"))`,
      );
      const errorAfterSave = await ctx.evaluate(
        `Boolean(document.querySelector(".codepanel__project .codepanel__error"))`,
      );
      checks.push(
        assert(
          saved &&
            saved.repoUrl === "https://github.com/example/other-app" &&
            saved.defaultBranch === "main" &&
            saved.buildCommand === "node build.mjs" &&
            saved.outputDir === "out" &&
            saved.verifyCommand === "npm test" &&
            typeof saved.updatedAt === "number" &&
            saved.updatedAt > 1760000000000,
          "valid save persists edited project and newer updatedAt",
          saved,
        ),
      );
      checks.push(
        assert(
          !errorAfterSave && !formAfterSave &&
            summaryAfterSave.includes("https://github.com/example/other-app") &&
            summaryAfterSave.includes("node build.mjs"),
          "valid save collapses form into updated project summary",
          { errorVisible: errorAfterSave, formAfterSave, summaryAfterSave },
        ),
      );

      // Agent tab: styled ask controls + access checkboxes read -> read+write -> removed.
      await openMainTab(ctx, "agent");
      const askStyling = JSON.parse(
        await ctx.evaluate(
          `JSON.stringify((() => {
            const pick = (el) => {
              if (!el) return null;
              const cs = getComputedStyle(el);
              return {
                bg: cs.backgroundColor,
                border: cs.borderTopWidth,
                radius: parseFloat(cs.borderRadius),
                font: cs.fontFamily,
              };
            };
            return {
              select: pick(document.querySelector(".codepanel__ask select")),
              textarea: pick(document.querySelector(".codepanel__ask textarea")),
            };
          })())`,
        ),
      );
      checks.push(
        assert(
          askStyling.select &&
            askStyling.textarea &&
            askStyling.select.bg !== "rgba(0, 0, 0, 0)" &&
            askStyling.textarea.bg !== "rgba(0, 0, 0, 0)" &&
            askStyling.select.border !== "0px" &&
            askStyling.textarea.border !== "0px" &&
            askStyling.select.radius >= 8 &&
            askStyling.textarea.radius >= 8,
          "Agent tab select and textarea use app field styling",
          askStyling,
        ),
      );

      await ctx.click(".codepanel__access input[type=checkbox]", 0);
      await ctx.waitFor(
        `(() => {
          try {
            const m = JSON.parse(localStorage.getItem("crew.buildroom.access.v1") || "{}");
            return m["qa-crew:dev"] && m["qa-crew:dev"].read === true;
          } catch { return false; }
        })()`,
        3000,
      );
      const accessRead = await ctx.readStorage("crew.buildroom.access.v1");
      checks.push(
        assert(
          accessRead &&
            accessRead["qa-crew:dev"] &&
            accessRead["qa-crew:dev"].read === true &&
            accessRead["qa-crew:dev"].write === false,
          "checking read access stores {read:true, write:false}",
          accessRead,
        ),
      );

      await ctx.click(".codepanel__access input[type=checkbox]", 1);
      await ctx.waitFor(
        `(() => {
          try {
            const m = JSON.parse(localStorage.getItem("crew.buildroom.access.v1") || "{}");
            return m["qa-crew:dev"] && m["qa-crew:dev"].write === true;
          } catch { return false; }
        })()`,
        3000,
      );
      const accessWrite = await ctx.readStorage("crew.buildroom.access.v1");
      checks.push(
        assert(
          accessWrite &&
            accessWrite["qa-crew:dev"] &&
            accessWrite["qa-crew:dev"].read === true &&
            accessWrite["qa-crew:dev"].write === true &&
            accessWrite["qa-crew:dev"].allowRemoteWrite === false,
          "checking write access stores {read:true, write:true, allowRemoteWrite:false}",
          accessWrite,
        ),
      );

      await ctx.click(".codepanel__remote-write input[type=checkbox]");
      await ctx.waitFor(
        `(() => {
          try {
            const m = JSON.parse(localStorage.getItem("crew.buildroom.access.v1") || "{}");
            return m["qa-crew:dev"] && m["qa-crew:dev"].allowRemoteWrite === true;
          } catch { return false; }
        })()`,
        3000,
      );
      const accessRemote = await ctx.readStorage("crew.buildroom.access.v1");
      checks.push(
        assert(
          accessRemote &&
            accessRemote["qa-crew:dev"] &&
            accessRemote["qa-crew:dev"].allowRemoteWrite === true,
          "separate remote-write opt-in is stored only when explicitly checked",
          accessRemote,
        ),
      );

      await ctx.click(".codepanel__access input[type=checkbox]", 0);
      await ctx.waitFor(
        `(() => {
          try {
            const m = JSON.parse(localStorage.getItem("crew.buildroom.access.v1") || "{}");
            const e = m["qa-crew:dev"];
            return !e || (e.read === false && e.write === false);
          } catch { return false; }
        })()`,
        3000,
      );
      const accessOff = await ctx.readStorage("crew.buildroom.access.v1");
      const offEntry =
        accessOff && typeof accessOff === "object"
          ? accessOff["qa-crew:dev"]
          : undefined;
      checks.push(
        assert(
          !offEntry ||
            (offEntry.read === false && offEntry.write === false),
          "unchecking read removes access entry (or clears both flags)",
          accessOff,
        ),
      );

      // Layout: project form stays inside the panel, no horizontal overflow.
      await ensureProjectEditOpen(ctx);
      const geo = await readProjectGeometry(ctx);
      const m = await ctx.stageMetrics();
      checks.push(
        assert(
          geo.panel &&
            geo.details &&
            geo.form &&
            geo.form.width > 0 &&
            geo.form.x >= geo.panel.x - 1 &&
            geo.form.right <= geo.panel.right + 1 &&
            geo.details.x >= geo.panel.x - 1 &&
            geo.details.right <= geo.panel.right + 1,
          "project details and form stay inside .codepanel",
          geo,
        ),
      );
      checks.push(
        assert(
          m.doc.scrollWidth <= m.viewport.width + 1,
          "no horizontal overflow after project edit",
          { doc: m.doc, viewport: m.viewport },
        ),
      );

      return { checks };
    },
  },
  {
    id: "build-room-join-project-1440x900",
    title:
      "Unbound member sees Join this project card with GitHub links, invite copy, and skip/connect persistence",
    async run(ctx) {
      // Guarantee this room is unbound in the isolated profile.
      const userData = path.join(ctx.home, ".config", "crewcrows");
      try {
        fs.rmSync(path.join(userData, "projectbinds.json"), { force: true });
      } catch {}
      const project = {
        repoUrl: "https://github.com/example/team-project",
        defaultBranch: "main",
        buildCommand: "npm run build",
        outputDir: "dist",
        verifyCommand: "npm test",
        updatedAt: 1760000000000,
      };
      await ctx.seed(
        seedCodeRoom({ lastChannel: "dev", layout: "stack" }, project),
        { width: 1440, height: 900 },
      );
      const panelPresent = await ctx.waitForSelector(".codepanel", 4000);
      await openMainTab(ctx, "project");
      const joinVisible = await ctx.waitForSelector(".codepanel__join", 4000);
      const join = JSON.parse(
        await ctx.evaluate(
          `JSON.stringify((() => {
            const card = document.querySelector(".codepanel__join");
            if (!card) return null;
            const buttons = [...card.querySelectorAll("button")].map((b) => ({
              text: (b.textContent || "").replace(/\\s+/g, " ").trim(),
              disabled: Boolean(b.disabled),
            }));
            const links = [...card.querySelectorAll("a")].map((a) => ({
              text: (a.textContent || "").replace(/\\s+/g, " ").trim(),
              href: a.getAttribute("href"),
              target: a.getAttribute("target"),
              rel: a.getAttribute("rel") || "",
            }));
            const r = card.getBoundingClientRect();
            const panel = document.querySelector(".codepanel").getBoundingClientRect();
            return {
              text: (card.textContent || "").replace(/\\s+/g, " ").trim(),
              urlText: (card.querySelector(".codepanel__join-url")?.textContent || "").trim(),
              buttons,
              links,
              insidePanel: r.left >= panel.left - 1 && r.right <= panel.right + 1,
              presence: Boolean(document.querySelector(".codepanel__presence")),
              repoRowText: (document.querySelector(".codepanel__repo")?.textContent || "").replace(/\\s+/g, " ").trim(),
            };
          })())`,
        ),
      );

      const hasButton = (label) =>
        Boolean(join?.buttons.some((b) => b.text.includes(label)));
      const repoLink = join?.links.find((l) =>
        /Open on GitHub/.test(l.text),
      );
      const accessLink = join?.links.find((l) =>
        /Manage collaborators on GitHub/.test(l.text),
      );
      const checks = [];
      checks.push(
        assert(
          panelPresent &&
            joinVisible &&
            join &&
            join.urlText === project.repoUrl &&
            join.text.includes("Join this project"),
          "unbound member sees Join this project card with repo URL",
          { panelPresent, joinVisible, join },
        ),
      );
      checks.push(
        assert(
          hasButton("Clone repo…") &&
            hasButton("Use existing folder…") &&
            hasButton("Skip — just here for chat & audio") &&
            hasButton("Copy crew invite") &&
            !join.buttons.find((b) => b.text.includes("Clone repo…"))?.disabled,
          "Join card shows clone, existing folder, skip, and invite controls",
          { buttons: join?.buttons },
        ),
      );
      checks.push(
        assert(
          repoLink &&
            repoLink.href === "https://github.com/example/team-project" &&
            repoLink.target === "_blank" &&
            /noopener/.test(repoLink.rel) &&
            /noreferrer/.test(repoLink.rel),
          "Open on GitHub link is safe external https with target/rel",
          repoLink,
        ),
      );
      checks.push(
        assert(
          accessLink &&
            accessLink.href ===
              "https://github.com/example/team-project/settings/access" &&
            accessLink.target === "_blank" &&
            /noopener/.test(accessLink.rel) &&
            /noreferrer/.test(accessLink.rel),
          "GitHub collaborators helper links to repo settings/access safely",
          accessLink,
        ),
      );
      checks.push(
        assert(
          join &&
            /CrewCrows never stores git credentials/.test(join.text) &&
            /They join the crew, open this room, clone\/bind the repo/.test(
              join.text,
            ) &&
            join.presence &&
            /No local repo bound on this device/.test(join.repoRowText),
          "Join card keeps presence/repo row and shows access + invite guidance",
          join && { presence: join.presence, repoRow: join.repoRowText },
        ),
      );

      // Copy crew invite: button label switches to Copied! briefly.
      await ctx.click(".codepanel__join-copy");
      const copied = await ctx.waitFor(
        `(document.querySelector(".codepanel__join-copy")?.textContent || "").includes("Copied!")`,
        2500,
      );
      checks.push(
        assert(copied, "Copy crew invite shows brief Copied! state", { copied }),
      );

      // Skip hides the card for this room on this device and persists.
      await ctx.clickByText(
        ".codepanel__join button",
        "Skip — just here for chat & audio",
      );
      const skipped = await ctx.waitFor(
        `!document.querySelector(".codepanel__join") && Boolean(document.querySelector(".codepanel__connect-repo"))`,
        3000,
      );
      const skipMap = await ctx.readStorage("crew.projectJoinSkip.v1");
      const skipNotice = await ctx.evaluate(
        `(document.querySelector(".codepanel__join-skip")?.textContent || "").replace(/\\s+/g, " ").trim()`,
      );
      checks.push(
        assert(
          skipped &&
            skipMap &&
            skipMap["qa-crew:dev"] === true &&
            /No local repo bound — chat and audio still work\./.test(
              skipNotice,
            ) &&
            /Connect repo/.test(skipNotice),
          "Skip hides Join card, persists crew.projectJoinSkip.v1, and shows subtle notice",
          { skipped, skipMap, skipNotice },
        ),
      );

      // Connect repo clears the skip flag and reopens the Join card.
      await ctx.click(".codepanel__connect-repo");
      const reopened = await ctx.waitFor(
        `Boolean(document.querySelector(".codepanel__join")) && !document.querySelector(".codepanel__join-skip")`,
        3000,
      );
      const skipAfter = await ctx.readStorage("crew.projectJoinSkip.v1");
      checks.push(
        assert(
          reopened &&
            (!skipAfter ||
              skipAfter["qa-crew:dev"] === undefined ||
              skipAfter["qa-crew:dev"] === false),
          "Connect repo reopens Join card and clears room skip flag",
          { reopened, skipAfter },
        ),
      );

      const geo = JSON.parse(
        await ctx.evaluate(
          `JSON.stringify((() => {
            const card = document.querySelector(".codepanel__join");
            const panel = document.querySelector(".codepanel");
            if (!card || !panel) return null;
            const r = card.getBoundingClientRect();
            const p = panel.getBoundingClientRect();
            return {
              insidePanel: r.left >= p.left - 1 && r.right <= p.right + 1,
              cardWidth: r.width,
              panelWidth: p.width,
            };
          })())`,
        ),
      );
      const m = await ctx.stageMetrics();
      checks.push(
        assert(
          geo && geo.insidePanel && m.doc.scrollWidth <= m.viewport.width + 1,
          "Join card stays inside CodePanel with no horizontal overflow",
          { geo, doc: m.doc, viewport: m.viewport },
        ),
      );
      return { checks };
    },
  },
  {
    id: "build-room-publish-e2e-1440x900",
    title:
      "Build & publish runs a fixture repo build, starts hotload, posts chat card, and persists hotbuilds.json",
    async run(ctx) {
      const base = fs.existsSync("/tmp/opencode")
        ? "/tmp/opencode"
        : os.tmpdir();
      const repo = fs.mkdtempSync(path.join(base, "crew-qa-repo-"));
      const checks = [];
      try {
        fs.writeFileSync(
          path.join(repo, "build.mjs"),
          `import fs from "node:fs"; fs.mkdirSync("dist",{recursive:true}); fs.writeFileSync("dist/index.html","<h1>qa build ok</h1>");`,
        );
        fs.writeFileSync(path.join(repo, "README.md"), "# QA fixture repo\n");
        const gitEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
        const git = (args) =>
          execFileSync("git", args, {
            cwd: repo,
            stdio: "ignore",
            env: gitEnv,
          });
        git(["init"]);
        git(["config", "user.email", "qa@example.com"]);
        git(["config", "user.name", "QA Bot"]);
        git(["add", "build.mjs", "README.md"]);
        git(["commit", "-m", "fixture"]);

        // Isolated profile's per-room repo binding (main reads it per call).
        const userData = path.join(ctx.home, ".config", "crewcrows");
        fs.mkdirSync(userData, { recursive: true });
        const bindsPath = path.join(userData, "projectbinds.json");
        fs.writeFileSync(
          bindsPath,
          JSON.stringify({ "qa-crew:dev": repo }),
          { mode: 0o600 },
        );
        try {
          fs.chmodSync(bindsPath, 0o600);
        } catch {}
        const hotbuildsPath = path.join(userData, "hotbuilds.json");
        try {
          fs.rmSync(hotbuildsPath, { force: true });
        } catch {}

        const seed = seedCodeRoom(
          {
            lastChannel: "dev",
            layout: "stack",
            // Seed the code-room live preview topic so build & publish has a
            // valid slug target.
          },
          {
            repoUrl: SEEDED_PROJECT.repoUrl,
            defaultBranch: "main",
            buildCommand: "node build.mjs",
            outputDir: "dist",
            verifyCommand: "npm test",
            updatedAt: 1760000000000,
          },
        );
        seed["crew.livepreview.v1"] = JSON.stringify({
          url: "http://localhost:5173",
          topic: "build",
          head: "",
        });

        await ctx.seed(seed, { width: 1440, height: 900 });
        await openMainTab(ctx, "build");

        const enabled = await ctx.waitFor(
          `(() => {
            const btn = [...document.querySelectorAll(".codepanel__buildrow button")]
              .find((b) => (b.textContent || "").includes("Build & publish"));
            return Boolean(btn && !btn.disabled);
          })()`,
          10000,
        );
        if (!enabled) {
          const diag = await ctx.evaluate(
            `JSON.stringify((() => {
              const btn = [...document.querySelectorAll(".codepanel__buildrow button")]
                .find((b) => (b.textContent || "").includes("Build & publish"));
              return {
                found: Boolean(btn),
                disabled: btn ? Boolean(btn.disabled) : null,
                text: btn ? btn.textContent : null,
                panelText: (document.querySelector(".codepanel")?.innerText || "").slice(0, 400),
              };
            })())`,
          );
          throw new Error(`Build & publish button never enabled: ${diag}`);
        }

        await ctx.clickByText(
          ".codepanel__buildrow button",
          "Build & publish",
        );

        // Wait for fixture build output on disk.
        const outFile = path.join(repo, "dist", "index.html");
        const deadline = Date.now() + 10000;
        let builtOk = false;
        while (Date.now() < deadline) {
          try {
            if (
              fs.existsSync(outFile) &&
              fs.readFileSync(outFile, "utf8").includes("qa build ok")
            ) {
              builtOk = true;
              break;
            }
          } catch {}
          await ctx.sleep(100);
        }
        checks.push(
          assert(
            builtOk,
            "build command ran and produced dist/index.html with expected content",
            { outFile, exists: fs.existsSync(outFile) },
          ),
        );

        // Switch to Preview tab: hotload row + tab strip + sandboxed frame.
        await openMainTab(ctx, "preview");
        const buildReady = await ctx.waitFor(
          `(() => {
            const hotrows = [...document.querySelectorAll(".codepanel__hotrow")]
              .map((el) => el.textContent || "").join(" ");
            const cards = [...document.querySelectorAll(".chat__hotcard")];
            return /watching/i.test(hotrows) &&
              cards.length > 0 &&
              localStorage.getItem("crew.chatHistory.v1")?.includes("hotBuild");
          })()`,
          10000,
        );
        const buildDom = JSON.parse(
          await ctx.evaluate(
            `JSON.stringify((() => {
              const hotrows = [...document.querySelectorAll(".codepanel__hotrow")]
                .map((el) => (el.textContent || "").replace(/\\s+/g, " ").trim());
              const errors = [...document.querySelectorAll(".codepanel__error")]
                .map((el) => (el.textContent || "").trim())
                .filter(Boolean);
              return { hotrows, errors };
            })())`,
          ),
        );
        const previewReady = await ctx.waitFor(
          `(() => {
            const tabs = [...document.querySelectorAll(".codepanel__tab")]
              .map((el) => el.textContent || "").join(" ");
            return /Mine · build/.test(tabs) &&
              Boolean(document.querySelector(".codepanel__frame"));
          })()`,
          10000,
        );
        const previewDom = JSON.parse(
          await ctx.evaluate(
            `JSON.stringify((() => {
              const tabs = [...document.querySelectorAll(".codepanel__tab")].map((el) => ({
                text: (el.textContent || "").replace(/\\s+/g, " ").trim(),
                selected: el.getAttribute("aria-selected") === "true",
                active: el.classList.contains("codepanel__tab--active"),
              }));
              const cards = [...document.querySelectorAll(".chat__hotcard")].map((el) => ({
                from: el.getAttribute("data-hot-from"),
                topic: el.getAttribute("data-hot-topic"),
                build: el.getAttribute("data-hot-build"),
                text: (el.textContent || "").replace(/\\s+/g, " ").trim(),
              }));
              const errors = [...document.querySelectorAll(".codepanel__error")]
                .map((el) => (el.textContent || "").trim())
                .filter(Boolean);
              return {
                tabs,
                cards,
                errors,
                frame: Boolean(document.querySelector(".codepanel__frame")),
              };
            })())`,
          ),
        );
        const uiReady = buildReady && previewReady;
        const dom = {
          hotrows: buildDom.hotrows,
          tabs: previewDom.tabs,
          cards: previewDom.cards,
          errors: [...buildDom.errors, ...previewDom.errors],
          frame: previewDom.frame,
        };

        checks.push(
          assert(
            uiReady &&
              dom.hotrows.some(
                (t) => /watching/i.test(t) && /files/i.test(t),
              ),
            "CodePanel hotload row shows publishing/watching status",
            { uiReady, hotrows: dom.hotrows },
          ),
        );
        checks.push(
          assert(
            dom.tabs.some(
              (t) =>
                /Mine · build/.test(t.text) &&
                (t.selected || t.active || /current/.test(t.text)),
            ),
            "CodePanel shows active Mine · build hotload tab in Preview",
            { uiReady, tabs: dom.tabs, frame: dom.frame },
          ),
        );
        checks.push(
          assert(
            dom.frame,
            "Preview tab renders sandboxed hotload iframe",
            { frame: dom.frame },
          ),
        );
        checks.push(
          assert(
            dom.cards.some(
              (c) =>
                c.from === "Alex" &&
                c.topic === "build" &&
                Boolean(c.build) &&
                /hotloaded a build/i.test(c.text),
            ),
            "chat shows hotload build card for the published build",
            { uiReady, cards: dom.cards },
          ),
        );
        checks.push(
          assert(
            dom.errors.length === 0,
            "no project/build publish error shown after successful publish",
            dom.errors,
          ),
        );

        const history = await ctx.readStorage("crew.chatHistory.v1");
        const devEntries = history?.["qa-crew:dev"];
        const hotEntry = Array.isArray(devEntries)
          ? devEntries.find(
              (e) =>
                e &&
                e.hotBuild &&
                e.hotBuild.topic === "build" &&
                e.hotBuild.from === "Alex",
            )
          : null;
        checks.push(
          assert(
            hotEntry &&
              /built and hotloaded a build — build/.test(hotEntry.text || ""),
            "persisted dev chat history contains the hotBuild announcement entry",
            { devEntriesCount: Array.isArray(devEntries) ? devEntries.length : 0, hotEntry },
          ),
        );

        const hotbuildsExists = fs.existsSync(hotbuildsPath);
        let hotbuilds = null;
        try {
          hotbuilds = JSON.parse(fs.readFileSync(hotbuildsPath, "utf8"));
        } catch {}
        const realDist = fs.realpathSync(path.join(repo, "dist"));
        const designatedDir = hotbuilds?.["qa-crew"]?.["build"] ?? null;
        let designatedReal = null;
        if (typeof designatedDir === "string" && designatedDir) {
          try {
            designatedReal = fs.realpathSync(designatedDir);
          } catch {}
        }
        checks.push(
          assert(
            hotbuildsExists &&
              typeof designatedDir === "string" &&
              designatedReal === realDist,
            "profile hotbuilds.json records fixture dist dir under qa-crew/build",
            { hotbuildsPath, hotbuildsExists, designatedDir, realDist, designatedReal },
          ),
        );

        const m = await ctx.stageMetrics();
        checks.push(
          assert(
            m.doc.scrollWidth <= m.viewport.width + 1,
            "no horizontal overflow after build & publish",
            { doc: m.doc, viewport: m.viewport },
          ),
        );
      } finally {
        try {
          fs.rmSync(repo, { recursive: true, force: true });
        } catch {}
      }
      return { checks };
    },
  },
  {
    id: "build-room-create-room-1440x900",
    title: "Creating a code room from the sidebar persists and displays it",
    async run(ctx) {
      await ctx.seed(seedState({ layout: "stack", lastChannel: "general" }), {
        width: 1440,
        height: 900,
      });
      await ctx.clickByText(".section-add-btn", "+ Room");
      await ctx.waitForSelector('input[aria-label="Room name"]', 3000);
      await ctx.fill('input[aria-label="Room name"]', "QA Code");
      await ctx.select('select[aria-label="Room type"]', "code");
      await ctx.click('.sidebar form.room-create button[type="submit"]');
      await ctx.waitFor(
        `(() => {
          try {
            const crews = JSON.parse(localStorage.getItem("crew.crews.v1") || "[]");
            const crew = crews.find((c) => c && c.id === "qa-crew");
            const list = crew && Array.isArray(crew.customChannels) ? crew.customChannels : [];
            return list.some((c) => c && c.name === "QA Code" && c.mode === "code");
          } catch { return false; }
        })()`,
        4000,
      );

      const crews = await ctx.readStorage("crew.crews.v1");
      const crew = readCrew(crews);
      const created = Array.isArray(crew?.customChannels)
        ? crew.customChannels.find(
            (c) => c && c.name === "QA Code" && c.mode === "code",
          )
        : null;
      const sidebar = JSON.parse(
        await ctx.evaluate(
          `JSON.stringify((() => {
            const el = [...document.querySelectorAll(".sidebar .channel")]
              .find((b) => (b.textContent || "").includes("QA Code"));
            return {
              found: Boolean(el),
              ariaLabel: el ? el.getAttribute("aria-label") : null,
              active: el ? el.classList.contains("channel--active") : false,
            };
          })())`,
        ),
      );
      const setup = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const form = document.querySelector(".codepanel__project form");
          const save = form?.querySelector('button[type="submit"]');
          const r = form ? form.getBoundingClientRect() : null;
          return {
            status: Boolean(document.querySelector(".codepanel__status")),
            tabs: [...document.querySelectorAll(".codepanel__main-tab")].map((b) => (b.textContent || "").trim()),
            form: Boolean(form),
            saveDisabled: Boolean(save?.disabled),
            disabledReason: (document.querySelector(".codepanel__disabled-reason")?.textContent || "").trim(),
            formHeight: r ? Math.round(r.height) : 0,
            viewportHeight: window.innerHeight,
          };
        })())`),
      );
      await ctx.fill(".codepanel__project form input", "https://github.com/example/new-code", 0);
      const saveReady = await ctx.waitFor(
        `Boolean(document.querySelector('.codepanel__project form button[type="submit"]') && !document.querySelector('.codepanel__project form button[type="submit"]').disabled)`,
        2000,
      );
      await ctx.click('.codepanel__project form button[type="submit"]');
      const saved = await ctx.waitFor(
        `(() => {
          try {
            const crews = JSON.parse(localStorage.getItem("crew.crews.v1") || "[]");
            const crew = crews.find((c) => c && c.id === "qa-crew");
            const list = crew && Array.isArray(crew.customChannels) ? crew.customChannels : [];
            const room = list.find((c) => c && c.name === "QA Code");
            return Boolean(room && room.project && room.project.repoUrl === "https://github.com/example/new-code");
          } catch { return false; }
        })()`,
        3000,
      );
      const doneReady = await ctx.waitForSelector(".codepanel__setup-done", 3000);
      await ctx.clickByText(".codepanel__setup-done button", "Open Preview");
      const previewOpened = await ctx.waitFor(
        `document.querySelector('.codepanel__main-tab[data-tab="preview"]')?.getAttribute("aria-selected") === "true"`,
        3000,
      );
      const m = await ctx.stageMetrics();
      return {
        checks: [
          assert(
            created && created.mode === "code" && typeof created.id === "string",
            "new code room persisted in crew.customChannels",
            created,
          ),
          assert(
            sidebar.found && /QA Code/.test(sidebar.ariaLabel || "") &&
              /code/.test(sidebar.ariaLabel || ""),
            "new code room visible in sidebar with code mode label",
            sidebar,
          ),
          assert(
            setup.status &&
              setup.tabs.join("|") === "Project|Agents|Build|Preview" &&
              setup.form &&
              setup.formHeight < setup.viewportHeight * 0.9 &&
              setup.saveDisabled &&
              /Choose a repo first/i.test(setup.disabledReason),
            "new build room opens on compact setup with status line, four tabs, and disabled-reason hint",
            setup,
          ),
          assert(
            saveReady && saved && doneReady && previewOpened,
            "saving setup persists config and Open Preview switches to Preview",
            { saveReady, saved, doneReady, previewOpened },
          ),
          assert(
            m.doc.scrollWidth <= m.viewport.width + 1,
            "no horizontal overflow after creating room",
            { doc: m.doc, viewport: m.viewport },
          ),
        ],
      };
    },
  },
];

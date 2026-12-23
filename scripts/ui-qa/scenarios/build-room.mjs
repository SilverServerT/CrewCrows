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

async function ensureProjectDetailsOpen(ctx) {
  const open = await ctx.evaluate(
    `Boolean(document.querySelector(".codepanel__project")?.hasAttribute("open"))`,
  );
  if (!open) {
    await ctx.click(".codepanel__project summary");
    await ctx.waitFor(
      `Boolean(document.querySelector(".codepanel__project")?.hasAttribute("open"))`,
      3000,
    );
  }
  return open;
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
      await ensureProjectDetailsOpen(ctx);

      const checks = [];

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
          !errorAfterSave,
          "validation error clears after valid save",
          { errorVisible: errorAfterSave },
        ),
      );

      // Agent access checkboxes: read -> read+write -> removed.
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
            accessWrite["qa-crew:dev"].write === true,
          "checking write access stores {read:true, write:true}",
          accessWrite,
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

      // Layout: form stays inside the panel, no horizontal overflow.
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
        await ensureProjectDetailsOpen(ctx);

        const enabled = await ctx.waitFor(
          `(() => {
            const btn = [...document.querySelectorAll(".codepanel__project button")]
              .find((b) => (b.textContent || "").includes("Build & publish"));
            return Boolean(btn && !btn.disabled);
          })()`,
          10000,
        );
        if (!enabled) {
          const diag = await ctx.evaluate(
            `JSON.stringify((() => {
              const btn = [...document.querySelectorAll(".codepanel__project button")]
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
          ".codepanel__project button",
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

        // Wait for UI: hotload watching + own tab + chat card.
        const uiReady = await ctx.waitFor(
          `(() => {
            const hotrows = [...document.querySelectorAll(".codepanel__hotrow")]
              .map((el) => el.textContent || "").join(" ");
            const tabs = [...document.querySelectorAll(".codepanel__tab")]
              .map((el) => el.textContent || "").join(" ");
            const cards = [...document.querySelectorAll(".chat__hotcard")];
            return /watching/i.test(hotrows) &&
              /Mine · build/.test(tabs) &&
              cards.length > 0 &&
              localStorage.getItem("crew.chatHistory.v1")?.includes("hotBuild");
          })()`,
          10000,
        );

        const dom = JSON.parse(
          await ctx.evaluate(
            `JSON.stringify((() => {
              const hotrows = [...document.querySelectorAll(".codepanel__hotrow")]
                .map((el) => (el.textContent || "").replace(/\\s+/g, " ").trim());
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
              const errors = [...document.querySelectorAll(".codepanel__project .codepanel__error")]
                .map((el) => (el.textContent || "").trim())
                .filter(Boolean);
              return { hotrows, tabs, cards, errors };
            })())`,
          ),
        );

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
            "CodePanel shows active Mine · build hotload tab",
            { uiReady, tabs: dom.tabs },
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
            m.doc.scrollWidth <= m.viewport.width + 1,
            "no horizontal overflow after creating room",
            { doc: m.doc, viewport: m.viewport },
          ),
        ],
      };
    },
  },
];

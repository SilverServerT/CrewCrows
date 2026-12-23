#!/usr/bin/env node
/**
 * Isolated Electron UI QA pipeline (headless, self-contained, no new deps).
 *
 *   - spawns a private Xvfb display + isolated HOME profile (never touches
 *     the live app/profile/display)
 *   - launches the built Electron app on a random CDP port
 *   - loads scenario modules from `scripts/ui-qa/scenarios/*.mjs`
 *   - runs DOM geometry assertions, interactions, screenshot artifacts and
 *     visual baselines, then exits non-zero on any failure
 *
 * Usage:
 *   npm run qa:ui                    # build + run all scenarios
 *   npm run qa:ui:update             # refresh visual baselines
 *   node scripts/ui-qa.mjs --list
 *   node scripts/ui-qa.mjs --only stage-stack
 *
 * Requires Linux with Xvfb + a built `dist/` (npm run build).
 */
import fs from "node:fs";
import path from "node:path";
import {
  BASELINE_DIR,
  ROOT,
  VIEWPORT,
  applySeedAndReload,
  applySeedAny,
  assert,
  captureElement,
  captureFull,
  clickByText,
  clickElement,
  compareBaseline,
  connectCdp,
  fillInput,
  findFreeDisplay,
  injectChat,
  freePort,
  launchApp,
  pressKey,
  readStageMetrics,
  readStorage,
  reloadPage,
  selectOption,
  sleep,
  startXvfb,
  tempRoot,
  waitFor,
  waitForDocument,
  waitForSelector,
} from "./ui-qa/lib.mjs";
import { attachConsoleCollector } from "./ui-qa/console.mjs";

const USAGE = `Usage: node scripts/ui-qa.mjs [options]

Options:
  --out <dir>            Artifact output dir (default: qa-out)
  --update-baselines     Overwrite committed visual baselines
  --strict-baselines     Fail when a baseline is missing (auto-on with CI=true)
  --only <substring>     Run only scenarios whose id/title contains substring
  --list                 List discovered scenarios and exit
  --keep-temp            Keep the isolated profile dir on exit
  --help, -h             Show this help

The pipeline always launches its own private Xvfb display and isolated HOME.
It never attaches to the live app profile or its CDP port.`;

function parseArgs(argv) {
  const out = {
    outDir: path.join(ROOT, "qa-out"),
    updateBaselines: false,
    strictBaselines: false,
    keepTemp: false,
    only: "",
    list: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      console.log(USAGE);
      process.exit(0);
    } else if (arg === "--update-baselines") {
      out.updateBaselines = true;
    } else if (arg === "--strict-baselines") {
      out.strictBaselines = true;
    } else if (arg === "--keep-temp") {
      out.keepTemp = true;
    } else if (arg === "--list") {
      out.list = true;
    } else if (arg === "--only") {
      const val = argv[++i];
      if (!val) throw new Error(`--only needs a substring\n${USAGE}`);
      out.only = val;
    } else if (arg === "--out") {
      const val = argv[++i];
      if (!val) throw new Error(`--out needs a directory\n${USAGE}`);
      out.outDir = path.resolve(ROOT, val);
    } else {
      throw new Error(`Unknown argument: ${arg}\n${USAGE}`);
    }
  }
  return out;
}

const OPTS = parseArgs(process.argv.slice(2));

function log(...args) {
  console.log(...args);
}

async function loadScenarios() {
  const dir = path.join(ROOT, "scripts", "ui-qa", "scenarios");
  if (!fs.existsSync(dir)) return [];
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".mjs"))
    .sort();
  const all = [];
  for (const file of files) {
    const mod = await import(new URL(`./ui-qa/scenarios/${file}`, import.meta.url));
    const exported = mod.default;
    const list = typeof exported === "function" ? await exported() : exported;
    if (!Array.isArray(list)) continue;
    for (const scenario of list) {
      if (!scenario || typeof scenario.run !== "function") continue;
      all.push({ ...scenario, module: file });
    }
  }
  return all;
}

async function main() {
  const allScenarios = await loadScenarios();
  if (OPTS.list) {
    for (const s of allScenarios) log(`${s.id}  ${s.title || ""}  (${s.module})`);
    return;
  }
  const scenarios = OPTS.only
    ? allScenarios.filter(
        (s) =>
          s.id.includes(OPTS.only) ||
          (s.title || "").toLowerCase().includes(OPTS.only.toLowerCase()),
      )
    : allScenarios;
  if (scenarios.length === 0) {
    console.error("UI QA: no scenarios matched.");
    process.exit(1);
  }

  fs.mkdirSync(OPTS.outDir, { recursive: true });
  fs.mkdirSync(BASELINE_DIR, { recursive: true });

  const display = findFreeDisplay();
  const xvfb = await startXvfb(display);
  const home = tempRoot();
  const port = await freePort();
  let app = null;
  let cdp = null;
  let exitCode = 0;
  const report = {
    startedAt: new Date().toISOString(),
    strictBaselines:
      OPTS.strictBaselines || process.env.CI === "true" ? true : false,
    scenarios: [],
  };

  try {
    log(
      `UI QA: display ${display}, isolated HOME ${home}, CDP ${port}${report.strictBaselines ? " (strict baselines)" : ""}`,
    );
    app = await launchApp({ display, home, port });
    cdp = await connectCdp(app.page.webSocketDebuggerUrl);
    await cdp.send("Page.enable");
    let mainFrameId = null;
    try {
      const frameTree = await cdp.send("Page.getFrameTree");
      mainFrameId = frameTree?.frameTree?.frame?.id || null;
    } catch {
      // Fall back to context origin/stack classification if unavailable.
    }
    const consoleCollector = attachConsoleCollector(cdp, { mainFrameId });
    await cdp.send("Runtime.enable");
    await cdp.send("Log.enable");
    await waitForDocument(cdp);

    const pageExceptions = consoleCollector.exceptions;

    for (const def of scenarios) {
      log(`\n▶ ${def.id} — ${def.title || ""}`);
      pageExceptions.length = 0;
      consoleCollector.reset();
      const artifacts = [];
      const ctx = {
        cdp,
        opts: OPTS,
        outDir: OPTS.outDir,
        home,
        viewport: VIEWPORT,
        pageExceptions,
        _artifacts: artifacts,
        log,
        assert,
        sleep,
        wait: sleep,
        evaluate: (expression) => cdp.eval(expression),
        seed: (seed, viewport) =>
          applySeedAndReload(cdp, seed, viewport || VIEWPORT),
        seedAny: (seed, viewport) =>
          applySeedAny(cdp, seed, viewport || VIEWPORT),
        reload: (viewport) => reloadPage(cdp, viewport || VIEWPORT),
        stageMetrics: () => readStageMetrics(cdp),
        readStageMetrics: () => readStageMetrics(cdp),
        click: (selector, index = 0) => clickElement(cdp, selector, index),
        clickByText: (selector, text, opts) =>
          clickByText(cdp, selector, text, opts),
        fill: (selector, value, index = 0) =>
          fillInput(cdp, selector, value, index),
        select: (selector, value, index = 0) =>
          selectOption(cdp, selector, value, index),
        press: (key) => pressKey(cdp, key),
        injectChat: (text) => injectChat(cdp, text),
        readStorage: (key) => readStorage(cdp, key),
        waitFor: (expr, timeoutMs) => waitFor(cdp, expr, timeoutMs),
        waitForSelector: (selector, timeoutMs) =>
          waitForSelector(cdp, selector, timeoutMs),
        artifact: async (name, selector) => {
          let buf;
          let file = name;
          if (selector) {
            const shot = await captureElement(cdp, selector);
            if (!shot) throw new Error(`artifact: element not found: ${selector}`);
            buf = shot.buf;
            if (!file.endsWith(".png")) file += ".png";
          } else {
            buf = await captureFull(cdp);
            if (!file.endsWith(".png")) file += ".png";
          }
          const out = path.join(OPTS.outDir, file);
          fs.writeFileSync(out, buf);
          const rel = path.relative(ROOT, out);
          artifacts.push(rel);
          return rel;
        },
        baseline: (id, selector, checkName, options) =>
          compareBaseline(ctx, id, selector, checkName, options),
      };

      let checks = [];
      try {
        const result = await def.run(ctx);
        checks = Array.isArray(result?.checks) ? result.checks : [];
        if (Array.isArray(result?.artifacts)) {
          artifacts.push(...result.artifacts.map(String));
        }
        // Default artifact: full-viewport screenshot for human review.
        const fullPath = path.join(OPTS.outDir, `${def.id}.png`);
        fs.writeFileSync(fullPath, await captureFull(cdp));
        artifacts.push(path.relative(ROOT, fullPath));
      } catch (err) {
        checks.push(
          assert(false, "scenario completed", String(err?.message || err)),
        );
      }
      checks.push(
        assert(
          pageExceptions.length === 0,
          "no uncaught page exceptions",
          pageExceptions.slice(0, 3),
        ),
      );
      const appConsoleErrors = consoleCollector.appOriginConsoleErrors();
      checks.push(
        assert(
          appConsoleErrors.length === 0,
          "no app-origin console errors",
          appConsoleErrors.length > 0 ? appConsoleErrors.slice(0, 3) : undefined,
        ),
      );
      const consoleSummary = consoleCollector.summary();

      const failed = checks.filter((c) => !c.ok);
      for (const check of checks) {
        log(`  ${check.ok ? "✓" : "✗"} ${check.name}`);
        if (!check.ok) log(`      ${JSON.stringify(check.detail)}`);
      }
      for (const art of [...new Set(artifacts)]) log(`  artifact: ${art}`);
      if (failed.length > 0) exitCode = 1;
      report.scenarios.push({
        id: def.id,
        title: def.title || "",
        module: def.module,
        ok: failed.length === 0,
        checks,
        artifacts: [...new Set(artifacts)],
        consoleErrors: consoleSummary,
      });
    }

    const failedScenarios = report.scenarios.filter((s) => !s.ok);
    report.finishedAt = new Date().toISOString();
    report.ok = failedScenarios.length === 0;
    fs.writeFileSync(
      path.join(OPTS.outDir, "report.json"),
      JSON.stringify(report, null, 2),
    );
    log(
      `\nUI QA ${report.ok ? "PASS" : "FAIL"}: ${report.scenarios.length - failedScenarios.length}/${report.scenarios.length} scenarios passed`,
    );
    log(`Report: ${path.relative(ROOT, path.join(OPTS.outDir, "report.json"))}`);
  } catch (err) {
    exitCode = 1;
    console.error(`\nUI QA error: ${err.message || err}`);
    if (app) {
      const tail = app.logs();
      if (tail) console.error(`Electron log tail:\n${tail.slice(-1500)}`);
    }
  } finally {
    try {
      cdp?.ws?.close();
    } catch {}
    try {
      if (app?.child && app.child.exitCode === null) app.child.kill("SIGTERM");
    } catch {}
    try {
      if (xvfb && xvfb.exitCode === null) xvfb.kill("SIGTERM");
    } catch {}
    await sleep(250);
    if (!OPTS.keepTemp) {
      try {
        fs.rmSync(home, { recursive: true, force: true });
      } catch {}
    }
  }
  process.exit(exitCode);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

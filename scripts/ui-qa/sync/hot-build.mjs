import fs from "node:fs";
import path from "node:path";
import {
  assert,
  clickElement,
  fillInput,
  sleep,
  waitFor,
  waitForSelector,
} from "../lib.mjs";
import { joinChannelByName } from "./pairing.mjs";

export async function ensureProjectDetailsOpen(cdp) {
  // Main tabs (Project | Build | Agent | Preview): open Project, then
  // click "Edit project" when the saved summary is collapsed.
  if (await waitForSelector(cdp, '.codepanel__main-tab[data-tab="project"]', 3000)) {
    await clickElement(cdp, '.codepanel__main-tab[data-tab="project"]');
    await waitFor(
      cdp,
      `document.querySelector('.codepanel__main-tab[data-tab="project"]')?.getAttribute("aria-selected") === "true"`,
      3000,
    );
  }
  const hasForm = await cdp.eval(
    `Boolean(document.querySelector(".codepanel__project form"))`,
  );
  if (hasForm) return true;
  if (!(await waitForSelector(cdp, ".codepanel__project-edit", 3000))) {
    return false;
  }
  await clickElement(cdp, ".codepanel__project-edit");
  return waitFor(
    cdp,
    `Boolean(document.querySelector(".codepanel__project form"))`,
    3000,
  );
}

/** A tiny static build in the isolated HOME, where "Hotload this build" looks. */
export function writeHotBuild(home, slug, title = slug) {
  const dir = path.join(home, "crew-builds", slug);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "index.html"),
    `<!doctype html><title>${slug}</title><h1>${title}</h1>\n`,
  );
}

/** Join the Build Room, open its Preview tab and save the topic slug. */
export async function openBuildPreview(cdp, slug) {
  await joinChannelByName(cdp, "Build Room");
  const tab = '.codepanel__main-tab[data-tab="preview"]';
  if (!(await waitForSelector(cdp, tab, 8000))) {
    throw new Error("Build Room panel did not render");
  }
  await clickElement(cdp, tab);
  await fillInput(cdp, "#codepanel-topic", slug);
  await clickElement(cdp, ".codepanel__save");
  await waitFor(
    cdp,
    `(localStorage.getItem("crew.livepreview.v1") || "").includes(${JSON.stringify(slug)})`,
    3000,
  );
}

/** Count messages of one kind arriving from the guest page; changes nothing. */
export async function countHotMessages(cdp, kind) {
  await cdp.eval(`(() => {
    window.__qaHotSeen = 0;
    window.addEventListener("message", (event) => {
      if (JSON.stringify(event.data ?? null).includes(${JSON.stringify(kind)})) {
        window.__qaHotSeen += 1;
      }
    });
  })()`);
}

/** What one peer shows for live builds. */
const HOT_VIEW_EXPR = `JSON.stringify((() => {
  const text = (el) => el ? (el.textContent || "").replace(/\\s+/g, " ").trim() : "";
  const all = (sel) => [...document.querySelectorAll(sel)];
  return {
    cards: all(".chat__hotcard").map((el) => ({
      from: el.getAttribute("data-hot-from"),
      topic: el.getAttribute("data-hot-topic"),
      state: text(el.querySelector(".chat__hotstate")),
    })),
    stoppedLines: all(".chat__msg").filter((el) => /stopped hotloading/.test(text(el))).length,
    tabs: all(".codepanel__tab-wrap").map((el) => ({
      label: text(el.querySelector(".codepanel__tab")),
      pill: text(el.querySelector(".codepanel__hotpill")),
      following: text(el.querySelector(".codepanel__follow")),
    })),
    selected: text(document.querySelector('.codepanel__tab[aria-selected="true"]')),
    frame: document.querySelector(".codepanel__frame")?.getAttribute("src") || "",
    received: window.__qaHotSeen || 0,
  };
})())`;

export async function hotView(cdp) {
  return JSON.parse(await cdp.eval(HOT_VIEW_EXPR));
}

/** Poll until `ok(view)` holds, then record it as one check. */
export async function checkHotView(ctx, cdp, name, ok, timeoutMs = 8000) {
  const started = Date.now();
  let view = await hotView(cdp);
  while (!ok(view) && Date.now() - started < timeoutMs) {
    await sleep(250);
    view = await hotView(cdp);
  }
  ctx.check(assert(ok(view), name, view));
}

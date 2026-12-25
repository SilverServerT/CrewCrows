/**
 * Start screen / crew onboarding flows: creating a fresh crew and joining
 * via a pasted `crew1.` invite code (all fake data, fresh localStorage).
 */
import { assert, seedState } from "../lib.mjs";

function fakeInviteCode() {
  const payload = {
    v: 1,
    name: "Joined QA Crew",
    room: "crew-ui-qa-joined-room",
    password: "qa-joined-pass",
    channels: [
      { id: "general", name: "General", mode: "video" },
      {
        id: "dev",
        name: "Build Room",
        mode: "code",
        project: {
          repoUrl: "https://github.com/example/sample-app",
          defaultBranch: "main",
          buildCommand: "npm run build",
          outputDir: "dist",
          verifyCommand: "npm test",
          updatedAt: 1760000000000,
        },
      },
    ],
  };
  return "crew1." + Buffer.from(JSON.stringify(payload)).toString("base64url");
}

const DISPLAY_NAME_SELECTOR = 'input[placeholder="What should people call you?"]';
const CREW_NAME_SELECTOR = 'input[placeholder="e.g. Game Night"]';
const JOIN_CODE_SELECTOR = "textarea.start-join-input";

function wizardSnapshotExpression() {
  return `JSON.stringify((() => {
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
    };
    const wizard = document.querySelector(".wizard");
    if (!wizard) return { present: false };
    const labelledBy = wizard.getAttribute("aria-labelledby") || "";
    const titleEl = labelledBy ? document.getElementById(labelledBy) : null;
    const img = wizard.querySelector(".wizard__art img");
    const body = wizard.querySelector(".wizard__body");
    const wizardRect = rect(wizard);
    const bodyEl = body;
    return {
      present: true,
      role: wizard.getAttribute("role"),
      ariaModal: wizard.getAttribute("aria-modal"),
      labelledBy,
      title: titleEl ? (titleEl.textContent || "").replace(/\\s+/g, " ").trim() : "",
      stepCount: (wizard.querySelector(".wizard__step-count")?.textContent || "").trim(),
      dots: wizard.querySelectorAll(".wizard__dot").length,
      activeDots: wizard.querySelectorAll(".wizard__dot--active").length,
      points: wizard.querySelectorAll(".wizard__point").length,
      cards: wizard.querySelectorAll(".wizard__card").length,
      checklist: wizard.querySelectorAll(".wizard__checklist li").length,
      notes: [...wizard.querySelectorAll(".wizard__note")].map((el) => (el.textContent || "").replace(/\\s+/g, " ").trim()),
      lead: (wizard.querySelector(".wizard__lead")?.textContent || "").replace(/\\s+/g, " ").trim(),
      img: img ? {
        src: img.getAttribute("src") || "",
        alt: img.getAttribute("alt") || "",
        complete: img.complete,
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
      } : null,
      hasClose: Boolean(wizard.querySelector(".wizard__close")),
      hasSkip: Boolean(wizard.querySelector(".wizard__skip")),
      hasBack: Boolean(wizard.querySelector(".wizard__back")),
      hasNext: Boolean(wizard.querySelector(".wizard__next")),
      hasStart: Boolean(wizard.querySelector(".wizard__start")),
      wizard: wizardRect,
      art: rect(wizard.querySelector(".wizard__art")),
      fits: Boolean(
        wizardRect &&
          wizardRect.x >= -1 &&
          wizardRect.right <= window.innerWidth + 1 &&
          wizardRect.y >= -1 &&
          wizardRect.bottom <= window.innerHeight + 1,
      ),
      bodyScrollable: Boolean(
        bodyEl && getComputedStyle(bodyEl).overflowY === "auto",
      ),
      bodyOverflowX: bodyEl ? bodyEl.scrollWidth > bodyEl.clientWidth + 1 : false,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      doc: {
        scrollWidth: document.documentElement.scrollWidth,
        scrollHeight: document.documentElement.scrollHeight,
      },
    };
  })())`;
}

async function readWizard(ctx) {
  return JSON.parse(await ctx.evaluate(wizardSnapshotExpression()));
}

async function waitForWizardTitle(ctx, title, timeoutMs = 3000) {
  return ctx.waitFor(
    `(document.querySelector(".wizard__title")?.textContent || "").replace(/\\s+/g, " ").trim() === ${JSON.stringify(title)}`,
    timeoutMs,
  );
}

export default [
  {
    id: "onboarding-start-create-crew",
    title:
      "Fresh start screen creates a crew and enters the shell with saved credentials",
    async run(ctx) {
      await ctx.seedAny({}, { width: 1440, height: 900 });

      const startInfo = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const panel = document.querySelector(".start-panel");
          return {
            hasShell: Boolean(document.querySelector(".shell")),
            hasPanel: Boolean(panel),
            heading: (document.querySelector(".start-panel .gate__brand")?.textContent || "").trim(),
            hasCreateForm: Boolean(document.querySelector(".start-form")),
            hasDisplayName: Boolean(document.querySelector(${JSON.stringify(DISPLAY_NAME_SELECTOR)})),
            hasCrewName: Boolean(document.querySelector(${JSON.stringify(CREW_NAME_SELECTOR)})),
            hasJoinForm: Boolean(document.querySelector(".start-join-input")),
            overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
          };
        })())`),
      );

      const checks = [
        assert(!startInfo.hasShell, "no app shell before onboarding", startInfo),
        assert(
          startInfo.hasPanel &&
            startInfo.heading.length > 0 &&
            startInfo.hasCreateForm &&
            startInfo.hasJoinForm,
          "start screen panel, heading and forms are rendered",
          startInfo,
        ),
        assert(
          startInfo.hasDisplayName && startInfo.hasCrewName,
          "display name and crew name fields are present",
          startInfo,
        ),
        assert(
          !startInfo.overflow,
          "start screen has no horizontal overflow",
          startInfo,
        ),
      ];

      await ctx.fill(DISPLAY_NAME_SELECTOR, "QA Tester");
      await ctx.fill(CREW_NAME_SELECTOR, "QA Test Crew");
      await ctx.clickByText("button", "Create crew", { exact: true });

      const shellReady = await ctx.waitForSelector(".shell", 8000);
      checks.push(assert(shellReady, "app shell renders after creating crew"));

      const crews = await ctx.readStorage("crew.crews.v1");
      const session = await ctx.readStorage("crew.session.v1");
      const crewList = Array.isArray(crews) ? crews : [];
      const crew = crewList.find((c) => c && c.name === "QA Test Crew");

      checks.push(
        assert(
          crew &&
            typeof crew.room === "string" &&
            crew.room.length > 0 &&
            typeof crew.password === "string" &&
            crew.password.length > 0,
          "localStorage crew.crews.v1 has created crew with non-empty room and password",
          crew ?? crews,
        ),
        assert(
          session &&
            typeof session.displayName === "string" &&
            session.displayName === "QA Tester",
          "localStorage crew.session.v1 stores the chosen display name",
          session,
        ),
      );

      const ui = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const brand = document.querySelector(".sidebar__header .sidebar__brand");
          const tiles = [...document.querySelectorAll(".sidebar .crew-tile")];
          return {
            sidebarBrand: (brand?.textContent || "").trim(),
            sidebarCrewTitles: tiles.map((el) => el.getAttribute("aria-label") || el.getAttribute("title") || ""),
            sidebarText: (document.querySelector(".sidebar")?.innerText || ""),
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          };
        })())`),
      );

      checks.push(
        assert(
          ui.sidebarBrand.includes("QA Test Crew") ||
            ui.sidebarCrewTitles.some((t) => t.includes("QA Test Crew")),
          "sidebar shows the created crew name",
          ui,
        ),
        assert(
          ui.scrollWidth <= ui.innerWidth + 1,
          "shell has no horizontal overflow",
          { scrollWidth: ui.scrollWidth, innerWidth: ui.innerWidth },
        ),
      );

      return { checks };
    },
  },
  {
    id: "onboarding-join-invite",
    title:
      "Start screen joins a crew from a pasted invite code and preserves channel project config",
    async run(ctx) {
      await ctx.seedAny({}, { width: 1440, height: 900 });
      const invite = fakeInviteCode();

      const startInfo = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => ({
          hasShell: Boolean(document.querySelector(".shell")),
          hasJoinForm: Boolean(document.querySelector(${JSON.stringify(JOIN_CODE_SELECTOR)})),
          hasDisplayName: Boolean(document.querySelector(${JSON.stringify(DISPLAY_NAME_SELECTOR)})),
        }))())`),
      );
      const checks = [
        assert(
          !startInfo.hasShell &&
            startInfo.hasJoinForm &&
            startInfo.hasDisplayName,
          "fresh start screen shows join form and display name field",
          startInfo,
        ),
      ];

      await ctx.fill(DISPLAY_NAME_SELECTOR, "QA Joiner");
      await ctx.fill(JOIN_CODE_SELECTOR, invite);
      await ctx.clickByText("button", "Join crew", { exact: true });

      const shellReady = await ctx.waitForSelector(".shell", 8000);
      checks.push(assert(shellReady, "app shell renders after joining crew"));

      const crews = await ctx.readStorage("crew.crews.v1");
      const session = await ctx.readStorage("crew.session.v1");
      const crewList = Array.isArray(crews) ? crews : [];
      const joined = crewList.find(
        (c) => c && c.room === "crew-ui-qa-joined-room",
      );
      const devChannel = joined?.channels?.find((c) => c && c.id === "dev");
      const project = devChannel?.project;

      checks.push(
        assert(
          joined &&
            joined.name === "Joined QA Crew" &&
            joined.password === "qa-joined-pass",
          "localStorage has joined crew with invite name/room/password",
          joined ?? crews,
        ),
        assert(
          joined && joined.owned === false,
          "joined crew is marked as not owned by this device",
          { owned: joined?.owned },
        ),
        assert(
          project &&
            project.repoUrl === "https://github.com/example/sample-app" &&
            project.defaultBranch === "main" &&
            project.buildCommand === "npm run build" &&
            project.outputDir === "dist" &&
            project.verifyCommand === "npm test" &&
            project.updatedAt === 1760000000000,
          "dev channel project config survived invite import",
          project ?? devChannel,
        ),
        assert(
          session &&
            typeof session.displayName === "string" &&
            session.displayName === "QA Joiner",
          "localStorage crew.session.v1 stores the joiner display name",
          session,
        ),
      );

      const ui = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const brand = document.querySelector(".sidebar__header .sidebar__brand");
          const tiles = [...document.querySelectorAll(".sidebar .crew-tile")];
          return {
            sidebarBrand: (brand?.textContent || "").trim(),
            sidebarCrewTitles: tiles.map((el) => el.getAttribute("aria-label") || el.getAttribute("title") || ""),
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          };
        })())`),
      );

      checks.push(
        assert(
          ui.sidebarBrand.includes("Joined QA Crew") ||
            ui.sidebarCrewTitles.some((t) => t.includes("Joined QA Crew")),
          "sidebar shows the joined crew name",
          ui,
        ),
        assert(
          ui.scrollWidth <= ui.innerWidth + 1,
          "shell has no horizontal overflow after joining",
          { scrollWidth: ui.scrollWidth, innerWidth: ui.innerWidth },
        ),
      );

      return { checks };
    },
  },
  {
    id: "onboarding-wizard-1440x900",
    title:
      "First-run onboarding wizard walks through all steps, opens Connections, persists completion and stays closed after reload",
    async run(ctx) {
      await ctx.seedAny({}, { width: 1440, height: 900 });

      await ctx.fill(DISPLAY_NAME_SELECTOR, "QA Tester");
      await ctx.fill(CREW_NAME_SELECTOR, "QA Wizard Crew");
      await ctx.clickByText("button", "Create crew", { exact: true });

      const shellReady = await ctx.waitForSelector(".shell", 8000);
      const wizardReady = await ctx.waitForSelector('.wizard[role="dialog"]', 5000);
      const imageLoaded = await ctx.waitFor(
        `(() => {
          const img = document.querySelector(".wizard__art img");
          return Boolean(img && img.complete && img.naturalWidth > 0);
        })()`,
        6000,
      );
      await ctx.sleep(200);

      const checks = [
        assert(shellReady, "app shell renders after creating crew"),
        assert(wizardReady, "onboarding wizard opens automatically for a fresh crew"),
      ];

      // --- Step 1: Welcome ---
      const step1 = await readWizard(ctx);
      checks.push(
        assert(
          step1.present &&
            step1.role === "dialog" &&
            step1.ariaModal === "true" &&
            step1.labelledBy === "wizard-title",
          "wizard is an accessible aria-modal dialog labelled by its heading",
          {
            role: step1.role,
            ariaModal: step1.ariaModal,
            labelledBy: step1.labelledBy,
          },
        ),
        assert(
          step1.title === "Welcome to CrewCrows" &&
            step1.stepCount === "Step 1 of 5" &&
            step1.dots === 5 &&
            step1.activeDots === 1,
          "step 1 heading and progress indicator render",
          {
            title: step1.title,
            stepCount: step1.stepCount,
            dots: step1.dots,
            activeDots: step1.activeDots,
          },
        ),
        assert(
          step1.points >= 4 &&
            step1.lead.includes("QA Wizard Crew") &&
            step1.hasClose &&
            step1.hasSkip &&
            !step1.hasBack &&
            step1.hasNext &&
            !step1.hasStart,
          "step 1 shows welcome bullets, close/skip/next controls and no Back",
          {
            points: step1.points,
            lead: step1.lead,
            hasClose: step1.hasClose,
            hasSkip: step1.hasSkip,
            hasBack: step1.hasBack,
            hasNext: step1.hasNext,
            hasStart: step1.hasStart,
          },
        ),
        assert(
          imageLoaded &&
            step1.img &&
            step1.img.src.includes("onboarding/welcome.webp") &&
            step1.img.naturalWidth > 0 &&
            step1.img.alt.length > 0 &&
            step1.art &&
            step1.art.width > 100 &&
            step1.art.height > 100,
          "step 1 FLUX welcome illustration loads in a sized container",
          { imageLoaded, img: step1.img, art: step1.art },
        ),
        assert(
          step1.fits &&
            step1.doc.scrollWidth <= step1.viewport.width + 1 &&
            !step1.bodyOverflowX,
          "wizard fits 1440x900 with no horizontal overflow",
          {
            wizard: step1.wizard,
            viewport: step1.viewport,
            doc: step1.doc,
            bodyOverflowX: step1.bodyOverflowX,
          },
        ),
      );
      await ctx.artifact("onboarding-wizard-step1-full");
      await ctx.artifact("onboarding-wizard-step1", ".wizard");

      // --- Step 2: How a crew works ---
      await ctx.click(".wizard__next");
      await waitForWizardTitle(ctx, "How a crew works");
      await ctx.sleep(150);
      const step2 = await readWizard(ctx);
      checks.push(
        assert(
          step2.stepCount === "Step 2 of 5" &&
            step2.cards >= 3 &&
            step2.hasBack &&
            step2.hasNext &&
            step2.notes.some(
              (n) => n.includes("WebRTC") && n.toLowerCase().includes("ip address"),
            ),
          "step 2 explains rooms, shared agents and WebRTC privacy honestly",
          { stepCount: step2.stepCount, cards: step2.cards, notes: step2.notes },
        ),
      );
      await ctx.artifact("onboarding-wizard-step2", ".wizard");

      // --- Step 3: Connect your AI (optional) ---
      await ctx.click(".wizard__next");
      await waitForWizardTitle(ctx, "Connect your AI (optional)");
      await ctx.sleep(150);
      const step3 = await readWizard(ctx);
      const providers = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const wizard = document.querySelector(".wizard");
          return {
            providers: [...wizard.querySelectorAll(".wizard__provider")].map((el) => ({
              id: el.getAttribute("data-provider"),
              status: el.getAttribute("data-status"),
              label: (el.textContent || "").replace(/\\s+/g, " ").trim(),
              tag: el.tagName,
            })),
            empty: (wizard.querySelector(".wizard__empty")?.textContent || "").replace(/\\s+/g, " ").trim(),
            connectionsBtn: (wizard.querySelector(".wizard__connections-btn")?.textContent || "").trim(),
            configured: wizard.querySelectorAll(".wizard__conn").length,
          };
        })())`),
      );
      const providerIds = providers.providers.map((p) => p.id);
      checks.push(
        assert(
          step3.stepCount === "Step 3 of 5" &&
            providers.providers.length >= 6 &&
            providers.providers.every((p) => p.tag === "BUTTON") &&
            ["ollama", "lm-studio", "openai", "anthropic", "gemini", "github-mcp", "elevenlabs"].every(
              (id) => providerIds.includes(id),
            ),
          "step 3 shows provider template cards as buttons",
          { stepCount: step3.stepCount, providers: providers.providers },
        ),
        assert(
          providers.configured === 0 &&
            providers.empty.toLowerCase().includes("no connections") &&
            providers.providers.every((p) => p.status === "none" && p.label.includes("Add in Connections")) &&
            providers.connectionsBtn === "Set up in Connections",
          "step 3 shows optional empty state with unconfigured provider cards",
          providers,
        ),
      );
      await ctx.artifact("onboarding-wizard-step3", ".wizard");

      // --- Open Connections from step 3; wizard suspends, Settings sits above ---
      await ctx.click(".wizard__connections-btn");
      const settingsOpen = await ctx.waitForSelector(".settings-popup", 3000);
      const wizardSuspended = await ctx.waitFor('!document.querySelector(".wizard")', 3000);
      const connectionsVisible = await ctx.waitFor(
        `(() => {
          const scroller = document.querySelector(".settings-scroll");
          const el = document.getElementById("settings-section-connections");
          if (!scroller || !el) return false;
          const sr = scroller.getBoundingClientRect();
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.top < sr.bottom - 40 && r.bottom > sr.top + 40;
        })()`,
        3000,
      );
      await ctx.sleep(150);
      const settingsState = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const popup = document.querySelector(".settings-popup");
          const wizard = document.querySelector(".wizard");
          const r = popup ? popup.getBoundingClientRect() : null;
          return {
            wizardPresent: Boolean(wizard),
            popupFits: Boolean(
              r &&
                r.left >= -1 &&
                r.right <= window.innerWidth + 1 &&
                r.top >= -1 &&
                r.bottom <= window.innerHeight + 1,
            ),
            activeNav: (document.querySelector(".settings-nav-btn--active")?.textContent || "").trim(),
            hasConnectionForm: Boolean(document.querySelector('form[aria-label="Add a connection"]')),
          };
        })())`),
      );
      checks.push(
        assert(
          settingsOpen &&
            wizardSuspended &&
            connectionsVisible &&
            !settingsState.wizardPresent &&
            settingsState.popupFits &&
            settingsState.hasConnectionForm,
          "Open Connections opens Settings on the Connections section with the wizard suspended",
          { settingsOpen, wizardSuspended, connectionsVisible, settingsState },
        ),
      );
      await ctx.artifact("onboarding-connections-settings", ".settings-popup");

      // Closing Settings resumes the wizard on the same step.
      await ctx.click(".settings-close");
      const resumed = await ctx.waitForSelector(".wizard", 3000);
      const resumedTitle = await waitForWizardTitle(ctx, "Connect your AI (optional)");
      const resumedStep = await readWizard(ctx);
      checks.push(
        assert(
          resumed &&
            resumedTitle &&
            resumedStep.stepCount === "Step 3 of 5" &&
            !(await ctx.evaluate('Boolean(document.querySelector(".settings-popup"))')),
          "closing Settings resumes the wizard on the Connect your AI step",
          { resumed, resumedTitle, stepCount: resumedStep.stepCount },
        ),
      );

      // --- Fit checks at 1180x760 and 1024x768 on the tallest step ---
      for (const viewport of [
        { width: 1180, height: 760 },
        { width: 1024, height: 768 },
      ]) {
        await ctx.cdp.send("Emulation.setDeviceMetricsOverride", {
          width: viewport.width,
          height: viewport.height,
          deviceScaleFactor: 1,
          mobile: false,
        });
        await ctx.sleep(200);
        const fit = await readWizard(ctx);
        checks.push(
          assert(
            fit.fits &&
              fit.doc.scrollWidth <= viewport.width + 1 &&
              !fit.bodyOverflowX &&
              fit.bodyScrollable,
            `wizard fits ${viewport.width}x${viewport.height} without horizontal overflow`,
            {
              viewport: fit.viewport,
              wizard: fit.wizard,
              doc: fit.doc,
              bodyOverflowX: fit.bodyOverflowX,
              bodyScrollable: fit.bodyScrollable,
            },
          ),
        );
        if (viewport.width === 1024) {
          await ctx.artifact("onboarding-wizard-step3-1024x768-full");
        }
      }
      await ctx.cdp.send("Emulation.setDeviceMetricsOverride", {
        width: 1440,
        height: 900,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await ctx.sleep(200);

      // --- Step 4: Build rooms & collaborating ---
      await ctx.click(".wizard__next");
      await waitForWizardTitle(ctx, "Build rooms & collaborating");
      await ctx.sleep(150);
      const step4 = await readWizard(ctx);
      checks.push(
        assert(
          step4.stepCount === "Step 4 of 5" &&
            step4.cards >= 4 &&
            step4.img &&
            step4.img.src.includes("onboarding/build.webp") &&
            step4.img.naturalWidth > 0,
          "step 4 shows build-room cards and the build illustration",
          {
            stepCount: step4.stepCount,
            cards: step4.cards,
            img: step4.img,
          },
        ),
      );
      await ctx.artifact("onboarding-wizard-step4", ".wizard");

      // --- Step 5: You're set + Get started ---
      await ctx.click(".wizard__next");
      await waitForWizardTitle(ctx, "You’re set");
      await ctx.sleep(150);
      const step5 = await readWizard(ctx);
      checks.push(
        assert(
          step5.stepCount === "Step 5 of 5" &&
            step5.checklist >= 3 &&
            step5.hasStart &&
            step5.hasBack &&
            !step5.hasNext,
          "final step shows the checklist and Get started button",
          {
            stepCount: step5.stepCount,
            checklist: step5.checklist,
            hasStart: step5.hasStart,
            hasBack: step5.hasBack,
            hasNext: step5.hasNext,
          },
        ),
      );
      await ctx.artifact("onboarding-wizard-step5", ".wizard");

      await ctx.click(".wizard__start");
      const wizardClosed = await ctx.waitFor(
        '!document.querySelector(".wizard") && !document.querySelector(".wizard-overlay")',
        3000,
      );
      const onboarding = await ctx.readStorage("crew.onboarding.v1");
      const crews = await ctx.readStorage("crew.crews.v1");
      const createdCrew = (Array.isArray(crews) ? crews : []).find(
        (c) => c && c.name === "QA Wizard Crew",
      );
      const record = createdCrew && onboarding ? onboarding[createdCrew.id] : null;
      checks.push(
        assert(
          wizardClosed &&
            createdCrew &&
            record &&
            record.version === 1 &&
            typeof record.completedAt === "number" &&
            record.completedAt > 0 &&
            record.skipped !== true,
          "Get started closes the wizard and persists completed onboarding for the crew",
          { wizardClosed, crewId: createdCrew?.id, onboarding },
        ),
      );

      // Reload without clearing localStorage: wizard must not reappear.
      await ctx.reload({ width: 1440, height: 900 });
      await ctx.waitForSelector(".shell", 8000);
      await ctx.sleep(400);
      const afterReload = JSON.parse(
        await ctx.evaluate(`JSON.stringify({
          hasWizard: Boolean(document.querySelector(".wizard")),
          hasOverlay: Boolean(document.querySelector(".wizard-overlay")),
          onboarding: localStorage.getItem("crew.onboarding.v1"),
        })`),
      );
      checks.push(
        assert(
          !afterReload.hasWizard &&
            !afterReload.hasOverlay &&
            afterReload.onboarding &&
            afterReload.onboarding.includes(createdCrew?.id ?? "__missing__"),
          "wizard does not reappear after reload with persisted completion",
          { afterReload, crewId: createdCrew?.id },
        ),
      );

      return { checks };
    },
  },
  {
    id: "onboarding-wizard-skip-1440x900",
    title:
      "Skipping the onboarding wizard (button and Escape) persists skipped state and stops it reappearing",
    async run(ctx) {
      await ctx.seed(
        seedState({
          onboardingComplete: false,
          layout: "stack",
          lastChannel: "general",
        }),
        { width: 1440, height: 900 },
      );

      const checks = [];
      const opened = await ctx.waitForSelector(".wizard", 4000);
      checks.push(
        assert(opened, "wizard auto-opens when crew has no onboarding record"),
      );
      await ctx.click(".wizard__skip");
      const closed = await ctx.waitFor('!document.querySelector(".wizard")', 3000);
      const stored = await ctx.readStorage("crew.onboarding.v1");
      const rec = stored?.["qa-crew"];
      checks.push(
        assert(
          closed &&
            rec &&
            rec.version === 1 &&
            typeof rec.completedAt === "number" &&
            rec.completedAt > 0 &&
            rec.skipped === true,
          "Skip tour persists a skipped record and closes the wizard",
          { closed, stored },
        ),
      );

      await ctx.reload({ width: 1440, height: 900 });
      await ctx.waitForSelector(".shell", 8000);
      await ctx.sleep(300);
      checks.push(
        assert(
          !(await ctx.evaluate('Boolean(document.querySelector(".wizard"))')),
          "skipped wizard does not reappear after reload",
        ),
      );

      // Escape also closes/skips and persists.
      await ctx.evaluate(
        `(() => { localStorage.removeItem("crew.onboarding.v1"); window.__qaOld = true; })()`,
      );
      await ctx.reload({ width: 1440, height: 900 });
      await ctx.waitForSelector(".shell", 8000);
      const reopened = await ctx.waitForSelector(".wizard", 4000);
      await ctx.press("Escape");
      const closedByEscape = await ctx.waitFor(
        '!document.querySelector(".wizard")',
        3000,
      );
      const storedAfterEscape = await ctx.readStorage("crew.onboarding.v1");
      checks.push(
        assert(
          reopened &&
            closedByEscape &&
            storedAfterEscape?.["qa-crew"]?.skipped === true,
          "Escape closes/skips the wizard and persists skipped state",
          { reopened, closedByEscape, storedAfterEscape },
        ),
      );

      return { checks };
    },
  },
  {
    id: "onboarding-wizard-replay-connected-1440x900",
    title:
      "Replay welcome tour from Settings reflects live saved connections as Connected without altering settings",
    async run(ctx) {
      const connectionsSeed = [
        {
          id: "conn-ollama",
          name: "Local Ollama",
          kind: "llm",
          url: "http://localhost:11434",
          model: "qwen3:8b",
          templateId: "ollama",
        },
        {
          id: "conn-openai",
          name: "OpenAI (paused)",
          kind: "llm",
          url: "https://api.openai.com/v1",
          templateId: "openai",
          enabled: false,
        },
      ];
      const seed = {
        ...seedState({ layout: "stack", lastChannel: "general" }),
        "crew.connections.v1": JSON.stringify(connectionsSeed),
      };
      await ctx.seed(seed, { width: 1440, height: 900 });
      await ctx.sleep(300);

      const before = JSON.parse(
        await ctx.evaluate(`JSON.stringify({
          onboarding: localStorage.getItem("crew.onboarding.v1"),
          connections: localStorage.getItem("crew.connections.v1"),
          crews: localStorage.getItem("crew.crews.v1"),
          hasWizard: Boolean(document.querySelector(".wizard")),
        })`),
      );
      const checks = [
        assert(
          !before.hasWizard,
          "completed crew does not auto-show the wizard",
        ),
      ];

      // Open Settings from the sidebar footer, then Replay welcome tour.
      await ctx.clickByText("button", "Settings");
      const settingsOpen = await ctx.waitForSelector(".settings-popup", 3000);
      const replayBtn = await ctx.waitForSelector(".settings-replay", 2000);
      const replayLabel = await ctx.evaluate(
        `(document.querySelector(".settings-replay")?.textContent || "").trim()`,
      );
      await ctx.click(".settings-replay");
      const wizardOpen = await ctx.waitForSelector(".wizard", 3000);
      const settingsClosed = await ctx.waitFor(
        '!document.querySelector(".settings-popup")',
        2000,
      );
      await waitForWizardTitle(ctx, "Welcome to CrewCrows");
      const step1 = await readWizard(ctx);
      checks.push(
        assert(
          settingsOpen &&
            replayBtn &&
            replayLabel === "Replay welcome tour" &&
            wizardOpen &&
            settingsClosed &&
            step1.stepCount === "Step 1 of 5",
          "Replay welcome tour button in Settings closes Settings and opens the wizard at step 1",
          {
            settingsOpen,
            replayBtn,
            replayLabel,
            wizardOpen,
            settingsClosed,
            stepCount: step1.stepCount,
          },
        ),
      );

      // Advance to Connections step.
      await ctx.click(".wizard__next");
      await waitForWizardTitle(ctx, "How a crew works");
      await ctx.click(".wizard__next");
      await waitForWizardTitle(ctx, "Connect your AI (optional)");
      await ctx.sleep(150);
      const connState = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const wizard = document.querySelector(".wizard");
          const clean = (el) => (el?.textContent || "").replace(/\\s+/g, " ").trim();
          return {
            connections: [...wizard.querySelectorAll(".wizard__conn")].map((el) => ({
              status: el.getAttribute("data-status"),
              text: clean(el),
              pill: clean(el.querySelector(".wizard__pill")),
              pillClass: el.querySelector(".wizard__pill")?.className || "",
            })),
            providers: [...wizard.querySelectorAll(".wizard__provider")].map((el) => ({
              id: el.getAttribute("data-provider"),
              status: el.getAttribute("data-status"),
              text: clean(el),
              pill: clean(el.querySelector(".wizard__pill")),
            })),
            configuredCount: clean(wizard.querySelector(".wizard__configured-count")),
            connectionsBtn: clean(wizard.querySelector(".wizard__connections-btn")),
          };
        })())`),
      );
      const ollamaConn = connState.connections.find((c) =>
        c.text.includes("Local Ollama"),
      );
      const openaiConn = connState.connections.find((c) =>
        c.text.includes("OpenAI (paused)"),
      );
      const providerOf = (id) =>
        connState.providers.find((p) => p.id === id);
      const ollamaCard = providerOf("ollama");
      const openaiCard = providerOf("openai");
      const anthropicCard = providerOf("anthropic");
      checks.push(
        assert(
          connState.connections.length === 2 &&
            ollamaConn?.status === "connected" &&
            ollamaConn.pill === "Connected" &&
            ollamaConn.text.includes("qwen3:8b") &&
            openaiConn?.status === "disabled" &&
            openaiConn.pill === "Configured (off)" &&
            connState.configuredCount === "1 connected",
          "replay lists saved connections with live Connected / Configured (off) state",
          connState,
        ),
        assert(
          ollamaCard?.status === "connected" &&
            ollamaCard.pill === "Connected" &&
            openaiCard?.status === "disabled" &&
            openaiCard.pill === "Configured (off)" &&
            anthropicCard?.status === "none" &&
            anthropicCard.pill === "Add in Connections" &&
            connState.connectionsBtn === "Open Connections",
          "provider cards reflect connected, disabled and unconfigured templates",
          connState.providers,
        ),
      );
      await ctx.artifact("onboarding-wizard-replay-connections", ".wizard");

      // Finish the replay: Get started closes without changing saved state.
      await ctx.click(".wizard__next");
      await waitForWizardTitle(ctx, "Build rooms & collaborating");
      await ctx.click(".wizard__next");
      await waitForWizardTitle(ctx, "You’re set");
      const step5 = await readWizard(ctx);
      checks.push(
        assert(
          step5.lead.includes("replay") &&
            step5.lead.includes("Settings") &&
            step5.checklist >= 3,
          "final step mentions replaying from Settings and shows the checklist",
          { lead: step5.lead, checklist: step5.checklist },
        ),
      );
      await ctx.click(".wizard__start");
      const closed = await ctx.waitFor('!document.querySelector(".wizard")', 3000);
      const after = JSON.parse(
        await ctx.evaluate(`JSON.stringify({
          onboarding: localStorage.getItem("crew.onboarding.v1"),
          connections: localStorage.getItem("crew.connections.v1"),
          crews: localStorage.getItem("crew.crews.v1"),
          hasWizard: Boolean(document.querySelector(".wizard")),
          hasSettings: Boolean(document.querySelector(".settings-popup")),
        })`),
      );
      checks.push(
        assert(
          closed &&
            !after.hasWizard &&
            !after.hasSettings &&
            after.onboarding === before.onboarding &&
            after.connections === before.connections &&
            after.crews === before.crews,
          "replay Get started closes the wizard and leaves onboarding record, connections and crews untouched",
          { closed, after, before },
        ),
      );

      // Reload: still no auto wizard; replay remains reopenable and Escape
      // closes without overwriting the original completion record.
      await ctx.reload({ width: 1440, height: 900 });
      await ctx.waitForSelector(".shell", 8000);
      await ctx.sleep(350);
      const afterReload = JSON.parse(
        await ctx.evaluate(`JSON.stringify({
          hasWizard: Boolean(document.querySelector(".wizard")),
          onboarding: localStorage.getItem("crew.onboarding.v1"),
        })`),
      );
      checks.push(
        assert(
          !afterReload.hasWizard &&
            afterReload.onboarding === before.onboarding,
          "completed crew still skips the wizard after reload with unchanged onboarding record",
          { afterReload, before },
        ),
      );

      await ctx.clickByText("button", "Settings");
      await ctx.waitForSelector(".settings-replay", 3000);
      await ctx.click(".settings-replay");
      const reopened = await ctx.waitForSelector(".wizard", 3000);
      await ctx.press("Escape");
      const closedAgain = await ctx.waitFor(
        '!document.querySelector(".wizard")',
        3000,
      );
      const finalOnboarding = await ctx.evaluate(
        `localStorage.getItem("crew.onboarding.v1")`,
      );
      checks.push(
        assert(
          reopened &&
            closedAgain &&
            finalOnboarding === before.onboarding,
          "replay can be reopened again and Escape keeps the original completedAt",
          { reopened, closedAgain, unchanged: finalOnboarding === before.onboarding },
        ),
      );

      return { checks };
    },
  },
  {
    id: "invite-link-asks-first",
    title: "An invite link asks before it adds a crew or switches to it",
    async run(ctx) {
      await ctx.seed(seedState());
      const checks = [];
      const state = async () => ({
        crews: ((await ctx.readStorage("crew.crews.v1")) ?? []).map((c) => c.room),
        active: await ctx.evaluate(`localStorage.getItem("crew.activeCrew.v1")`),
        popup: await ctx.evaluate(
          `document.querySelector(".confirm-popup")?.textContent ?? ""`,
        ),
      });
      const before = await state();
      const openLink = async () => {
        await ctx.evaluate(`location.hash = "#/join/${fakeInviteCode()}"`);
        await ctx.reload();
        return ctx.waitForSelector(".confirm-popup", 5000);
      };

      const asked = await openLink();
      const open = await state();
      checks.push(
        assert(
          asked &&
            open.popup.includes("Joined QA Crew") &&
            !open.crews.includes("crew-ui-qa-joined-room") &&
            open.active === before.active,
          "The link shows a question and changes nothing yet",
          { before, open },
        ),
        assert(
          !(await ctx.evaluate("location.hash")).includes("join"),
          "The code is gone from the address",
        ),
      );

      await ctx.artifact("invite-link-question");
      await ctx.clickByText(".confirm-popup button", "Cancel", { exact: true });
      const cancelled = await state();
      checks.push(
        assert(
          !cancelled.popup && cancelled.crews.length === before.crews.length,
          "Cancel leaves everything as it was",
          cancelled,
        ),
      );

      await openLink();
      await ctx.clickByText(".confirm-popup button", "Join server", { exact: true });
      const joined = await state();
      checks.push(
        assert(
          joined.crews.includes("crew-ui-qa-joined-room") &&
            joined.active !== before.active,
          "Join adds the crew and opens it",
          joined,
        ),
      );

      const askedAgain = await openLink();
      const known = await state();
      // The welcome tour of the new crew is open too.
      const onTop = await ctx.evaluate(`(() => {
        const r = document.querySelector(".confirm-popup").getBoundingClientRect();
        const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return Boolean(at?.closest(".confirm-popup"));
      })()`);
      checks.push(
        assert(onTop, "The question lies on top of everything else"),
        assert(
          askedAgain && known.popup.includes("already have this server"),
          "A link for a crew you have says so",
          known,
        ),
      );
      return { checks };
    },
  },
];

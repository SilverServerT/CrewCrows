/**
 * Start screen / crew onboarding flows: creating a fresh crew and joining
 * via a pasted `crew1.` invite code (all fake data, fresh localStorage).
 */
import { assert } from "../lib.mjs";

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
];

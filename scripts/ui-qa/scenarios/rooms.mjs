/**
 * Default-room and room-preset QA scenarios (all fake local data).
 */
import { assert, seedState } from "../lib.mjs";

const DISPLAY_NAME_SELECTOR = 'input[placeholder="What should people call you?"]';
const CREW_NAME_SELECTOR = 'input[placeholder="e.g. Game Night"]';

function readDefaultCrewStorageExpression(crewName) {
  return `(() => {
    try {
      const crews = JSON.parse(localStorage.getItem("crew.crews.v1") || "[]");
      return crews.find((c) => c && c.name === ${JSON.stringify(crewName)}) || null;
    } catch { return null; }
  })()`;
}

function customChannelExistsExpression(predicate) {
  return `(() => {
    try {
      const crews = JSON.parse(localStorage.getItem("crew.crews.v1") || "[]");
      const crew = crews.find((c) => c && c.id === "qa-crew");
      const list = crew && Array.isArray(crew.customChannels) ? crew.customChannels : [];
      return list.some((c) => c && (${predicate}));
    } catch { return false; }
  })()`;
}

async function sidebarChannelsSnapshot(ctx) {
  return JSON.parse(
    await ctx.evaluate(`JSON.stringify((() => {
      return [...document.querySelectorAll(".sidebar .channel")].map((el) => {
        const glyphEl = el.querySelector(".channel__glyph");
        const img = glyphEl ? glyphEl.querySelector("img") : null;
        return {
          ariaLabel: el.getAttribute("aria-label") || "",
          glyph: glyphEl ? (glyphEl.textContent || "").trim() : "",
          hasGlyphImg: Boolean(img),
          active: el.classList.contains("channel--active"),
        };
      });
    })())`),
  );
}

const POPUP = '.create-room-popup[role="dialog"][aria-label="New room"]';

async function openRoomPopup(ctx) {
  await ctx.clickByText(".section-add-btn", "+ Room");
  return ctx.waitForSelector(POPUP, 3000);
}

function popupGone(ctx) {
  return ctx.waitFor(`!document.querySelector(".create-room-popup")`, 3000);
}

async function popupState(ctx) {
  return JSON.parse(
    await ctx.evaluate(`JSON.stringify((() => {
      const popup = document.querySelector(".create-room-popup");
      const active = document.activeElement;
      const body = popup?.querySelector(".server-settings-body");
      const r = popup?.getBoundingClientRect();
      const inView = (el) => {
        const b = el.getBoundingClientRect();
        return b.top >= r.top - 1 && b.bottom <= r.bottom + 1 && b.left >= r.left - 1 && b.right <= r.right + 1;
      };
      const crews = JSON.parse(localStorage.getItem("crew.crews.v1") || "[]");
      return {
        open: Boolean(popup),
        focusInside: Boolean(popup && popup.contains(active)),
        focusLabel: active?.getAttribute("aria-label") || (active?.textContent || "").trim().slice(0, 40),
        onAddButton: Boolean(active?.classList.contains("section-add-btn")) && (active.textContent || "").trim() === "+ Room",
        portal: popup?.parentElement === document.body,
        name: popup?.querySelector('input[aria-label="Room name"]')?.value ?? null,
        type: popup?.querySelector('select[aria-label="Room type"]')?.value ?? null,
        submitDisabled: popup?.querySelector('form.room-create button[type="submit"]')?.disabled ?? null,
        fits: Boolean(r && r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight),
        overflowX: Boolean(body && body.scrollWidth > body.clientWidth + 1),
        allVisible: Boolean(popup) && [...popup.querySelectorAll("button, input, select")].every(inView),
        clippedText: popup ? [...popup.querySelectorAll(".room-preset__label, .room-preset__desc")].filter((el) => el.scrollWidth > el.clientWidth + 1).length : null,
        inlineForm: Boolean(document.querySelector(".sidebar form.room-create, .sidebar .room-presets")),
        roomCount: (crews.find((c) => c && c.id === "qa-crew")?.customChannels ?? []).length,
      };
    })())`),
  );
}

async function pressShiftTab(ctx) {
  const key = { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, modifiers: 8 };
  await ctx.cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...key });
  await ctx.cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
  await ctx.sleep(100);
}

async function clickBackdrop(ctx) {
  const at = { x: 8, y: 8, button: "left", clickCount: 1 };
  await ctx.cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", ...at });
  await ctx.cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at });
  await ctx.sleep(150);
}

function roomPopupScenario(width, height) {
  return {
    id: `room-popup-${width}x${height}`,
    title: `New room popup: focus, keyboard, close paths, create and fit at ${width}x${height}`,
    async run(ctx) {
      await ctx.seed(seedState({ layout: "stack", lastChannel: "general" }), { width, height });
      const checks = [];

      const opened = await openRoomPopup(ctx);
      const start = await popupState(ctx);
      checks.push(
        assert(opened && start.portal && !start.inlineForm, "+ Room opens a New room dialog outside the sidebar", start),
        assert(start.focusInside && start.focusLabel === "Room name", "focus moves to the room name", start),
        assert(start.name === "" && start.type === "video" && start.submitDisabled, "form starts empty with Create disabled", start),
        assert(start.fits && !start.overflowX && start.allVisible && start.clippedText === 0, "popup fits the window with nothing cut off", start),
      );
      await ctx.artifact(`room-popup-${width}x${height}-open`);

      const trail = [];
      for (let i = 0; i < 10; i++) {
        await ctx.press("Tab");
        trail.push(await popupState(ctx));
      }
      for (let i = 0; i < 10; i++) {
        await pressShiftTab(ctx);
        trail.push(await popupState(ctx));
      }
      checks.push(
        assert(
          trail.every((s) => s.focusInside) && new Set(trail.map((s) => s.focusLabel)).size > 3,
          "Tab and Shift+Tab stay inside the popup",
          trail.map((s) => s.focusLabel),
        ),
      );

      await ctx.evaluate(`document.querySelector('button[data-preset="watch-party"]')?.click()`);
      const afterDisabled = await popupState(ctx);
      checks.push(
        assert(afterDisabled.open && afterDisabled.roomCount === start.roomCount, "disabled Watch Party does nothing", afterDisabled),
      );

      // Each close path leaves no room behind, and the form is empty next time.
      for (const [label, close] of [
        ["Escape", () => ctx.press("Escape")],
        ["Cancel", () => ctx.clickByText(".create-room-popup button", "Cancel", { exact: true })],
        ["close button", () => ctx.click('.create-room-popup button[aria-label="Close new room"]')],
        ["backdrop click", () => clickBackdrop(ctx)],
      ]) {
        await ctx.fill('input[aria-label="Room name"]', "Never made");
        await ctx.select('select[aria-label="Room type"]', "code");
        await close();
        const gone = await popupGone(ctx);
        const closed = await popupState(ctx);
        await openRoomPopup(ctx);
        const again = await popupState(ctx);
        checks.push(
          assert(gone && closed.onAddButton && closed.roomCount === start.roomCount, `${label} closes without creating and focus returns to + Room`, closed),
          assert(again.name === "" && again.type === "video", `form is empty after ${label}`, again),
        );
      }

      // A blank name must not create anything.
      await ctx.fill('input[aria-label="Room name"]', "   ");
      await ctx.press("Enter");
      const blank = await popupState(ctx);
      checks.push(
        assert(blank.open && blank.submitDisabled && blank.roomCount === start.roomCount, "a blank name creates nothing", blank),
      );

      await ctx.click('button[data-preset="game-night"]');
      const presetClosed = await popupGone(ctx);
      const afterPreset = await popupState(ctx);
      checks.push(
        assert(presetClosed && afterPreset.onAddButton && afterPreset.roomCount === start.roomCount + 1, "a preset creates a room, closes and returns focus", afterPreset),
      );

      await openRoomPopup(ctx);
      await ctx.fill('input[aria-label="Room name"]', "Popup Custom");
      await ctx.select('select[aria-label="Room type"]', "voice");
      await ctx.click('form.room-create button[type="submit"]');
      const customClosed = await popupGone(ctx);
      const afterCustom = await popupState(ctx);
      const made = await ctx.evaluate(customChannelExistsExpression(`c.name === "Popup Custom" && c.mode === "voice" && !("preset" in c)`));
      checks.push(
        assert(customClosed && made && afterCustom.onAddButton && afterCustom.roomCount === start.roomCount + 2, "the custom form creates a room, closes and returns focus", afterCustom),
      );

      // Leave the popup open for the final screenshot.
      await openRoomPopup(ctx);
      return { checks };
    },
  };
}

export default [
  roomPopupScenario(1440, 900),
  roomPopupScenario(900, 600),
  {
    id: "default-rooms-1440x900",
    title:
      "New crew gets five default rooms (General, Hangout, AFK, Build Room, ImageGen) and no default Voice room",
    async run(ctx) {
      await ctx.seedAny({}, { width: 1440, height: 900 });

      await ctx.fill(DISPLAY_NAME_SELECTOR, "QA Tester");
      await ctx.fill(CREW_NAME_SELECTOR, "Default Rooms Crew");
      await ctx.clickByText("button", "Create crew", { exact: true });

      const shellReady = await ctx.waitForSelector(".shell", 8000);
      // Close the first-run wizard so the sidebar is unobstructed for checks.
      const wizardSkip = await ctx.waitForSelector(".wizard__skip", 4000);
      if (wizardSkip) {
        await ctx.click(".wizard__skip");
        await ctx.waitFor('!document.querySelector(".wizard")', 3000);
      }

      const crew = JSON.parse(
        await ctx.evaluate(
          `JSON.stringify(${readDefaultCrewStorageExpression("Default Rooms Crew")})`,
        ),
      );
      const channels = Array.isArray(crew?.channels) ? crew.channels : [];
      const sidebar = await sidebarChannelsSnapshot(ctx);
      const overflow = JSON.parse(
        await ctx.evaluate(`JSON.stringify({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        })`),
      );

      const expected = [
        { id: "general", name: "General", mode: "video" },
        { id: "hangout", name: "Hangout", mode: "video" },
        { id: "afk", name: "AFK", mode: "idle" },
        {
          id: "build-room",
          name: "Build Room",
          mode: "code",
          preset: "build-room",
        },
        {
          id: "image-gen",
          name: "ImageGen",
          mode: "video",
          preset: "image-gen",
        },
      ];
      const buildSidebar = sidebar.find((c) =>
        c.ariaLabel.startsWith("Build Room ("),
      );
      const imageSidebar = sidebar.find((c) =>
        c.ariaLabel.startsWith("ImageGen ("),
      );

      const checks = [
        assert(shellReady, "app shell renders after creating crew"),
        assert(wizardSkip, "first-run wizard opens for the new crew"),
        assert(
          crew && Array.isArray(crew.channels),
          "crew.crews.v1 stores the new crew with channels",
          crew,
        ),
        assert(
          channels.length === 5 &&
            JSON.stringify(channels) === JSON.stringify(expected),
          "new crew has exactly 5 default channels (General video, Hangout video, AFK idle, Build Room code preset build-room, ImageGen video preset image-gen)",
          channels,
        ),
        assert(
          !channels.some((c) => c.id === "voice" || /^voice$/i.test(c.name)),
          "new crew has no default Voice channel",
          channels,
        ),
        assert(
          sidebar.length === 5 &&
            ["General", "Hangout", "AFK", "Build Room", "ImageGen"].every((name) =>
              sidebar.some((c) => c.ariaLabel.startsWith(`${name} (`)),
            ) &&
            !sidebar.some((c) => c.ariaLabel.startsWith("Voice (")),
          "sidebar displays exactly the 5 default channels and no Voice room",
          sidebar,
        ),
        assert(
          buildSidebar &&
            buildSidebar.glyph === "</>" &&
            /code/.test(buildSidebar.ariaLabel),
          "sidebar shows Build Room with its code icon and code label",
          buildSidebar,
        ),
        assert(
          imageSidebar &&
            imageSidebar.glyph === "🎨" &&
            /cam/.test(imageSidebar.ariaLabel),
          "sidebar shows ImageGen with its palette icon and cam label",
          imageSidebar,
        ),
        assert(
          overflow.scrollWidth <= overflow.innerWidth + 1,
          "shell has no horizontal overflow with the new defaults",
          overflow,
        ),
      ];

      return { checks };
    },
  },
  {
    id: "room-presets-1440x900",
    title:
      "Preset rooms: create Game Night, Build Room, and ImageGen in one click, keep Watch Party disabled, and preserve the custom form",
    async run(ctx) {
      // Seed an existing custom preset room named "Pictures" so migration
      // suppresses the default ImageGen room (preset-based dedupe), letting
      // the first ImageGen preset click create "ImageGen" and the duplicate
      // click create "ImageGen 2".
      const seed = seedState({ layout: "stack", lastChannel: "general" });
      const seededCrews = JSON.parse(seed["crew.crews.v1"]);
      seededCrews[0].customChannels = [
        { id: "pics", name: "Pictures", mode: "video", preset: "image-gen" },
      ];
      seed["crew.crews.v1"] = JSON.stringify(seededCrews);
      await ctx.seed(seed, {
        width: 1440,
        height: 900,
      });

      await ctx.clickByText(".section-add-btn", "+ Room");
      const presetsReady = await ctx.waitForSelector(".room-presets", 3000);
      const presetSnapshot = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const popup = document.querySelector(".create-room-popup");
          const popupRect = popup ? popup.getBoundingClientRect() : null;
          const grid = document.querySelector(".room-presets");
          const gridRect = grid ? grid.getBoundingClientRect() : null;
          return {
            popupRect,
            gridRect,
            presets: [...document.querySelectorAll(".room-presets button[data-preset]")].map((el) => {
              const r = el.getBoundingClientRect();
              const descId = el.getAttribute("aria-describedby");
              const desc = descId ? document.getElementById(descId) : null;
              return {
                id: el.getAttribute("data-preset"),
                text: (el.textContent || "").replace(/\\s+/g, " ").trim(),
                title: el.getAttribute("title") || "",
                disabled: Boolean(el.disabled),
                ariaDisabled: el.getAttribute("aria-disabled"),
                describedBy: desc ? (desc.textContent || "").replace(/\\s+/g, " ").trim() : "",
                width: r.width,
                height: r.height,
                withinPopup: Boolean(popupRect && r.left >= popupRect.left - 1 && r.right <= popupRect.right + 1),
              };
            }),
            overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
            customFormPresent: Boolean(document.querySelector('.create-room-popup form.room-create input[aria-label="Room name"]')),
          };
        })())`),
      );
      const byId = (id) => presetSnapshot.presets.find((p) => p.id === id);
      const gamePreset = byId("game-night");
      const watchPreset = byId("watch-party");
      const buildPreset = byId("build-room");
      const imagePreset = byId("image-gen");

      const checks = [
        assert(presetsReady, "+ Room opens the popup with the preset cards"),
        assert(
          ["game-night", "watch-party", "build-room", "image-gen"].every((id) =>
            Boolean(byId(id)),
          ) && presetSnapshot.presets.length === 4,
          "room preset cards render for Game Night, Watch Party, Build Room and ImageGen",
          presetSnapshot.presets,
        ),
        assert(
          gamePreset &&
            !gamePreset.disabled &&
            gamePreset.ariaDisabled === null &&
            /Game Night/.test(gamePreset.text),
          "Game Night preset is enabled with a visible label",
          gamePreset,
        ),
        assert(
          buildPreset &&
            !buildPreset.disabled &&
            buildPreset.ariaDisabled === null &&
            /Build Room/.test(buildPreset.text),
          "Build Room preset is enabled with a visible label",
          buildPreset,
        ),
        assert(
          imagePreset &&
            !imagePreset.disabled &&
            imagePreset.ariaDisabled === null &&
            /ImageGen/.test(imagePreset.text) &&
            /image/i.test(imagePreset.title),
          "ImageGen preset is enabled with a visible label and image description",
          imagePreset,
        ),
        assert(
          watchPreset &&
            watchPreset.disabled &&
            watchPreset.ariaDisabled === "true" &&
            /screen-share audio/i.test(watchPreset.title) &&
            /coming soon/i.test(watchPreset.title) &&
            /Soon/.test(watchPreset.text) &&
            /screen-share audio/i.test(watchPreset.text) &&
            /coming soon/i.test(watchPreset.describedBy),
          "Watch Party is disabled with a visible Soon tag and screen-share audio reason",
          watchPreset,
        ),
        assert(
          presetSnapshot.presets.every((p) => p.withinPopup && p.width > 0 && p.height > 0) &&
            !presetSnapshot.overflow &&
            presetSnapshot.customFormPresent,
          "preset cards fit inside the popup without overflow and custom form stays available",
          presetSnapshot,
        ),
      ];

      // One-click Game Night.
      await ctx.click('button[data-preset="game-night"]');
      const gameCreated = await ctx.waitFor(
        customChannelExistsExpression(
          `c.name.includes("Game Night") && c.mode === "voice" && c.preset === "game-night"`,
        ),
        4000,
      );
      let crews = await ctx.readStorage("crew.crews.v1");
      let qaCrew = (Array.isArray(crews) ? crews : []).find((c) => c?.id === "qa-crew");
      let gameChannel = (qaCrew?.customChannels ?? []).find(
        (c) => c && c.preset === "game-night" && c.mode === "voice",
      );
      let sidebar = await sidebarChannelsSnapshot(ctx);
      let gameSidebar = sidebar.find(
        (c) => gameChannel && c.ariaLabel.startsWith(`${gameChannel.name} (`),
      );
      checks.push(
        assert(
          gameCreated && gameChannel && gameChannel.mode === "voice",
          "Game Night creates a voice channel with preset game-night",
          gameChannel,
        ),
        assert(
          gameSidebar && gameSidebar.glyph === "🎮" && /voice/.test(gameSidebar.ariaLabel),
          "sidebar shows Game Night with its preset icon and voice label",
          { gameSidebar, sidebar },
        ),
      );

      // One-click Build Room: the default Build Room already exists, so the
      // preset creates a numbered duplicate ("Build Room 2").
      await ctx.clickByText(".section-add-btn", "+ Room");
      await ctx.waitForSelector(".room-presets", 3000);
      await ctx.click('button[data-preset="build-room"]');
      const buildCreated = await ctx.waitFor(
        customChannelExistsExpression(
          `c.name === "Build Room 2" && c.mode === "code" && c.preset === "build-room"`,
        ),
        4000,
      );
      crews = await ctx.readStorage("crew.crews.v1");
      qaCrew = (Array.isArray(crews) ? crews : []).find((c) => c?.id === "qa-crew");
      const buildChannel = (qaCrew?.customChannels ?? []).find(
        (c) => c && c.preset === "build-room" && c.mode === "code",
      );
      sidebar = await sidebarChannelsSnapshot(ctx);
      const buildSidebar = sidebar.find(
        (c) => buildChannel && c.ariaLabel.startsWith(`${buildChannel.name} (`),
      );
      checks.push(
        assert(
          buildCreated &&
            buildChannel &&
            buildChannel.mode === "code" &&
            buildChannel.name === "Build Room 2" &&
            buildChannel.id === "build-room-2",
          "Build Room preset with the default Build Room present creates Build Room 2 with a unique id",
          buildChannel,
        ),
        assert(
          buildSidebar && buildSidebar.glyph === "</>" && /code/.test(buildSidebar.ariaLabel),
          "sidebar shows Build Room 2 with its code icon and code label",
          { buildSidebar, sidebar },
        ),
      );

      // One-click ImageGen: "Pictures" only holds the preset, so the first
      // click creates "ImageGen" and the duplicate creates "ImageGen 2".
      await ctx.clickByText(".section-add-btn", "+ Room");
      await ctx.waitForSelector(".room-presets", 3000);
      await ctx.click('button[data-preset="image-gen"]');
      const imageCreated = await ctx.waitFor(
        customChannelExistsExpression(
          `c.name === "ImageGen" && c.mode === "video" && c.preset === "image-gen"`,
        ),
        4000,
      );
      crews = await ctx.readStorage("crew.crews.v1");
      qaCrew = (Array.isArray(crews) ? crews : []).find((c) => c?.id === "qa-crew");
      const imageChannel = (qaCrew?.customChannels ?? []).find(
        (c) => c && c.name === "ImageGen" && c.preset === "image-gen",
      );
      sidebar = await sidebarChannelsSnapshot(ctx);
      let imageSidebar = sidebar.find(
        (c) => imageChannel && c.ariaLabel.startsWith(`${imageChannel.name} (`),
      );
      checks.push(
        assert(
          imageCreated &&
            imageChannel &&
            imageChannel.mode === "video" &&
            imageChannel.preset === "image-gen" &&
            imageChannel.id === "image-gen",
          "ImageGen preset creates a video ImageGen room with preset image-gen",
          imageChannel,
        ),
        assert(
          imageSidebar &&
            imageSidebar.glyph === "🎨" &&
            /cam/.test(imageSidebar.ariaLabel),
          "sidebar shows ImageGen with its palette icon and cam label",
          { imageSidebar, sidebar },
        ),
      );

      await ctx.clickByText(".section-add-btn", "+ Room");
      await ctx.waitForSelector(".room-presets", 3000);
      await ctx.click('button[data-preset="image-gen"]');
      const imageDuplicateCreated = await ctx.waitFor(
        customChannelExistsExpression(
          `c.name === "ImageGen 2" && c.mode === "video" && c.preset === "image-gen"`,
        ),
        4000,
      );
      crews = await ctx.readStorage("crew.crews.v1");
      qaCrew = (Array.isArray(crews) ? crews : []).find((c) => c?.id === "qa-crew");
      const imageChannel2 = (qaCrew?.customChannels ?? []).find(
        (c) => c && c.name === "ImageGen 2" && c.preset === "image-gen",
      );
      sidebar = await sidebarChannelsSnapshot(ctx);
      imageSidebar = sidebar.find(
        (c) =>
          imageChannel2 && c.ariaLabel.startsWith(`${imageChannel2.name} (`),
      );
      checks.push(
        assert(
          imageDuplicateCreated &&
            imageChannel2 &&
            imageChannel2.mode === "video" &&
            imageChannel2.id === "image-gen-2",
          "clicking ImageGen again creates ImageGen 2 with unique id image-gen-2",
          imageChannel2,
        ),
        assert(
          imageSidebar &&
            imageSidebar.glyph === "🎨" &&
            /cam/.test(imageSidebar.ariaLabel),
          "sidebar shows ImageGen 2 with its palette icon and cam label",
          { imageSidebar, sidebar },
        ),
      );

      // Duplicate Game Night: unique id and visible name.
      await ctx.clickByText(".section-add-btn", "+ Room");
      await ctx.waitForSelector(".room-presets", 3000);
      await ctx.click('button[data-preset="game-night"]');
      const duplicateCreated = await ctx.waitFor(
        customChannelExistsExpression(
          `c.preset === "game-night" && c.name !== ${JSON.stringify(gameChannel?.name ?? "Game Night")}`,
        ),
        4000,
      );
      crews = await ctx.readStorage("crew.crews.v1");
      qaCrew = (Array.isArray(crews) ? crews : []).find((c) => c?.id === "qa-crew");
      const gameChannels = (qaCrew?.customChannels ?? []).filter(
        (c) => c && c.preset === "game-night",
      );
      const gameIds = gameChannels.map((c) => c.id);
      const gameNames = gameChannels.map((c) => c.name);
      checks.push(
        assert(
          duplicateCreated &&
            gameChannels.length === 2 &&
            new Set(gameIds).size === 2 &&
            new Set(gameNames.map((n) => n.toLowerCase())).size === 2 &&
            gameNames.includes("Game Night") &&
            gameNames.includes("Game Night 2"),
          "clicking Game Night twice creates a unique ID and visible name (Game Night 2)",
          gameChannels,
        ),
      );

      // Existing custom form flow still works and stores no preset.
      await ctx.clickByText(".section-add-btn", "+ Room");
      await ctx.waitForSelector('input[aria-label="Room name"]', 3000);
      await ctx.fill('input[aria-label="Room name"]', "Custom Test");
      await ctx.select('select[aria-label="Room type"]', "idle");
      await ctx.click('form.room-create button[type="submit"]');
      const customCreated = await ctx.waitFor(
        customChannelExistsExpression(
          `c.name === "Custom Test" && c.mode === "idle" && !("preset" in c)`,
        ),
        4000,
      );
      crews = await ctx.readStorage("crew.crews.v1");
      qaCrew = (Array.isArray(crews) ? crews : []).find((c) => c?.id === "qa-crew");
      const customChannel = (qaCrew?.customChannels ?? []).find(
        (c) => c && c.name === "Custom Test",
      );
      sidebar = await sidebarChannelsSnapshot(ctx);
      const customSidebar = sidebar.find((c) =>
        c.ariaLabel.startsWith("Custom Test ("),
      );
      const allNames = sidebar.map((c) => c.ariaLabel.split(" (")[0]);
      const finalOverflow = JSON.parse(
        await ctx.evaluate(`JSON.stringify({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        })`),
      );
      checks.push(
        assert(
          customCreated &&
            customChannel &&
            customChannel.mode === "idle" &&
            customChannel.preset === undefined,
          "custom form creates an idle room with no preset",
          customChannel,
        ),
        assert(
          customSidebar && customSidebar.hasGlyphImg && /idle/.test(customSidebar.ariaLabel),
          "sidebar shows the custom idle room with the AFK crow glyph",
          customSidebar,
        ),
        assert(
          new Set(allNames.map((n) => n.toLowerCase())).size === allNames.length &&
            sidebar.some((c) => c.ariaLabel.startsWith("Game Night (")) &&
            sidebar.some((c) => c.ariaLabel.startsWith("Game Night 2 (")) &&
            sidebar.some((c) => c.ariaLabel.startsWith("Build Room (")) &&
            sidebar.some((c) => c.ariaLabel.startsWith("Build Room 2 (")) &&
            sidebar.some((c) => c.ariaLabel.startsWith("ImageGen (")) &&
            sidebar.some((c) => c.ariaLabel.startsWith("ImageGen 2 (")),
          "sidebar channel labels are distinct and include default, preset, and custom rooms",
          sidebar,
        ),
        assert(
          gameSidebar?.glyph !== buildSidebar?.glyph,
          "Game Night and Build Room have distinct sidebar icons",
          { gameGlyph: gameSidebar?.glyph, buildGlyph: buildSidebar?.glyph },
        ),
        assert(
          finalOverflow.scrollWidth <= finalOverflow.innerWidth + 1,
          "no horizontal overflow after creating preset and custom rooms",
          finalOverflow,
        ),
      );

      return { checks };
    },
  },
  {
    id: "legacy-crew-defaults-migrated-1440x900",
    title:
      "Existing crew with legacy default Voice migrates on load: Voice is removed, Build Room and ImageGen are added and persisted, last channel moves to Hangout",
    async run(ctx) {
      await ctx.seed(
        seedState({
          channels: [
            { id: "general", name: "General", mode: "video" },
            { id: "hangout", name: "Hangout", mode: "video" },
            { id: "voice", name: "Voice", mode: "voice" },
            { id: "afk", name: "AFK", mode: "idle" },
          ],
          lastChannel: "voice",
        }),
        { width: 1440, height: 900 },
      );

      const hangoutActive = await ctx.waitFor(
        `(() => {
          const el = document.querySelector(".sidebar .channel--active");
          return Boolean(el && (el.getAttribute("aria-label") || "").startsWith("Hangout ("));
        })()`,
        5000,
      );

      const rawCrews = await ctx.evaluate(
        `localStorage.getItem("crew.crews.v1") || ""`,
      );
      const crews = await ctx.readStorage("crew.crews.v1");
      const qaCrew = (Array.isArray(crews) ? crews : []).find(
        (c) => c?.id === "qa-crew",
      );
      const channels = Array.isArray(qaCrew?.channels) ? qaCrew.channels : [];
      const lastChannelMap = await ctx.readStorage("crew.lastChannel.v1");
      const sidebar = await sidebarChannelsSnapshot(ctx);
      const overflow = JSON.parse(
        await ctx.evaluate(`JSON.stringify({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        })`),
      );

      const expected = [
        { id: "general", name: "General", mode: "video" },
        { id: "hangout", name: "Hangout", mode: "video" },
        { id: "afk", name: "AFK", mode: "idle" },
        {
          id: "build-room",
          name: "Build Room",
          mode: "code",
          preset: "build-room",
        },
        {
          id: "image-gen",
          name: "ImageGen",
          mode: "video",
          preset: "image-gen",
        },
      ];
      const buildSidebar = sidebar.find((c) =>
        c.ariaLabel.startsWith("Build Room ("),
      );
      const imageSidebar = sidebar.find((c) =>
        c.ariaLabel.startsWith("ImageGen ("),
      );

      const checks = [
        assert(
          qaCrew && Array.isArray(qaCrew.channels),
          "crew.crews.v1 still stores the seeded crew",
          qaCrew,
        ),
        assert(
          channels.length === 5 &&
            JSON.stringify(channels) === JSON.stringify(expected) &&
            !channels.some((c) => c.id === "voice" || c.name === "Voice"),
          "migrated crew removes legacy Voice and keeps General/Hangout/AFK plus Build Room and ImageGen",
          channels,
        ),
        assert(
          rawCrews.includes('"id":"hangout"') &&
            rawCrews.includes('"id":"afk"') &&
            rawCrews.includes('"id":"build-room"') &&
            rawCrews.includes('"preset":"build-room"') &&
            rawCrews.includes('"id":"image-gen"') &&
            rawCrews.includes('"preset":"image-gen"') &&
            !rawCrews.includes('"id":"voice","name":"Voice"'),
          "migration (including added Build Room and ImageGen) is persisted back to crew.crews.v1",
          rawCrews,
        ),
        assert(
          lastChannelMap &&
            lastChannelMap["qa-crew"] === "hangout" &&
            hangoutActive,
          "remembered last channel voice migrates to Hangout and auto-joins it",
          { lastChannelMap, hangoutActive },
        ),
        assert(
          sidebar.length === 5 &&
            ["General", "Hangout", "AFK", "Build Room", "ImageGen"].every((name) =>
              sidebar.some((c) => c.ariaLabel.startsWith(`${name} (`)),
            ) &&
            !sidebar.some((c) => c.ariaLabel.startsWith("Voice (")),
          "sidebar displays General/Hangout/AFK plus added Build Room and ImageGen, with no Voice channel",
          sidebar,
        ),
        assert(
          buildSidebar &&
            buildSidebar.glyph === "</>" &&
            /code/.test(buildSidebar.ariaLabel),
          "sidebar shows the migrated Build Room with its code icon and code label",
          buildSidebar,
        ),
        assert(
          imageSidebar &&
            imageSidebar.glyph === "🎨" &&
            /cam/.test(imageSidebar.ariaLabel),
          "sidebar shows the migrated ImageGen with its palette icon and cam label",
          imageSidebar,
        ),
        assert(
          overflow.scrollWidth <= overflow.innerWidth + 1,
          "migrated shell has no horizontal overflow",
          overflow,
        ),
      ];

      return { checks };
    },
  },
];

/**
 * Crews rail + Server settings window: no plus/x tiles, crew image icons,
 * "Server settings" replaces "Join crew", and create/join/close work.
 */
import { assert, seedState } from "../lib.mjs";

const CREWS_KEY = "crew.crews.v1";

export default [
  {
    id: "server-settings-1440x900",
    title:
      "Crews rail uses image icons and Server settings window for create/join/leave",
    async run(ctx) {
      await ctx.seed(seedState({ layout: "stack", lastChannel: "general" }), {
        width: 1440,
        height: 900,
      });

      const rail = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const sidebar = document.querySelector(".sidebar");
          const tiles = [...document.querySelectorAll(".sidebar .crew-tile")];
          const settingsBtn = [...document.querySelectorAll(".sidebar button")].find((b) => (b.textContent || "").trim() === "Server settings");
          return {
            tileCount: tiles.length,
            allImages: tiles.length > 0 && tiles.every((t) => Boolean(t.querySelector("img.crew-logo"))),
            noLetterFallback: tiles.every((t) => !/^[A-Za-z]$/.test((t.innerText || "").trim())),
            createTile: Boolean(document.querySelector(".crew-tile--create")),
            leaveTile: Boolean(document.querySelector(".crew-tile--leave")),
            joinCrewBtn: [...document.querySelectorAll(".sidebar button")].some((b) => (b.textContent || "").trim() === "Join crew"),
            settingsBtn: Boolean(settingsBtn),
            createAria: Boolean(document.querySelector('[aria-label="New crew"]')),
            sidebar: sidebar ? sidebar.getBoundingClientRect().toJSON() : null,
            docScrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          };
        })())`),
      );

      // Open the server settings window.
      await ctx.clickByText(".sidebar button", "Server settings", { exact: true });
      const opened = await ctx.waitFor(
        `Boolean(document.querySelector('.server-settings-popup[role="dialog"][aria-label="Server settings"]'))`,
        3000,
      );
      const modal = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const d = document.querySelector(".server-settings-popup");
          if (!d) return null;
          const r = d.getBoundingClientRect();
          const btnTexts = [...d.querySelectorAll("button")].map((b) => (b.textContent || "").trim());
          return {
            title: (d.querySelector(".settings-title")?.textContent || "").trim(),
            currentName: (d.querySelector(".server-settings-current__name")?.textContent || "").trim(),
            hasAvatar: Boolean(d.querySelector(".server-settings-current img.crew-logo")),
            buttons: btnTexts,
            joinInput: Boolean(d.querySelector('textarea[aria-label="Server invite code or link"]')),
            createInput: Boolean(d.querySelector('input[aria-label="New server name"]')),
            rect: { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom },
            fits:
              r.x >= -1 && r.y >= -1 && r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1,
            overflowX: d.scrollWidth > d.clientWidth + 1,
            closeAria: Boolean(d.querySelector('button[aria-label="Close server settings"]')),
          };
        })())`),
      );

      // Join validation error stays inside the window.
      await ctx.fill('textarea[aria-label="Server invite code or link"]', "not-a-valid-invite");
      // The app redraws often, for example on chat or sound levels.
      await ctx.evaluate(`(() => {
        document.querySelector('.server-settings-popup input[aria-label="New server name"]').focus();
        window.dispatchEvent(new Event("crew-connections-changed"));
      })()`);
      await new Promise((resolve) => setTimeout(resolve, 200));
      const focused = await ctx.evaluate(`document.activeElement?.getAttribute("aria-label")`);
      await ctx.clickByText(".server-settings-popup button", "Join server", { exact: true });
      const joinError = await ctx.waitFor(
        `Boolean(document.querySelector("#server-join-error"))`,
        2000,
      );

      // Create a server from the window; it closes and the new tile appears with an image icon.
      const crewsBefore = await ctx.readStorage(CREWS_KEY);
      const beforeCount = Array.isArray(crewsBefore) ? crewsBefore.length : 0;
      await ctx.fill('input[aria-label="New server name"]', "QA New Server");
      await ctx.clickByText(".server-settings-popup button", "Create server", { exact: true });
      const created = await ctx.waitFor(
        `!document.querySelector(".server-settings-popup") && (document.body.innerText || "").includes("QA New Server")`,
        4000,
      );
      const after = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const raw = JSON.parse(localStorage.getItem(${JSON.stringify(CREWS_KEY)}) || "[]");
          const crews = Array.isArray(raw) ? raw : (raw.crews || []);
          const tiles = [...document.querySelectorAll(".sidebar .crew-tile")];
          return {
            crewCount: crews.length,
            names: crews.map((c) => c.name),
            tileCount: tiles.length,
            allImages: tiles.length > 0 && tiles.every((t) => Boolean(t.querySelector("img.crew-logo"))),
            docScrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          };
        })())`),
      );

      // A newly created crew opens the onboarding wizard; dismiss it before
      // reopening the sidebar modal.
      if (await ctx.waitForSelector(".wizard__skip", 1000)) {
        await ctx.click(".wizard__skip");
        await ctx.waitFor(`!document.querySelector(".wizard")`, 3000);
      }

      // Replacing the room takes the whisper setting along. It stays off, so
      // nothing connects.
      const activeRoom = `(() => {
        const raw = JSON.parse(localStorage.getItem(${JSON.stringify(CREWS_KEY)}) || "[]");
        const crews = Array.isArray(raw) ? raw : (raw.crews || []);
        return crews.find((c) => c.name === "QA New Server").room;
      })()`;
      const oldRoom = await ctx.evaluate(activeRoom);
      await ctx.evaluate(
        `window.crewDesktop.setCloudWhisper(${JSON.stringify(oldRoom)}, { enabled: false, url: "wss://whisper.example", token: "made-up" }).then((r) => r.ok)`,
      );
      await ctx.clickByText(".sidebar button", "Server settings", { exact: true });
      await ctx.waitForSelector(".server-settings-popup", 2500);
      await ctx.clickByText(".server-settings-popup button", "Rotate");
      await ctx.waitForSelector('.server-settings-popup input[type="checkbox"]', 2500);
      await ctx.click('.server-settings-popup input[type="checkbox"]');
      await ctx.clickByText(".server-settings-popup button", "Rotate now", { exact: true });
      await ctx.waitFor(`${activeRoom} !== ${JSON.stringify(oldRoom)}`, 3000);
      const newRoom = await ctx.evaluate(activeRoom);
      const whisperToken = (room) =>
        ctx.evaluate(`window.crewDesktop.getCloudWhisper(${JSON.stringify(room)}).then((r) => r.token)`);
      let movedToken = "";
      for (let i = 0; i < 20 && !movedToken; i += 1) {
        movedToken = await whisperToken(newRoom);
        if (!movedToken) await new Promise((done) => setTimeout(done, 100));
      }
      const oldToken = await whisperToken(oldRoom);
      const keyRoom = await ctx.evaluate(
        `window.crewDesktop.getCloudWhisper(${JSON.stringify(newRoom)}).then((r) => r.keyRoom)`,
      );
      await ctx.press("Escape");
      await ctx.waitFor(`!document.querySelector(".server-settings-popup")`, 2500);

      // Reopen and close with Escape.
      await ctx.clickByText(".sidebar button", "Server settings", { exact: true });
      const reopened = await ctx.waitFor(
        `Boolean(document.querySelector(".server-settings-popup"))`,
        2500,
      );
      await ctx.press("Escape");
      const closed = await ctx.waitFor(
        `!document.querySelector(".server-settings-popup")`,
        2500,
      );

      return {
        checks: [
          assert(
            focused === "New server name",
            "A redraw does not pull the cursor out of a field",
            focused,
          ),
          assert(
            rail.tileCount >= 1 && rail.allImages && rail.noLetterFallback,
            "Crews rail tiles use crow image icons",
            rail,
          ),
          assert(
            !rail.createTile && !rail.leaveTile && !rail.createAria,
            "Crews rail has no plus (new crew) or x (leave) tile",
            rail,
          ),
          assert(
            !rail.joinCrewBtn && rail.settingsBtn,
            "Join crew link is replaced by Server settings",
            rail,
          ),
          assert(
            opened &&
              modal &&
              modal.title === "Server settings" &&
              modal.currentName &&
              modal.hasAvatar &&
              modal.joinInput &&
              modal.createInput &&
              modal.fits &&
              !modal.overflowX &&
              modal.closeAria &&
              modal.buttons.includes("Copy invite") &&
              modal.buttons.includes("Join server") &&
              modal.buttons.includes("Create server") &&
              modal.buttons.includes("Leave server"),
            "Server settings window shows current server, copy/rotate/leave, join and create",
            modal,
          ),
          assert(
            joinError,
            "Invalid invite shows an inline error inside the window",
          ),
          assert(
            created &&
              after.crewCount === beforeCount + 1 &&
              after.names.includes("QA New Server") &&
              after.allImages &&
              after.docScrollWidth <= after.innerWidth + 1,
            "Create server from the window persists the new crew and closes the window",
            after,
          ),
          assert(
            newRoom !== oldRoom && movedToken === "made-up" && oldToken === "" && keyRoom === oldRoom,
            "Replacing the room takes the whisper setting along",
            { roomChanged: newRoom !== oldRoom, movedToken, oldToken, keyRoomKept: keyRoom === oldRoom },
          ),
          assert(
            reopened && closed,
            "Server settings window closes with Escape",
            { reopened, closed },
          ),
          assert(
            rail.docScrollWidth <= rail.innerWidth + 1,
            "no horizontal overflow in the sidebar",
            { scrollWidth: rail.docScrollWidth, innerWidth: rail.innerWidth },
          ),
        ],
      };
    },
  },
  {
    id: "member-badges-1440x900",
    title:
      "In-channel list shows AI badge before the agent name and matches the user badge size",
    async run(ctx) {
      const seed = seedState({ layout: "stack", lastChannel: "general" });
      seed["crew.connections.v1"] = JSON.stringify([
        {
          id: "conn-ollama12",
          name: "Ollama12gb",
          kind: "llm",
          url: "http://localhost:11434/",
          templateId: "ollama",
          model: "qwen3.5:9b",
          enabled: true,
          agentHandle: "ollama",
        },
      ]);
      await ctx.seed(seed, { width: 1440, height: 900 });
      const ready = await ctx.waitFor(
        `Boolean(document.querySelector(".sidebar .member--agent .member__agent--ai"))`,
        3000,
      );
      const info = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const rect = (el) => {
            if (!el) return null;
            const r = el.getBoundingClientRect();
            const cs = getComputedStyle(el);
            return { x: r.x, y: r.y, width: r.width, height: r.height, fontSize: cs.fontSize, lineHeight: cs.lineHeight, padding: cs.padding, borderRadius: cs.borderRadius };
          };
          const self = document.querySelector(".sidebar .member--self");
          const selfName = self?.querySelector(".member__name");
          const userBadge = self?.querySelector(".member__agent--user");
          const agent = document.querySelector(".sidebar .member--agent");
          const who = agent?.querySelector(".member__who");
          const aiBadge = agent?.querySelector(".member__agent--ai");
          const agentName = agent?.querySelector(".member__namecol");
          const order = who ? [...who.children] : [];
          return {
            selfName: (selfName?.textContent || "").trim(),
            userBadgeText: (userBadge?.textContent || "").trim(),
            userBadge: rect(userBadge),
            aiBadgeText: (aiBadge?.textContent || "").trim(),
            aiBadge: rect(aiBadge),
            aiIndex: aiBadge ? order.indexOf(aiBadge) : -1,
            nameIndex: agentName ? order.indexOf(agentName) : -1,
            aiBeforeName: Boolean(aiBadge && agentName && (aiBadge.compareDocumentPosition(agentName) & Node.DOCUMENT_POSITION_FOLLOWING)),
            agentName: (agent?.querySelector(".member__name")?.textContent || "").trim(),
          };
        })())`),
      );
      return {
        checks: [
          assert(ready, "seeded in-channel roster shows self and an AI agent"),
          assert(
            info.userBadge && info.userBadgeText === "you" && info.selfName && !info.selfName.includes("(you)"),
            "self row uses a separate user badge instead of inline (you) text",
            info,
          ),
          assert(
            info.aiBeforeName && info.aiIndex >= 0 && info.nameIndex > info.aiIndex,
            "AI badge appears before the agent name in the in-channel list",
            info,
          ),
          assert(
            info.userBadge &&
              info.aiBadge &&
              Math.abs(info.userBadge.height - info.aiBadge.height) <= 0.5 &&
              Math.abs(info.userBadge.width - info.aiBadge.width) <= 0.5 &&
              info.userBadge.fontSize === info.aiBadge.fontSize &&
              info.userBadge.lineHeight === info.aiBadge.lineHeight &&
              info.userBadge.padding === info.aiBadge.padding &&
              info.userBadge.borderRadius === info.aiBadge.borderRadius,
            "user badge and AI badge share the same size/style",
            { user: info.userBadge, ai: info.aiBadge },
          ),
        ],
      };
    },
  },
];

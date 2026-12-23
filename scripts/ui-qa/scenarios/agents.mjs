/**
 * AI agent naming + connection binding QA scenarios (all fake local data).
 */
import { assert, seedState } from "../lib.mjs";

const CONNECTIONS_KEY = "crew.connections.v1";

function seedConnections(connections) {
  const seed = seedState({ layout: "stack", lastChannel: "general" });
  seed[CONNECTIONS_KEY] = JSON.stringify(connections);
  return seed;
}

const OLLAMA12 = {
  id: "conn-ollama12",
  name: "Ollama12gb",
  kind: "llm",
  url: "http://localhost:11434/",
  templateId: "ollama",
  model: "qwen3.5:9b",
  enabled: true,
  agentHandle: "ollama",
};

const OLLAMA6 = {
  id: "conn-ollama6",
  name: "Ollama6gb",
  kind: "llm",
  url: "http://192.168.178.60:11434/",
  templateId: "ollama",
  model: "qwen3:8b",
  enabled: true,
};

async function openConnectionsSettings(ctx) {
  await ctx.clickByText("button", "Settings");
  const opened = await ctx.waitForSelector(
    '.settings-popup[role="dialog"][aria-label="Settings"]',
    3000,
  );
  if (!opened) throw new Error("Settings dialog did not open");
  await ctx.clickByText(".settings-nav-btn", "Connections", { exact: true });
  const visible = await ctx.waitFor(
    `(() => {
      const el = document.getElementById("settings-section-connections");
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    })()`,
    3000,
  );
  if (!visible) throw new Error("Connections section did not become visible");
  await ctx.sleep(200);
}

export default [
  {
    id: "connections-agent-name-1440x900",
    title:
      "Edit connection sets an AI agent name without renaming the bound connection; duplicate names are rejected",
    async run(ctx) {
      await ctx.seed(seedConnections([OLLAMA12, OLLAMA6]), {
        width: 1440,
        height: 900,
      });
      const checks = [];

      await openConnectionsSettings(ctx);
      const rowsInitial = JSON.parse(
        await ctx.evaluate(`JSON.stringify(
          [...document.querySelectorAll(".connections__row")].map((el) =>
            (el.textContent || "").replace(/\\s+/g, " ").trim()
          )
        )`),
      );
      checks.push(
        assert(
          rowsInitial.some((t) => t.includes("Ollama12gb")) &&
            rowsInitial.some((t) => t.includes("Ollama6gb")),
          "saved list shows both connection labels",
          rowsInitial,
        ),
      );

      // Edit Ollama12gb: set AI agent name, then switch provider template
      // away and back — the existing connection name/model must survive.
      await ctx.click('button[aria-label="Edit Ollama12gb"]');
      const agentFieldReady = await ctx.waitForSelector(
        'input[aria-label="AI agent name"]',
        3000,
      );
      checks.push(
        assert(agentFieldReady, "edit form shows the AI agent name field"),
      );
      await ctx.fill('input[aria-label="AI agent name"]', "Builder");

      await ctx.clickByText(".connections__provider", "LM Studio");
      await ctx.sleep(150);
      const nameAfterAway = await ctx.evaluate(
        `document.querySelector('input[aria-label="Connection name"]')?.value ?? ""`,
      );
      const modelAfterAway = await ctx.evaluate(
        `(() => {
          const inputs = [...document.querySelectorAll(".connections__step input")];
          const label = [...document.querySelectorAll(".connections__step label.field")].find((l) =>
            (l.textContent || "").includes("Model (optional)")
          );
          const input = label ? label.querySelector("input") : null;
          return input ? input.value : "";
        })()`,
      );
      await ctx.clickByText(".connections__provider", "Ollama");
      await ctx.sleep(150);
      const nameAfterBack = await ctx.evaluate(
        `document.querySelector('input[aria-label="Connection name"]')?.value ?? ""`,
      );
      checks.push(
        assert(
          nameAfterAway === "Ollama12gb" &&
            nameAfterBack === "Ollama12gb" &&
            modelAfterAway === "qwen3.5:9b",
          "switching provider template while editing does not rename the existing connection or overwrite its model",
          { nameAfterAway, nameAfterBack, modelAfterAway },
        ),
      );

      await ctx.clickByText(".connections__actions-row button", "Save connection", {
        exact: true,
      });
      const saved = await ctx.waitFor(
        '!document.querySelector(".connections__editing-chip")',
        3000,
      );
      const stored = await ctx.readStorage(CONNECTIONS_KEY);
      const savedConn = Array.isArray(stored)
        ? stored.find((c) => c && c.id === "conn-ollama12")
        : null;
      checks.push(
        assert(
          saved &&
            savedConn &&
            savedConn.name === "Ollama12gb" &&
            savedConn.agentName === "Builder" &&
            savedConn.url === "http://localhost:11434/" &&
            savedConn.model === "qwen3.5:9b" &&
            savedConn.templateId === "ollama" &&
            savedConn.agentHandle === "ollama",
          "saving stores agentName while keeping id/url/model/template/handle bound",
          { saved, savedConn },
        ),
      );

      const rowAfter = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const row = [...document.querySelectorAll(".connections__row")].find((el) =>
            (el.textContent || "").includes("Ollama12gb")
          );
          if (!row) return null;
          return {
            name: (row.querySelector(".connections__name")?.textContent || "").trim(),
            binding: (row.querySelector(".connections__binding")?.textContent || "").trim(),
            text: (row.textContent || "").replace(/\\s+/g, " ").trim(),
          };
        })())`),
      );
      checks.push(
        assert(
          rowAfter &&
            rowAfter.name === "Builder" &&
            rowAfter.binding === "via Ollama12gb",
          "saved row shows agent name with subtle connection binding",
          rowAfter,
        ),
      );

      // Duplicate agent names are rejected and leave storage unchanged.
      await ctx.click('button[aria-label="Edit Ollama6gb"]');
      await ctx.waitForSelector('input[aria-label="AI agent name"]', 3000);
      await ctx.fill('input[aria-label="AI agent name"]', "Builder");
      await ctx.clickByText(".connections__actions-row button", "Save connection", {
        exact: true,
      });
      const errorShown = await ctx.waitFor(
        `(() => {
          const el = document.querySelector(".connections__error");
          return el && /already uses that AI agent name/i.test(el.textContent || "");
        })()`,
        3000,
      );
      const storedAfterDupe = await ctx.readStorage(CONNECTIONS_KEY);
      const ollama6 = Array.isArray(storedAfterDupe)
        ? storedAfterDupe.find((c) => c && c.id === "conn-ollama6")
        : null;
      checks.push(
        assert(
          errorShown && ollama6 && ollama6.agentName === undefined,
          "duplicate AI agent name is rejected without changing the other connection",
          { errorShown, ollama6 },
        ),
      );

      await ctx.clickByText(".connections__actions-row button", "Cancel", {
        exact: true,
      });
      await ctx.sleep(150);
      await ctx.click(".settings-close");
      await ctx.waitFor('!document.querySelector(".settings-popup")', 2000);
      return { checks };
    },
  },
  {
    id: "agents-room-name-1440x900",
    title:
      "Agents & models shows custom AI agent names with connection binding and keeps agentName across share toggles",
    async run(ctx) {
      await ctx.seed(
        seedConnections([
          { ...OLLAMA12, agentName: "Builder", shared: true },
          OLLAMA6,
        ]),
        { width: 1440, height: 900 },
      );

      await ctx.clickByText(".sidebar__agents-room", "Agents & models");
      const opened = await ctx.waitForSelector(
        '.agents-room[role="dialog"] .agents-room__panel',
        3000,
      );
      if (!opened) throw new Error("Agents & models dialog did not open");
      await ctx.sleep(150);

      const snapshot = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const rows = [...document.querySelectorAll(".agents-room__row")].map((row) => ({
            name: (row.querySelector(".agents-room__name")?.textContent || "").trim(),
            handle: (row.querySelector(".agents-room__handle")?.textContent || "").trim(),
            text: (row.textContent || "").replace(/\\s+/g, " ").trim(),
          }));
          const askOptions = [...document.querySelectorAll(
            'select[aria-label="Agent to ask"] option'
          )].map((o) => (o.textContent || "").trim());
          return {
            rows,
            askOptions,
            dialog: Boolean(document.querySelector('.agents-room[role="dialog"]')),
          };
        })())`),
      );
      const builderRow = snapshot.rows.find((r) => r.name === "Builder");
      const plainRow = snapshot.rows.find((r) => r.name === "Ollama6gb");
      const checks = [
        assert(
          opened && snapshot.dialog && snapshot.rows.length === 2,
          "Agents & models opens with both connections as agent rows",
          snapshot.rows,
        ),
        assert(
          Boolean(builderRow) &&
            builderRow.text.includes("via Ollama12gb") &&
            builderRow.handle === "@ollama · via Ollama12gb",
          "custom agent name is shown prominently with subtle connection binding",
          builderRow,
        ),
        assert(
          Boolean(plainRow) &&
            plainRow.handle === "@ollama6gb" &&
            !plainRow.text.includes("via Ollama6gb"),
          "unnamed agent falls back to the connection name and handle",
          plainRow,
        ),
        assert(
          snapshot.askOptions.some((label) => label.includes("Builder")) &&
            snapshot.askOptions.some((label) => label.includes("Ollama6gb")),
          "ask selector uses the AI agent display names",
          snapshot.askOptions,
        ),
      ];

      // Share toggle off/on must preserve agentName and the connection binding.
      await ctx.click('button[aria-label="Toggle share Builder"]');
      const toggledOff = await ctx.waitFor(
        `(() => {
          const c = JSON.parse(localStorage.getItem(${JSON.stringify(CONNECTIONS_KEY)}) || "[]")
            .find((x) => x && x.id === "conn-ollama12");
          return Boolean(c && c.shared !== true && c.agentName === "Builder" && c.name === "Ollama12gb");
        })()`,
        2000,
      );
      await ctx.click('button[aria-label="Toggle share Builder"]');
      const toggledOn = await ctx.waitFor(
        `(() => {
          const c = JSON.parse(localStorage.getItem(${JSON.stringify(CONNECTIONS_KEY)}) || "[]")
            .find((x) => x && x.id === "conn-ollama12");
          return Boolean(c && c.shared === true && c.agentName === "Builder" && c.name === "Ollama12gb");
        })()`,
        2000,
      );
      checks.push(
        assert(
          toggledOff && toggledOn,
          "share toggle updates only sharing and preserves agentName/connection binding",
          { toggledOff, toggledOn },
        ),
      );

      await ctx.click(".agents-room__close");
      const closed = await ctx.waitFor(
        '!document.querySelector(".agents-room")',
        2000,
      );
      checks.push(assert(closed, "Agents & models closes cleanly"));
      return { checks };
    },
  },
];

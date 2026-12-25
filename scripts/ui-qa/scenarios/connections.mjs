/**
 * Connections provider key-page links + GitHub repo-scoped token guidance.
 * All state is fake local data; no external links are clicked and the only
 * requests go to a small server the test starts on this computer.
 */
import http from "node:http";
import { assert, seedState } from "../lib.mjs";

const GITHUB_FINE_URL =
  "https://github.com/settings/personal-access-tokens/new";
const GITHUB_CLASSIC_URL =
  "https://github.com/settings/tokens/new?scopes=repo,read:org,read:user&description=CrewCrows%20MCP";
const OPENAI_KEYS_URL = "https://platform.openai.com/api-keys";
const SECRETS_KEY = "crew.connections.secrets.v1";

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

async function selectProvider(ctx, label) {
  const index = await ctx.evaluate(`(() => {
    const want = ${JSON.stringify(label)};
    return [...document.querySelectorAll(".connections__provider")].findIndex((el) => {
      const name = el.querySelector(".connections__provider-name");
      return name && (name.textContent || "").replace(/\\s+/g, " ").trim() === want;
    });
  })()`);
  if (typeof index !== "number" || index < 0) {
    throw new Error(`Provider chooser has no "${label}" template`);
  }
  await ctx.click(".connections__provider", index);
  await ctx.sleep(220);
  return index;
}

async function readFormSnapshot(ctx) {
  return JSON.parse(
    await ctx.evaluate(`JSON.stringify((() => {
      const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
      const authSection = document.querySelector(
        'section[aria-labelledby="connections-step-auth"]'
      );
      const providerSection = document.querySelector(
        'section[aria-labelledby="connections-step-provider"]'
      );
      const scroller = document.querySelector(".settings-scroll");
      const keylinks = authSection
        ? authSection.querySelector(".connections__keylinks")
        : null;
      const links = authSection
        ? [...authSection.querySelectorAll("a.connections__keylink")].map((a) => ({
            href: a.getAttribute("href"),
            target: a.getAttribute("target"),
            rel: a.getAttribute("rel"),
            text: norm(a.textContent),
            secondary: a.classList.contains("connections__keylink--secondary"),
          }))
        : [];
      const notes = authSection
        ? [...authSection.querySelectorAll(".connections__note")].map((el) => norm(el.textContent))
        : [];
      const help = authSection
        ? [...authSection.querySelectorAll(".connections__keylink-help")].map((el) => norm(el.textContent))
        : [];
      const checkedProvider = document.querySelector(
        'input[name="connections-provider"]:checked'
      );
      const secretInput = document.getElementById("connections-secret");
      const urlInput = providerSection
        ? providerSection.querySelector(".field input")
        : null;
      const nameInput = document.querySelector('input[aria-label="Connection name"]');
      const popup = document.querySelector(".settings-popup");
      const popupRect = popup ? popup.getBoundingClientRect() : null;
      const linksRect = keylinks ? keylinks.getBoundingClientRect() : null;
      const scrollerRect = scroller ? scroller.getBoundingClientRect() : null;
      const visibleInScroll = (r) => Boolean(
        r && scrollerRect &&
        r.width > 0 && r.height > 0 &&
        r.bottom > scrollerRect.top + 1 && r.top < scrollerRect.bottom - 1
      );
      return {
        provider: checkedProvider ? checkedProvider.value : null,
        url: urlInput ? urlInput.value : null,
        name: nameInput ? nameInput.value : null,
        secretValue: secretInput ? secretInput.value : null,
        secretFieldPresent: Boolean(secretInput),
        authText: authSection ? norm(authSection.textContent) : "",
        notes,
        help,
        links,
        linksVisible: Boolean(
          keylinks &&
          linksRect &&
          linksRect.width > 0 &&
          linksRect.height > 0 &&
          visibleInScroll(linksRect)
        ),
        linksRect: linksRect
          ? { x: linksRect.x, y: linksRect.y, width: linksRect.width, height: linksRect.height }
          : null,
        popupFits: Boolean(
          popupRect &&
          popupRect.x >= -1 &&
          popupRect.right <= window.innerWidth + 1 &&
          popupRect.y >= -1 &&
          popupRect.bottom <= window.innerHeight + 1
        ),
        docScrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        locationHref: location.href,
        storedSecrets: localStorage.getItem(${JSON.stringify(SECRETS_KEY)}),
      };
    })())`),
  );
}

function relHasNoopenerNoreferrer(rel) {
  const tokens = String(rel || "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  return tokens.includes("noopener") && tokens.includes("noreferrer");
}

/** A model server on this computer that notes the key of every request. */
async function startKeyServer() {
  const keys = [];
  const server = http.createServer((req, res) => {
    keys.push(req.headers.authorization ?? "");
    res.setHeader("Content-Type", "application/json");
    res.end('{"data":[]}');
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    keys,
    url: `http://127.0.0.1:${server.address().port}/v1`,
    close: () => server.close(),
  };
}

export default [
  {
    id: "connections-token-links-1440x900",
    title:
      "Connections provider key links and GitHub fine-grained repo-scoped token guidance render correctly",
    async run(ctx) {
      await ctx.seed(
        seedState({ layout: "stack", lastChannel: "general" }),
        { width: 1440, height: 900 },
      );
      const checks = [];
      const initialHref = await ctx.evaluate("location.href");
      const initialOrigin = await ctx.evaluate("location.origin");

      await openConnectionsSettings(ctx);
      checks.push(
        assert(
          await ctx.waitForSelector(
            'form[aria-label="Add a connection"] .connections__provider',
            3000,
          ),
          "Settings → Connections shows the Add a connection provider chooser",
        ),
      );

      // --- GitHub (MCP): fine-grained primary + classic secondary guidance ---
      await selectProvider(ctx, "GitHub (MCP)");
      await ctx.evaluate(`(() => {
        const el = document.querySelector(".connections__keylinks");
        if (el) el.scrollIntoView({ block: "center", behavior: "instant" });
      })()`);
      await ctx.sleep(200);
      const gh = await readFormSnapshot(ctx);
      const fine = gh.links.find((l) => l.href === GITHUB_FINE_URL);
      const classic = gh.links.find((l) => l.href?.startsWith("https://github.com/settings/tokens/new"));
      const classicUrl = classic ? new URL(classic.href) : null;
      const scopes = classicUrl ? classicUrl.searchParams.get("scopes") : null;
      const description = classicUrl
        ? classicUrl.searchParams.get("description")
        : null;
      const ghHelpPrimary = gh.help.find((h) =>
        h.includes("Create a key, then paste it here"),
      );
      const ghHelpClassic = gh.help.find((h) =>
        h.includes("Classic repo scope covers all your repositories"),
      );

      checks.push(
        assert(
          gh.provider === "github-mcp" &&
            gh.url === "https://api.githubcopilot.com/mcp/" &&
            gh.name === "GitHub (MCP)" &&
            gh.secretFieldPresent &&
            gh.secretValue === "",
          "Selecting GitHub (MCP) prefills URL/name and shows the empty token field",
          {
            provider: gh.provider,
            url: gh.url,
            name: gh.name,
            secretFieldPresent: gh.secretFieldPresent,
            secretValue: gh.secretValue,
          },
        ),
      );
      checks.push(
        assert(
          Boolean(fine) &&
            fine.target === "_blank" &&
            relHasNoopenerNoreferrer(fine.rel) &&
            /fine-grained/i.test(fine.text) &&
            /repo-scoped/i.test(fine.text),
          "GitHub fine-grained primary link has exact href, new-tab target, noopener noreferrer, and repo-scoped label",
          fine ?? gh.links,
        ),
      );
      checks.push(
        assert(
          gh.authText.includes("Only select repositories") &&
            gh.authText.includes("Metadata: Read") &&
            gh.authText.includes("Contents: Read and write") &&
            gh.authText.includes("Pull requests") &&
            gh.authText.includes("Issues: Read and write"),
          "GitHub guidance explains Only select repositories, Metadata: Read, Contents, and optional PR/Issues permissions",
          { authText: gh.authText },
        ),
      );
      checks.push(
        assert(
          gh.notes.some((n) => n.includes("Only select repositories")) &&
            gh.notes.some((n) => n.includes("Metadata: Read")) &&
            gh.notes.some((n) => n.includes("Contents: Read and write")) &&
            gh.notes.some((n) => n.includes("Pull requests")) &&
            gh.notes.some((n) => n.includes("Issues: Read and write")) &&
            gh.notes.some((n) => /never stores git credentials/i.test(n)) &&
            gh.notes.some((n) => /system git\/SSH/i.test(n)),
          "GitHub auth notes cover fine-grained permissions and state git credentials are never stored",
          { notes: gh.notes },
        ),
      );
      checks.push(
        assert(
          Boolean(ghHelpPrimary) &&
            /stays on this\s+device/i.test(ghHelpPrimary || ""),
          "Primary key-link help notes the key stays on this device",
          { help: gh.help },
        ),
      );
      checks.push(
        assert(
          Boolean(classic) &&
            classic.secondary === true &&
            classic.target === "_blank" &&
            relHasNoopenerNoreferrer(classic.rel) &&
            /classic/i.test(classic.text) &&
            /broad account access/i.test(classic.text),
          "GitHub classic secondary link has new-tab target, noopener noreferrer, and classic/broad-account label",
          classic ?? gh.links,
        ),
      );
      checks.push(
        assert(
          classic?.href === GITHUB_CLASSIC_URL &&
            scopes === "repo,read:org,read:user" &&
            description === "CrewCrows MCP",
          "GitHub classic link URL carries prefilled scopes and CrewCrows MCP description",
          { href: classic?.href ?? null, scopes, description },
        ),
      );
      checks.push(
        assert(
          Boolean(ghHelpClassic) &&
            /prefer a fine-grained token/i.test(ghHelpClassic || ""),
          "Classic link warning explains broad account access and recommends fine-grained tokens",
          { help: gh.help },
        ),
      );
      checks.push(
        assert(
          gh.linksVisible &&
            gh.links.length === 2 &&
            /Paste a GitHub personal access token/i.test(gh.authText),
          "Both GitHub token links are visible in the auth step and token note renders",
          { linksVisible: gh.linksVisible, linksRect: gh.linksRect, links: gh.links },
        ),
      );
      checks.push(
        assert(
          gh.locationHref === initialHref &&
            gh.locationHref.includes("/dist/index.html") &&
            !gh.locationHref.includes("github.com") &&
            gh.locationHref.startsWith(initialOrigin),
          "Inspecting token links does not navigate the app away from its page",
          { initialHref, locationHref: gh.locationHref },
        ),
      );

      // Typing a fake token must stay only in form state, then clear on provider switch.
      await ctx.fill("#connections-secret", "ghp_fakeQaTokenNotReal");
      const typed = await ctx.evaluate(
        `document.getElementById("connections-secret")?.value ?? ""`,
      );
      const noSecretsStored = (await ctx.readStorage(SECRETS_KEY)) === null;
      checks.push(
        assert(
          typed === "ghp_fakeQaTokenNotReal" && noSecretsStored,
          "Fake token stays in the auth input and is never persisted before Save",
          { typedLength: typed.length, noSecretsStored },
        ),
      );

      // --- OpenAI: provider key page link renders ---
      await selectProvider(ctx, "OpenAI");
      const openai = await readFormSnapshot(ctx);
      const openaiLink = openai.links.find((l) => l.href === OPENAI_KEYS_URL);
      checks.push(
        assert(
          Boolean(openaiLink) &&
            openai.links.length === 1 &&
            openaiLink.target === "_blank" &&
            relHasNoopenerNoreferrer(openaiLink.rel) &&
            openaiLink.secondary === false &&
            openaiLink.text === "Open OpenAI API keys page ↗",
          "OpenAI provider renders the platform.openai.com/api-keys link with safe new-tab attrs",
          openai.links,
        ),
      );
      checks.push(
        assert(
          openai.provider === "openai" &&
            openai.url === "https://api.openai.com/v1" &&
            openai.name === "OpenAI" &&
            openai.secretValue === "" &&
            !openai.authText.includes("Only select repositories") &&
            !openai.authText.includes("Metadata: Read") &&
            !openai.authText.includes("github.com") &&
            !openai.notes.some((n) => /fine-grained|repositories|git credentials/i.test(n)) &&
            openai.help.some((h) =>
              h.includes("Create a key, then paste it here"),
            ),
          "Switching to OpenAI resets the form, clears typed token, and drops GitHub-only guidance",
          {
            provider: openai.provider,
            url: openai.url,
            name: openai.name,
            secretValue: openai.secretValue,
            notes: openai.notes,
            help: openai.help,
          },
        ),
      );

      // --- NVIDIA API Catalog / NIM: hosted OpenAI-compatible provider ---
      await selectProvider(ctx, "NVIDIA (API Catalog / NIM)");
      const nvidia = await readFormSnapshot(ctx);
      const nvidiaLink = nvidia.links.find(
        (l) => l.href === "https://build.nvidia.com/settings/api-keys",
      );
      checks.push(
        assert(
          nvidia.provider === "nvidia" &&
            nvidia.url === "https://integrate.api.nvidia.com/v1" &&
            nvidia.name === "NVIDIA (API Catalog / NIM)" &&
            Boolean(nvidiaLink) &&
            nvidiaLink.target === "_blank" &&
            relHasNoopenerNoreferrer(nvidiaLink.rel) &&
            nvidiaLink.text === "Open NVIDIA API keys page ↗" &&
            !nvidia.authText.includes("github.com"),
          "NVIDIA provider prefills integrate.api.nvidia.com/v1 with Bearer auth and key page link",
          {
            provider: nvidia.provider,
            url: nvidia.url,
            name: nvidia.name,
            links: nvidia.links,
          },
        ),
      );

      // --- Ollama: local provider shows no key link ---
      await selectProvider(ctx, "Ollama");
      const ollama = await readFormSnapshot(ctx);
      checks.push(
        assert(
          ollama.provider === "ollama" &&
            ollama.url === "http://localhost:11434" &&
            ollama.name === "Ollama" &&
            ollama.secretFieldPresent === false &&
            ollama.links.length === 0 &&
            !ollama.authText.includes("Open API key page") &&
            ollama.authText.includes("No key or token needed for this provider."),
          "Local Ollama provider shows no key page link and only the no-key notice",
          {
            provider: ollama.provider,
            url: ollama.url,
            name: ollama.name,
            links: ollama.links,
            authText: ollama.authText,
          },
        ),
      );
      checks.push(
        assert(
          ollama.popupFits &&
            ollama.docScrollWidth <= ollama.innerWidth + 1 &&
            ollama.storedSecrets === null,
          "Connections form stays in viewport without overflow and never stores the fake token",
          {
            popupFits: ollama.popupFits,
            docScrollWidth: ollama.docScrollWidth,
            innerWidth: ollama.innerWidth,
            storedSecrets: ollama.storedSecrets,
          },
        ),
      );

      return { checks };
    },
  },
  {
    id: "connections-claude-code-1440x900",
    title:
      "Claude Code connection: no URL or key fields, only you can ask, added and listed",
    async run(ctx) {
      await ctx.seed(seedState({ layout: "stack", lastChannel: "general" }), {
        width: 1440,
        height: 900,
      });
      const checks = [];
      await openConnectionsSettings(ctx);
      await selectProvider(ctx, "Claude Code");
      const form = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const el = document.querySelector('form[aria-label="Add a connection"]');
          const inputs = [...el.querySelectorAll('input:not([type="radio"])')];
          return {
            inputs: inputs.map((i) => i.getAttribute("aria-label")),
            name: el.querySelector('input[aria-label="Connection name"]')?.value,
            text: el.textContent.replace(/\\s+/g, " "),
          };
        })())`),
      );
      checks.push(
        assert(
          JSON.stringify(form.inputs) ===
            JSON.stringify(["Connection name", "Short name for @mentions", "Model"]) &&
            form.name === "Claude Code",
          "Claude Code asks for name, handle and model only (no URL or key)",
          form,
        ),
      );
      checks.push(
        assert(
          form.text.includes("your own login") &&
            form.text.includes("plan’s limits") &&
            form.text.includes("can only read") &&
            form.text.includes("Only you can ask it") &&
            form.text.includes("appear in the room’s chat") &&
            form.text.includes("No folder chosen"),
          "The form explains login, limits, read-only and who sees the answers",
          form.text,
        ),
      );
      await ctx.evaluate(
        `document.querySelector('section[aria-label="Claude Code settings"]').scrollIntoView({ block: "start", behavior: "instant" })`,
      );
      await ctx.sleep(200);
      await ctx.artifact("connections-claude-code-form");

      // No folder yet, so the test stops before looking for any program.
      await ctx.clickByText("button", "Test connection", { exact: true });
      const tested = await ctx.waitFor(
        `document.querySelector(".connections__banner-title")?.textContent.includes("Pick a project folder")`,
        3000,
      );
      checks.push(assert(tested, "Test says a folder is needed"));

      await ctx.clickByText("button", "Add connection", { exact: true });
      await ctx.waitForSelector(".connections__row", 5000);
      const stored = await ctx.readStorage("crew.connections.v1");
      const row = await ctx.evaluate(
        `document.querySelector(".connections__row")?.textContent || ""`,
      );
      const formError = await ctx.evaluate(
        `document.querySelector("#connections-form-error")?.textContent ?? null`,
      );
      checks.push(
        assert(
          stored?.length === 1 &&
            stored[0].templateId === "claude-code" &&
            stored[0].kind === "agent" &&
            stored[0].shared === undefined &&
            row.includes("Only you") &&
            !row.includes("claude-code://"),
          "The connection is saved unshared and listed without an address",
          { stored, row, formError },
        ),
      );

      await ctx.click('button[aria-label="Close settings"]');
      await ctx.clickByText(".sidebar__agents-room", "Agents & models");
      await ctx.waitForSelector(".agents-room__row", 3000);
      const room = await ctx.evaluate(
        `document.querySelector(".agents-room__row").textContent`,
      );
      const shareSwitch = await ctx.evaluate(
        `Boolean(document.querySelector('[aria-label^="Toggle share"]'))`,
      );
      checks.push(
        assert(
          !shareSwitch && room.includes("Only you can ask"),
          "Agents & models has no share switch for it",
          { shareSwitch, room },
        ),
      );
      await ctx.artifact("connections-claude-code-room");
      await ctx.click(".agents-room__close");
      return { checks };
    },
  },
  {
    id: "connections-key-stays-with-server",
    title: "A saved key goes only to the server it was saved for",
    async run(ctx) {
      const first = await startKeyServer();
      const second = await startKeyServer();
      try {
        const KEY = "fake-qa-key";
        await ctx.seed(
          {
            ...seedState({ layout: "stack", lastChannel: "general" }),
            "crew.connections.v1": JSON.stringify([
              { id: "c1", name: "Mine", kind: "llm", url: first.url, templateId: "openai" },
            ]),
            [SECRETS_KEY]: JSON.stringify({ c1: { secret: KEY } }),
          },
          { width: 1440, height: 900 },
        );
        const checks = [];
        const authText = () =>
          ctx.evaluate(
            `document.querySelector('section[aria-labelledby="connections-step-auth"]').textContent.replace(/\\s+/g, " ")`,
          );
        const urlInput =
          'section[aria-labelledby="connections-step-provider"] .field input';
        const testForm = async (server) => {
          const before = server.keys.length;
          await ctx.clickByText("button", "Test connection", { exact: true });
          for (let i = 0; i < 30 && server.keys.length === before; i += 1) {
            await ctx.sleep(100);
          }
          return server.keys.slice(before);
        };

        await openConnectionsSettings(ctx);
        await ctx.click('button[aria-label="Edit Mine"]');
        await ctx.waitForSelector("#connections-secret", 3000);
        const own = await testForm(first);
        checks.push(
          assert(
            own.length > 0 && own.every((key) => key === `Bearer ${KEY}`),
            "Its own server still gets the saved key",
            { requests: own.length },
          ),
        );

        await ctx.fill(urlInput, second.url);
        await ctx.sleep(200);
        const moved = await authText();
        const other = await testForm(second);
        checks.push(
          assert(
            other.length > 0 && other.every((key) => key === ""),
            "Testing another server does not send it the saved key",
            { requests: other.length, withKey: other.filter(Boolean).length },
          ),
        );
        checks.push(
          assert(
            moved.includes("belongs to another server") &&
              !moved.includes("leave blank to keep"),
            "The key field says why a new key is needed",
            moved,
          ),
        );
        await ctx.evaluate(
          `document.getElementById("connections-secret").scrollIntoView({ block: "center", behavior: "instant" })`,
        );
        await ctx.sleep(200);
        await ctx.artifact("connections-key-other-server");

        await ctx.fill(urlInput, first.url);
        await ctx.sleep(200);
        checks.push(
          assert(
            (await authText()).includes("leave blank to keep"),
            "Going back to the old address keeps the key",
          ),
        );

        await ctx.fill(urlInput, second.url);
        await ctx.clickByText("button", "Save connection", { exact: true });
        await ctx.waitFor(
          `!document.querySelector('form[aria-label="Edit connection"]')`,
          3000,
        );
        const secrets = await ctx.readStorage(SECRETS_KEY);
        const saved = await ctx.readStorage("crew.connections.v1");
        checks.push(
          assert(
            saved?.[0]?.url === second.url && !secrets?.c1,
            "Saving the new address removes the old key",
            { url: saved?.[0]?.url, keyLeft: Boolean(secrets?.c1) },
          ),
        );
        return { checks };
      } finally {
        first.close();
        second.close();
      }
    },
  },
  {
    id: "connections-free-voice",
    title: "Free voice: explained, not downloaded yet, saved and listed",
    async run(ctx) {
      await ctx.seed(
        {
          ...seedState({ layout: "stack", lastChannel: "general" }),
          "crew.connections.v1": "[]",
        },
        { width: 1440, height: 900 },
      );
      await openConnectionsSettings(ctx);
      await selectProvider(ctx, "Free voice");
      const section = 'section[aria-label="Free voice settings"]';
      await ctx.waitFor(
        `document.querySelector('${section} [role="status"]')?.textContent === "Not downloaded yet"`,
        3000,
      );
      // Only looks: the download itself is never clicked here.
      const text = await ctx.evaluate(
        `document.querySelector('${section}').textContent.replace(/\\s+/g, " ")`,
      );
      const form = await readFormSnapshot(ctx);
      const checks = [
        assert(
          text.includes("isn’t sent anywhere") && text.includes("67 MB") && text.includes("Not downloaded yet"),
          "The form says where it runs and what it downloads",
          text,
        ),
        assert(form.url === null && !form.secretFieldPresent, "It asks for no address or key", form),
      ];
      await ctx.select('select[aria-label="Voice"]', "zoey");
      await ctx.sleep(200);
      await ctx.artifact("free-voice-form");
      await ctx.clickByText("button", "Test connection", { exact: true });
      const refused = await ctx.waitFor(
        `document.querySelector(".connections__banner--error")?.textContent.includes("Download the free voice first")`,
        3000,
      );
      checks.push(assert(refused, "Testing before the download says what to do"));
      await ctx.clickByText("button", "Add connection", { exact: true });
      await ctx.waitForSelector(".connections__row", 3000);
      const saved = (await ctx.readStorage("crew.connections.v1"))?.[0];
      const row = await ctx.evaluate(`document.querySelector(".connections__row").textContent`);
      checks.push(
        assert(
          saved?.templateId === "free-voice" && saved.kind === "tts" && saved.model === "zoey",
          "The chosen voice is saved",
          saved,
        ),
        assert(row.includes("Zoey (US, female)") && !row.includes("free-voice://"), "The list shows the voice by name", row),
      );
      await ctx.evaluate(`document.querySelector(".connections__row").scrollIntoView({ block: "center", behavior: "instant" })`);
      await ctx.sleep(200);
      await ctx.artifact("free-voice-row");
      return { checks };
    },
  },
  {
    id: "connections-tool-server-no-name",
    title: "A tool server offers no @ name and says who uses it",
    async run(ctx) {
      await ctx.seed(
        {
          ...seedState({ layout: "stack", lastChannel: "general" }),
          "crew.connections.v1": JSON.stringify([
            {
              id: "t1",
              name: "Docs",
              kind: "mcp",
              url: "http://127.0.0.1:9/mcp",
              templateId: "mcp-generic",
              agentName: "Docsbot",
              agentHandle: "docs",
              askBeforeTools: true,
            },
            { id: "m1", name: "Model", kind: "llm", url: "http://127.0.0.1:9", templateId: "ollama" },
          ]),
        },
        { width: 1440, height: 900 },
      );
      const form = () =>
        ctx.evaluate(`document.querySelector('form[aria-label="Edit connection"]')?.textContent.replace(/\\s+/g, " ") ?? ""`);
      const list = () => ctx.evaluate(`document.querySelector(".connections__row")?.textContent ?? ""`);
      await openConnectionsSettings(ctx);
      const row = await list();
      await ctx.click('button[aria-label="Edit Docs"]');
      await ctx.waitForSelector('form[aria-label="Edit connection"]', 3000);
      await ctx.evaluate(`document.querySelector(".connections__optional").open = true`);
      await ctx.sleep(300);
      const tool = await form();
      await ctx.evaluate(
        `document.querySelector('section[aria-labelledby="connections-step-provider"]').scrollIntoView({ block: "end", behavior: "instant" })`,
      );
      await ctx.sleep(200);
      await ctx.artifact("tool-server-explained");
      await ctx.evaluate(`document.querySelector(".connections__optional").scrollIntoView({ block: "start", behavior: "instant" })`);
      await ctx.sleep(200);
      await ctx.artifact("tool-server-details");
      const checks = [
        assert(!row.includes("Docsbot"), "The list shows the server's own name", row),
        assert(
          !tool.includes("@mentions") && !tool.includes("AI agent name") && tool.includes("Ask me first"),
          "The form offers no @ name, and still the ask-first choice",
        ),
        assert(tool.includes("Ask one of your agents instead") && tool.includes("OpenCode"), "The form says who uses the tools"),
      ];
      await ctx.clickByText("button", "Save connection", { exact: true });
      await ctx.waitFor(`!document.querySelector('form[aria-label="Edit connection"]')`, 3000);
      const saved = (await ctx.readStorage("crew.connections.v1"))?.[0];
      checks.push(
        assert(
          saved?.name === "Docs" && saved.askBeforeTools === true && !saved.agentName && !saved.agentHandle,
          "Saving drops the old @ name and keeps the rest",
          saved,
        ),
      );
      await ctx.click('button[aria-label="Edit Model"]');
      await ctx.waitForSelector('form[aria-label="Edit connection"]', 3000);
      const model = await form();
      checks.push(assert(model.includes("@mentions") && model.includes("AI agent name"), "An AI model still has its @ name"));
      return { checks };
    },
  },
];

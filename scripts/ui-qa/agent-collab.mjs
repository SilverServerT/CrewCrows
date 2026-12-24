#!/usr/bin/env node
/**
 * Two-peer AI collaboration rig: two isolated CrewCrows profiles, each bound
 * to its own local git clone of the same bare remote, each sharing its own
 * local agent. The agents collaborate on a tiny project using ONLY Crew chat
 * (crew_chat -> @mention relay) and git (commit/push/pull/log/build).
 *
 * Default mode uses a deterministic stub Ollama server (fast, reliable QA
 * of the full app pipeline). Pass --real to run against real local Ollama
 * endpoints/models instead.
 *
 * Usage:
 *   node scripts/ui-qa/agent-collab.mjs
 *   node scripts/ui-qa/agent-collab.mjs --real \
 *     --url-a http://localhost:11434 --model-a qwen3.5:9b \
 *     --url-b http://192.168.178.60:11434 --model-b qwen3.5:4b
 */
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  ROOT,
  VIEWPORT,
  applySeedAndReload,
  assert,
  captureFull,
  clickElement,
  connectCdp,
  fillInput,
  findFreeDisplay,
  freePort,
  launchApp,
  seedState,
  sleep,
  startXvfb,
  stopChild,
  tempRoot,
  waitFor,
  waitForDocument,
} from "./lib.mjs";

const USAGE = `Usage: node scripts/ui-qa/agent-collab.mjs [options]

Two-peer collaboration test: two local git clones + two local agents
coordinating only through Crew chat and git.

Options:
  --real                Use real Ollama endpoints/models instead of the stub
  --url-a <url>         Peer A Ollama base URL (default http://localhost:11434)
  --model-a <model>     Peer A model (default qwen3.5:9b)
  --url-b <url>         Peer B Ollama base URL (default http://localhost:11434)
  --model-b <model>     Peer B model (default qwen3.5:9b)
  --timeout-ms <ms>     Completion timeout (default 45000 stub / 420000 real)
  --out <dir>           Artifact output dir (default qa-out)
  --keep-temp           Keep isolated profiles/clones on exit
  --help, -h            Show this help`;

function parseArgs(argv) {
  const out = {
    real: false,
    urlA: "http://localhost:11434",
    modelA: "qwen3.5:9b",
    urlB: "http://localhost:11434",
    modelB: "qwen3.5:9b",
    timeoutMs: 0,
    outDir: path.join(ROOT, "qa-out"),
    keepTemp: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      console.log(USAGE);
      process.exit(0);
    } else if (arg === "--real") out.real = true;
    else if (arg === "--keep-temp") out.keepTemp = true;
    else if (arg === "--url-a") out.urlA = argv[++i] || out.urlA;
    else if (arg === "--model-a") out.modelA = argv[++i] || out.modelA;
    else if (arg === "--url-b") out.urlB = argv[++i] || out.urlB;
    else if (arg === "--model-b") out.modelB = argv[++i] || out.modelB;
    else if (arg === "--timeout-ms") out.timeoutMs = Number(argv[++i]) || 0;
    else if (arg === "--out") out.outDir = path.resolve(ROOT, argv[++i] || "qa-out");
    else throw new Error(`Unknown argument: ${arg}\n${USAGE}`);
  }
  if (!out.timeoutMs) out.timeoutMs = out.real ? 420000 : 45000;
  return out;
}

const OPTS = parseArgs(process.argv.slice(2));
const FORBIDDEN_PORTS = new Set([9321, 9226, 5173]);

function log(...args) {
  console.log("[agent-collab]", ...args);
}

function randomSuffix() {
  return crypto.randomBytes(4).toString("hex");
}

function git(cwd, args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  }).trim();
}

async function freeQaPort() {
  for (let i = 0; i < 20; i++) {
    const port = await freePort();
    if (!FORBIDDEN_PORTS.has(port)) return port;
  }
  throw new Error("Could not find a safe free port");
}

/* ------------------------------------------------------------------ */
/* Deterministic stub Ollama server (default mode)                     */
/* ------------------------------------------------------------------ */

const GREETING_JS = `export function greet(name) {
  const clean = String(name ?? "").trim() || "friend";
  return \`Hello, \${clean}!\`;
}
`;

const GREETING_TEST = `import test from "node:test";
import assert from "node:assert/strict";
import { greet } from "./greeting.js";

test("greet returns a friendly greeting", () => {
  assert.equal(greet("Crow"), "Hello, Crow!");
});

test("greet falls back for blank names", () => {
  assert.equal(greet("   "), "Hello, friend!");
});
`;

function startStubOllama() {
  const log = {
    requests: [],
    toolLists: {},
    errors: [],
    knowledgeSeen: { coder: false, reviewer: false },
    skillCatalogSeen: { coder: false, reviewer: false },
  };
  const server = http.createServer((req, res) => {
    const send = (status, body) => {
      res.writeHead(status, {
        "content-type": "application/json",
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "*",
        "access-control-allow-methods": "POST, GET, OPTIONS",
      });
      res.end(JSON.stringify(body));
    };
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "*",
        "access-control-allow-methods": "POST, GET, OPTIONS",
      });
      res.end();
      return;
    }
    if (req.method === "GET" && req.url === "/api/tags") {
      send(200, {
        models: [
          { name: "stub-coder", model: "stub-coder" },
          { name: "stub-reviewer", model: "stub-reviewer" },
        ],
      });
      return;
    }
    if (req.method !== "POST" || req.url !== "/api/chat") {
      send(404, { error: "not found" });
      return;
    }
    let raw = "";
    req.on("data", (d) => (raw += String(d)));
    req.on("end", () => {
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        send(400, { error: "bad json" });
        return;
      }
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const system = String(
        messages.find((m) => m && m.role === "system")?.content || "",
      );
      const isReviewer = /named Reviewer\b/.test(system) || body.model === "stub-reviewer";
      const isCoder = /named Coder\b/.test(system) || body.model === "stub-coder";
      const agent = isReviewer ? "Reviewer" : isCoder ? "Coder" : "Unknown";
      if (
        system.includes("Shared workspace knowledge") &&
        system.includes("Coder owns greeting.js")
      ) {
        if (isCoder) log.knowledgeSeen.coder = true;
        if (isReviewer) log.knowledgeSeen.reviewer = true;
      }
      if (
        system.includes("Available skills in this device's Skill library") &&
        system.includes("code-review")
      ) {
        if (isCoder) log.skillCatalogSeen.coder = true;
        if (isReviewer) log.skillCatalogSeen.reviewer = true;
      }
      const userTexts = messages
        .filter((m) => m && m.role === "user")
        .map((m) => String(m.content || ""));
      const lastUser = userTexts[userTexts.length - 1] || "";
      const toolCount = messages.filter((m) => m && m.role === "tool").length;
      const toolNames = Array.isArray(body.tools)
        ? body.tools.map((t) => t?.function?.name).filter(Boolean)
        : [];
      const jobKey =
        agent === "Reviewer"
          ? "reviewer-tests"
          : /Message from agent Reviewer/i.test(lastUser)
            ? "coder-verify"
            : "coder-build";
      if (toolCount === 0) {
        log.toolLists[jobKey] = toolNames;
      }
      log.requests.push({
        agent,
        jobKey,
        toolCount,
        model: body.model,
        userText: lastUser.slice(0, 120),
      });
      if (!isCoder && !isReviewer) {
        log.errors.push(`unknown agent system prompt: ${system.slice(0, 120)}`);
        send(500, { error: "unknown agent" });
        return;
      }

      const toolCall = (name, args) => {
        send(200, {
          model: body.model,
          message: {
            role: "assistant",
            content: "",
            tool_calls: [
              { function: { name, arguments: JSON.stringify(args || {}) } },
            ],
          },
          done: true,
        });
      };
      const final = (content) => {
        send(200, {
          model: body.model,
          message: { role: "assistant", content },
          done: true,
        });
      };

      if (jobKey === "coder-build") {
        if (toolCount === 0) return toolCall("repo_status", {});
        if (toolCount === 1)
          return toolCall("repo_write", {
            path: "greeting.js",
            content: GREETING_JS,
          });
        if (toolCount === 2)
          return toolCall("repo_commit", { message: "Add greeting module" });
        if (toolCount === 3) return toolCall("repo_push", {});
        if (toolCount === 4)
          return toolCall("crew_chat", {
            message:
              "@reviewer I pushed greeting.js on branch collab. Please pull, add greeting.test.mjs with node:test tests for greet('Crow') and the blank-name fallback, commit, and push.",
          });
        return final("Coder: greeting.js committed and pushed.");
      }
      if (jobKey === "reviewer-tests") {
        if (toolCount === 0) return toolCall("repo_pull", {});
        if (toolCount === 1)
          return toolCall("repo_read", { path: "greeting.js" });
        if (toolCount === 2)
          return toolCall("repo_write", {
            path: "greeting.test.mjs",
            content: GREETING_TEST,
          });
        if (toolCount === 3)
          return toolCall("repo_commit", { message: "Add greeting tests" });
        if (toolCount === 4) return toolCall("repo_push", {});
        if (toolCount === 5)
          return toolCall("crew_chat", {
            message:
              "@coder I pulled your change and pushed greeting.test.mjs. Please pull and run the tests.",
          });
        return final("Reviewer: tests committed and pushed.");
      }
      // coder-verify
      if (toolCount === 0) return toolCall("repo_pull", {});
      if (toolCount === 1) return toolCall("repo_build", {});
      if (toolCount === 2) return toolCall("repo_log", { limit: 5 });
      return final("Coder: pulled Reviewer's tests and the build passed.");
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        server,
        url: `http://127.0.0.1:${port}`,
        log,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

/* ------------------------------------------------------------------ */
/* Fixture git repos                                                   */
/* ------------------------------------------------------------------ */

function setupRepos(base) {
  const remote = path.join(base, "remote.git");
  const seed = path.join(base, "seed");
  const cloneA = path.join(base, "cloneA");
  const cloneB = path.join(base, "cloneB");
  fs.mkdirSync(seed, { recursive: true });
  git(base, ["init", "--bare", remote]);
  git(seed, ["init"]);
  git(seed, ["config", "user.name", "Seed"]);
  git(seed, ["config", "user.email", "seed@crow.test"]);
  fs.writeFileSync(
    path.join(seed, "package.json"),
    JSON.stringify(
      {
        name: "crow-collab-fixture",
        private: true,
        type: "module",
        scripts: { test: "node --test" },
      },
      null,
      2,
    ) + "\n",
  );
  fs.writeFileSync(
    path.join(seed, "README.md"),
    "# Crow collaboration fixture\n\nTeam project worked on only through Crew chat and git.\n",
  );
  fs.mkdirSync(path.join(seed, ".crewcrows"), { recursive: true });
  fs.writeFileSync(
    path.join(seed, ".crewcrows", "KNOWLEDGE.md"),
    NOTES,
  );
  git(seed, ["add", "-A"]);
  git(seed, ["commit", "-m", "Initial fixture"]);
  git(seed, ["branch", "-M", "collab"]);
  git(seed, ["remote", "add", "origin", remote]);
  git(seed, ["push", "-u", "origin", "collab"]);
  git(remote, ["symbolic-ref", "HEAD", "refs/heads/collab"]);
  for (const [dir, name, email] of [
    [cloneA, "Alex (Coder)", "coder@crow.test"],
    [cloneB, "Bella (Reviewer)", "reviewer@crow.test"],
  ]) {
    git(base, ["clone", remote, dir]);
    git(dir, ["config", "user.name", name]);
    git(dir, ["config", "user.email", email]);
  }
  return { remote, seed, cloneA, cloneB };
}

/* ------------------------------------------------------------------ */
/* App seed                                                           */
/* ------------------------------------------------------------------ */

/** Shared notes; both owners start with this text approved. */
const NOTES =
  "# Shared knowledge\n\n- Work on branch collab.\n- Coder owns greeting.js.\n- Reviewer owns greeting.test.mjs.\n- Coordinate with Crew chat mentions and git commits.\n";

function makeSeed({ displayName, crew, connection, accessKey }) {
  const fixedTime = Date.UTC(2026, 0, 15, 18, 30);
  const now = Date.now();
  const seed = seedState({
    channels: crew.channels,
    layout: "stack",
    lastChannel: "build-room",
  });
  seed["crew.session.v1"] = JSON.stringify({
    local: true,
    displayName,
    expiresAt: now + 365 * 86400000,
  });
  seed["crew.crews.v1"] = JSON.stringify([crew]);
  seed["crew.activeCrew.v1"] = crew.id;
  seed["crew.lastChannel.v1"] = JSON.stringify({
    [crew.id]: "build-room",
  });
  seed["crew.onboarding.v1"] = JSON.stringify({
    [crew.id]: { version: 1, completedAt: fixedTime },
  });
  seed["crew.mediaPrompt.v1"] = JSON.stringify({
    v: 1,
    answered: true,
    answeredAt: fixedTime,
  });
  seed["crew.knowledge.approvals.v1"] = JSON.stringify({
    [accessKey]: { ".crewcrows/KNOWLEDGE.md": NOTES },
  });
  seed["crew.buildroom.access.v1"] = JSON.stringify({
    [accessKey]: { read: true, write: true, allowRemoteWrite: true },
  });
  seed["crew.connections.v1"] = JSON.stringify([connection]);
  seed["crew.chatHistory.v1"] = JSON.stringify({});
  return seed;
}

/* ------------------------------------------------------------------ */
/* Main                                                               */
/* ------------------------------------------------------------------ */

async function main() {
  fs.mkdirSync(OPTS.outDir, { recursive: true });
  const checks = [];
  const check = (c) => {
    checks.push(c);
    console.log(`  ${c.ok ? "✓" : "✗"} ${c.name}${c.ok ? "" : ` — ${JSON.stringify(c.detail)}`}`);
  };
  const base = tempRoot();
  const suffix = randomSuffix();
  const repos = setupRepos(base);
  const stub = OPTS.real ? null : await startStubOllama();
  const urlA = stub ? stub.url : OPTS.urlA;
  const urlB = stub ? stub.url : OPTS.urlB;
  const modelA = stub ? "stub-coder" : OPTS.modelA;
  const modelB = stub ? "stub-reviewer" : OPTS.modelB;
  const crewId = "qa-crew";
  const buildRoomId = "build-room";
  const accessKey = `${crewId}:${buildRoomId}`;
  const room = `crew-ui-qa-collab-${suffix}`;
  const password = `qa-collab-pass-${suffix}`;
  const channels = [
    { id: "general", name: "General", mode: "video" },
    {
      id: buildRoomId,
      name: "Build Room",
      mode: "code",
      preset: "build-room",
      project: {
        repoUrl: "https://github.com/example/crow-collab",
        defaultBranch: "collab",
        buildCommand: "node --test",
        outputDir: "",
        verifyCommand: "node --test",
        updatedAt: 1766400000000,
      },
    },
  ];
  const crew = {
    id: crewId,
    name: "Collab QA Crew",
    room,
    password,
    owned: true,
    channels,
    customChannels: [],
  };
  const connectionA = {
    id: "conn-collab-a",
    name: "Local AI A",
    agentName: "Coder",
    agentHandle: "coder",
    kind: "llm",
    url: urlA,
    templateId: "ollama",
    model: modelA,
    enabled: true,
    shared: true,
  };
  const connectionB = {
    id: "conn-collab-b",
    name: "Local AI B",
    agentName: "Reviewer",
    agentHandle: "reviewer",
    kind: "llm",
    url: urlB,
    templateId: "ollama",
    model: modelB,
    enabled: true,
    shared: true,
  };
  const seedA = makeSeed({
    displayName: "Alex",
    crew,
    connection: connectionA,
    accessKey,
  });
  const seedB = makeSeed({
    displayName: "Bella",
    crew,
    connection: connectionB,
    accessKey,
  });

  const display = findFreeDisplay();
  const xvfb = await startXvfb(display);
  const homeA = tempRoot();
  const homeB = tempRoot();
  const portA = await freeQaPort();
  let portB = await freeQaPort();
  while (portB === portA) portB = await freeQaPort();
  let appA = null;
  let appB = null;
  let exitCode = 0;

  try {
    for (const [home, clone] of [
      [homeA, repos.cloneA],
      [homeB, repos.cloneB],
    ]) {
      const userData = path.join(home, ".config", "crewcrows");
      fs.mkdirSync(userData, { recursive: true });
      const bindsPath = path.join(userData, "projectbinds.json");
      fs.writeFileSync(
        bindsPath,
        JSON.stringify({ [accessKey]: clone }),
        { mode: 0o600 },
      );
      try {
        fs.chmodSync(bindsPath, 0o600);
      } catch {}
      // Built-in demo skill library (no GitHub/token needed).
      fs.writeFileSync(
        path.join(userData, "skilllibrary.json"),
        JSON.stringify({ v: 1, enabled: true, demo: true, repo: "", branch: "main" }),
        { mode: 0o600 },
      );
    }

    log(
      `${OPTS.real ? "REAL Ollama" : "stub Ollama"}: A=${urlA} ${modelA}, B=${urlB} ${modelB}; display ${display}`,
    );
    appA = await launchApp({ display, home: homeA, port: portA });
    appB = await launchApp({ display, home: homeB, port: portB });
    const cdpA = await connectCdp(appA.page.webSocketDebuggerUrl);
    const cdpB = await connectCdp(appB.page.webSocketDebuggerUrl);
    for (const cdp of [cdpA, cdpB]) {
      await cdp.send("Page.enable");
      await cdp.send("Runtime.enable");
      await cdp.send("Log.enable");
    }
    await Promise.all([waitForDocument(cdpA), waitForDocument(cdpB)]);
    await applySeedAndReload(cdpA, seedA, VIEWPORT);
    await applySeedAndReload(cdpB, seedB, VIEWPORT);

    const activeBuildRoom = `(() => {
      const active = document.querySelector(".sidebar .channel--active");
      const live = document.querySelector(".controls__live");
      return Boolean(
        active &&
        (active.textContent || "").includes("Build Room") &&
        live &&
        live.getAttribute("data-on") === "true"
      );
    })()`;
    const aConnected = await waitFor(cdpA, activeBuildRoom, 30000);
    const bConnected = await waitFor(cdpB, activeBuildRoom, 30000);
    check(
      assert(
        aConnected && bConnected,
        "Both peers joined the Build Room (code room) and connected",
        {
          aConnected,
          bConnected,
          aLog: (appA.logs() || "").slice(-600),
          bLog: (appB.logs() || "").slice(-600),
        },
      ),
    );
    if (!aConnected || !bConnected) {
      throw new Error("Peers did not connect to the Build Room");
    }

    const sidebarSide = (cdp, name) =>
      waitFor(
        cdp,
        `[...document.querySelectorAll(".sidebar .member .member__name")].some(
          (el) => (el.textContent || "").trim() === ${JSON.stringify(name)}
        )`,
        35000,
      );
    const bSeesCoder = await sidebarSide(cdpB, "Coder");
    const aSeesReviewer = await sidebarSide(cdpA, "Reviewer");
    check(
      assert(
        bSeesCoder && aSeesReviewer,
        "Both shared agents announced across peers (B sees Coder, A sees Reviewer)",
        { bSeesCoder, aSeesReviewer },
      ),
    );
    if (!bSeesCoder || !aSeesReviewer) {
      throw new Error("Shared agent announcements did not propagate");
    }

    // Human asks Coder in the Build Room chat; Coder must coordinate with
    // Reviewer using crew_chat @mentions + git tools only.
    const task =
      "@coder Team project time. You and the Reviewer agent share the git repo on branch collab. " +
      "Use ONLY Crew chat (crew_chat) and your git/repo tools to collaborate. " +
      "Step 1 (yours): create greeting.js with exactly this ESM export: `export function greet(name) { const clean = String(name || \"\").trim() || \"friend\"; return `Hello, ${clean}!`; }` " +
      "Commit and push it, then call crew_chat to mention the Reviewer agent: ask them to pull, add greeting.test.mjs with node:test tests, run repo_build, commit and push, and reply with a crew_chat message that mentions your handle so you get notified. " +
      "After Reviewer replies, pull and run repo_build to verify. Use crew_chat for every handoff — a final answer alone does not notify the other agent.";
    await fillInput(cdpA, '.chat__form textarea[aria-label="Chat message"]', task);
    const sendReady = await waitFor(
      cdpA,
      `Boolean(document.querySelector(".chat__send") && !document.querySelector(".chat__send").disabled)`,
      3000,
    );
    if (!sendReady) throw new Error("Chat send button not ready");
    await clickElement(cdpA, ".chat__send");
    const taskShown = await waitFor(
      cdpA,
      `[...document.querySelectorAll(".chat__msg")].some((el) => (el.textContent || "").includes("Team project time"))`,
      4000,
    );
    check(assert(taskShown, "Peer A posted the collaboration task in Build Room chat", { taskShown }));

    // Wait until the remote branch contains both files and >= 2 commits.
    const remoteHasWork = () => {
      try {
        const files = git(repos.remote, ["ls-tree", "-r", "--name-only", "refs/heads/collab"])
          .split(/\r?\n/)
          .filter(Boolean);
        const count = Number(
          git(repos.remote, ["rev-list", "--count", "refs/heads/collab"]),
        );
        return files.includes("greeting.js") && files.includes("greeting.test.mjs") && count >= 3;
      } catch {
        return false;
      }
    };
    const started = Date.now();
    let workDone = false;
    while (Date.now() - started < OPTS.timeoutMs) {
      if (remoteHasWork()) {
        workDone = true;
        break;
      }
      await sleep(500);
    }
    const remoteHead = git(repos.remote, ["rev-parse", "refs/heads/collab"]);
    const logOut = git(repos.remote, ["log", "--format=%an <%ae> %s", "refs/heads/collab"]);
    const readChatRaw = async (cdp) => {
      const raw = await cdp.eval(
        `localStorage.getItem("crew.chatHistory.v1") || "{}"`,
      );
      try {
        const all = JSON.parse(raw);
        return all[`${crewId}:${buildRoomId}`] || [];
      } catch {
        return [];
      }
    };
    if (!workDone) {
      const diagChatA = await readChatRaw(cdpA);
      const diagChatB = await readChatRaw(cdpB);
      const failShot = await captureFull(cdpA);
      const failShotPath = path.join(OPTS.outDir, "agent-collab-failure.png");
      fs.writeFileSync(failShotPath, failShot);
      log("failure artifact:", path.relative(ROOT, failShotPath));
      check(
        assert(
          false,
          "Remote branch collab has greeting.js + greeting.test.mjs from both agents",
          {
            workDone,
            elapsedMs: Date.now() - started,
            remoteLog: logOut,
            stubErrors: stub?.log.errors,
            stubRequests: stub?.log.requests.slice(-8),
            chatA: diagChatA.map((e) => ({
              from: e.from,
              agent: e.agent?.name,
              text: String(e.text || "").slice(0, 300),
            })),
            chatB: diagChatB.map((e) => ({
              from: e.from,
              agent: e.agent?.name,
              text: String(e.text || "").slice(0, 300),
            })),
          },
        ),
      );
      throw new Error("Agents did not finish the remote work in time");
    }
    check(
      assert(
        workDone,
        "Remote branch collab has greeting.js + greeting.test.mjs from both agents",
        {
          workDone,
          elapsedMs: Date.now() - started,
          remoteLog: logOut,
          stubErrors: stub?.log.errors,
          stubRequests: stub?.log.requests.slice(-8),
        },
      ),
    );

    // Let the final verify hop settle (Coder pulls/builds after Reviewer pushes).
    const clonesAtHead = () => {
      try {
        const aHead = git(repos.cloneA, ["rev-parse", "HEAD"]);
        const bHead = git(repos.cloneB, ["rev-parse", "HEAD"]);
        const aClean = git(repos.cloneA, ["status", "--porcelain"]) === "";
        const bClean = git(repos.cloneB, ["status", "--porcelain"]) === "";
        return aHead === remoteHead && bHead === remoteHead && aClean && bClean;
      } catch {
        return false;
      }
    };
    const settleStarted = Date.now();
    let settled = false;
    while (Date.now() - settleStarted < Math.min(OPTS.timeoutMs, 90000)) {
      if (clonesAtHead()) {
        settled = true;
        break;
      }
      await sleep(500);
    }
    const aHead = git(repos.cloneA, ["rev-parse", "HEAD"]);
    const bHead = git(repos.cloneB, ["rev-parse", "HEAD"]);
    const authors = logOut
      .split("\n")
      .filter((l) => l.includes("Add greeting"));
    check(
      assert(
        settled &&
          aHead === remoteHead &&
          bHead === remoteHead &&
          authors.some((l) => l.includes("Alex (Coder)")) &&
          authors.some((l) => l.includes("Bella (Reviewer)")),
        "Both local clones pulled to the same remote head, clean, one commit from each agent",
        {
          settled,
          aHead,
          bHead,
          remoteHead,
          remoteLog: logOut,
          aStatus: git(repos.cloneA, ["status", "--porcelain"]),
          bStatus: git(repos.cloneB, ["status", "--porcelain"]),
        },
      ),
    );

    // Fresh clone: tests must pass.
    let verifyOut = "";
    let testsPass = false;
    try {
      const verify = path.join(base, "verify");
      git(base, ["clone", repos.remote, verify]);
      verifyOut = execFileSync("node", ["--test"], {
        cwd: verify,
        encoding: "utf8",
        timeout: 60000,
      });
      testsPass = true;
    } catch (err) {
      verifyOut = `${err?.stdout || ""}\n${err?.stderr || ""}`.trim();
    }
    check(
      assert(testsPass, "Fresh clone of origin/collab passes node --test", { verifyOut: verifyOut.slice(-800) }),
    );

    // Chat transcript on both peers: agent-authored messages with mentions.
    const chatA = await readChatRaw(cdpA);
    const chatB = await readChatRaw(cdpB);
    const agentMsg = (entries, name) =>
      entries.find(
        (e) => e && e.agent && e.agent.name === name && typeof e.text === "string",
      );
    const coderAsk = chatA.find(
      (e) => e?.agent?.name === "Coder" && /@reviewer/i.test(e.text || ""),
    );
    const reviewerReply = chatA.find(
      (e) => e?.agent?.name === "Reviewer" && /@coder/i.test(e.text || ""),
    );
    check(
      assert(
        Boolean(coderAsk) && Boolean(reviewerReply),
        "Chat transcript carries both agents' messages and @mention handoffs (only via chat)",
        {
          chatCountA: chatA.length,
          chatCountB: chatB.length,
          coderAsk: coderAsk?.text,
          reviewerReply: reviewerReply?.text,
          agentMessagesA: chatA
            .filter((e) => e?.agent)
            .map((e) => `${e.agent.name}: ${String(e.text).slice(0, 80)}`),
        },
      ),
    );
    check(
      assert(
        Boolean(agentMsg(chatA, "Coder")) && Boolean(agentMsg(chatA, "Reviewer")),
        "Peer A received both agents' result replies over chat",
        {
          coder: agentMsg(chatA, "Coder")?.text?.slice(0, 100),
          reviewer: agentMsg(chatA, "Reviewer")?.text?.slice(0, 100),
        },
      ),
    );

    if (stub) {
      const tools = stub.log.toolLists;
      const coderTools = tools["coder-build"] || [];
      const reviewerTools = tools["reviewer-tests"] || [];
      check(
        assert(
          coderTools.includes("crew_chat") &&
            coderTools.includes("repo_commit") &&
            coderTools.includes("repo_push") &&
            coderTools.includes("knowledge_read") &&
            coderTools.includes("knowledge_write") &&
            coderTools.includes("skill_list") &&
            coderTools.includes("skill_read") &&
            reviewerTools.includes("crew_chat") &&
            reviewerTools.includes("repo_pull") &&
            reviewerTools.includes("repo_write") &&
            reviewerTools.includes("repo_commit") &&
            reviewerTools.includes("repo_push") &&
            reviewerTools.includes("knowledge_read") &&
            reviewerTools.includes("knowledge_write") &&
            reviewerTools.includes("skill_list") &&
            reviewerTools.includes("skill_read"),
          "Stub run observed git + crew_chat + shared-knowledge tools exposed to both agents",
          { coderTools, reviewerTools, errors: stub.log.errors },
        ),
      );
      check(
        assert(
          stub.log.knowledgeSeen.coder && stub.log.knowledgeSeen.reviewer,
          "Both agents received the repo's shared knowledge injected in their system prompt",
          stub.log.knowledgeSeen,
        ),
      );
      check(
        assert(
          stub.log.skillCatalogSeen.coder && stub.log.skillCatalogSeen.reviewer,
          "Both agents received the demo Skill library catalog in their system prompt",
          stub.log.skillCatalogSeen,
        ),
      );
      const toolCalls = stub.log.requests.map((r) => `${r.jobKey}#${r.toolCount}@${r.agent}`);
      check(
        assert(
          stub.log.errors.length === 0 &&
            stub.log.requests.length >= 15 &&
            stub.log.requests.length <= 40 &&
            toolCalls.some((x) => x.startsWith("coder-verify")),
          "Bounded relay: coder -> reviewer -> coder verify, no runaway loop",
          {
            requestCount: stub.log.requests.length,
            toolCalls,
            errors: stub.log.errors,
          },
        ),
      );
    }

    const shot = await captureFull(cdpA);
    const shotPath = path.join(OPTS.outDir, "agent-collab-buildroom.png");
    fs.writeFileSync(shotPath, shot);
    log("artifact:", path.relative(ROOT, shotPath));
    log("remote log:", logOut.split("\n").join(" | "));
    if (stub) {
      log("stub requests:", stub.log.requests.length, "errors:", stub.log.errors);
    }
  } catch (err) {
    console.error("[agent-collab] ERROR:", err?.stack || err);
    check(assert(false, `Test aborted: ${err?.message || err}`));
    exitCode = 1;
  } finally {
    await Promise.all([stopChild(appA?.child), stopChild(appB?.child)]);
    try {
      if (stub) await stub.close();
    } catch {}
    await stopChild(xvfb);
    if (!OPTS.keepTemp) {
      try {
        fs.rmSync(base, { recursive: true, force: true });
      } catch {}
    } else {
      log("kept:", base, "homes:", homeA, homeB);
    }
  }

  const failed = checks.filter((c) => !c.ok);
  console.log(
    `\nAgent collaboration ${failed.length === 0 ? "PASS" : "FAIL"}: ${checks.length - failed.length}/${checks.length} checks passed`,
  );
  if (failed.length > 0) exitCode = 1;
  process.exit(exitCode);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

// node --test electron/mcpStdio.check.cjs
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, before, test } = require("node:test");
const {
  DEFAULT_TIMEOUT_MS,
  MAX_COMMAND_LENGTH,
  callTool,
  listTools,
  parseToolsResult,
  tokenizeCommand,
} = require("./mcpStdio.cjs");

const FIXTURE_SOURCE = `
const readline = require("node:readline");
const rl = readline.createInterface({ input: process.stdin });
function send(obj) { process.stdout.write(JSON.stringify(obj) + "\\n"); }
rl.on("line", (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (!msg || typeof msg !== "object" || Array.isArray(msg)) return;
  if (msg.method === "initialize" && msg.id !== undefined) {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: "fixture", version: "1.0.0" },
      },
    });
    return;
  }
  if (msg.method === "notifications/initialized") return;
  if (msg.method === "tools/list" && msg.id !== undefined) {
    const cursor = msg.params && msg.params.cursor;
    if (cursor === "page-2") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          tools: [
            {
              name: "add",
              description: "Add two numbers",
              inputSchema: { type: "object" },
            },
          ],
        },
      });
    } else {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          tools: [
            { name: "echo", description: "Echo text back" },
            { name: "", description: "ignored empty name" },
          ],
          nextCursor: "page-2",
        },
      });
    }
    return;
  }
  if (msg.method === "tools/call" && msg.id !== undefined) {
    const name = msg.params && msg.params.name;
    const args = (msg.params && msg.params.arguments) || {};
    if (name === "echo") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: { content: [{ type: "text", text: "echo:" + (args.text || "") }] },
      });
    } else if (name === "boom") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32601, message: "no such tool" },
      });
    } else {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: { content: [{ type: "text", text: "ok" }] },
      });
    }
    return;
  }
});
`;

let tmpDir;
let fixturePath;

before(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-stdio-check-"));
  const spaced = path.join(tmpDir, "fixture dir");
  fs.mkdirSync(spaced, { recursive: true });
  fixturePath = path.join(spaced, "server.js");
  fs.writeFileSync(fixturePath, FIXTURE_SOURCE, "utf8");
});

after(() => {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
});

function fixtureCommand() {
  return `${JSON.stringify(process.execPath)} ${JSON.stringify(fixturePath)}`;
}

test("tokenizeCommand handles quotes, escapes, and rejects bad input", () => {
  assert.deepEqual(tokenizeCommand("npx -y @modelcontextprotocol/server-everything"), {
    ok: true,
    argv: ["npx", "-y", "@modelcontextprotocol/server-everything"],
  });
  assert.deepEqual(tokenizeCommand(`node "fixture dir/server.js" --flag 'a b'`), {
    ok: true,
    argv: ["node", "fixture dir/server.js", "--flag", "a b"],
  });
  assert.deepEqual(tokenizeCommand(`node "a \\"quoted\\" arg"`), {
    ok: true,
    argv: ["node", `a "quoted" arg`],
  });
  assert.equal(tokenizeCommand("").ok, false);
  assert.equal(tokenizeCommand("   ").ok, false);
  assert.equal(tokenizeCommand(`node "unterminated`).ok, false);
  assert.equal(tokenizeCommand("node\nrm -rf /").ok, false);
  assert.equal(tokenizeCommand("x".repeat(MAX_COMMAND_LENGTH + 1)).ok, false);
});

test("parseToolsResult sanitizes names/descriptions and keeps nextCursor", () => {
  const parsed = parseToolsResult({
    tools: [
      { name: " echo ", description: "  hi  " },
      { name: "echo", description: "dupe" },
      { description: "no name" },
      { name: "x", inputSchema: { type: "object" } },
    ],
    nextCursor: "next",
  });
  assert.equal(parsed.ok, true);
  assert.deepEqual(
    parsed.tools.map((t) => t.name),
    ["echo", "x"],
  );
  assert.equal(parsed.tools[0].description, "hi");
  assert.deepEqual(parsed.tools[1].inputSchema, { type: "object" });
  assert.equal(parsed.nextCursor, "next");
  assert.equal(parseToolsResult({ nope: true }).ok, false);
});

test("listTools performs initialize -> initialized -> tools/list with pagination", async () => {
  const result = await listTools(fixtureCommand(), 5000);
  assert.equal(result.ok, true);
  assert.deepEqual(
    result.tools.map((t) => t.name),
    ["echo", "add"],
  );
  assert.equal(result.tools[0].description, "Echo text back");
  assert.deepEqual(result.tools[1].inputSchema, { type: "object" });
});

test("callTool sends tools/call and returns text content", async () => {
  const result = await callTool(fixtureCommand(), "echo", { text: "hi" }, 5000);
  assert.deepEqual(result, { ok: true, text: "echo:hi" });

  const missing = await callTool(fixtureCommand(), "boom", {}, 5000);
  assert.equal(missing.ok, false);
  assert.match(missing.error, /server error/);
  assert.match(missing.error, /no such tool/);
});

test("reports missing commands, bad command lines, and timeouts honestly", async () => {
  const missing = await listTools("definitely-not-a-real-mcp-binary-xyz", 1000);
  assert.equal(missing.ok, false);
  assert.match(missing.error, /couldn't start/);

  const bad = await listTools(`node "unterminated`, 1000);
  assert.equal(bad.ok, false);
  assert.match(bad.error, /quote/);

  const hangCode = "setInterval(() => {}, 1000)";
  const hanging = await listTools(
    `${JSON.stringify(process.execPath)} -e ${JSON.stringify(hangCode)}`,
    200,
  );
  assert.equal(hanging.ok, false);
  assert.match(hanging.error, /timeout/);
  assert.equal(DEFAULT_TIMEOUT_MS, 15000);
});

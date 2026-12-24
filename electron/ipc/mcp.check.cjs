// Runs the MCP handlers with a stand-in for mcpStdio.cjs: nothing is spawned.
const { describe, it, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const mcpStdio = require("../mcpStdio.cjs");
const { registerMcpIpc } = require("./mcp.cjs");

const real = { listTools: mcpStdio.listTools, callTool: mcpStdio.callTool };
const handlers = new Map();
let calls = [];
let asked = [];
let approve = true;

registerMcpIpc({
  ipcHandle: (name, fn) => handlers.set(name, fn),
  confirmLocalCommandOnce: (...args) => {
    asked.push(args);
    return approve;
  },
});
const invoke = (name, args) => handlers.get(name)({}, args);

beforeEach(() => {
  calls = [];
  asked = [];
  approve = true;
  mcpStdio.listTools = async (...args) => {
    calls.push(args);
    return { ok: true, tools: [] };
  };
  mcpStdio.callTool = async (...args) => {
    calls.push(args);
    return { ok: true };
  };
});
after(() => Object.assign(mcpStdio, real));

describe("mcp IPC", () => {
  it("registers both channels through ipcHandle", () => {
    assert.deepEqual([...handlers.keys()], ["mcp:stdio-tools", "mcp:stdio-call"]);
  });

  for (const channel of ["mcp:stdio-tools", "mcp:stdio-call"]) {
    it(`${channel} asks with the full command and runs nothing when refused`, async () => {
      approve = false;
      const command = `server ${"x".repeat(600)}`;
      assert.deepEqual(await invoke(channel, { command, name: "tool" }), {
        ok: false,
        error: "Command was not approved.",
      });
      assert.equal(asked.length, 1);
      const [key, detail, options] = asked[0];
      assert.equal(key, `mcp:${command}`);
      assert.equal(detail, command);
      assert.equal(options.full, true);
      assert.deepEqual(calls, []);
    });

    it(`${channel} passes a missing or malformed command on as empty`, async () => {
      for (const args of [undefined, null, "server", { command: 7 }]) {
        await invoke(channel, args);
      }
      assert.deepEqual(asked, []);
      assert.deepEqual(calls.map(([command]) => command), ["", "", "", ""]);
    });
  }

  it("hands an approved request to mcpStdio", async () => {
    await invoke("mcp:stdio-tools", { command: "server", timeoutMs: 900 });
    await invoke("mcp:stdio-call", {
      command: "server",
      name: "tool",
      arguments: { a: 1 },
      timeoutMs: 800,
    });
    assert.deepEqual(calls, [
      ["server", 900],
      ["server", "tool", { a: 1 }, 800],
    ]);
  });

  it("replaces a malformed tool name and arguments", async () => {
    await invoke("mcp:stdio-call", { command: "server", name: 7, arguments: [1] });
    assert.deepEqual(calls, [["server", "", {}, undefined]]);
  });

  it("gives a fixed error without the cause", async () => {
    const fail = async () => {
      throw new Error("private detail");
    };
    Object.assign(mcpStdio, { listTools: fail, callTool: fail });
    assert.deepEqual(await invoke("mcp:stdio-tools", { command: "server" }), {
      ok: false,
      error: "stdio — couldn't run the local MCP server.",
    });
    assert.deepEqual(await invoke("mcp:stdio-call", { command: "server" }), {
      ok: false,
      error: "stdio — couldn't call that tool on the local MCP server.",
    });
  });
});

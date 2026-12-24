const mcpStdio = require("../mcpStdio.cjs");

function registerMcpIpc({ ipcHandle, confirmLocalCommandOnce }) {
  // Local stdio MCP server (explicit Test/call click only): command is
  // tokenized and spawned without a shell in mcpStdio.cjs; child is
  // always cleaned up. Narrow results only — no raw stderr/stdout.
  ipcHandle("mcp:stdio-tools", async (_event, args) => {
    try {
      const command =
        args && typeof args === "object" && typeof args.command === "string"
          ? args.command
          : "";
      if (
        command &&
        !confirmLocalCommandOnce(`mcp:${command}`, command, {
          full: true,
          title: "Approve local MCP command",
          message:
            "Allow CrewCrows to run this local MCP server command?",
        })
      ) {
        return { ok: false, error: "Command was not approved." };
      }
      const timeoutMs =
        args && typeof args === "object" ? args.timeoutMs : undefined;
      return await mcpStdio.listTools(command, timeoutMs);
    } catch {
      return {
        ok: false,
        error: "stdio — couldn't run the local MCP server.",
      };
    }
  });
  ipcHandle("mcp:stdio-call", async (_event, args) => {
    try {
      const obj = args && typeof args === "object" ? args : {};
      const command = typeof obj.command === "string" ? obj.command : "";
      if (
        command &&
        !confirmLocalCommandOnce(`mcp:${command}`, command, {
          full: true,
          title: "Approve local MCP command",
          message:
            "Allow CrewCrows to run this local MCP server command?",
        })
      ) {
        return { ok: false, error: "Command was not approved." };
      }
      const name = typeof obj.name === "string" ? obj.name : "";
      const callArgs =
        obj.arguments && typeof obj.arguments === "object" && !Array.isArray(obj.arguments)
          ? obj.arguments
          : {};
      const timeoutMs = obj.timeoutMs;
      return await mcpStdio.callTool(command, name, callArgs, timeoutMs);
    } catch {
      return {
        ok: false,
        error: "stdio — couldn't call that tool on the local MCP server.",
      };
    }
  });
}

module.exports = { registerMcpIpc };

import {
  MAX_AGENT_TOOL_CALLS,
  MAX_AGENT_TOOL_RESULT_CHARS,
  type AgentToolDefinition,
  type AgentToolset,
} from "./agentTools";

/**
 * Renderer-side built-in tools for shared AI agents in a build room.
 *
 * All filesystem/build work is injected through callbacks (no Electron/IPC
 * access here) so this module is pure and testable. Results are always plain
 * tool-result text, failures never throw, and write/build tools are exposed
 * only when the owner opts in.
 */

export type CrewRepoToolCallbacks = {
  /** Repo status summary text (branch, head, dirty). */
  status: () => Promise<
    { ok: true; text: string } | { ok: false; error: string }
  >;
  /** List files/dirs under a relative path ("" = root). */
  listFiles: (
    relPath: string,
  ) => Promise<
    | { ok: true; entries: Array<{ path: string; type: "file" | "dir" }>; truncated?: boolean }
    | { ok: false; error: string }
  >;
  /** Read a UTF-8 file by relative path. */
  readFile: (
    relPath: string,
  ) => Promise<
    { ok: true; text: string; truncated?: boolean } | { ok: false; error: string }
  >;
  /** Optional: write a file (only when allowWrite). */
  writeFile?: (
    relPath: string,
    content: string,
  ) => Promise<{ ok: true; path: string } | { ok: false; error: string }>;
  /** Optional: run the locally-approved build command in the room's repo (only when allowWrite). */
  runBuild?: () => Promise<
    | {
        ok: true;
        passed: boolean;
        exitCode: number | null;
        timedOut?: boolean;
        output: string;
      }
    | { ok: false; error: string }
  >;
};

export type BuildCrewRepoToolsetInput = {
  callbacks: CrewRepoToolCallbacks;
  /** Owner opt-in: allows write_file and run_build tools. Default false (read-only). */
  allowWrite?: boolean;
  maxResultChars?: number; // default 8000
  maxToolCalls?: number; // default 8
};

const MAX_WRITE_CONTENT_CHARS = 200_000;
const TOOL_SERVER = "crew";
const LIST_ARGS_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    path: {
      type: "string",
      description: 'Relative path under the repo root ("" or omitted = root).',
    },
  },
  required: [],
};
const READ_ARGS_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    path: {
      type: "string",
      description: "Relative path of the UTF-8 file to read.",
    },
  },
  required: ["path"],
};
const WRITE_ARGS_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    path: {
      type: "string",
      description: "Relative path of the file to write.",
    },
    content: {
      type: "string",
      description: `Full UTF-8 file contents (max ${MAX_WRITE_CONTENT_CHARS} chars).`,
    },
  },
  required: ["path", "content"],
};
const NO_ARGS_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {},
  required: [],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const suffix = "\n…[truncated]";
  if (maxChars <= suffix.length) return text.slice(0, Math.max(0, maxChars));
  return `${text.slice(0, maxChars - suffix.length)}${suffix}`;
}

function errorText(message: string, maxChars: number): string {
  const clean =
    typeof message === "string" && message.trim() ? message.trim() : "unknown error";
  return truncateText(`Error: ${clean}`, maxChars);
}

function invalidArgs(detail: string, maxChars: number): string {
  return errorText(`invalid arguments: ${detail}`, maxChars);
}

function readStringArg(
  args: Record<string, unknown>,
  key: string,
): { ok: true; value: string } | { ok: false; error: string } {
  const value = args[key];
  if (typeof value !== "string") {
    return { ok: false, error: `"${key}" must be a string.` };
  }
  return { ok: true, value };
}

function defineTool(
  name: string,
  description: string,
  inputSchema: Record<string, unknown>,
): AgentToolDefinition {
  return {
    name,
    description,
    inputSchema,
    server: TOOL_SERVER,
    originalName: name,
  };
}

/**
 * Build the built-in repo toolset exposed to shared AI agents in a build room.
 * Read-only by default; `repo_write`/`repo_build` require `allowWrite: true`
 * (owner opt-in) plus the matching callbacks.
 */
export function buildCrewRepoToolset(
  input: BuildCrewRepoToolsetInput,
): AgentToolset {
  const callbacks = input.callbacks;
  const allowWrite = input.allowWrite === true;
  const maxResultChars = Math.max(
    1,
    Math.floor(input.maxResultChars ?? MAX_AGENT_TOOL_RESULT_CHARS),
  );
  const maxToolCalls = Math.max(
    1,
    Math.floor(input.maxToolCalls ?? MAX_AGENT_TOOL_CALLS),
  );

  const definitions: AgentToolDefinition[] = [
    defineTool(
      "repo_status",
      "Show git status of the build room's repo on the owner's local clone (branch, head, dirty state).",
      { ...NO_ARGS_SCHEMA },
    ),
    defineTool(
      "repo_list",
      "List files and directories under a relative path in the build room's repo on the owner's local clone (\"\" = root).",
      { ...LIST_ARGS_SCHEMA },
    ),
    defineTool(
      "repo_read",
      "Read a UTF-8 file by relative path from the build room's repo on the owner's local clone.",
      { ...READ_ARGS_SCHEMA },
    ),
  ];

  if (allowWrite && typeof callbacks.writeFile === "function") {
    definitions.push(
      defineTool(
        "repo_write",
        "Write a UTF-8 file in the build room's repo on the owner's local clone. Available only with owner opt-in (allowWrite).",
        { ...WRITE_ARGS_SCHEMA },
      ),
    );
  }

  if (allowWrite && typeof callbacks.runBuild === "function") {
    definitions.push(
      defineTool(
        "repo_build",
        "Run the locally-approved build command in the build room's repo on the owner's local clone and return the result plus output tail. Available only with owner opt-in (allowWrite).",
        { ...NO_ARGS_SCHEMA },
      ),
    );
  }

  const exposed = new Set(definitions.map((def) => def.name));
  let callCount = 0;

  async function runTool(
    name: string,
    args: unknown,
  ): Promise<string> {
    const wrap = (err: unknown): string => {
      const message =
        err instanceof Error && err.message
          ? err.message
          : "the tool call failed.";
      return errorText(message, maxResultChars);
    };

    if (name === "repo_status") {
      try {
        const result = await callbacks.status();
        if (!result.ok) {
          return errorText(result.error, maxResultChars);
        }
        return truncateText(
          result.text && result.text.length > 0 ? result.text : "(no output)",
          maxResultChars,
        );
      } catch (err) {
        return wrap(err);
      }
    }

    if (!isRecord(args)) {
      return invalidArgs("args must be an object.", maxResultChars);
    }

    if (name === "repo_list") {
      let relPath = "";
      if (args.path !== undefined) {
        if (typeof args.path !== "string") {
          return invalidArgs('"path" must be a string.', maxResultChars);
        }
        relPath = args.path;
      }
      try {
        const result = await callbacks.listFiles(relPath);
        if (!result.ok) {
          return errorText(result.error, maxResultChars);
        }
        const lines = result.entries.map(
          (entry) => `${entry.type === "dir" ? "dir" : "file"}: ${entry.path}`,
        );
        if (result.truncated) lines.push("(truncated)");
        return truncateText(
          lines.length > 0 ? lines.join("\n") : "(empty)",
          maxResultChars,
        );
      } catch (err) {
        return wrap(err);
      }
    }

    if (name === "repo_read") {
      const parsed = readStringArg(args, "path");
      if (!parsed.ok) {
        return invalidArgs(parsed.error, maxResultChars);
      }
      const relPath = parsed.value.trim();
      if (!relPath) {
        return invalidArgs('"path" must be a non-empty string.', maxResultChars);
      }
      try {
        const result = await callbacks.readFile(relPath);
        if (!result.ok) {
          return errorText(result.error, maxResultChars);
        }
        const suffix = result.truncated ? "\n(truncated)" : "";
        const text = result.text.length > 0 ? result.text : "(empty file)";
        return truncateText(`${text}${suffix}`, maxResultChars);
      } catch (err) {
        return wrap(err);
      }
    }

    if (name === "repo_write") {
      if (!allowWrite || typeof callbacks.writeFile !== "function") {
        return errorText(`unknown tool "${name}".`, maxResultChars);
      }
      const pathArg = readStringArg(args, "path");
      if (!pathArg.ok) {
        return invalidArgs(pathArg.error, maxResultChars);
      }
      const contentArg = readStringArg(args, "content");
      if (!contentArg.ok) {
        return invalidArgs(contentArg.error, maxResultChars);
      }
      const relPath = pathArg.value.trim();
      if (!relPath) {
        return invalidArgs('"path" must be a non-empty string.', maxResultChars);
      }
      if (contentArg.value.length > MAX_WRITE_CONTENT_CHARS) {
        return invalidArgs(
          `"content" exceeds ${MAX_WRITE_CONTENT_CHARS} chars.`,
          maxResultChars,
        );
      }
      try {
        const result = await callbacks.writeFile(relPath, contentArg.value);
        if (!result.ok) {
          return errorText(result.error, maxResultChars);
        }
        return truncateText(
          `Wrote ${result.path} (${contentArg.value.length} chars).`,
          maxResultChars,
        );
      } catch (err) {
        return wrap(err);
      }
    }

    if (name === "repo_build") {
      if (!allowWrite || typeof callbacks.runBuild !== "function") {
        return errorText(`unknown tool "${name}".`, maxResultChars);
      }
      try {
        const result = await callbacks.runBuild();
        if (!result.ok) {
          return errorText(result.error, maxResultChars);
        }
        const exitLabel =
          result.exitCode === null ? "null" : String(result.exitCode);
        const header = `Build ${result.passed ? "passed" : "failed"} (exitCode: ${exitLabel}${result.timedOut ? ", timed out" : ""}).`;
        const output = typeof result.output === "string" ? result.output : "";
        const full = output ? `${header}\n${output}` : header;
        if (full.length <= maxResultChars) return full;
        const suffix = "\n…[truncated]";
        const room = maxResultChars - header.length - 1 - suffix.length;
        if (room <= 0) {
          return truncateText(full, maxResultChars);
        }
        return `${header}\n${output.slice(-room)}${suffix}`;
      } catch (err) {
        return wrap(err);
      }
    }

    return errorText(`unknown tool "${name}".`, maxResultChars);
  }

  async function callTool(name: string, args: unknown): Promise<string> {
    try {
      const toolName = typeof name === "string" ? name.trim() : "";
      if (!toolName || !exposed.has(toolName)) {
        return errorText(
          `unknown tool "${toolName || "(none)"}".`,
          maxResultChars,
        );
      }
      if (callCount >= maxToolCalls) {
        return errorText(
          `tool call limit reached (${maxToolCalls}).`,
          maxResultChars,
        );
      }
      callCount += 1;
      return await runTool(toolName, args);
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : "the tool call failed.";
      return errorText(message, maxResultChars);
    }
  }

  return { definitions, callTool, warnings: [] };
}

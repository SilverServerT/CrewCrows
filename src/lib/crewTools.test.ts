import { describe, expect, it, vi } from "vitest";
import {
  buildCrewRepoToolset,
  type CrewRepoToolCallbacks,
} from "./crewTools";

function makeCallbacks(
  overrides: Partial<CrewRepoToolCallbacks> = {},
): CrewRepoToolCallbacks {
  return {
    status: vi.fn(async () => ({
      ok: true as const,
      text: "branch: main\nhead: abc123\ndirty: false",
    })),
    listFiles: vi.fn(async (relPath: string) => ({
      ok: true as const,
      entries:
        relPath === ""
          ? [
              { path: "src", type: "dir" as const },
              { path: "README.md", type: "file" as const },
            ]
          : [{ path: `${relPath}/app.ts`, type: "file" as const }],
    })),
    readFile: vi.fn(async (relPath: string) => ({
      ok: true as const,
      text: `contents of ${relPath}`,
    })),
    writeFile: vi.fn(async (relPath: string) => ({
      ok: true as const,
      path: relPath,
    })),
    runBuild: vi.fn(async () => ({
      ok: true as const,
      passed: true,
      exitCode: 0,
      output: "build ok",
    })),
    ...overrides,
  };
}

describe("buildCrewRepoToolset", () => {
  it("defaults to read-only and exposes only status/list/read even with write callbacks", async () => {
    const callbacks = makeCallbacks();
    const toolset = buildCrewRepoToolset({ callbacks });

    expect(toolset.definitions.map((d) => d.name)).toEqual([
      "repo_status",
      "repo_list",
      "repo_read",
    ]);
    expect(toolset.warnings).toEqual([]);
    for (const def of toolset.definitions) {
      expect(def.name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
      expect(def.server).toBe("crew");
      expect(def.originalName).toBe(def.name);
      expect(def.description.length).toBeGreaterThan(0);
      expect(def.inputSchema).toMatchObject({ type: "object" });
    }

    const writeResult = await toolset.callTool("repo_write", {
      path: "src/a.ts",
      content: "x",
    });
    expect(writeResult).toContain("Error:");
    expect(writeResult).toContain("unknown tool");
    expect(callbacks.writeFile).not.toHaveBeenCalled();

    const buildResult = await toolset.callTool("repo_build", {});
    expect(buildResult).toContain("Error:");
    expect(buildResult).toContain("unknown tool");
    expect(callbacks.runBuild).not.toHaveBeenCalled();
  });

  it("exposes write/build only when allowWrite and matching callbacks are present", () => {
    const readOnlyCallbacks = makeCallbacks({
      writeFile: undefined,
      runBuild: undefined,
    });
    const withoutOptional = buildCrewRepoToolset({
      callbacks: readOnlyCallbacks,
      allowWrite: true,
    });
    expect(withoutOptional.definitions.map((d) => d.name)).toEqual([
      "repo_status",
      "repo_list",
      "repo_read",
    ]);

    const writeOnly = buildCrewRepoToolset({
      callbacks: makeCallbacks({ runBuild: undefined }),
      allowWrite: true,
    });
    expect(writeOnly.definitions.map((d) => d.name)).toEqual([
      "repo_status",
      "repo_list",
      "repo_read",
      "repo_write",
    ]);

    const buildOnly = buildCrewRepoToolset({
      callbacks: makeCallbacks({ writeFile: undefined }),
      allowWrite: true,
    });
    expect(buildOnly.definitions.map((d) => d.name)).toEqual([
      "repo_status",
      "repo_list",
      "repo_read",
      "repo_build",
    ]);

    const full = buildCrewRepoToolset({
      callbacks: makeCallbacks(),
      allowWrite: true,
    });
    expect(full.definitions.map((d) => d.name)).toEqual([
      "repo_status",
      "repo_list",
      "repo_read",
      "repo_write",
      "repo_build",
    ]);
    for (const def of full.definitions) {
      expect(def.name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
      expect(def.server).toBe("crew");
      expect(def.originalName).toBe(def.name);
    }
    expect(full.warnings).toEqual([]);
    expect(
      full.definitions.find((d) => d.name === "repo_write")?.description,
    ).toMatch(/opt-in/i);
    expect(
      full.definitions.find((d) => d.name === "repo_build")?.description,
    ).toMatch(/opt-in/i);
  });

  it("runs each tool successfully and formats results", async () => {
    const callbacks = makeCallbacks();
    const toolset = buildCrewRepoToolset({ callbacks, allowWrite: true });

    expect(await toolset.callTool("repo_status", {})).toBe(
      "branch: main\nhead: abc123\ndirty: false",
    );
    expect(await toolset.callTool("repo_list", {})).toBe(
      "dir: src\nfile: README.md",
    );
    expect(await toolset.callTool("repo_list", { path: "src" })).toBe(
      "file: src/app.ts",
    );
    expect(callbacks.listFiles).toHaveBeenLastCalledWith("src");
    expect(await toolset.callTool("repo_read", { path: "README.md" })).toBe(
      "contents of README.md",
    );
    expect(await toolset.callTool("repo_write", {
      path: "src/new.ts",
      content: "export const x = 1;",
    })).toBe("Wrote src/new.ts (19 chars).");
    expect(callbacks.writeFile).toHaveBeenCalledWith(
      "src/new.ts",
      "export const x = 1;",
    );
    const build = await toolset.callTool("repo_build", {});
    expect(build).toContain("passed");
    expect(build).toContain("0");
    expect(build).toContain("build ok");
  });

  it("notes truncated listings and files", async () => {
    const callbacks = makeCallbacks({
      listFiles: async () => ({
        ok: true,
        entries: [{ path: "a.ts", type: "file" }],
        truncated: true,
      }),
      readFile: async () => ({ ok: true, text: "partial", truncated: true }),
    });
    const toolset = buildCrewRepoToolset({ callbacks });
    expect(await toolset.callTool("repo_list", { path: "" })).toBe(
      "file: a.ts\n(truncated)",
    );
    expect(await toolset.callTool("repo_read", { path: "a.ts" })).toBe(
      "partial\n(truncated)",
    );
  });

  it("validates arguments defensively", async () => {
    const callbacks = makeCallbacks();
    const toolset = buildCrewRepoToolset({
      callbacks,
      allowWrite: true,
      maxToolCalls: 50,
    });

    const nonObject = await toolset.callTool("repo_read", "src/a.ts");
    expect(nonObject).toContain("Error:");
    expect(nonObject).toContain("invalid arguments");

    const arrayArgs = await toolset.callTool("repo_list", []);
    expect(arrayArgs).toContain("Error:");
    expect(arrayArgs).toContain("invalid arguments");

    const missingReadPath = await toolset.callTool("repo_read", {});
    expect(missingReadPath).toContain("Error:");
    expect(missingReadPath).toContain("invalid arguments");

    const emptyReadPath = await toolset.callTool("repo_read", { path: "  " });
    expect(emptyReadPath).toContain("Error:");
    expect(emptyReadPath).toContain("invalid arguments");

    const numericListPath = await toolset.callTool("repo_list", { path: 3 });
    expect(numericListPath).toContain("Error:");
    expect(numericListPath).toContain("invalid arguments");

    const missingWritePath = await toolset.callTool("repo_write", {
      content: "x",
    });
    expect(missingWritePath).toContain("Error:");
    expect(missingWritePath).toContain("invalid arguments");

    const missingWriteContent = await toolset.callTool("repo_write", {
      path: "a.ts",
    });
    expect(missingWriteContent).toContain("Error:");
    expect(missingWriteContent).toContain("invalid arguments");

    const nonStringContent = await toolset.callTool("repo_write", {
      path: "a.ts",
      content: 42,
    });
    expect(nonStringContent).toContain("Error:");
    expect(nonStringContent).toContain("invalid arguments");

    const tooLarge = await toolset.callTool("repo_write", {
      path: "a.ts",
      content: "x".repeat(200_001),
    });
    expect(tooLarge).toContain("Error:");
    expect(tooLarge).toContain("invalid arguments");
    expect(callbacks.writeFile).not.toHaveBeenCalled();

    // Exactly at the cap is accepted.
    const atCap = await toolset.callTool("repo_write", {
      path: "a.ts",
      content: "x".repeat(200_000),
    });
    expect(atCap).not.toContain("Error:");
    expect(callbacks.writeFile).toHaveBeenCalledTimes(1);
  });

  it("enforces the tool call limit across mixed tools", async () => {
    const callbacks = makeCallbacks();
    const toolset = buildCrewRepoToolset({
      callbacks,
      allowWrite: true,
      maxToolCalls: 3,
    });

    expect(await toolset.callTool("repo_status", {})).not.toContain("Error:");
    expect(await toolset.callTool("repo_list", {})).not.toContain("Error:");
    expect(await toolset.callTool("repo_read", { path: "a.ts" })).not.toContain(
      "Error:",
    );

    const limited = await toolset.callTool("repo_status", {});
    expect(limited).toBe("Error: tool call limit reached (3).");
    const limitedWrite = await toolset.callTool("repo_write", {
      path: "a.ts",
      content: "x",
    });
    expect(limitedWrite).toBe("Error: tool call limit reached (3).");
    expect(callbacks.status).toHaveBeenCalledTimes(1);
    expect(callbacks.writeFile).not.toHaveBeenCalled();

    // Unknown tools do not consume a slot or bypass the limit.
    const limitedUnknown = await toolset.callTool("nope", {});
    expect(limitedUnknown).toContain("Error:");
    expect(limitedUnknown).toContain("unknown tool");
  });

  it("truncates long read and build output to maxResultChars", async () => {
    const callbacks = makeCallbacks({
      readFile: async () => ({
        ok: true,
        text: "A".repeat(50) + "MIDDLE" + "Z".repeat(5000),
      }),
      runBuild: async () => ({
        ok: true,
        passed: false,
        exitCode: 2,
        output: "OLD".repeat(500) + "TAIL_MARKER",
      }),
    });
    const toolset = buildCrewRepoToolset({
      callbacks,
      allowWrite: true,
      maxResultChars: 200,
    });

    const read = await toolset.callTool("repo_read", { path: "big.txt" });
    expect(read.length).toBeLessThanOrEqual(200);
    expect(read.endsWith("\n…[truncated]")).toBe(true);
    expect(read.startsWith("A".repeat(50))).toBe(true);

    const build = await toolset.callTool("repo_build", {});
    expect(build.length).toBeLessThanOrEqual(200);
    expect(build).toContain("failed");
    expect(build).toContain("2");
    expect(build).toContain("TAIL_MARKER");
    expect(build.endsWith("\n…[truncated]")).toBe(true);
  });

  it("caps and trims errors from callbacks and catches thrown errors", async () => {
    const callbacks = makeCallbacks({
      status: async () => ({ ok: false, error: "  repo unavailable  " }),
      listFiles: async () => {
        throw new Error("  boom  ");
      },
      readFile: async () => ({ ok: false, error: `bad ${"x".repeat(500)}` }),
      writeFile: async () => ({ ok: false, error: "disk full" }),
      runBuild: async () => ({ ok: false, error: "not allowed" }),
    });
    const toolset = buildCrewRepoToolset({
      callbacks,
      allowWrite: true,
      maxResultChars: 100,
    });

    expect(await toolset.callTool("repo_status", {})).toBe(
      "Error: repo unavailable",
    );
    expect(await toolset.callTool("repo_list", {})).toBe("Error: boom");

    const read = await toolset.callTool("repo_read", { path: "a.ts" });
    expect(read.startsWith("Error: bad ")).toBe(true);
    expect(read.length).toBeLessThanOrEqual(100);
    expect(read).toContain("truncated");

    expect(
      await toolset.callTool("repo_write", { path: "a.ts", content: "x" }),
    ).toBe("Error: disk full");
    expect(await toolset.callTool("repo_build", {})).toBe(
      "Error: not allowed",
    );

    // Non-Error throw and unknown tools still resolve to Error text.
    const throwing = buildCrewRepoToolset({
      callbacks: makeCallbacks({
        status: async () => {
          throw "plain string";
        },
      }),
    });
    const thrownPlain = await throwing.callTool("repo_status", {});
    expect(thrownPlain).toContain("Error:");

    const unknown = await throwing.callTool("does_not_exist", {});
    expect(unknown).toContain("Error:");
    expect(unknown).toContain("unknown tool");
    const nonStringName = await throwing.callTool(
      undefined as unknown as string,
      {},
    );
    expect(nonStringName).toContain("Error:");
    expect(nonStringName).toContain("unknown tool");
  });
});

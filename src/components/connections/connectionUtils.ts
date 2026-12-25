import type { ConnectionProbe, ConnectionKind } from "../../lib/connections";
import type { ConnectionTemplate } from "../../lib/connectionTemplates";
import type { McpTool } from "../../lib/mcp";
import { isStdioUrl } from "../../lib/connections";

export const KIND_LABELS: Record<ConnectionKind, string> = {
  web: "Web",
  api: "API",
  ws: "WebSocket",
  bot: "Bot",
  llm: "LLM",
  agent: "Agent host",
  image: "Image",
  tts: "TTS",
  mcp: "MCP",
};

export type BannerTone = "ok" | "warn" | "error" | "pending";
export type DoneTone = Exclude<BannerTone, "pending">;

export const BANNER_ICONS: Record<BannerTone, string> = {
  ok: "✓",
  warn: "!",
  error: "✗",
  pending: "…",
};

export type FormTestState =
  | { status: "pending" }
  | { status: "done"; tone: DoneTone; title: string; detail?: string }
  | null;

export type RowTestState =
  | { status: "pending" }
  | { status: "done"; tone: DoneTone; text: string; tools?: McpTool[] };

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export function probeTone(probe: ConnectionProbe): DoneTone {
  if (!probe.reachable) return "error";
  if (probe.status === 401 || probe.status === 403) return "error";
  if (probe.status >= 200 && probe.status < 400) return "ok";
  return "warn";
}

export function secretFieldLabel(template: ConnectionTemplate): string {
  if (template.auth.type === "apiKey") return "API key";
  if (template.auth.type === "basic") return "Password";
  if (template.id === "github-mcp" || template.id === "github-models") {
    return "GitHub personal access token";
  }
  return "API key / token";
}

export function resolveFormUrl(template: ConnectionTemplate, url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return "";
  if (template.id === "mcp-stdio" && !isStdioUrl(trimmed)) {
    return `stdio://${trimmed}`;
  }
  return trimmed;
}

/**
 * Whether two connection addresses lead to the same server: same scheme, host
 * and port, or the same command for a program on this device. A saved key is
 * only used for the server it was saved for.
 */
export function isSameServer(a: string, b: string): boolean {
  if (isStdioUrl(a) || isStdioUrl(b)) return a === b;
  try {
    const first = new URL(a);
    const second = new URL(b);
    return (
      first.protocol === second.protocol &&
      first.host !== "" &&
      first.host === second.host
    );
  } catch {
    return false;
  }
}

/** Keep trailing spaces while typing a stdio command; only strip the prefix. */
export function stdioInputValue(url: string): string {
  if (!isStdioUrl(url)) return url;
  return url.trimStart().slice("stdio://".length);
}

export function mcpFailureTitle(result: {
  error: string;
  kind?: string;
  status?: number;
}): string {
  if (result.kind === "auth") {
    return `Auth rejected${result.status ? ` (HTTP ${result.status})` : ""}`;
  }
  if (result.kind === "timeout") return "Timed out";
  if (result.kind === "network") return "Couldn't reach the server";
  if (result.kind === "handshake") return "MCP handshake failed";
  if (result.kind === "stdio") return "Local MCP server failed";
  if (result.kind === "http") {
    return `Server answered HTTP ${result.status ?? ""}`.trim();
  }
  if (result.kind === "bad-response") return "Unexpected MCP response";
  return "MCP connection failed";
}

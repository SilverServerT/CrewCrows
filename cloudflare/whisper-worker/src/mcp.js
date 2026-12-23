// Minimal, stateless MCP (Streamable HTTP) protocol helpers for crew-whisper.
// Only the subset needed for a remote MCP server with one tool is implemented.

export const MCP_SERVER_NAME = "crew-whisper";
export const MCP_SERVER_VERSION = "1.0.0";
export const MCP_TOOL_NAME = "whisper";
export const MCP_PROTOCOL_FALLBACK = "2025-06-18";

const SUPPORTED_PROTOCOLS = new Set([
  "2024-11-05",
  "2025-03-26",
  "2025-06-18",
  "2025-11-25",
]);

export function negotiateProtocolVersion(requested) {
  if (typeof requested === "string" && SUPPORTED_PROTOCOLS.has(requested)) {
    return requested;
  }
  if (typeof requested === "string" && /^\d{4}-\d{2}-\d{2}$/.test(requested)) {
    return requested;
  }
  return MCP_PROTOCOL_FALLBACK;
}

export function buildInitializeResult(params) {
  const requested =
    params && typeof params === "object" ? params.protocolVersion : undefined;
  return {
    protocolVersion: negotiateProtocolVersion(requested),
    capabilities: {
      tools: { listChanged: false },
    },
    serverInfo: {
      name: MCP_SERVER_NAME,
      version: MCP_SERVER_VERSION,
    },
    instructions:
      "Send short spoken whispers to the Crew owner's device with the whisper tool. Use public:true only when the user asks for a public/room whisper.",
  };
}

export function buildWhisperTool() {
  return {
    name: MCP_TOOL_NAME,
    title: "Crew Whisper",
    description:
      "Speak a short message aloud to the Crew owner's device using ElevenLabs. Use public:true only when the user asks for a public/room whisper.",
    inputSchema: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: "Message to speak (1-2500 characters).",
          minLength: 1,
          maxLength: 2500,
        },
        public: {
          type: "boolean",
          description:
            "Speak into the shared VDO room instead of only the owner's device.",
        },
        channelId: {
          type: "string",
          description: "Optional VDO room/channel id for public speech.",
        },
        sender: {
          type: "string",
          description: "Optional sender label shown with the whisper.",
        },
      },
      required: ["text"],
      additionalProperties: false,
    },
  };
}

export function buildToolListResult() {
  return { tools: [buildWhisperTool()] };
}

export function mcpResult(id, result) {
  return { jsonrpc: "2.0", id: id ?? null, result };
}

export function mcpError(id, code, message) {
  return {
    jsonrpc: "2.0",
    id: id ?? null,
    error: { code, message },
  };
}

export function buildToolCallResult(whisperResult) {
  if (!whisperResult.ok) {
    return {
      content: [
        {
          type: "text",
          text: `Whisper failed: ${whisperResult.error}`,
        },
      ],
      isError: true,
    };
  }
  const owner = whisperResult.ownerName || "the Crew owner";
  const text = whisperResult.queued
    ? `Whisper queued for ${owner} (Crew is offline; it will play when Crew reconnects).`
    : `Whisper sent to ${owner}.`;
  return {
    content: [{ type: "text", text }],
    isError: false,
  };
}

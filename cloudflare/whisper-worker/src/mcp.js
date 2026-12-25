// Minimal, stateless MCP (Streamable HTTP) protocol helpers for crew-whisper.
// Only the subset needed for a remote MCP server with one tool is implemented.

export const MCP_SERVER_NAME = "crew-whisper";
export const MCP_SERVER_VERSION = "1.0.0";
export const MCP_TOOL_NAME = "whisper";
export const MCP_IMAGE_TOOL_NAME = "send_image";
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
      "Send short spoken whispers with the whisper tool, or send an image into the Crew chat with the send_image tool (image must be a data:image/(jpeg|png|webp);base64,... URL up to 400000 chars). Use public:true only when the user asks for a public/room whisper.",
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

export function buildSendImageTool() {
  return {
    name: MCP_IMAGE_TOOL_NAME,
    title: "Send Image to Crew",
    description:
      "Send an image into the Crew chat channel (visible to the crew). Use after finishing an image generation, with the prompt and model it was made with. image must be a data:image/(jpeg|png|webp);base64,... URL.",
    inputSchema: {
      type: "object",
      properties: {
        image: {
          type: "string",
          description:
            "Image data URL: data:image/(jpeg|jpg|png|webp);base64,... (max 400000 chars).",
        },
        caption: {
          type: "string",
          description: "Optional caption shown with the image (max 2500 chars).",
          maxLength: 2500,
        },
        name: {
          type: "string",
          description: "Optional filename shown with the image (max 200 chars).",
          maxLength: 200,
        },
        prompt: {
          type: "string",
          description:
            "The prompt the image was made with, shown under it to the whole crew (max 600 chars).",
          maxLength: 600,
        },
        model: {
          type: "string",
          description: "The model that made the image, shown under it.",
          maxLength: 120,
        },
        channelId: {
          type: "string",
          description:
            "Optional target channel id; defaults to the Crew app's active channel.",
        },
        sender: {
          type: "string",
          description: "Optional sender label shown for the image.",
        },
      },
      required: ["image"],
      additionalProperties: false,
    },
  };
}

export function buildToolListResult() {
  return { tools: [buildWhisperTool(), buildSendImageTool()] };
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
  const isImage = whisperResult.image === true;
  const text = isImage
    ? whisperResult.queued
      ? `Image queued for ${owner} (Crew is offline; it will post when Crew reconnects).`
      : `Image sent to ${owner}.`
    : whisperResult.queued
      ? `Whisper queued for ${owner} (Crew is offline; it will play when Crew reconnects).`
      : `Whisper sent to ${owner}.`;
  return {
    content: [{ type: "text", text }],
    isError: false,
  };
}

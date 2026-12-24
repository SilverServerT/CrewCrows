import type { WhisperIntakeJob } from "./desktop";

export type CloudWhisperConfig = {
  enabled: boolean;
  url: string;
  token: string;
};

export type CloudWhisperStatus =
  | ({ ok: true; room: string } & CloudWhisperConfig)
  | { ok: false; error: string };

export type CloudWhisperMessage =
  | { type: "whisper"; job: WhisperIntakeJob }
  | { type: "ready"; ownerName?: string; crewId?: string }
  | { type: "ack"; id: string }
  | { type: "pong" }
  | { type: "error"; error?: string };

export type CloudWhisperDraftResult =
  | { ok: true; url: string; token: string }
  | { ok: false; error: string };

export const MAX_CLOUD_WHISPER_URL_LENGTH = 512;
export const MAX_CLOUD_WHISPER_TOKEN_LENGTH = 512;
export const MAX_CLOUD_WHISPER_TEXT_LENGTH = 2500;
export const MAX_CLOUD_WHISPER_ID_LENGTH = 128;
export const MAX_CLOUD_WHISPER_SENDER_LENGTH = 80;
export const MAX_CLOUD_WHISPER_CHANNEL_ID_LENGTH = 64;
export const MAX_CLOUD_WHISPER_IMAGE_LENGTH = 400_000;
export const MAX_CLOUD_WHISPER_IMAGE_NAME_LENGTH = 200;
const IMAGE_DATA_URL_RE =
  /^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/;

const CHANNEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

export function normalizeCloudWhisperUrl(input: unknown): string {
  if (typeof input !== "string") return "";
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > MAX_CLOUD_WHISPER_URL_LENGTH) return "";
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return "";
  }
  let protocol: string;
  if (parsed.protocol === "http:" || parsed.protocol === "ws:") {
    protocol = "ws:";
  } else if (parsed.protocol === "https:" || parsed.protocol === "wss:") {
    protocol = "wss:";
  } else {
    return "";
  }
  if (!parsed.hostname) return "";
  if (parsed.username || parsed.password) return "";
  let pathname = parsed.pathname || "";
  pathname = pathname.replace(/\/+$/, "");
  if (pathname.endsWith("/crew")) {
    pathname = pathname.slice(0, -5).replace(/\/+$/, "");
  }
  return `${protocol}//${parsed.host}${pathname}`;
}

/** HTTP(S) base for agent REST/MCP endpoints derived from the same config URL. */
export function buildCloudWhisperHttpBase(base: unknown): string {
  const normalized = normalizeCloudWhisperUrl(base);
  if (!normalized) return "";
  if (normalized.startsWith("wss://")) {
    return `https://${normalized.slice("wss://".length)}`;
  }
  if (normalized.startsWith("ws://")) {
    return `http://${normalized.slice("ws://".length)}`;
  }
  return "";
}

export function buildCloudWhisperSocketUrl(base: unknown): string {
  const normalized = normalizeCloudWhisperUrl(base);
  if (!normalized) return "";
  return `${normalized}/crew`;
}

/**
 * Acknowledgement of one delivered whisper. The worker keeps the whisper and
 * sends it again on the next connection until this went out.
 */
export function createCloudWhisperAck(
  socket: Pick<WebSocket, "readyState" | "send">,
  id: string,
): () => void {
  return () => {
    // 1 = WebSocket.OPEN
    if (socket.readyState !== 1) return;
    socket.send(JSON.stringify({ type: "ack", id }));
  };
}

export function validateCloudWhisperDraft(
  draft: CloudWhisperConfig,
): CloudWhisperDraftResult {
  if (!draft || typeof draft !== "object") {
    return { ok: false, error: "Invalid config." };
  }
  if (typeof draft.enabled !== "boolean") {
    return { ok: false, error: "Enabled must be boolean." };
  }
  if (typeof draft.url !== "string") {
    return { ok: false, error: "URL must be a string." };
  }
  const rawUrl = draft.url.trim();
  let url = "";
  if (rawUrl) {
    if (rawUrl.length > MAX_CLOUD_WHISPER_URL_LENGTH) {
      return { ok: false, error: "URL is too long." };
    }
    url = normalizeCloudWhisperUrl(rawUrl);
    if (!url) {
      return { ok: false, error: "Enter a valid WebSocket or HTTP(S) URL." };
    }
  } else if (draft.enabled) {
    return { ok: false, error: "URL is required when enabled." };
  }

  if (typeof draft.token !== "string") {
    return { ok: false, error: "Token must be a string." };
  }
  const token = draft.token.trim();
  if (token.length > MAX_CLOUD_WHISPER_TOKEN_LENGTH) {
    return { ok: false, error: "Token is too long." };
  }
  if (draft.enabled && !token) {
    return { ok: false, error: "Token is required when enabled." };
  }
  return { ok: true, url, token };
}

function trimmedString(
  value: unknown,
  maxLength: number,
): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLength);
}

function parseWhisperJob(value: unknown): WhisperIntakeJob | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "string") return null;
  const id = raw.id.trim();
  if (!id || id.length > MAX_CLOUD_WHISPER_ID_LENGTH) return null;
  if (raw.text !== undefined && typeof raw.text !== "string") return null;
  const text = typeof raw.text === "string" ? raw.text.trim() : "";
  if (text.length > MAX_CLOUD_WHISPER_TEXT_LENGTH) return null;
  let image: string | undefined;
  if (raw.image !== undefined) {
    if (typeof raw.image !== "string") return null;
    const cleaned = raw.image.trim();
    if (
      cleaned.length < 16 ||
      cleaned.length > MAX_CLOUD_WHISPER_IMAGE_LENGTH ||
      !IMAGE_DATA_URL_RE.test(cleaned)
    ) {
      return null;
    }
    image = cleaned;
  }
  let imageName: string | undefined;
  if (raw.imageName !== undefined && raw.imageName !== null) {
    if (typeof raw.imageName !== "string") return null;
    const cleanedName = raw.imageName.trim();
    if (cleanedName.length > MAX_CLOUD_WHISPER_IMAGE_NAME_LENGTH) return null;
    if (cleanedName && image) imageName = cleanedName;
  }
  if (!text && !image) return null;
  if (raw.public !== undefined && typeof raw.public !== "boolean") return null;
  if (raw.sender !== undefined && typeof raw.sender !== "string") return null;
  const sender =
    typeof raw.sender === "string"
      ? raw.sender.trim().slice(0, MAX_CLOUD_WHISPER_SENDER_LENGTH)
      : "";
  let channelId: string | undefined;
  if (raw.channelId !== undefined) {
    if (typeof raw.channelId !== "string") return null;
    const candidate = raw.channelId.trim();
    if (
      !candidate ||
      candidate.length > MAX_CLOUD_WHISPER_CHANNEL_ID_LENGTH ||
      !CHANNEL_ID_RE.test(candidate)
    ) {
      return null;
    }
    channelId = candidate;
  }
  const ts = raw.ts;
  if (typeof ts !== "number" || !Number.isFinite(ts) || ts <= 0) return null;
  return {
    id,
    text,
    public: raw.public === true,
    ...(image ? { image } : {}),
    ...(imageName ? { imageName } : {}),
    ...(sender ? { sender } : {}),
    ...(channelId ? { channelId } : {}),
    ts,
  };
}

export function parseCloudWhisperMessage(
  raw: unknown,
): CloudWhisperMessage | null {
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const msg = value as Record<string, unknown>;
  if (typeof msg.type !== "string") return null;

  switch (msg.type) {
    case "whisper": {
      const job = parseWhisperJob(msg.job);
      return job ? { type: "whisper", job } : null;
    }
    case "ready": {
      const ownerName = trimmedString(msg.ownerName, 80);
      const crewId = trimmedString(msg.crewId, 128);
      return {
        type: "ready",
        ...(ownerName ? { ownerName } : {}),
        ...(crewId ? { crewId } : {}),
      };
    }
    case "ack": {
      if (typeof msg.id !== "string") return null;
      const id = msg.id.trim();
      if (!id || id.length > MAX_CLOUD_WHISPER_ID_LENGTH) return null;
      return { type: "ack", id };
    }
    case "pong":
      return { type: "pong" };
    case "error": {
      const error = trimmedString(msg.error, 500);
      return error ? { type: "error", error } : { type: "error" };
    }
    default:
      return null;
  }
}

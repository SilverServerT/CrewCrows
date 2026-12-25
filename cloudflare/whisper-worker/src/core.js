// Pure, Workers-compatible helpers for crew-whisper.
// No node: builtins; only Web-standard globals (crypto.subtle, TextEncoder, URL).

export const ALLOWED_PERMISSIONS = ["send", "receive", "public"];
export const DEFAULT_PERMISSIONS = ["receive"];
export const MAX_BODY_BYTES = 16 * 1024;
export const MAX_WHISPER_BODY_BYTES = 512 * 1024;
export const MAX_IMAGE_DATAURL_LENGTH = 400_000;
export const MAX_IMAGE_NAME_LENGTH = 200;
export const MAX_IMAGE_PROMPT_LENGTH = 600;
export const MAX_IMAGE_MODEL_LENGTH = 120;
const IMAGE_DATA_URL_RE =
  /^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/;
export const PENDING_LIMIT = 20;
export const PENDING_TTL_MS = 10 * 60 * 1000;
export const CHANNEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** Return {ok:false,status,error} for a validation/auth failure. */
export function fail(status, error) {
  return { ok: false, status, error };
}

/** Return {ok:true, ...} for a validated value. */
export function pass(value) {
  return { ok: true, value };
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Lowercase SHA-256 hex digest of a UTF-8 string. */
export async function sha256Hex(value) {
  if (typeof value !== "string") {
    throw new TypeError("sha256Hex expects a string");
  }
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time-ish string comparison for secrets (no early exit). */
export function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  let diff = ab.length ^ bb.length;
  const len = Math.max(ab.length, bb.length);
  for (let i = 0; i < len; i += 1) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

export function hasPermission(record, permission) {
  return Boolean(
    record &&
      Array.isArray(record.permissions) &&
      record.permissions.includes(permission),
  );
}

function readHeader(headers, name) {
  if (!headers || typeof headers.get !== "function") return null;
  const value = headers.get(name);
  return typeof value === "string" ? value : null;
}

export function extractBearer(headers) {
  const auth = readHeader(headers, "Authorization");
  if (auth) {
    const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (match) return match[1].trim();
  }
  return null;
}

export function extractWhisperToken(headers) {
  const custom = readHeader(headers, "X-Whisper-Token");
  if (custom && custom.trim()) return custom.trim();
  return extractBearer(headers);
}

export function extractAdminToken(headers) {
  const custom = readHeader(headers, "X-Admin-Token");
  if (custom && custom.trim()) return custom.trim();
  return extractBearer(headers);
}

/**
 * Admin auth check.
 * Returns {ok:true} | {ok:false,status:503,error:"admin_not_configured"} |
 * {ok:false,status:401,error:"unauthorized"}.
 */
export function checkAdminAuth(headers, adminToken) {
  if (typeof adminToken !== "string" || adminToken.length === 0) {
    return fail(503, "admin_not_configured");
  }
  const supplied = extractAdminToken(headers);
  if (!supplied || !timingSafeEqual(supplied, adminToken)) {
    return fail(401, "unauthorized");
  }
  return { ok: true };
}

/** Validate POST /admin/users payload. Never returns a token hash. */
export function validateAdminUserPayload(input) {
  if (!isPlainObject(input)) return fail(400, "invalid_body");

  if (typeof input.crewId !== "string") return fail(400, "invalid_crew_id");
  const crewId = input.crewId.trim();
  if (crewId.length < 1 || crewId.length > 64) return fail(400, "invalid_crew_id");

  if (typeof input.ownerName !== "string") return fail(400, "invalid_owner_name");
  const ownerName = input.ownerName.trim();
  if (ownerName.length < 1 || ownerName.length > 64) return fail(400, "invalid_owner_name");

  if (typeof input.token !== "string") return fail(400, "invalid_token");
  if (input.token.length < 16 || input.token.length > 256) {
    return fail(400, "invalid_token");
  }

  let permissions;
  if (input.permissions === undefined) {
    permissions = [...DEFAULT_PERMISSIONS];
  } else {
    if (!Array.isArray(input.permissions)) return fail(400, "invalid_permissions");
    const seen = new Set();
    for (const permission of input.permissions) {
      if (typeof permission !== "string" || !ALLOWED_PERMISSIONS.includes(permission)) {
        return fail(400, "invalid_permissions");
      }
      seen.add(permission);
    }
    permissions = [...seen];
  }

  let targetOwner;
  if (input.targetOwner !== undefined && input.targetOwner !== null) {
    if (typeof input.targetOwner !== "string") return fail(400, "invalid_target_owner");
    const trimmedTarget = input.targetOwner.trim();
    if (trimmedTarget.length < 1 || trimmedTarget.length > 64) {
      return fail(400, "invalid_target_owner");
    }
    targetOwner = trimmedTarget;
  }

  return pass({
    crewId,
    ownerName,
    ...(targetOwner ? { targetOwner } : {}),
    token: input.token,
    permissions,
  });
}

/** A label next to a picture: too long is cut, anything else is left out. */
function pictureLabel(value, max) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** Validate + authorize a POST /whisper JSON body against the token record. */
export function validateWhisperPayload(input, record) {
  if (!isPlainObject(input)) return fail(400, "invalid_body");

  let text = "";
  if (input.text !== undefined) {
    if (typeof input.text !== "string") return fail(400, "invalid_text");
    text = input.text.trim();
    if (text.length > 2500) return fail(400, "invalid_text");
  }

  let image;
  let imageName;
  if (input.image !== undefined) {
    if (typeof input.image !== "string") return fail(400, "invalid_image");
    const cleaned = input.image.trim();
    if (
      cleaned.length < 16 ||
      cleaned.length > MAX_IMAGE_DATAURL_LENGTH ||
      !IMAGE_DATA_URL_RE.test(cleaned)
    ) {
      return fail(400, "invalid_image");
    }
    image = cleaned;
  }
  if (input.imageName !== undefined && input.imageName !== null) {
    if (typeof input.imageName !== "string") return fail(400, "invalid_image_name");
    const trimmedName = input.imageName.trim();
    if (trimmedName.length > MAX_IMAGE_NAME_LENGTH) {
      return fail(400, "invalid_image_name");
    }
    if (trimmedName && image) imageName = trimmedName;
  }
  if (!image && (text.length < 1 || text.length > 2500)) {
    return fail(400, "invalid_text");
  }

  let isPublic = false;
  if (input.public !== undefined) {
    if (typeof input.public !== "boolean") return fail(400, "invalid_public");
    isPublic = input.public;
  }
  // A picture goes to the crew's chat, so everyone sees it.
  if ((isPublic || image) && !hasPermission(record, "public")) {
    return fail(403, "public_not_allowed");
  }

  let sender;
  if (input.sender !== undefined && input.sender !== null) {
    if (typeof input.sender !== "string") return fail(400, "invalid_sender");
    const trimmed = input.sender.trim();
    if (trimmed.length > 80) return fail(400, "invalid_sender");
    if (trimmed.length > 0) sender = trimmed;
  }

  let channelId;
  if (input.channelId !== undefined && input.channelId !== null) {
    if (typeof input.channelId !== "string") return fail(400, "invalid_channel_id");
    const trimmed = input.channelId.trim();
    if (trimmed.length > 64 || !CHANNEL_ID_RE.test(trimmed)) {
      return fail(400, "invalid_channel_id");
    }
    channelId = trimmed;
  }

  const effectiveOwner =
    record && typeof record.targetOwner === "string" && record.targetOwner.trim()
      ? record.targetOwner.trim()
      : record?.ownerName;
  if (input.to !== undefined && input.to !== null) {
    if (typeof input.to !== "string") return fail(400, "invalid_to");
    const target = input.to.trim();
    if (target.length > 64) return fail(400, "invalid_to");
    if (!record || target !== effectiveOwner) {
      return fail(403, "forbidden_target");
    }
  }

  const value = {
    text,
    public: isPublic,
  };
  if (image !== undefined) value.image = image;
  if (imageName !== undefined) value.imageName = imageName;
  const prompt = image ? pictureLabel(input.prompt, MAX_IMAGE_PROMPT_LENGTH) : "";
  const model = image ? pictureLabel(input.model, MAX_IMAGE_MODEL_LENGTH) : "";
  if (prompt) value.prompt = prompt;
  if (model) value.model = model;
  if (sender !== undefined) value.sender = sender;
  if (channelId !== undefined) value.channelId = channelId;
  return pass(value);
}

/** Build a whisper job with a fresh id and timestamp. */
export function buildJob(fields, options = {}) {
  const job = {
    id: options.id ?? "w-" + crypto.randomUUID(),
    text: typeof fields.text === "string" ? fields.text : "",
    public: Boolean(fields.public),
  };
  if (typeof fields.image === "string" && fields.image.length > 0) {
    job.image = fields.image;
  }
  if (typeof fields.imageName === "string" && fields.imageName.length > 0) {
    job.imageName = fields.imageName;
  }
  if (typeof fields.prompt === "string" && fields.prompt.length > 0) {
    job.prompt = fields.prompt;
  }
  if (typeof fields.model === "string" && fields.model.length > 0) {
    job.model = fields.model;
  }
  if (typeof fields.sender === "string" && fields.sender.length > 0) {
    job.sender = fields.sender;
  }
  if (typeof fields.channelId === "string" && fields.channelId.length > 0) {
    job.channelId = fields.channelId;
  }
  job.ts = options.now ?? Date.now();
  return job;
}

/** Validate a first /crew message: {type:"hello", token, crewId}. */
export function validateHelloMessage(input) {
  if (!isPlainObject(input)) return null;
  if (input.type !== "hello") return null;
  if (typeof input.token !== "string" || input.token.length === 0) return null;
  if (typeof input.crewId !== "string" || input.crewId.length === 0) return null;
  return { token: input.token, crewId: input.crewId };
}

export function ownerKeyFor(crewId, ownerName) {
  return `${crewId}\0${ownerName}`;
}

/** Parse JSON body text with byte cap. Returns 413 if too large, 400 if invalid. */
export function parseJsonBody(text, maxBytes = MAX_BODY_BYTES) {
  if (typeof text !== "string") return fail(400, "invalid_body");
  const byteLength = new TextEncoder().encode(text).byteLength;
  if (byteLength > maxBytes) return fail(413, "payload_too_large");
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return fail(400, "invalid_json");
  }
  if (!isPlainObject(parsed)) return fail(400, "invalid_body");
  return pass(parsed);
}

/** Read + parse a JSON request body with byte cap. */
export async function readRequestJson(request, maxBytes = MAX_BODY_BYTES) {
  const headers = request?.headers;
  const contentLength = readHeader(headers, "content-length");
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return fail(413, "payload_too_large");
    }
  }
  let text;
  try {
    text = await request.text();
  } catch {
    return fail(400, "invalid_body");
  }
  return parseJsonBody(text, maxBytes);
}

/**
 * Read a /whisper or /mcp body: non-image payloads keep the 16 KB cap;
 * image payloads may use up to MAX_WHISPER_BODY_BYTES (512 KB).
 */
export async function readWhisperJson(request) {
  const headers = request?.headers;
  const contentLength = readHeader(headers, "content-length");
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > MAX_WHISPER_BODY_BYTES) {
      return fail(413, "payload_too_large");
    }
  }
  let text;
  try {
    text = await request.text();
  } catch {
    return fail(400, "invalid_body");
  }
  if (typeof text !== "string") return fail(400, "invalid_body");
  const byteLength = new TextEncoder().encode(text).byteLength;
  if (byteLength > MAX_WHISPER_BODY_BYTES) return fail(413, "payload_too_large");
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return fail(400, "invalid_json");
  }
  if (!isPlainObject(parsed)) return fail(400, "invalid_body");
  // Keep the legacy 16 KB cap unless this is an image-carrying payload
  // (MCP wraps the image in params.arguments).
  const args =
    isPlainObject(parsed.params) && isPlainObject(parsed.params.arguments)
      ? parsed.params.arguments
      : parsed;
  const hasImage = typeof args.image === "string";
  if (!hasImage && byteLength > MAX_BODY_BYTES) {
    return fail(413, "payload_too_large");
  }
  return pass(parsed);
}

/** Remove pending entries whose job is missing or older than ttl. */
export function prunePending(pending, now = Date.now(), ttlMs = PENDING_TTL_MS) {
  const source = isPlainObject(pending) ? pending : {};
  const kept = {};
  for (const [id, entry] of Object.entries(source)) {
    if (!isPlainObject(entry) || !isPlainObject(entry.job)) continue;
    const ts = entry.job.ts;
    if (typeof ts !== "number" || !Number.isFinite(ts)) continue;
    if (now - ts > ttlMs) continue;
    kept[id] = entry;
  }
  return kept;
}

export function ownerPendingEntries(pending, ownerKey) {
  if (!isPlainObject(pending)) return [];
  return Object.entries(pending).filter(
    ([, entry]) => isPlainObject(entry) && entry.ownerKey === ownerKey,
  );
}

export function ownerPendingCount(pending, ownerKey) {
  return ownerPendingEntries(pending, ownerKey).length;
}

/** Pending jobs for an owner in ascending ts order (stable by id). */
export function pendingJobsForOwner(pending, ownerKey) {
  return ownerPendingEntries(pending, ownerKey)
    .map(([, entry]) => entry.job)
    .sort((a, b) => {
      const delta = (a.ts ?? 0) - (b.ts ?? 0);
      if (delta !== 0) return delta;
      return String(a.id).localeCompare(String(b.id));
    });
}

/**
 * Route method + pathname to a handler kind.
 * OPTIONS is always 405; unknown paths are 404.
 */
export function routeRequest(method, pathname) {
  const verb = typeof method === "string" ? method.toUpperCase() : "";
  if (verb === "OPTIONS") return { kind: "error", status: 405, error: "method_not_allowed" };

  if (pathname === "/health") {
    return verb === "GET"
      ? { kind: "health" }
      : { kind: "error", status: 405, error: "method_not_allowed" };
  }
  if (pathname === "/whisper") {
    return verb === "POST"
      ? { kind: "whisper" }
      : { kind: "error", status: 405, error: "method_not_allowed" };
  }
  if (pathname === "/mcp") {
    return verb === "POST"
      ? { kind: "mcp" }
      : { kind: "error", status: 405, error: "method_not_allowed" };
  }
  if (pathname === "/crew") {
    return verb === "GET"
      ? { kind: "crew" }
      : { kind: "error", status: 405, error: "method_not_allowed" };
  }
  if (pathname === "/admin/users") {
    if (verb === "GET" || verb === "POST" || verb === "DELETE") {
      return { kind: "admin_users", method: verb };
    }
    return { kind: "error", status: 405, error: "method_not_allowed" };
  }
  return { kind: "error", status: 404, error: "not_found" };
}

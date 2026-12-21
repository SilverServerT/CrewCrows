import { config } from "../config";

const SESSION_KEY = "crew.session.v1";

export type Session = {
  inviteToken: string;
  displayName: string;
  expiresAt: number;
};

export async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function isValidInviteToken(token: string): Promise<boolean> {
  const cleaned = token.trim();
  if (cleaned.length < 24) return false;
  const hash = await sha256Hex(cleaned);
  return config.inviteHashes.includes(hash);
}

export function readSession(): Session | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Session;
    if (
      typeof parsed.inviteToken !== "string" ||
      typeof parsed.displayName !== "string" ||
      typeof parsed.expiresAt !== "number"
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearSession(): void {
  localStorage.removeItem(SESSION_KEY);
}

export async function validateSession(
  session: Session | null,
): Promise<Session | null> {
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    clearSession();
    return null;
  }
  if (!(await isValidInviteToken(session.inviteToken))) {
    clearSession();
    return null;
  }
  return session;
}

/**
 * Accept a bare token or a full invite link pasted into the token field:
 * `https://app/#/i/<token>`, `https://app/?i=<token>`, or the raw token.
 */
export function extractInviteToken(input: string): string {
  const trimmed = input.trim().replace(/^["']+|["']+$/g, "");
  if (!trimmed) return "";

  const fromHashRoute = trimmed.match(/#\/?i\/([^/?#\s]+)/i)?.[1];
  if (fromHashRoute) return safeDecode(fromHashRoute);

  const fromQuery = trimmed.match(/[?&]i=([^&#\s]+)/)?.[1];
  if (fromQuery) return safeDecode(fromQuery);

  if (!/\s/.test(trimmed)) {
    const fromPath = trimmed.match(/\/i\/([^/?#]+)/i)?.[1];
    return fromPath ? safeDecode(fromPath) : trimmed;
  }

  // Pasted prose around a link: retry on the last whitespace-delimited chunk.
  const lastChunk = trimmed.split(/\s+/).pop() ?? trimmed;
  return extractInviteToken(lastChunk);
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Update the stored session's display name. Returns the new session, or null. */
export function updateDisplayName(displayName: string): Session | null {
  const session = readSession();
  if (!session) return null;
  const name = displayName.trim().slice(0, 32);
  if (!name) return null;
  const next: Session = { ...session, displayName: name };
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(next));
  } catch {
    return null;
  }
  return next;
}

/** Full shareable invite URL for a token, using the configured public origin when set. */
export function inviteLinkForToken(token: string): string {
  const fromConfig = config.appOrigin.replace(/\/$/, "");
  const fromLocation =
    typeof window !== "undefined" && window.location.origin.startsWith("http")
      ? window.location.origin
      : "";
  const base = fromConfig || fromLocation;
  return `${base}/#/i/${token}`;
}

export async function createSession(
  inviteToken: string,
  displayName: string,
): Promise<{ ok: true; session: Session } | { ok: false; error: string }> {
  const token = extractInviteToken(inviteToken);
  const name = displayName.trim().slice(0, 32);

  if (!name) {
    return { ok: false, error: "Pick a display name." };
  }
  if (!(await isValidInviteToken(token))) {
    return { ok: false, error: "That invite is invalid or has been revoked." };
  }

  const session: Session = {
    inviteToken: token,
    displayName: name,
    expiresAt: Date.now() + config.sessionDays * 24 * 60 * 60 * 1000,
  };
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  return { ok: true, session };
}

/** Extract invite token from hash route `#/i/<token>` or query `?i=` */
export function tokenFromLocation(
  location: Location = window.location,
): string | null {
  const hash = location.hash.replace(/^#/, "");
  const hashMatch = hash.match(/^\/?i\/([^/?#]+)/i);
  if (hashMatch?.[1]) {
    try {
      return decodeURIComponent(hashMatch[1]);
    } catch {
      return hashMatch[1];
    }
  }

  const params = new URLSearchParams(location.search);
  const fromQuery = params.get("i");
  return fromQuery?.trim() || null;
}

export function stripInviteFromUrl(): void {
  const url = new URL(window.location.href);
  url.searchParams.delete("i");
  if (
    /^#?\/?i\//i.test(url.hash.replace(/^#/, "")) ||
    url.hash.startsWith("#/i/")
  ) {
    url.hash = "";
  }
  window.history.replaceState({}, "", url.pathname + url.search + url.hash);
}

import type { CrewStorage } from "./crews";

/**
 * Opt-in whisper playback (device-global, default OFF): long-poll a
 * user-entered endpoint for addressed audio whispers, play each WAV
 * on this device, ack after playback starts. Crew never contacts the
 * endpoint unless the user enables it here and supplies a token.
 * The token lives in its own storage key — never in Connections
 * entries, exports, invites, or VDO URLs.
 */

export type WhisperSettings = {
  enabled: boolean;
  endpoint: string;
};

export const WHISPER_SETTINGS_KEY = "crew.whisper.settings.v1";
export const WHISPER_TOKEN_KEY = "crew.whisper.token.v1";
export const DEFAULT_WHISPER_ENDPOINT = "http://127.0.0.1:8897";

const ENDPOINT_MAX_LENGTH = 256;
const TOKEN_MAX_LENGTH = 512;
const ALLOWED_PROTOCOLS = new Set(["http:", "https:"]);

function defaultStorage(): CrewStorage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export type WhisperSettingsValidation =
  | { ok: true; value: WhisperSettings }
  | { ok: false; error: string };

export function validateWhisperSettings(input: {
  enabled: boolean;
  endpoint: string;
}): WhisperSettingsValidation {
  const raw = typeof input.endpoint === "string" ? input.endpoint.trim() : "";
  if (!raw) return { ok: false, error: "Whisper endpoint is required." };
  if (raw.length > ENDPOINT_MAX_LENGTH) {
    return { ok: false, error: `Endpoint is too long (max ${ENDPOINT_MAX_LENGTH}).` };
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, error: "That doesn't look like a valid URL." };
  }
  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return { ok: false, error: "Whisper endpoint must be http:// or https://." };
  }
  if (!parsed.hostname) {
    return { ok: false, error: "Whisper endpoint needs a host." };
  }
  if (parsed.username || parsed.password) {
    return {
      ok: false,
      error: "Endpoint URLs with embedded credentials aren't allowed — use the token field instead.",
    };
  }
  return {
    ok: true,
    value: { enabled: input.enabled === true, endpoint: parsed.href.replace(/\/+$/, "") },
  };
}

export function validateWhisperToken(
  token: string,
): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = typeof token === "string" ? token.trim() : "";
  if (!trimmed) return { ok: false, error: "Device token is required when whispers are on." };
  if (trimmed.length > TOKEN_MAX_LENGTH) {
    return { ok: false, error: `Token is too long (max ${TOKEN_MAX_LENGTH}).` };
  }
  return { ok: true, value: trimmed };
}

export function loadWhisperSettings(
  storage: CrewStorage | null = defaultStorage(),
): WhisperSettings {
  try {
    const raw = storage?.getItem(WHISPER_SETTINGS_KEY);
    if (!raw) return { enabled: false, endpoint: DEFAULT_WHISPER_ENDPOINT };
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const checked = validateWhisperSettings({
      enabled: parsed.enabled === true,
      endpoint: typeof parsed.endpoint === "string" ? parsed.endpoint : "",
    });
    return checked.ok
      ? checked.value
      : { enabled: false, endpoint: DEFAULT_WHISPER_ENDPOINT };
  } catch {
    return { enabled: false, endpoint: DEFAULT_WHISPER_ENDPOINT };
  }
}

export function saveWhisperSettings(
  settings: WhisperSettings,
  storage: CrewStorage | null = defaultStorage(),
): WhisperSettingsValidation {
  const checked = validateWhisperSettings(settings);
  if (!checked.ok || !storage) return checked.ok ? checked : checked;
  try {
    storage.setItem(WHISPER_SETTINGS_KEY, JSON.stringify(checked.value));
  } catch {
    // Persistence is best-effort.
  }
  return checked;
}

export function loadWhisperToken(
  storage: CrewStorage | null = defaultStorage(),
): string {
  try {
    return storage?.getItem(WHISPER_TOKEN_KEY)?.trim() ?? "";
  } catch {
    return "";
  }
}

export function saveWhisperToken(
  token: string,
  storage: CrewStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    const trimmed = token.trim();
    if (trimmed) storage.setItem(WHISPER_TOKEN_KEY, trimmed);
    else storage.removeItem(WHISPER_TOKEN_KEY);
  } catch {
    // Persistence is best-effort.
  }
}

export type WhisperJob = {
  /** Numeric sequence id (the `after` cursor). */
  id: number;
  whisperId: string;
  text: string;
  speakText: string;
  audioBase64: string;
};

export function parseWhisperNext(value: unknown): { whisper: WhisperJob | null; after: number } {
  if (!value || typeof value !== "object") return { whisper: null, after: 0 };
  const obj = value as Record<string, unknown>;
  const after = typeof obj.after === "number" && Number.isFinite(obj.after) ? obj.after : 0;
  const raw = obj.whisper;
  if (!raw || typeof raw !== "object") return { whisper: null, after };
  const w = raw as Record<string, unknown>;
  if (
    typeof w.id !== "number" ||
    typeof w.whisper_id !== "string" ||
    typeof w.audio_base64 !== "string"
  ) {
    return { whisper: null, after };
  }
  const text = typeof w.text === "string" ? w.text : "";
  return {
    whisper: {
      id: w.id,
      whisperId: w.whisper_id,
      text,
      speakText: typeof w.speak_text === "string" && w.speak_text ? w.speak_text : text,
      audioBase64: w.audio_base64,
    },
    after: typeof w.id === "number" ? w.id : after,
  };
}

export function decodeWhisperAudio(base64: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: "audio/wav" });
}

export type WhisperAudioLike = {
  play: () => Promise<void>;
  pause: () => void;
  onended: (() => void) | null;
  onerror: ((event?: unknown) => void) | null;
};

export type WhisperPlayer = {
  /** Resolves when playback ends, errors after starting, or is stopped. */
  play: (job: WhisperJob) => Promise<void>;
  /** Halt current playback (resolving its play promise); no-op if idle. */
  stop: () => void;
};

/**
 * Single-audio player that serializes playback: `play()` resolves only
 * on ended/error/stop, so a poller awaiting it cannot start (or ack)
 * the next whisper while one is still playing. `stop()` pauses and
 * resolves the in-flight play so ack-after-start semantics hold for
 * the interrupted job; jobs not yet fetched stay pending server-side.
 */
export function createWhisperPlayer(deps: {
  createAudio: (url: string) => WhisperAudioLike;
  createObjectURL: (blob: Blob) => string;
  revokeObjectURL: (url: string) => void;
  onEnded?: () => void;
}): WhisperPlayer {
  let current: {
    audio: WhisperAudioLike;
    url: string;
    resolve: () => void;
    reject: (err: unknown) => void;
  } | null = null;

  const finish = (err?: unknown) => {
    if (!current) return;
    const { audio, url, resolve, reject } = current;
    current = null;
    audio.onended = null;
    audio.onerror = null;
    deps.revokeObjectURL(url);
    if (err) reject(err);
    else resolve();
  };

  return {
    play(job) {
      // Supersede any in-flight playback (resolves it as stopped).
      if (current) {
        const prev = current;
        current = null;
        prev.audio.onended = null;
        prev.audio.onerror = null;
        prev.audio.pause();
        deps.revokeObjectURL(prev.url);
        prev.resolve();
      }
      const blob = decodeWhisperAudio(job.audioBase64);
      const url = deps.createObjectURL(blob);
      const audio = deps.createAudio(url);
      return new Promise<void>((resolve, reject) => {
        current = { audio, url, resolve, reject };
        audio.onended = () => {
          finish();
          deps.onEnded?.();
        };
        audio.onerror = () => {
          finish();
          deps.onEnded?.();
        };
        audio.play().catch((err) => {
          if (current?.audio === audio) {
            current = null;
            deps.revokeObjectURL(url);
            reject(err);
          }
        });
      });
    },
    stop() {
      if (!current) return;
      const { audio } = current;
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      finish();
    },
  };
}

export type WhisperPollerDeps = {
  fetchFn: typeof fetch;
  getConfig: () => { endpoint: string; token: string };
  /** Resolve once playback has started (or the whisper was handled). */
  onJob: (job: WhisperJob) => Promise<void>;
  onError?: (error: unknown) => void;
  waitSeconds?: number;
  sleep?: (ms: number) => Promise<void>;
};

export type WhisperPoller = {
  start: () => Promise<void>;
  stop: () => void;
};

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Long-poll loop: GET /whisper/next?wait=&after= with the device token
 * header; on a job, hand it to `onJob` and ack only after it resolves
 * (playback started). Errors back off exponentially (1s→30s) and
 * never throw out of the loop. `stop()` aborts any in-flight poll.
 */
export function createWhisperPoller(deps: WhisperPollerDeps): WhisperPoller {
  let stopped = false;
  let controller: AbortController | null = null;
  const waitSeconds = Math.min(Math.max(deps.waitSeconds ?? 20, 0), 30);
  const sleep = deps.sleep ?? defaultSleep;

  async function ack(endpointBase: string, token: string, whisperId: string) {
    await deps.fetchFn(
      `${endpointBase}/whisper/${encodeURIComponent(whisperId)}/ack`,
      {
        method: "POST",
        headers: { "X-Whisper-Token": token },
      },
    );
  }

  async function loop() {
    let after = 0;
    let backoffMs = 1000;
    while (!stopped) {
      const { endpoint, token } = deps.getConfig();
      const base = endpoint.replace(/\/+$/, "");
      controller = new AbortController();
      try {
        const res = await deps.fetchFn(
          `${base}/whisper/next?wait=${waitSeconds}&after=${after}`,
          {
            headers: { "X-Whisper-Token": token },
            signal: controller.signal,
          },
        );
        if (!res.ok) throw new Error(`whisper poll failed (${res.status})`);
        const parsed = parseWhisperNext(await res.json());
        after = parsed.after;
        backoffMs = 1000;
        if (parsed.whisper) {
          try {
            await deps.onJob(parsed.whisper);
          } catch (err) {
            deps.onError?.(err);
            if (stopped) break;
            await sleep(backoffMs);
            backoffMs = Math.min(backoffMs * 2, 30_000);
            continue;
          }
          try {
            await ack(base, token, parsed.whisper.whisperId);
          } catch (err) {
            deps.onError?.(err);
          }
        }
      } catch (err) {
        if (stopped) break;
        deps.onError?.(err);
        await sleep(backoffMs);
        backoffMs = Math.min(backoffMs * 2, 30_000);
      }
    }
  }

  return {
    start: () => loop(),
    stop: () => {
      stopped = true;
      controller?.abort();
    },
  };
}

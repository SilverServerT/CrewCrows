/**
 * Console / log / exception capture + app-origin classification for UI QA.
 *
 * The app is loaded from `file://…/dist/index.html`; third-party content
 * (VDO.Ninja iframes, remote brand assets) lives on remote origins. We want
 * real errors emitted by the app itself to fail a scenario, while expected
 * cross-origin noise is ignored. Only explicit, narrowly-scoped allowlist
 * entries are treated as benign for app-origin messages.
 */

export const MAX_RECORD_TEXT = 300;

const APP_SCHEMES = new Set([
  "file:",
  "crew-image:",
  "data:",
  "blob:",
  "about:",
]);

const REMOTE_THIRD_PARTY_SCHEMES = new Set([
  "chrome:",
  "chrome-extension:",
  "devtools:",
]);

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** Truncate arbitrary text safely for report/detail output. */
export function truncateText(value, max = MAX_RECORD_TEXT) {
  const text = String(value ?? "");
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
}

function stringifyValue(value) {
  if (typeof value === "string") return value;
  if (value === undefined) return "undefined";
  try {
    const json = JSON.stringify(value);
    return json === undefined ? String(value) : json;
  } catch {
    try {
      return String(value);
    } catch {
      return "[unserializable]";
    }
  }
}

/** Safely stringify a CDP Runtime.RemoteObject argument. */
export function remoteObjectText(arg) {
  if (arg === null || arg === undefined) return String(arg);
  if (typeof arg !== "object") return stringifyValue(arg);
  if (arg.type === "string") return String(arg.value ?? "");
  if (arg.type === "undefined") return "undefined";
  if (arg.unserializableValue !== undefined) {
    return String(arg.unserializableValue);
  }
  if (arg.value !== undefined) return stringifyValue(arg.value);
  if (arg.description !== undefined) return String(arg.description);
  if (arg.preview) {
    if (arg.preview.description) return String(arg.preview.description);
    const props = Array.isArray(arg.preview.properties)
      ? arg.preview.properties
          .map((p) => `${p.name}: ${p.value ?? p.type ?? ""}`)
          .join(", ")
      : "";
    if (props) return `[${arg.type || "object"} ${props}]`;
  }
  return `[${arg.subtype || arg.type || "unknown"}]`;
}

function parseUrl(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    return new URL(raw.trim());
  } catch {
    return null;
  }
}

/** True for URLs served by the app itself (file:// dist, crew-image:, etc.). */
export function isAppUrl(raw) {
  if (typeof raw !== "string" || !raw.trim()) return false;
  const text = raw.trim();
  if (text.startsWith("file://") || text.startsWith("crew-image:")) {
    return true;
  }
  const parsed = parseUrl(text);
  if (!parsed) {
    // Relative paths inside the app (assets/foo.js, ./index.html) are app URLs.
    return !text.includes("://");
  }
  if (APP_SCHEMES.has(parsed.protocol)) return true;
  if (parsed.protocol === "http:" || parsed.protocol === "https:") {
    return LOCAL_HOSTS.has(parsed.hostname.toLowerCase());
  }
  return false;
}

/**
 * True for remote origins that are never the app: VDO.Ninja, GitHub raw
 * assets, or any other non-local http(s) host. Localhost stays "not
 * third-party" so real local integration errors are still surfaced.
 */
export function isThirdPartyUrl(raw) {
  if (typeof raw !== "string" || !raw.trim()) return false;
  const text = raw.trim();
  if (text.startsWith("file://") || text.startsWith("crew-image:")) {
    return false;
  }
  const parsed = parseUrl(text);
  if (parsed) {
    if (APP_SCHEMES.has(parsed.protocol)) return false;
    if (REMOTE_THIRD_PARTY_SCHEMES.has(parsed.protocol)) return true;
    if (
      parsed.protocol === "http:" ||
      parsed.protocol === "https:" ||
      parsed.protocol === "ws:" ||
      parsed.protocol === "wss:"
    ) {
      return !LOCAL_HOSTS.has(parsed.hostname.toLowerCase());
    }
    return false;
  }
  // Unparseable absolute URL-ish text (e.g. "file:///…/dist/" is handled
  // above). Treat only explicit http(s) strings as remote.
  return /^https?:\/\//i.test(text);
}

function stackFrames(stackTrace) {
  if (!stackTrace || !Array.isArray(stackTrace.callFrames)) return [];
  return stackTrace.callFrames;
}

function frameLocation(frames) {
  const frame = frames.find((f) => f && (f.url || f.lineNumber !== undefined));
  if (!frame) return { url: "", line: undefined, column: undefined };
  return {
    url: typeof frame.url === "string" ? frame.url : "",
    line: Number.isFinite(frame.lineNumber) ? frame.lineNumber : undefined,
    column: Number.isFinite(frame.columnNumber)
      ? frame.columnNumber
      : undefined,
  };
}

function classifyFrames(frames) {
  const urls = frames
    .map((f) => (f && typeof f.url === "string" ? f.url.trim() : ""))
    .filter(Boolean);
  if (urls.length === 0) return null;
  if (urls.some(isAppUrl)) return true;
  if (urls.every(isThirdPartyUrl)) return false;
  return null;
}

function isThirdPartyOrigin(raw) {
  if (typeof raw !== "string" || !raw.trim()) return false;
  const text = raw.trim();
  // Opaque / file origins are not remote third parties.
  if (text === "null" || text.startsWith("file://")) return false;
  return isThirdPartyUrl(text);
}

function classifyConsole(params, contexts, mainFrameId) {
  const ctx = contexts.get(params.executionContextId);
  if (ctx) {
    if (ctx.frameId && mainFrameId && ctx.frameId !== mainFrameId) {
      return { appOrigin: false, reason: "non-main-frame" };
    }
    if (isThirdPartyOrigin(ctx.origin)) {
      return { appOrigin: false, reason: "third-party-context" };
    }
    return { appOrigin: true, reason: "main-context" };
  }
  const fromStack = classifyFrames(stackFrames(params.stackTrace));
  if (fromStack !== null) {
    return {
      appOrigin: fromStack,
      reason: fromStack ? "app-stack" : "third-party-stack",
    };
  }
  // Unknown execution context with no stack evidence: be conservative and
  // treat it as app-origin so real app problems are not silently dropped.
  return { appOrigin: true, reason: "unknown-context" };
}

function extractRemoteUrls(text) {
  if (typeof text !== "string") return [];
  const matches = text.match(/https?:\/\/[^\s"'`<>)]+/gi) || [];
  return matches;
}

function classifyLog(entry) {
  const url = typeof entry.url === "string" ? entry.url.trim() : "";
  if (url) {
    if (isThirdPartyUrl(url)) {
      return { appOrigin: false, reason: "third-party-url" };
    }
    if (isAppUrl(url)) return { appOrigin: true, reason: "app-url" };
  }
  const fromStack = classifyFrames(stackFrames(entry.stackTrace));
  if (fromStack !== null) {
    return {
      appOrigin: fromStack,
      reason: fromStack ? "app-stack" : "third-party-stack",
    };
  }
  if (!url) {
    // Browser log entries without a URL (e.g. network/CSP failures) often
    // name the failing remote resource in their text. Only ignore them when
    // every URL mentioned is a remote third-party host and no app file is
    // referenced.
    const remoteUrls = extractRemoteUrls(entry.text || "");
    if (remoteUrls.length > 0 && remoteUrls.every(isThirdPartyUrl)) {
      return { appOrigin: false, reason: "third-party-text-url" };
    }
  }
  return { appOrigin: true, reason: "unclassified-log" };
}

/**
 * Explicit allowlist for known-benign app-origin console messages. Each entry
 * needs a narrow pattern and a documented reason; do not add real app errors.
 */
export const CONSOLE_ALLOWLIST = [
  // frames-stay-put puts its own local page in a frame to see it refused.
  {
    test: (record) =>
      record.type === "log:security" &&
      /^Framing 'http:\/\/127\.0\.0\.1:\d+\/' violates .*"frame-src /.test(record.text),
  },
];

export function isAllowlisted(record) {
  return CONSOLE_ALLOWLIST.some((rule) => rule.test(record));
}

function makeRecord(fields) {
  return {
    source: fields.source,
    type: fields.type,
    text: truncateText(fields.text),
    url: fields.url || "",
    ...(fields.line !== undefined ? { line: fields.line } : {}),
    ...(fields.column !== undefined ? { column: fields.column } : {}),
    appOrigin: Boolean(fields.appOrigin),
    reason: fields.reason || "",
    allowlisted: Boolean(fields.allowlisted),
  };
}

/**
 * Attach CDP listeners for console/log/exception events and track main-page
 * execution contexts. Call BEFORE `Runtime.enable`/`Log.enable` so initial
 * execution contexts are observed.
 */
export function attachConsoleCollector(
  cdp,
  { mainFrameId = null, allowlist = isAllowlisted } = {},
) {
  const records = [];
  const exceptions = [];
  const contexts = new Map();

  // Prime the main frame id if the caller did not provide one yet.
  let resolvedMainFrameId = mainFrameId;

  cdp.on("Runtime.executionContextCreated", (params) => {
    const ctx = params.context || {};
    contexts.set(ctx.id, {
      id: ctx.id,
      origin: ctx.origin || "",
      name: ctx.name || "",
      frameId: ctx.auxData?.frameId || "",
      isDefault: Boolean(ctx.auxData?.isDefault),
      type: ctx.auxData?.type || "",
    });
  });
  cdp.on("Runtime.executionContextDestroyed", (params) => {
    if (params.executionContextId !== undefined) {
      contexts.delete(params.executionContextId);
    }
  });
  cdp.on("Runtime.executionContextsCleared", () => {
    contexts.clear();
  });

  cdp.on("Runtime.consoleAPICalled", (params) => {
    const type = String(params.type || "log");
    if (type !== "error" && type !== "assert") return;
    const args = Array.isArray(params.args) ? params.args : [];
    const text = args.map(remoteObjectText).join(" ");
    const frames = stackFrames(params.stackTrace);
    const loc = frameLocation(frames);
    const cls = classifyConsole(params, contexts, resolvedMainFrameId);
    records.push(
      makeRecord({
        source: "console",
        type,
        text,
        url: loc.url,
        line: loc.line,
        column: loc.column,
        appOrigin: cls.appOrigin,
        reason: cls.reason,
      }),
    );
  });

  cdp.on("Log.entryAdded", (params) => {
    const entry = params.entry || {};
    if (entry.level !== "error") return;
    const frames = stackFrames(entry.stackTrace);
    const loc = frameLocation(frames);
    const text =
      entry.text || entry.url || `log error (${entry.source || "unknown"})`;
    const cls = classifyLog(entry);
    const url = (typeof entry.url === "string" && entry.url) || loc.url;
    records.push(
      makeRecord({
        source: "log",
        type: entry.source ? `log:${entry.source}` : "log",
        text,
        url,
        line: Number.isFinite(entry.lineNumber)
          ? entry.lineNumber
          : loc.line,
        column: Number.isFinite(entry.columnNumber)
          ? entry.columnNumber
          : loc.column,
        appOrigin: cls.appOrigin,
        reason: cls.reason,
      }),
    );
  });

  cdp.on("Runtime.exceptionThrown", (params) => {
    const d = params.exceptionDetails || {};
    const text =
      d.exception?.description || d.text || "uncaught exception";
    exceptions.push(text);
    const frames = stackFrames(d.stackTrace);
    const loc = frameLocation(frames);
    const url = d.url || loc.url;
    let appOrigin = true;
    let reason = "exception";
    if (isThirdPartyUrl(url)) {
      appOrigin = false;
      reason = "third-party-url";
    } else if (isAppUrl(url)) {
      appOrigin = true;
      reason = "app-url";
    } else {
      const fromStack = classifyFrames(frames);
      if (fromStack !== null) {
        appOrigin = fromStack;
        reason = fromStack ? "app-stack" : "third-party-stack";
      }
    }
    records.push(
      makeRecord({
        source: "exception",
        type: "exception",
        text,
        url,
        line: Number.isFinite(d.lineNumber) ? d.lineNumber : loc.line,
        column: Number.isFinite(d.columnNumber)
          ? d.columnNumber
          : loc.column,
        appOrigin,
        reason,
      }),
    );
  });

  // Allowlist marking is computed lazily via finalize()/summary so rules can
  // inspect stable records.
  function finalize(list = records) {
    for (const record of list) {
      if (record.source === "exception") continue;
      record.allowlisted =
        record.appOrigin && allowlist(record) ? true : false;
    }
    return list;
  }

  function appOriginConsoleErrors() {
    finalize(records);
    return records.filter(
      (r) =>
        (r.source === "console" || r.source === "log") &&
        r.appOrigin &&
        !r.allowlisted,
    );
  }

  function summary() {
    finalize(records);
    const consoleRecords = records.filter(
      (r) => r.source === "console" || r.source === "log",
    );
    const appOriginErrors = consoleRecords.filter(
      (r) => r.appOrigin && !r.allowlisted,
    ).length;
    const allowlisted = consoleRecords.filter((r) => r.allowlisted).length;
    const ignoredThirdParty = consoleRecords.filter(
      (r) => !r.appOrigin,
    ).length;
    const exceptions = records.filter((r) => r.source === "exception").length;
    return {
      observed: records.length,
      appOriginErrors,
      allowlisted,
      ignoredThirdParty,
      exceptions,
    };
  }

  function reset() {
    records.length = 0;
    exceptions.length = 0;
  }

  function setMainFrameId(frameId) {
    if (frameId) resolvedMainFrameId = frameId;
  }

  return {
    records,
    exceptions,
    contexts,
    reset,
    finalize,
    appOriginConsoleErrors,
    summary,
    setMainFrameId,
  };
}

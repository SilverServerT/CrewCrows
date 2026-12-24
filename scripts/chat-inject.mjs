#!/usr/bin/env node
/**
 * Inject a chat message as the current user into a running CrewCrows window.
 *
 * Uses the opt-in renderer test hook (`window.__crewTest.injectChat`) when the
 * app was launched with `--test-hook` / `CREW_TEST_HOOK=1`, which routes
 * through the real sendChat path (persists history, broadcasts over VDO,
 * dispatches @mentions and @crows exactly like typing in the composer).
 * If the running window has no test hook, falls back to filling the real
 * composer and clicking Send.
 *
 * Usage:
 *   node scripts/chat-inject.mjs --port 93xx "@crows status"
 *   node scripts/chat-inject.mjs --port 93xx --channel "Build Room" "@opencode status"
 *
 * There is no default port. The owner's live app also needs --live.
 */
import {
  clickElement,
  connectCdp,
  fillInput,
  requireCdpPort,
  sleep,
  waitForDocument,
} from "./ui-qa/lib.mjs";

const USAGE = `Usage: node scripts/chat-inject.mjs [options] <message>

Options:
  --port <n>         CDP port of the window to use (required)
  --live             Allow the owner's live app; only when the owner asks
  --channel <name>   Switch to this channel first (e.g. "Build Room")
  --help, -h         Show this help

The message is injected as the current user through the app's real send path.`;

function parseArgs(argv) {
  const out = { port: undefined, live: false, channel: "", words: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      console.log(USAGE);
      process.exit(0);
    } else if (arg === "--port") {
      out.port = argv[++i];
    } else if (arg === "--live") {
      out.live = true;
    } else if (arg === "--channel") {
      const val = argv[++i];
      if (!val) throw new Error("--channel needs a channel name or id");
      out.channel = val;
    } else if (arg.startsWith("--")) {
      throw new Error(`Unknown option: ${arg}\n${USAGE}`);
    } else {
      out.words.push(arg);
    }
  }
  out.text = out.words.join(" ").trim();
  return out;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.text) {
    console.error(USAGE);
    process.exit(1);
  }
  requireCdpPort(opts.port, { live: opts.live });
  let targets;
  try {
    const res = await fetch(`http://127.0.0.1:${opts.port}/json`);
    targets = await res.json();
  } catch {
    throw new Error(
      `No CrewCrows CDP endpoint on 127.0.0.1:${opts.port} — is the app running with --remote-debugging-port=${opts.port}?`,
    );
  }
  const page = targets.find(
    (t) =>
      t.type === "page" &&
      typeof t.url === "string" &&
      t.url.startsWith("file:"),
  );
  if (!page) throw new Error("CrewCrows app page not found in CDP targets");

  const cdp = await connectCdp(page.webSocketDebuggerUrl);
  try {
    await waitForDocument(cdp);
    if (opts.channel) {
      const switchChannel = async (want) => {
        const json = await cdp.eval(`JSON.stringify((() => {
          const want = ${JSON.stringify(want)}.trim().toLowerCase();
          const norm = (s) => String(s || "").replace(/\\s+/g, " ").trim().toLowerCase();
          const buttons = [...document.querySelectorAll(".sidebar button")];
          const match = buttons.find((b) => {
            const aria = norm(b.getAttribute("aria-label"));
            const text = norm(b.innerText);
            return (
              aria === want ||
              aria.startsWith(want + " (") ||
              aria.startsWith(want + " ·") ||
              text.split("\\n")[0] === want ||
              text.includes(want)
            );
          });
          if (!match) return { ok: false };
          match.click();
          return { ok: true, label: match.getAttribute("aria-label") };
        })())`);
        return json ? JSON.parse(json) : { ok: false };
      };
      let switched = await switchChannel(opts.channel);
      if (!switched.ok) {
        // Some channels are behind the "channels" custom section; try again
        // after scrolling the sidebar or matching via data attributes.
        const found = await cdp.eval(`(() => {
          const want = ${JSON.stringify(opts.channel)}.trim().toLowerCase();
          const buttons = [...document.querySelectorAll(".sidebar button")];
          const match = buttons.find((b) => {
            const text = String(b.innerText || "").replace(/\\s+/g, " ").trim().toLowerCase();
            return text.includes(want.replace(/\\s+/g, " "));
          });
          if (!match) return false;
          match.click();
          return true;
        })()`);
        switched = { ok: Boolean(found) };
      }
      if (!switched.ok) {
        throw new Error(`Channel not found in sidebar: ${opts.channel}`);
      }
      await sleep(350);
    }

    const injectedJson = await cdp.eval(`JSON.stringify((() => {
      const hook = window.__crewTest;
      if (!hook || typeof hook.injectChat !== "function") {
        return { hooked: false };
      }
      const result = hook.injectChat(${JSON.stringify(opts.text)});
      return { hooked: true, result };
    })())`);
    const injected = JSON.parse(injectedJson);
    if (injected.hooked) {
      const result = injected.result || {};
      if (!result.ok) {
        throw new Error(`Test hook rejected message: ${result.reason || "unknown"}`);
      }
      console.log(
        `Injected as current user via test hook${result.channelId ? ` (${result.channelId})` : ""}: ${opts.text}`,
      );
      return;
    }

    // Fallback for a window launched without --test-hook: use the real composer.
    await fillInput(
      cdp,
      '.chat__form textarea[aria-label="Chat message"]',
      opts.text,
    );
    await clickElement(cdp, ".chat__send");
    await sleep(200);
    console.log(`Injected as current user via composer: ${opts.text}`);
  } finally {
    try {
      cdp.ws?.close();
    } catch {
      // ignore
    }
  }
}

main().catch((err) => {
  console.error(String(err?.message || err));
  process.exit(1);
});

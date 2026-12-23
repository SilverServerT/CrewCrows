import { routeRequest } from "./core.js";

export { WhisperHub } from "./hub.js";

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8" };

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const route = routeRequest(request.method, url.pathname);
    if (route.kind === "error") {
      return jsonResponse({ ok: false, error: route.error }, route.status);
    }
    if (route.kind === "health") {
      return jsonResponse({ ok: true, service: "crew-whisper-cloud" }, 200);
    }

    if (!env || !env.WHISPER_HUB) {
      return jsonResponse({ ok: false, error: "hub_unavailable" }, 500);
    }
    const id = env.WHISPER_HUB.idFromName("global");
    const stub = env.WHISPER_HUB.get(id);
    return stub.fetch(request);
  },
};

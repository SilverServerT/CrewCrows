// ---------------------------------------------------------------------------
// crew:// deep links (OS protocol -> renderer invite import)
// Anything unparseable is ignored silently; codes are never logged.
// ---------------------------------------------------------------------------
const CREW_DEEP_LINK_MAX_LENGTH = 4096;

function crewCodeFromDeepLink(input) {
  if (
    typeof input !== "string" ||
    input.length === 0 ||
    input.length > CREW_DEEP_LINK_MAX_LENGTH ||
    input !== input.trim() ||
    !input.startsWith("crew://")
  ) {
    return null;
  }
  let url;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.protocol !== "crew:" || url.hostname !== "join") return null;
  if (url.search || url.hash) return null;
  const match = url.pathname.match(/^\/([^/]+)$/)?.[1];
  if (!match || !/^crew1\.[A-Za-z0-9_-]+$/.test(match)) return null;
  return match;
}

module.exports = { CREW_DEEP_LINK_MAX_LENGTH, crewCodeFromDeepLink };

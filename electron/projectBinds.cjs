// Which local clone belongs to which room, and the one way every project
// channel turns a crew and room id into that folder.
const fs = require("node:fs");
const path = require("node:path");
const gitRunner = require("./gitRunner.cjs");

function createProjectBinds({ userDataDir }) {
  // Per-device project bind (docs/git-sync-design.md P1): the picked
  // repo path lives ONLY in this profile's projectbinds.json, never in
  // renderer storage, invites, presence, or logs. The renderer gets a
  // display status (basename/branch/head/dirty/ahead/behind), no path.
  const bindsPath = () =>
    path.join(userDataDir(), "projectbinds.json");
  const loadBinds = () => {
    try {
      const parsed = JSON.parse(fs.readFileSync(bindsPath(), "utf8"));
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed
        : {};
    } catch {
      return {};
    }
  };
  const saveBinds = (binds) => {
    try {
      const tmp = `${bindsPath()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(binds), { mode: 0o600 });
      fs.renameSync(tmp, bindsPath());
    } catch {
      // Persistence is best-effort (same posture as window.json).
    }
  };
  const validKeyPart = (value) =>
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 128 &&
    value !== "__proto__" &&
    value !== "constructor" &&
    value !== "prototype"
      ? value
      : null;
  const validCrewId = validKeyPart;
  const validChannelId = validKeyPart;
  const validChannelPart = (value) => {
    if (value === undefined || value === null || value === "") {
      return { ok: true, channelId: "" };
    }
    const channelId = validChannelId(value);
    return channelId
      ? { ok: true, channelId }
      : { ok: false, channelId: "" };
  };
  const bindKey = (crewId, channelId) => `${crewId}:${channelId}`;
  // Marks a room as unbound while a legacy crew binding still serves others.
  const UNBOUND = "";
  // Per-room (per-channel) binding with legacy crew-only fallback.
  const boundRepo = (crewId, channelId) => {
    const binds = loadBinds();
    if (channelId) {
      const compound = binds[bindKey(crewId, channelId)];
      if (compound === UNBOUND) return null;
      if (typeof compound === "string" && compound) return compound;
    }
    const legacy = binds[crewId];
    return typeof legacy === "string" && legacy ? legacy : null;
  };
  // Hotload path resolution: legacy crew key first, else first room binding.
  const boundRepoForCrew = (crewId) => {
    const binds = loadBinds();
    const legacy = binds[crewId];
    if (typeof legacy === "string" && legacy) return legacy;
    const prefix = `${crewId}:`;
    for (const [key, value] of Object.entries(binds)) {
      if (
        key.startsWith(prefix) &&
        typeof value === "string" &&
        value
      ) {
        return value;
      }
    }
    return null;
  };
  // Landing write surface (propose → verify → land): all ops resolve
  // the bound clone path main-side; the renderer never supplies a path,
  // URL, or shell command. Failures carry a stable `code` plus fixed
  // user-safe `error` copy (raw git stderr never escapes).
  const resolveBoundProject = (
    crewIdRaw,
    channelIdRaw,
    missingCrewMessage,
  ) => {
    const crewId = validCrewId(crewIdRaw);
    if (!crewId) {
      return {
        ok: false,
        code: "invalid-crew",
        error: missingCrewMessage || "Unknown crew for repo action.",
      };
    }
    const channel = validChannelPart(channelIdRaw);
    if (!channel.ok) {
      return {
        ok: false,
        code: "invalid-channel",
        error: "Unknown room for repo action.",
      };
    }
    const repoPath = boundRepo(crewId, channel.channelId);
    if (!repoPath) {
      return {
        ok: false,
        code: "not-bound",
        error: gitRunner.messageForCode("not-bound"),
      };
    }
    return { ok: true, repoPath };
  };
  const landingFailure = (label, err, fallback) => {
    const code =
      typeof err?.code === "string" && err.code ? err.code : "git-failed";
    console.error(`[${label}] ${code}`);
    return {
      ok: false,
      code,
      error: gitRunner.messageForCode(code, fallback),
    };
  };
  return {
    loadBinds,
    saveBinds,
    validCrewId,
    validChannelId,
    validChannelPart,
    bindKey,
    boundRepo,
    boundRepoForCrew,
    UNBOUND,
    resolveBoundProject,
    landingFailure,
  };
}

module.exports = { createProjectBinds };

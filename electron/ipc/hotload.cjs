const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { app } = require("electron");
const buildRoom = require("../buildRoom.cjs");
const hotloadServer = require("../hotloadServer.cjs");

// Hotload builds v1 (docs/hotload-design.md): this device's main
// process serves its OWN local copy of a designated build dir on
// loopback (electron/hotloadServer.cjs). Designated dirs live ONLY
// in userData/hotbuilds.json (same discipline as projectbinds.json);
// the session token URL goes only to this device's renderer as the
// hotload:start/pick return value — never logged/announced/stored.
const hotDesignatedPath = () =>
  path.join(app.getPath("userData"), "hotbuilds.json");
const loadHotDesignated = () => {
  try {
    const parsed = JSON.parse(fs.readFileSync(hotDesignatedPath(), "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : {};
  } catch {
    return {};
  }
};
const saveHotDesignated = (designated) => {
  try {
    const tmp = `${hotDesignatedPath()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(designated), { mode: 0o600 });
    fs.renameSync(tmp, hotDesignatedPath());
  } catch {
    // Persistence is best-effort (same posture as projectbinds.json).
  }
};
const validHotSlug = (value) =>
  typeof value === "string" && hotloadServer.SLUG_RE.test(value)
    ? value
    : null;
const MAX_HOT_SESSIONS = 4;

function persistHotDesignated(crewId, slug, dir) {
  const designated = loadHotDesignated();
  if (!designated[crewId] || typeof designated[crewId] !== "object") {
    designated[crewId] = {};
  }
  designated[crewId][slug] = dir;
  saveHotDesignated(designated);
}

const publicHotSession = (entry) => ({
  url: entry.url,
  buildId: entry.buildId,
  port: entry.port,
  name: entry.name,
  slug: entry.slug,
  fileCount: entry.fileCount,
  totalBytes: entry.totalBytes,
});

const hotFailure = (err, fallback) => ({
  ok: false,
  error: typeof err?.message === "string" && err.message ? err.message : fallback,
});

/** A folder named by the renderer or picked in the native dialog. */
async function resolveExplicitDir(dirRaw, viaDialog, crewRepo) {
  if (!path.isAbsolute(dirRaw)) {
    throw new Error("Pick a build folder first.");
  }
  let real;
  try {
    real = await fs.promises.realpath(dirRaw);
  } catch {
    throw new Error("That build folder couldn't be read. Choose another folder.");
  }
  if (!viaDialog) {
    const roots = [];
    for (const candidate of [os.homedir(), app.getPath("userData"), crewRepo]) {
      if (typeof candidate !== "string" || !candidate) continue;
      try { roots.push(await fs.promises.realpath(candidate)); } catch { /* skip */ }
    }
    const allowed = roots.some(
      (root) => real === root || real.startsWith(root + path.sep),
    );
    if (!allowed) {
      throw new Error(
        "Build folders must live in your home folder, the bound repo, or the app folder. Choose another folder.",
      );
    }
  }
  return real;
}

/** The folder recorded for this slug on an earlier pick; null when none. */
async function resolveDesignatedDir(crewId, slug) {
  const designatedDir = loadHotDesignated()[crewId]?.[slug];
  if (typeof designatedDir === "string" && designatedDir) {
    if (!path.isAbsolute(designatedDir)) {
      throw new Error("Pick that build folder again.");
    }
    try {
      const real = await fs.promises.realpath(designatedDir);
      return real;
    } catch {
      throw new Error("That designated build folder couldn't be read. Choose another folder.");
    }
  }
  return null;
}

/** Hands out the resolver, bound to this device's project clones. */
function createHotDirResolver({ validChannelPart, boundRepo, boundRepoForCrew }) {
  const roomOutputDir = (crewId, viaDialog, channelIdRaw, outputDirRaw) => {
    if (
      !viaDialog &&
      typeof channelIdRaw === "string" &&
      channelIdRaw &&
      typeof outputDirRaw === "string" &&
      outputDirRaw
    ) {
      const ch = validChannelPart(channelIdRaw);
      const repoPath =
        ch.ok && ch.channelId ? boundRepo(crewId, ch.channelId) : null;
      if (repoPath) {
        const resolved = buildRoom.resolveOutputDir(repoPath, outputDirRaw);
        if (resolved.ok) return resolved.dir;
      }
    }
    return null;
  };
  // Resolve the local replica dir for a slug in main (the renderer
  // supplies only crewId+slug, or an explicit dir it picked): explicit
  // dir (validated under home / bound repo / userData, or the native
  // dialog result) → designated record → <bound repo>/crew-builds/<slug>
  // → ~/crew-builds/<slug>. Throws fixed user-safe messages only.
  return async function resolveHotDir(
    crewId,
    slug,
    dirRaw,
    viaDialog,
    channelIdRaw,
    outputDirRaw,
  ) {
    const crewRepo = boundRepoForCrew(crewId);
    if (typeof dirRaw === "string" && dirRaw) {
      return resolveExplicitDir(dirRaw, viaDialog, crewRepo);
    }
    // Build rooms (per-room project): resolve the room's configured
    // static output dir inside THIS device's clone for that room.
    const roomDir = roomOutputDir(crewId, viaDialog, channelIdRaw, outputDirRaw);
    if (roomDir) return roomDir;
    const designatedDir = await resolveDesignatedDir(crewId, slug);
    if (designatedDir) return designatedDir;
    if (typeof crewRepo === "string" && crewRepo) {
      return path.join(crewRepo, "crew-builds", slug);
    }
    return path.join(os.homedir(), "crew-builds", slug);
  };
}

/** The running previews of this device; they stop when the app quits. */
function createHotSessions({ sendToWindow, getMainWindow }) {
  const hotSessions = new Map(); // `${crewId}:${slug}` -> session entry
  app.on("before-quit", () => {
    for (const entry of hotSessions.values()) {
      try { entry.session.stop(); } catch { /* best effort */ }
    }
    hotSessions.clear();
  });
  async function startHotSession(crewId, slug, dir) {
    const key = `${crewId}:${slug}`;
    const existing = hotSessions.get(key);
    if (existing?.pending) {
      throw new Error("That build is already starting.");
    }
    if (existing) {
      try { existing.session.stop(); } catch { /* best effort */ }
      hotSessions.delete(key);
    }
    if (hotSessions.size >= MAX_HOT_SESSIONS) {
      throw new Error(
        `Too many hotload sessions on this device (max ${MAX_HOT_SESSIONS}) — stop one first.`,
      );
    }
    const placeholder = { pending: true, session: { stop() {} } };
    hotSessions.set(key, placeholder);
    const session = new hotloadServer.HotSession(dir, {
      onChanged: ({ buildId, fileCount, totalBytes }) => {
        const entry = hotSessions.get(key);
        if (entry) {
          entry.buildId = buildId;
          entry.fileCount = fileCount;
          entry.totalBytes = totalBytes;
        }
        sendToWindow(getMainWindow(), "hot:changed", { crewId, slug, buildId });
      },
    });
    try {
      const started = await session.start();
      const entry = {
        session,
        crewId,
        slug,
        port: started.port,
        buildId: started.buildId,
        name: started.name,
        fileCount: started.fileCount,
        totalBytes: started.totalBytes,
        url: `http://127.0.0.1:${started.port}/hot/${session.token}/`,
      };
      hotSessions.set(key, entry);
      return entry;
    } catch (err) {
      if (hotSessions.get(key) === placeholder) hotSessions.delete(key);
      try { session.stop(); } catch { /* best effort */ }
      throw err;
    }
  }
  return { hotSessions, startHotSession };
}

/** Returns what project:publish-build needs to start a preview as well. */
function registerHotloadIpc({
  ipcHandle,
  projects,
  pickDirectory,
  sendToWindow,
  getMainWindow,
}) {
  const { validCrewId } = projects;
  const resolveHotDir = createHotDirResolver(projects);
  const { hotSessions, startHotSession } = createHotSessions({
    sendToWindow,
    getMainWindow,
  });
  ipcHandle("hotload:pick", async (_event, crewIdRaw, slugRaw) => {
    const crewId = validCrewId(crewIdRaw);
    const slug = validHotSlug(slugRaw);
    if (!crewId) return { ok: false, error: "Unknown crew for hotload." };
    if (!slug) return { ok: false, error: "Pick a valid topic slug first." };
    const picked = await pickDirectory("Choose the build folder to hotload (needs index.html at its top)");
    if (!picked) return { ok: true, session: null };
    try {
      const dir = await resolveHotDir(crewId, slug, picked, true);
      const entry = await startHotSession(crewId, slug, dir);
      persistHotDesignated(crewId, slug, dir);
      return { ok: true, session: publicHotSession(entry) };
    } catch (err) {
      return hotFailure(err, "Couldn't hotload that folder.");
    }
  });
  ipcHandle(
    "hotload:start",
    async (_event, crewIdRaw, slugRaw, dirRaw, channelIdRaw, outputDirRaw) => {
      const crewId = validCrewId(crewIdRaw);
      const slug = validHotSlug(slugRaw);
      if (!crewId) return { ok: false, error: "Unknown crew for hotload." };
      if (!slug) return { ok: false, error: "Pick a valid topic slug first." };
      if (typeof dirRaw === "string" && dirRaw.length > 4096) {
        return { ok: false, error: "Invalid build folder." };
      }
      try {
        const explicit = typeof dirRaw === "string" && dirRaw ? dirRaw : "";
        const dir = await resolveHotDir(
          crewId,
          slug,
          explicit,
          false,
          channelIdRaw,
          outputDirRaw,
        );
        const entry = await startHotSession(crewId, slug, dir);
        if (explicit) persistHotDesignated(crewId, slug, dir);
        return { ok: true, session: publicHotSession(entry) };
      } catch (err) {
        return hotFailure(err, "Couldn't start the hotload preview.");
      }
    },
  );
  ipcHandle("hotload:stop", async (_event, crewIdRaw, slugRaw) => {
    const crewId = validCrewId(crewIdRaw);
    const slug = validHotSlug(slugRaw);
    if (!crewId || !slug) return { ok: false, error: "Unknown hotload session." };
    const key = `${crewId}:${slug}`;
    const entry = hotSessions.get(key);
    if (entry) {
      try { entry.session.stop(); } catch { /* best effort */ }
      hotSessions.delete(key);
    }
    return { ok: true };
  });
  ipcHandle(
    "hotload:hash",
    async (_event, crewIdRaw, slugRaw, dirRaw, channelIdRaw, outputDirRaw) => {
      const crewId = validCrewId(crewIdRaw);
      const slug = validHotSlug(slugRaw);
      if (!crewId) return { ok: false, error: "Unknown crew for hotload." };
      if (!slug) return { ok: false, error: "Pick a valid topic slug first." };
      if (typeof dirRaw === "string" && dirRaw.length > 4096) {
        return { ok: false, error: "Invalid build folder." };
      }
      try {
        const explicit = typeof dirRaw === "string" && dirRaw ? dirRaw : "";
        const dir = await resolveHotDir(
          crewId,
          slug,
          explicit,
          false,
          channelIdRaw,
          outputDirRaw,
        );
        const scan = await hotloadServer.scanDir(dir);
        return {
          ok: true,
          buildId: scan.buildId,
          name: scan.name,
          fileCount: scan.fileCount,
          totalBytes: scan.totalBytes,
        };
      } catch (err) {
        return hotFailure(err, "No local build copy found for that topic yet.");
      }
    },
  );
  ipcHandle("hotload:status", async (_event, crewIdRaw, slugRaw) => {
    const crewId = validCrewId(crewIdRaw);
    const slug = validHotSlug(slugRaw);
    if (!crewId || !slug) {
      return { designated: false, active: false, name: null, buildId: null };
    }
    const designatedDir = loadHotDesignated()[crewId]?.[slug];
    const entry = hotSessions.get(`${crewId}:${slug}`);
    return {
      designated: typeof designatedDir === "string" && Boolean(designatedDir),
      active: Boolean(entry),
      name: entry ? entry.name : null,
      buildId: entry ? entry.buildId : null,
    };
  });
  return {
    validHotSlug,
    startHotSession,
    persistHotDesignated,
    publicHotSession,
    hotFailure,
  };
}

module.exports = { registerHotloadIpc };

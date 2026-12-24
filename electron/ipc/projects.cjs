// Which repo a room works in: picking, cloning or creating it, its status,
// and moving the bound clone forward (sync, switch branch).
const os = require("node:os");
const { app } = require("electron");
const gitRunner = require("../gitRunner.cjs");
const newProject = require("../newProject.cjs");
const projectSetup = require("../projectSetup.cjs");

// P2 stacked sync: fetch + ff/rebase of the bound clone only. Error
// strings are fixed per code — raw git stderr (paths, credential
// URLs, filenames) never reaches the renderer or logs.
const SYNC_ERROR_MESSAGES = {
  dirty:
    "Uncommitted changes on this device — commit or stash them outside CrewCrows, then retry.",
  detached: "This clone is in detached HEAD — switch to a branch outside CrewCrows, then retry.",
  "no-upstream":
    "This branch has no upstream to sync from — set one up outside CrewCrows, then retry.",
  "in-progress":
    "A merge/rebase is already in progress in this clone — finish or abort it outside CrewCrows, then retry.",
  "fetch-failed":
    "Couldn't fetch from this repo's remote — check the connection and credentials outside the app.",
  "merge-failed": "The fast-forward update failed — nothing was overwritten.",
  "rebase-failed": "The stack replay failed and was rolled back — nothing was overwritten.",
  "git-missing": "git was not found on this device.",
  timeout: "git took too long to answer.",
  "not-a-repo": "The bound folder is no longer a repo root — bind it again.",
  "not-root": "The bound folder is no longer the repo root — bind it again.",
  "invalid-branch": "That branch doesn't exist in this repo.",
  "switch-failed":
    "Switching branches failed — the clone was left unchanged. Untracked files may collide; resolve outside CrewCrows and retry.",
};

const cloneFailure = (code) => ({
  ok: false,
  code,
  error: projectSetup.messageForCode(code),
});

function registerPickAndClone({ ipcRepoChange, pickDirectory, projects }) {
  const { loadBinds, saveBinds, validCrewId, validChannelPart, bindKey } =
    projects;
  ipcRepoChange("project:pick", async (_event, crewIdRaw, channelIdRaw) => {
    const crewId = validCrewId(crewIdRaw);
    if (!crewId) return { ok: false, error: "Unknown crew for repo binding." };
    const channel = validChannelPart(channelIdRaw);
    if (!channel.ok) {
      return { ok: false, error: "Unknown room for repo binding." };
    }
    const picked = await pickDirectory("Choose this device's clone of the project repo");
    if (!picked) return { ok: true, status: null };
    try {
      const status = await gitRunner.introspect(picked);
      const binds = loadBinds();
      const key = channel.channelId
        ? bindKey(crewId, channel.channelId)
        : crewId;
      binds[key] = picked;
      saveBinds(binds);
      return { ok: true, status };
    } catch (err) {
      return { ok: false, error: err?.message || "Couldn't read that repo." };
    }
  });
  ipcRepoChange(
    "project:clone-repo",
    async (_event, crewIdRaw, channelIdRaw, repoUrlRaw) => {
      const crewId = validCrewId(crewIdRaw);
      if (!crewId) {
        return cloneFailure("invalid-crew");
      }
      const channel = validChannelPart(channelIdRaw);
      if (!channel.ok) {
        return cloneFailure("invalid-channel");
      }
      const repoUrl = projectSetup.validateCloneRepoUrl(repoUrlRaw);
      if (!repoUrl) {
        return cloneFailure("invalid-url");
      }
      const picked = await pickDirectory("Choose a folder to clone into");
      if (!picked) {
        return { ok: true, status: null, cancelled: true };
      }
      const parentDir = picked;
      const resolved = await projectSetup.resolveCloneDestination(
        parentDir,
        repoUrl,
      );
      if (!resolved.ok) {
        return cloneFailure(resolved.code);
      }
      const { dest } = resolved;
      const cloned = await projectSetup.runGitClone({
        repoUrl,
        parentDir,
        dest,
      });
      if (!cloned.ok) {
        await projectSetup.safeRemovePartialClone(dest, false);
        console.error(`[project:clone-repo] ${cloned.code}`);
        return cloneFailure(cloned.code);
      }
      let status;
      try {
        status = await gitRunner.introspect(dest);
      } catch (err) {
        await projectSetup.safeRemovePartialClone(dest, false);
        const code = typeof err?.code === "string" && err.code ? err.code : "unknown";
        console.error(`[project:clone-repo] introspect:${code}`);
        return cloneFailure("unknown");
      }
      const binds = loadBinds();
      const key = channel.channelId
        ? bindKey(crewId, channel.channelId)
        : crewId;
      binds[key] = dest;
      saveBinds(binds);
      return { ok: true, status };
    },
  );
}

function registerNewProject({
  ipcHandle,
  ipcRepoChange,
  pickDirectory,
  projects,
}) {
  const {
    loadBinds,
    saveBinds,
    validCrewId,
    validChannelId,
    bindKey,
    boundRepo,
  } = projects;
  // "New project": the renderer sends a name, never a path (newProject.cjs).
  const newProjects = newProject.createNewProjects({
    userDataDir: () => app.getPath("userData"),
    homeDir: () => os.homedir(),
    pickDirectory: () => pickDirectory("Choose the base folder for new projects"),
    introspect: gitRunner.introspect,
  });
  ipcHandle("new-project:preview", (_event, name) => newProjects.preview(name));
  ipcHandle("new-project:choose-base", () => newProjects.chooseBase());
  ipcRepoChange("project:new", async (_event, crewIdRaw, channelIdRaw, name) => {
    const crewId = validCrewId(crewIdRaw);
    const channelId = validChannelId(channelIdRaw);
    if (!crewId || !channelId) return newProject.failure("invalid-room");
    if (boundRepo(crewId, channelId)) return newProject.failure("already-bound");
    return newProjects.create({
      name,
      link: (folder) => {
        // The room may have got a repo while the project was being made.
        if (boundRepo(crewId, channelId)) return false;
        saveBinds({ ...loadBinds(), [bindKey(crewId, channelId)]: folder });
        return boundRepo(crewId, channelId) === folder;
      },
    });
  });
}

function registerStatusAndSync({ ipcHandle, ipcRepoChange, projects }) {
  const { validCrewId, validChannelPart, boundRepo } = projects;
  ipcHandle("project:status", async (_event, crewIdRaw, channelIdRaw) => {
    const crewId = validCrewId(crewIdRaw);
    if (!crewId) return { ok: false, error: "Unknown crew for repo binding." };
    const channel = validChannelPart(channelIdRaw);
    if (!channel.ok) {
      return { ok: false, error: "Unknown room for repo binding." };
    }
    const repoPath = boundRepo(crewId, channel.channelId);
    if (!repoPath) return { ok: true, status: null };
    try {
      return { ok: true, status: await gitRunner.introspect(repoPath) };
    } catch (err) {
      return { ok: false, error: err?.message || "Couldn't read the bound repo." };
    }
  });
  ipcRepoChange("project:sync", async (_event, crewIdRaw, channelIdRaw) => {
    const crewId = validCrewId(crewIdRaw);
    if (!crewId) return { ok: false, error: "Unknown crew for repo sync." };
    const channel = validChannelPart(channelIdRaw);
    if (!channel.ok) {
      return { ok: false, error: "Unknown room for repo sync." };
    }
    const repoPath = boundRepo(crewId, channel.channelId);
    if (!repoPath) {
      return { ok: false, error: "No local repo bound on this device." };
    }
    try {
      const { outcome, status } = await gitRunner.syncRepo(repoPath);
      return { ok: true, outcome, status };
    } catch (err) {
      const code = typeof err?.code === "string" ? err.code : "";
      console.error(`[project:sync] ${code || "unknown"}`);
      return {
        ok: false,
        error: SYNC_ERROR_MESSAGES[code] || "Sync failed — nothing was overwritten.",
      };
    }
  });
}

function registerBranches({ ipcHandle, ipcRepoChange, projects }) {
  const { validCrewId, validChannelPart, boundRepo } = projects;
  ipcHandle("project:branches", async (_event, crewIdRaw, channelIdRaw) => {
    const crewId = validCrewId(crewIdRaw);
    if (!crewId) return { ok: false, error: "Unknown crew for repo binding." };
    const channel = validChannelPart(channelIdRaw);
    if (!channel.ok) {
      return { ok: false, error: "Unknown room for repo binding." };
    }
    const repoPath = boundRepo(crewId, channel.channelId);
    if (!repoPath) {
      return { ok: false, error: "No local repo bound on this device." };
    }
    try {
      const branches = await gitRunner.listBranches(repoPath);
      return { ok: true, branches };
    } catch (err) {
      const code = typeof err?.code === "string" ? err.code : "";
      console.error(`[project:branches] ${code || "unknown"}`);
      return {
        ok: false,
        error: SYNC_ERROR_MESSAGES[code] || "Couldn't list branches.",
      };
    }
  });
  ipcRepoChange(
    "project:switch",
    async (_event, crewIdRaw, channelIdRaw, branchRaw) => {
    const crewId = validCrewId(crewIdRaw);
    if (!crewId) return { ok: false, error: "Unknown crew for repo binding." };
    const channel = validChannelPart(channelIdRaw);
    if (!channel.ok) {
      return { ok: false, error: "Unknown room for repo binding." };
    }
    if (
      typeof branchRaw !== "string" ||
      !branchRaw ||
      branchRaw.length > 128
    ) {
      return { ok: false, error: "Invalid branch." };
    }
    const repoPath = boundRepo(crewId, channel.channelId);
    if (!repoPath) {
      return { ok: false, error: "No local repo bound on this device." };
    }
    try {
      const { status } = await gitRunner.switchBranch(repoPath, branchRaw);
      return { ok: true, status };
    } catch (err) {
      const code = typeof err?.code === "string" ? err.code : "";
      console.error(`[project:switch] ${code || "unknown"}`);
      return {
        ok: false,
        error: SYNC_ERROR_MESSAGES[code] || "Switching branches failed.",
      };
    }
  },
  );
}

function registerUnbind({ ipcRepoChange, projects }) {
  const {
    loadBinds,
    saveBinds,
    validCrewId,
    validChannelPart,
    bindKey,
    UNBOUND,
  } = projects;
  ipcRepoChange("project:unbind", async (_event, crewIdRaw, channelIdRaw) => {
    const crewId = validCrewId(crewIdRaw);
    if (!crewId) return { ok: false, error: "Unknown crew for repo binding." };
    const channel = validChannelPart(channelIdRaw);
    if (!channel.ok) {
      return { ok: false, error: "Unknown room for repo binding." };
    }
    const binds = loadBinds();
    const key = channel.channelId
      ? bindKey(crewId, channel.channelId)
      : crewId;
    if (channel.channelId && binds[crewId]) binds[key] = UNBOUND;
    else delete binds[key];
    saveBinds(binds);
    return { ok: true, status: null };
  });
}

function registerProjectsIpc(deps) {
  registerPickAndClone(deps);
  registerNewProject(deps);
  registerStatusAndSync(deps);
  registerBranches(deps);
  registerUnbind(deps);
}

module.exports = { registerProjectsIpc };

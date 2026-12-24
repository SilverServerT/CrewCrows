// What an agent in a build room may do in the bound clone: git steps, file
// access, the build command, publishing the result, and pushing chat images.
const crypto = require("node:crypto");
const path = require("node:path");
const buildRoom = require("../buildRoom.cjs");
const chatImageStore = require("../chatImageStore.cjs");
const commandApproval = require("../commandApproval.cjs");
const gitRunner = require("../gitRunner.cjs");
const imagePush = require("../imagePush.cjs");
const { repoKeyFor, repoCommandKey } = require("../repoApprovals.cjs");

function chatImageFileName(prepared) {
  const ext = prepared.ext;
  const base =
    path
      .basename(prepared.filename, `.${ext}`)
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^[-.]+|[-.]+$/g, "")
      .slice(0, 48) || "image";
  const hash = crypto
    .createHash("sha256")
    .update(prepared.buf)
    .digest("hex")
    .slice(0, 8);
  return `${base}-${hash}.${ext}`;
}

function buildTimeoutMs(timeoutMsRaw) {
  let timeoutMs = 180000;
  if (
    typeof timeoutMsRaw === "number" &&
    Number.isFinite(timeoutMsRaw) &&
    timeoutMsRaw > 0
  ) {
    timeoutMs = Math.max(
      5000,
      Math.min(600000, Math.floor(timeoutMsRaw)),
    );
  }
  return timeoutMs;
}

const argvLooksValid = (argvRaw) =>
  Array.isArray(argvRaw) &&
  argvRaw.length > 0 &&
  argvRaw.length <= 16 &&
  argvRaw.every(
    (arg) =>
      typeof arg === "string" &&
      arg.length > 0 &&
      arg.length <= 256 &&
      !/[\0\r\n]/.test(arg),
  );

function registerAgentGit({ ipcHandle, ipcRepoChange, projects }) {
  const { resolveBoundProject, landingFailure } = projects;
  // In-app build-room agent git collaboration: commit, push/pull the
  // current branch, recent log, and create/switch branches. All resolve
  // the bound clone main-side; renderer never supplies a path or argv.
  ipcRepoChange(
    "project:agent-commit",
    async (_event, crewIdRaw, channelIdRaw, messageRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      if (typeof messageRaw !== "string") {
        return landingFailure(
          "project:agent-commit",
          { code: "invalid-commit-message" },
          "Couldn't commit those changes.",
        );
      }
      try {
        const { clean, head, subject, files } = await gitRunner.commitAll(
          bound.repoPath,
          messageRaw,
        );
        return { ok: true, clean, head, subject, files };
      } catch (err) {
        return landingFailure(
          "project:agent-commit",
          err,
          "Couldn't commit those changes.",
        );
      }
    },
  );
  ipcHandle(
    "project:agent-push",
    async (_event, crewIdRaw, channelIdRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      try {
        const { remote, branch, head } = await gitRunner.pushCurrentBranch(
          bound.repoPath,
        );
        return { ok: true, remote, branch, head };
      } catch (err) {
        return landingFailure(
          "project:agent-push",
          err,
          "Couldn't push this branch.",
        );
      }
    },
  );
  ipcRepoChange(
    "project:agent-pull",
    async (_event, crewIdRaw, channelIdRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      try {
        const { outcome, status } = await gitRunner.pullCurrentBranch(
          bound.repoPath,
        );
        return { ok: true, outcome, status };
      } catch (err) {
        return landingFailure(
          "project:agent-pull",
          err,
          "Couldn't pull this branch.",
        );
      }
    },
  );
  ipcHandle(
    "project:agent-log",
    async (_event, crewIdRaw, channelIdRaw, limitRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      try {
        const commits = await gitRunner.recentCommits(
          bound.repoPath,
          limitRaw,
        );
        return { ok: true, commits };
      } catch (err) {
        return landingFailure(
          "project:agent-log",
          err,
          "Couldn't read recent commits.",
        );
      }
    },
  );
  ipcRepoChange(
    "project:agent-branch",
    async (_event, crewIdRaw, channelIdRaw, branchRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      if (
        typeof branchRaw !== "string" ||
        !branchRaw ||
        branchRaw.length > 128
      ) {
        return landingFailure(
          "project:agent-branch",
          { code: "invalid-branch" },
          "Couldn't switch branches.",
        );
      }
      try {
        const { branch, created, status } =
          await gitRunner.createOrSwitchBranch(bound.repoPath, branchRaw);
        return { ok: true, branch, created, status };
      } catch (err) {
        return landingFailure(
          "project:agent-branch",
          err,
          "Couldn't switch branches.",
        );
      }
    },
  );
}

function registerImagePush({ ipcRepoChange, projects }) {
  const { resolveBoundProject } = projects;
  // Push one chat image to the bound Build Room repo's shared image branch
  // (electron/imagePush.cjs). Renderer supplies only the bounded image data
  // URL + display name. The checkout stays as it is, but the push runs the
  // owner's pre-push hook, which may change it.
  ipcRepoChange(
    "project:push-chat-image",
    async (_event, crewIdRaw, channelIdRaw, dataUrlRaw, nameRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      const prepared = chatImageStore.prepareImageDownload(
        typeof dataUrlRaw === "string" ? dataUrlRaw : "",
        typeof nameRaw === "string" ? nameRaw : "",
      );
      if (!prepared.ok) {
        return {
          ok: false,
          code: "invalid-image",
          error: "That image couldn't be pushed to the repo.",
        };
      }
      const fileName = chatImageFileName(prepared);
      try {
        const pushed = await imagePush.pushChatImage(
          bound.repoPath,
          fileName,
          prepared.buf,
        );
        return { ok: true, ...pushed };
      } catch (err) {
        const code =
          typeof err?.code === "string" && err.code ? err.code : "git-failed";
        console.error(`[project:push-chat-image] ${code}`);
        return { ok: false, code, error: imagePush.messageForCode(code) };
      }
    },
  );
}

function registerFiles({ ipcHandle, ipcRepoChange, projects }) {
  const { resolveBoundProject } = projects;
  // Safe build-room repo operations (per-room bound clone): main still
  // validates every path/argv/text; the renderer gates owner opt-in.
  ipcHandle(
    "project:list-files",
    async (_event, crewIdRaw, channelIdRaw, relPathRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      return buildRoom.listFiles(
        bound.repoPath,
        typeof relPathRaw === "string" ? relPathRaw : "",
      );
    },
  );
  ipcHandle(
    "project:read-file",
    async (_event, crewIdRaw, channelIdRaw, relPathRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      return buildRoom.readFile(
        bound.repoPath,
        typeof relPathRaw === "string" ? relPathRaw : "",
      );
    },
  );
  ipcRepoChange(
    "project:write-file",
    async (_event, crewIdRaw, channelIdRaw, relPathRaw, textRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      return buildRoom.writeFile(
        bound.repoPath,
        typeof relPathRaw === "string" ? relPathRaw : "",
        typeof textRaw === "string" ? textRaw : null,
      );
    },
  );
}

function registerBuild({
  ipcHandle,
  confirmLocalCommandOnce,
  repoGuard,
  projects,
}) {
  const { resolveBoundProject } = projects;
  ipcHandle(
    "project:run-build",
    async (_event, crewIdRaw, channelIdRaw, argvRaw, timeoutMsRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      const timeoutMs = buildTimeoutMs(timeoutMsRaw);
      const repoKey = repoKeyFor(bound.repoPath);
      return repoGuard.runCommand(repoKey, async () => {
        if (argvLooksValid(argvRaw)) {
          const argvKey = JSON.stringify(argvRaw);
          const argvText = commandApproval.formatCommandArgv(argvRaw);
          if (
            !confirmLocalCommandOnce(
              repoCommandKey("build", repoKey, argvKey),
              argvText,
              {
                full: true,
                title: "Approve build command",
                message:
                  "Allow CrewCrows to run this build command in the bound repo?",
              },
            )
          ) {
            return {
              ok: false,
              code: "denied",
              error: "Command was not approved.",
            };
          }
        }
        return buildRoom.runBuild(bound.repoPath, argvRaw, { timeoutMs });
      });
    },
  );
}

function registerPublish({ ipcHandle, projects, hotload }) {
  const { validCrewId, resolveBoundProject } = projects;
  const {
    validHotSlug,
    startHotSession,
    persistHotDesignated,
    publicHotSession,
    hotFailure,
  } = hotload;
  ipcHandle(
    "project:publish-build",
    async (_event, crewIdRaw, channelIdRaw, slugRaw, outputDirRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return { ok: false, error: bound.error };
      const crewId = validCrewId(crewIdRaw);
      if (!crewId) return { ok: false, error: "Unknown crew for hotload." };
      const slug = validHotSlug(slugRaw);
      if (!slug) return { ok: false, error: "Pick a valid topic slug first." };
      const resolved = buildRoom.resolveOutputDir(
        bound.repoPath,
        typeof outputDirRaw === "string" ? outputDirRaw : "",
      );
      if (!resolved.ok) return { ok: false, error: resolved.error };
      try {
        const entry = await startHotSession(crewId, slug, resolved.dir);
        persistHotDesignated(crewId, slug, resolved.dir);
        return { ok: true, session: publicHotSession(entry) };
      } catch (err) {
        return hotFailure(err, "Couldn't publish that build folder.");
      }
    },
  );
}

function registerBuildRoomIpc(deps) {
  registerAgentGit(deps);
  registerImagePush(deps);
  registerFiles(deps);
  registerBuild(deps);
  registerPublish(deps);
}

module.exports = { registerBuildRoomIpc };

// Landing a topic branch onto the remote trunk: look at it, verify one exact
// commit, then push that commit. The repo path always comes from the binding.
const gitRunner = require("../gitRunner.cjs");
const landingGateModule = require("../landingGate.cjs");
const { repoKeyFor } = require("../repoApprovals.cjs");
const { createApproveAndVerify } = require("./approveAndVerify.cjs");

/** What the owner reads before confirming a landing. */
function landingDetail(remoteRaw, topicRaw, trunkRaw, expectedHead) {
  const dialogField = (value) =>
    String(value || "")
      .replace(/[\r\n]+/g, " ")
      .slice(0, 200);
  return [
    `Remote: ${dialogField(remoteRaw)}`,
    `Topic: ${dialogField(topicRaw)}`,
    `Trunk: ${dialogField(trunkRaw)}`,
    `Head: ${expectedHead.toLowerCase()}`,
    "Verified in a scratch worktree. Fast-forward push only (no force).",
  ].join("\n");
}

function createLandHandler({
  resolveBoundProject,
  landingFailure,
  confirmLocalCommandOnce,
  landingGate,
}) {
  return async (
    _event,
    crewIdRaw,
    channelIdRaw,
    remoteRaw,
    topicRaw,
    trunkRaw,
    expectedHeadRaw,
    verifyProofRaw,
  ) => {
    const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
    if (!bound.ok) return bound;
    const expectedHead =
      typeof expectedHeadRaw === "string" ? expectedHeadRaw.trim() : "";
    const repoKey = repoKeyFor(bound.repoPath);
    if (
      !landingGateModule.normalizeHead(expectedHead) ||
      !landingGate.checkLandProof({
        repoKey,
        head: expectedHead,
        proof: typeof verifyProofRaw === "string" ? verifyProofRaw : "",
      })
    ) {
      return {
        ok: false,
        code: "verify-required",
        error: "Run verify for this exact topic head before landing.",
      };
    }
    const detail = landingDetail(remoteRaw, topicRaw, trunkRaw, expectedHead);
    if (
      !confirmLocalCommandOnce(
        `land:${repoKey}:${String(remoteRaw || "")}:${String(topicRaw || "")}:${String(trunkRaw || "")}:${expectedHead.toLowerCase()}`,
        detail,
        {
          full: true,
          title: "Confirm landing to trunk",
          message: "Land this verified topic onto the remote trunk?",
        },
      )
    ) {
      return {
        ok: false,
        code: "denied",
        error: "Landing was not confirmed.",
      };
    }
    try {
      const result = await gitRunner.landTopic(
        bound.repoPath,
        remoteRaw,
        topicRaw,
        trunkRaw,
        expectedHead,
      );
      return { ...result, ok: true };
    } catch (err) {
      return landingFailure("project:land", err, "Landing failed.");
    }
  };
}

function registerLandingIpc({
  ipcHandle,
  projects,
  repoGuard,
  confirmLocalCommandOnce,
}) {
  const { resolveBoundProject, landingFailure } = projects;
  // Main-process proof gate for project:land: proof tokens are issued only
  // after a passing verify runs in a scratch worktree for that exact head.
  const landingGate = landingGateModule.createLandingGate();
  const approveAndVerify = createApproveAndVerify({
    repoGuard,
    confirmLocalCommandOnce,
    landingGate,
    landingFailure,
  });
  ipcHandle(
    "project:remote-branches",
    async (_event, crewIdRaw, channelIdRaw, remoteRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      try {
        const remote =
          remoteRaw === undefined || remoteRaw === null || remoteRaw === ""
            ? "origin"
            : remoteRaw;
        const branches = await gitRunner.listRemoteBranches(
          bound.repoPath,
          remote,
        );
        return { ok: true, branches };
      } catch (err) {
        return landingFailure(
          "project:remote-branches",
          err,
          "Couldn't list remote branches.",
        );
      }
    },
  );
  ipcHandle(
    "project:fetch-ref",
    async (_event, crewIdRaw, channelIdRaw, remoteRaw, branchRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      try {
        const result = await gitRunner.fetchRef(
          bound.repoPath,
          remoteRaw,
          branchRaw,
        );
        return { ok: true, ...result };
      } catch (err) {
        return landingFailure(
          "project:fetch-ref",
          err,
          "Couldn't fetch that branch.",
        );
      }
    },
  );
  ipcHandle(
    "project:push-topic",
    async (_event, crewIdRaw, channelIdRaw, remoteRaw, topicRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      try {
        const result = await gitRunner.pushTopic(
          bound.repoPath,
          remoteRaw,
          topicRaw,
        );
        return { ok: true, ...result };
      } catch (err) {
        return landingFailure(
          "project:push-topic",
          err,
          "Couldn't push the topic branch.",
        );
      }
    },
  );
  ipcHandle(
    "project:diff-stat",
    async (_event, crewIdRaw, channelIdRaw, baseRaw, headRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      try {
        const result = await gitRunner.diffStat(
          bound.repoPath,
          baseRaw,
          headRaw,
        );
        return { ok: true, ...result };
      } catch (err) {
        return landingFailure(
          "project:diff-stat",
          err,
          "Couldn't compute the diff summary.",
        );
      }
    },
  );
  ipcHandle(
    "project:commit-range",
    async (_event, crewIdRaw, channelIdRaw, baseRaw, headRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      try {
        const commits = await gitRunner.commitRange(
          bound.repoPath,
          baseRaw,
          headRaw,
        );
        return { ok: true, commits };
      } catch (err) {
        return landingFailure(
          "project:commit-range",
          err,
          "Couldn't list commits in that range.",
        );
      }
    },
  );
  ipcHandle(
    "project:merge-tree-check",
    async (_event, crewIdRaw, channelIdRaw, topicRaw, trunkRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      try {
        const result = await gitRunner.mergeTreeCheck(
          bound.repoPath,
          topicRaw,
          trunkRaw,
        );
        return { ok: true, ...result };
      } catch (err) {
        return landingFailure(
          "project:merge-tree-check",
          err,
          "Couldn't run the conflict check.",
        );
      }
    },
  );
  ipcHandle(
    "project:run-verify",
    async (_event, crewIdRaw, channelIdRaw, argvRaw, timeoutMsRaw, refRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      const { repoPath } = bound;
      const repoKey = repoKeyFor(repoPath);
      const verify = (head) =>
        approveAndVerify({ repoPath, repoKey, argvRaw, timeoutMsRaw, head });
      if (refRaw === undefined || refRaw === null || refRaw === "") {
        return repoGuard.runCommand(repoKey, () => verify(""));
      }
      // Branch names move: approve, run and prove one resolved commit.
      let head;
      try {
        head = await gitRunner.resolveCommit(repoPath, refRaw);
      } catch (err) {
        return landingFailure(
          "project:run-verify",
          err,
          "Couldn't find the commit to verify.",
        );
      }
      return verify(head);
    },
  );
  ipcHandle(
    "project:land",
    createLandHandler({
      resolveBoundProject,
      landingFailure,
      confirmLocalCommandOnce,
      landingGate,
    }),
  );
  ipcHandle(
    "project:delete-remote-branch",
    async (_event, crewIdRaw, channelIdRaw, remoteRaw, topicRaw, trunkRaw) => {
      const bound = resolveBoundProject(crewIdRaw, channelIdRaw);
      if (!bound.ok) return bound;
      try {
        const trunk =
          trunkRaw === undefined || trunkRaw === null || trunkRaw === ""
            ? undefined
            : trunkRaw;
        const result = await gitRunner.deleteRemoteBranch(
          bound.repoPath,
          remoteRaw,
          topicRaw,
          trunk,
        );
        return { ok: true, ...result };
      } catch (err) {
        return landingFailure(
          "project:delete-remote-branch",
          err,
          "Couldn't delete that remote branch.",
        );
      }
    },
  );
}

module.exports = { registerLandingIpc };

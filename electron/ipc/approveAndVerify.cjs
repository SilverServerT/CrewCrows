// Asks the owner to approve a verify command, runs it, and records the landing
// proof. Only a passing run on a commit in a scratch worktree gets a proof.
const gitRunner = require("../gitRunner.cjs");
const verifyPackages = require("../verifyPackages.cjs");
const commandApproval = require("../commandApproval.cjs");
const { repoCommandKey } = require("../repoApprovals.cjs");

function createApproveAndVerify({
  repoGuard,
  confirmLocalCommandOnce,
  landingGate,
  landingFailure,
}) {
  // `head` is the full commit sha to verify in a scratch worktree, or "" to
  // run in the working tree (which can never produce a landing proof).
  const approveAndVerify = async ({
    repoPath,
    repoKey,
    argvRaw,
    timeoutMsRaw,
    head,
  }) => {
    const verifyArgv = Array.isArray(argvRaw) ? argvRaw : null;
    const argvKey = JSON.stringify(verifyArgv ?? []);
    const argvText = verifyArgv
      ? commandApproval.formatCommandArgv(verifyArgv)
      : String(argvRaw ?? "");
    let scratch = null;
    // Everything up to the command itself. For a commit this runs under the
    // repo guard, so the packages it copies cannot change after the approval.
    const prepare = async () => {
      if (
        !confirmLocalCommandOnce(
          repoCommandKey(
            "verify",
            repoKey,
            argvKey,
            // A new commit can carry changed scripts: ask per commit.
            head,
          ),
          argvText,
          {
            full: true,
            title: "Approve verify command",
            message: head
              ? `Allow CrewCrows to run this verify command on commit ${head.slice(0, 10)}?`
              : "Allow CrewCrows to run this verify command in the bound repo's working tree?",
          },
        )
      ) {
        return { ok: false, code: "denied", error: "Command was not approved." };
      }
      if (!head) return { ok: true, cwd: repoPath, note: "" };
      scratch = await gitRunner.createScratchWorktree(repoPath, "verify", head);
      const { reason } = await verifyPackages.copyInstalledPackages({
        repoPath,
        scratchPath: scratch.path,
        tracked: await gitRunner.listDependencyFiles(scratch.path),
      });
      return {
        ok: true,
        cwd: scratch.path,
        note: verifyPackages.noteFor(reason),
      };
    };
    try {
      const prepared = head
        ? await repoGuard.runCommand(repoKey, prepare)
        : await prepare();
      if (!prepared.ok) return prepared;
      const { cwd, note } = prepared;
      const result = await gitRunner.runVerify(cwd, argvRaw, timeoutMsRaw);
      const passed =
        result.ok === true &&
        result.exitCode === 0 &&
        result.timedOut !== true;
      const verifyProof =
        passed && scratch
          ? landingGate.recordVerify({
              repoKey,
              head,
              argvKey,
              passed: true,
            })
          : null;
      return {
        ok: true,
        passed,
        exitCode: result.exitCode,
        timedOut: result.timedOut,
        durationMs: result.durationMs,
        output:
          note && !passed ? `${result.output}\n${note}` : result.output,
        truncated: result.truncated,
        ...(verifyProof ? { verifyProof } : {}),
      };
    } catch (err) {
      return landingFailure(
        "project:run-verify",
        err,
        "Couldn't run verify.",
      );
    } finally {
      if (scratch) {
        try {
          await gitRunner.removeScratchWorktree(repoPath, scratch.path);
        } catch (err) {
          const code = typeof err?.code === "string" ? err.code : "unknown";
          console.error(`[project:run-verify:cleanup] ${code}`);
        }
      }
    }
  };
  return approveAndVerify;
}

module.exports = { createApproveAndVerify };

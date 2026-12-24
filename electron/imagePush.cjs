/**
 * Pushes one chat image to the crew's shared image branch as a single commit
 * on top of what the remote already has. The work happens in a scratch
 * worktree, so the owner's checkout, branches and unpushed commits are
 * neither changed nor published. That worktree holds only the image, never
 * the remote's files, and no commit hooks run: nothing a crew mate pushed can
 * start here. Only pre-push runs, in the owner's own checkout.
 */
const fs = require("node:fs");
const path = require("node:path");
const gitRunner = require("./gitRunner.cjs");

const IMAGE_BRANCH = "crew-images";
const IMAGE_DIR = ".crewcrows/images";
// Crew mates push to the same branch; each try starts from its newest commit.
const MAX_TRIES = 3;
const MESSAGES = {
  "write-failed": "The shared image folder on the remote can't be used.",
  "scratch-failed": "Couldn't create a temporary copy of the repo.",
  "commit-failed":
    "git couldn't commit it. Check that the repo doesn't ignore .crewcrows and that commit signing works.",
  "non-fast-forward": "Others keep pushing images right now. Try again.",
  "push-rejected":
    "The remote or your pre-push hook refused it, or the remote couldn't be reached. Check the connection, your access and the branch rules.",
};

/** Fixed, user-safe text for a failed push. */
function messageForCode(code) {
  return `The image was not pushed, and nothing in your repo was changed. ${
    MESSAGES[code] || gitRunner.messageForCode(code)
  }`;
}

const writeFailed = () =>
  Object.assign(new Error("write-failed"), { code: "write-failed" });

/** Writes the image into the scratch worktree, which holds no other files. */
async function writeImage(root, relPath, buf) {
  const target = path.join(root, relPath);
  try {
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    await fs.promises.writeFile(target, buf, { mode: 0o644, flag: "wx" });
  } catch {
    throw writeFailed();
  }
}

async function tryPush(repoPath, relPath, buf) {
  const base = await gitRunner.fetchRemoteBase(repoPath, IMAGE_BRANCH);
  // Committing below a link or file would replace that entry.
  const parents = [path.posix.dirname(IMAGE_DIR), IMAGE_DIR];
  if (!(await gitRunner.areFoldersInCommit(repoPath, base.sha, parents))) {
    throw writeFailed();
  }
  const scratch = await gitRunner.createScratchWorktree(
    repoPath,
    "image",
    base.sha,
    { checkout: false },
  );
  try {
    await writeImage(scratch.path, relPath, buf);
    const commit = await gitRunner.commitPaths(
      scratch.path,
      [relPath],
      `Add chat image ${path.posix.basename(relPath)}`,
    );
    if (!commit.clean) {
      const sha = await gitRunner.resolveCommit(scratch.path, "HEAD");
      await gitRunner.pushCommit(repoPath, base.remote, sha, IMAGE_BRANCH);
    }
    return {
      path: relPath,
      branch: commit.clean ? base.branch : IMAGE_BRANCH,
      remote: base.remote,
      commit: commit.head,
      clean: commit.clean,
    };
  } finally {
    try {
      await gitRunner.removeScratchWorktree(repoPath, scratch.path);
    } catch (err) {
      console.error(`[image-push:cleanup] ${err?.code || "unknown"}`);
    }
  }
}

/**
 * Resolves to {path, branch, remote, commit, clean}; `clean` means the remote
 * branch already had this image and nothing was pushed. Throws coded errors.
 */
async function pushChatImage(repoPath, fileName, buf) {
  const relPath = `${IMAGE_DIR}/${fileName}`;
  for (let left = MAX_TRIES - 1; ; left -= 1) {
    try {
      return await tryPush(repoPath, relPath, buf);
    } catch (err) {
      if (err?.code !== "non-fast-forward" || left === 0) throw err;
    }
  }
}

module.exports = { pushChatImage, messageForCode };

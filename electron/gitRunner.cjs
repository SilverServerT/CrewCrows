// The one door to git for the rest of the main process. The code lives in
// electron/git/; callers keep using gitRunner.<name>(), because the approval
// scan in repoApprovals.check.cjs and the mocks in the IPC checks look for it.

const run = require("./git/run.cjs");
const status = require("./git/status.cjs");
const sync = require("./git/sync.cjs");
const remote = require("./git/remote.cjs");
const landing = require("./git/landing.cjs");
const scratch = require("./git/scratch.cjs");
const verify = require("./git/verify.cjs");
const agentGit = require("./git/agentGit.cjs");

module.exports = {
  introspect: status.introspect,
  parseAheadBehind: status.parseAheadBehind,
  parseBranch: status.parseBranch,
  parseBranchList: status.parseBranchList,
  parsePorcelain: status.parsePorcelain,
  parseRemoteHeads: remote.parseRemoteHeads,
  parseDiffNumstat: landing.parseDiffNumstat,
  parseCommitLog: landing.parseCommitLog,
  parseMergeTreeOutput: landing.parseMergeTreeOutput,
  detectInProgress: status.detectInProgress,
  decideSync: sync.decideSync,
  syncRepo: sync.syncRepo,
  listBranches: status.listBranches,
  switchBranch: sync.switchBranch,
  listRemoteBranches: remote.listRemoteBranches,
  fetchRef: remote.fetchRef,
  pushTopic: remote.pushTopic,
  diffStat: landing.diffStat,
  commitRange: landing.commitRange,
  mergeTreeCheck: landing.mergeTreeCheck,
  createScratchWorktree: scratch.createScratchWorktree,
  removeScratchWorktree: scratch.removeScratchWorktree,
  runVerify: verify.runVerify,
  landTopic: landing.landTopic,
  deleteRemoteBranch: landing.deleteRemoteBranch,
  resolveCommit: remote.resolveCommit,
  revParseExists: remote.revParseExists,
  isAncestor: remote.isAncestor,
  commitAll: agentGit.commitAll,
  commitPaths: agentGit.commitPaths,
  isProtectedTrunkName: remote.isProtectedTrunkName,
  pushCurrentBranch: agentGit.pushCurrentBranch,
  pullCurrentBranch: agentGit.pullCurrentBranch,
  recentCommits: agentGit.recentCommits,
  createOrSwitchBranch: agentGit.createOrSwitchBranch,
  fetchRemoteBase: agentGit.fetchRemoteBase,
  areFoldersInCommit: agentGit.areFoldersInCommit,
  pushCommit: remote.pushCommit,
  listDependencyFiles: verify.listDependencyFiles,
  parseRecentCommits: agentGit.parseRecentCommits,
  messageForCode: run.messageForCode,
  LANDING_MESSAGES: run.LANDING_MESSAGES,
  BRANCH_RE: status.BRANCH_RE,
};

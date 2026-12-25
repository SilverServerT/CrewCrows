import type {
  McpStdioCallResult,
  McpStdioToolsResult,
} from "./mcp";

/**
 * Renderer-side handle to the Electron main process (injected by
 * electron/preload.cjs). `null` in a plain browser tab.
 */
export type ClaudeCodeFailure = { ok: false; code: string; error: string };
/** `name` is the folder's name only; the path stays in the main process. */
export type ClaudeCodeFolderResult =
  | { ok: true; name: string | null }
  | ClaudeCodeFailure;
export type ClaudeCodeTestResult =
  | { ok: true; version: string; folder: string }
  | ClaudeCodeFailure;
export type ClaudeCodeRunResult =
  | { ok: true; text: string }
  | ClaudeCodeFailure;

export type PictureLinkResult =
  | { ok: true; mime: string; bytes: Uint8Array<ArrayBuffer> }
  | { ok: false; error: string };

export type ScreenShareResult = {
  purpose: "share" | "still";
  status: "started" | "cancelled" | "failed" | "timeout";
};

export type CrewDesktop = {
  claudeCodeFolder: (connectionId: string) => Promise<ClaudeCodeFolderResult>;
  /** Native folder dialog. */
  claudeCodePickFolder: (
    connectionId: string,
  ) => Promise<ClaudeCodeFolderResult>;
  claudeCodeForget: (connectionId: string) => Promise<void>;
  /** Program, version, login and folder; asks no question. */
  claudeCodeTest: (connectionId: string) => Promise<ClaudeCodeTestResult>;
  claudeCodeRun: (request: {
    connectionId: string;
    jobId: string;
    prompt: string;
    model?: string;
  }) => Promise<ClaudeCodeRunResult>;
  claudeCodeCancel: (jobId: string) => Promise<void>;
  isDesktop: true;
  platform: string;
  /** True only when launched with --test-hook / CREW_TEST_HOOK=1. */
  testHook?: boolean;
  /** Bring the main window to front (notification click, etc.). */
  focusWindow: () => Promise<void>;
  /** Show a native desktop notification (click focuses the window). */
  notify: (title: string, body?: string) => Promise<void>;
  /** Which devices the call page may open; off until said otherwise. */
  setDevicesOn: (devices: { mic: boolean; camera: boolean }) => Promise<void>;
  /** After the owner's click: let one screen request through. */
  armScreenShare: (purpose: "share" | "still") => Promise<boolean>;
  /** Withdraw that click. */
  disarmScreenShare: () => Promise<void>;
  onScreenShareResult: (
    handler: (result: ScreenShareResult) => void,
  ) => () => void;
  /** Toggle/enforce always-on-top for the main window. Resolves to the new state. */
  setPinned: (pinned: boolean) => Promise<boolean>;
  isPinned: () => Promise<boolean>;
  onPinnedChanged: (handler: (pinned: boolean) => void) => () => void;
  /** Register/unregister the global mute hotkey (main globalShortcut). */
  setMicShortcut: (opts: {
    enabled: boolean;
    accelerator: string;
  }) => Promise<{ ok: true; registered: boolean } | { ok: false; error: string }>;
  /** Fired by main when the global mute hotkey toggles while unfocused. */
  onMicShortcutToggle: (
    handler: (opts?: { muteOnly?: boolean }) => void,
  ) => () => void;
  /** Error text when the hotkey is lost to another app, null once it is back. */
  onMicShortcutStatus?: (handler: (error: string | null) => void) => () => void;
  /** Open the popped-out stage window for a VDO.Ninja URL. */
  openStage: (opts: { url: string; title: string }) => Promise<boolean>;
  closeStage: () => Promise<void>;
  isStageOpen: () => Promise<boolean>;
  onStageClosed: (handler: () => void) => () => void;
  /** Send a VDO.Ninja iframe-API command to the popped-out stage. */
  sendStageCommand: (message: Record<string, unknown>) => void;
  /** Subscribe to VDO.Ninja event payloads forwarded from the stage window. */
  onStageEvent: (
    handler: (payload: Record<string, unknown>) => void,
  ) => () => void;
  /** Open/focus a larger pop-out window showing a shared screen view URL. */
  openScreenWindow: (opts: { url: string; title: string }) => Promise<boolean>;
  closeScreenWindow: () => Promise<void>;
  /** Subscribe to auto-update events from the main process. */
  onUpdateEvent: (handler: (info: CrewUpdateInfo) => void) => () => void;
  /**
   * Look for an update in the app's own feed now, at most once per 10
   * minutes. "unavailable": this build does not update itself.
   */
  checkForUpdate: () => Promise<{
    status: "checking" | "recent" | "unavailable";
  }>;
  /** Download a pending update (falls back to the releases page). */
  downloadUpdate: () => Promise<{ ok: boolean }>;
  /** Restart into a downloaded update. */
  quitAndInstallUpdate: () => Promise<void>;
  /** Open the GitHub releases page in the system browser. */
  openReleases: () => Promise<void>;
  /** Subscribe to validated crew://join/<code> deep-link deliveries. */
  onJoinLink: (handler: (code: string) => void) => () => void;
  /** Pick+bind this device's local repo clone for a crew room (native dialog). */
  pickProjectRepo: (
    crewId: string,
    channelId: string,
  ) => Promise<ProjectResult>;
  /** Pick a parent folder, clone the room's repo URL there, and bind it (native dialog). */
  cloneProjectRepo: (
    crewId: string,
    channelId: string,
    repoUrl: string,
  ) => Promise<ProjectCloneResult>;
  /** Read-only status of the room's bound repo clone, or null when unbound. */
  /** Folder names for the "New project" popup; never a path. */
  previewNewProject: (name: string) => Promise<NewProjectPreview>;
  chooseNewProjectBase: () => Promise<NewProjectBaseResult>;
  createNewProject: (
    crewId: string,
    channelId: string,
    name: string,
  ) => Promise<NewProjectResult>;
  getProjectStatus: (
    crewId: string,
    channelId: string,
  ) => Promise<ProjectResult>;
  /** Delete what main stores about a crew; project folders stay. */
  forgetCrew: (
    crewId: string,
    room: string,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  /** Forget the room's bound repo clone (touches no files). */
  unbindProject: (crewId: string, channelId: string) => Promise<ProjectResult>;
  /** Fetch + ff/rebase the room's bound clone (explicit user click only). */
  syncProject: (crewId: string, channelId: string) => Promise<ProjectSyncResult>;
  /** List local branches of the room's bound repo clone (read-only). */
  listProjectBranches: (
    crewId: string,
    channelId: string,
  ) => Promise<ProjectBranchesResult>;
  /** Switch the room's bound clone to an existing local branch. */
  switchProjectBranch: (
    crewId: string,
    channelId: string,
    branch: string,
  ) => Promise<ProjectResult>;
  /** List remote branches of the room's bound clone (read-only). */
  listRemoteBranches: (
    crewId: string,
    channelId: string,
    remote?: string,
  ) => Promise<ProjectRemoteBranchesResult>;
  /** Fetch one branch into refs/remotes/<remote>/<branch> (explicit refspec). */
  fetchRef: (
    crewId: string,
    channelId: string,
    remote: string,
    branch: string,
  ) => Promise<ProjectFetchRefResult>;
  /** Push one topic branch (never trunk; no force flags). */
  pushTopic: (
    crewId: string,
    channelId: string,
    remote: string,
    topic: string,
  ) => Promise<ProjectPushTopicResult>;
  /** Diff stat + capped file list between base...head. */
  diffStat: (
    crewId: string,
    channelId: string,
    base: string,
    head: string,
  ) => Promise<ProjectDiffStatResult>;
  /** Commit list for base..head (capped 50). */
  commitRange: (
    crewId: string,
    channelId: string,
    base: string,
    head: string,
  ) => Promise<ProjectCommitRangeResult>;
  /** Dry-run merge conflict check without touching the worktree. */
  mergeTreeCheck: (
    crewId: string,
    channelId: string,
    topic: string,
    trunk: string,
  ) => Promise<ProjectMergeTreeResult>;
  /** Run a local verify argv (no shell); optional ref runs in a scratch worktree. */
  runVerify: (
    crewId: string,
    channelId: string,
    argv: string[],
    timeoutMs?: number,
    ref?: string,
  ) => Promise<ProjectVerifyResult>;
  /** Fast-forward-only land of a topic onto remote trunk (no force). */
  landTopic: (
    crewId: string,
    channelId: string,
    remote: string,
    topic: string,
    trunk: string,
    expectedHead?: string,
    verifyProof?: string,
  ) => Promise<ProjectLandResult>;
  /** Delete a merged remote topic branch (ancestor-guarded, never trunk). */
  deleteRemoteBranch: (
    crewId: string,
    channelId: string,
    remote: string,
    topic: string,
    trunk?: string,
  ) => Promise<ProjectDeleteBranchResult>;
  /** Stage all changes and commit on the bound clone's current branch. */
  commitProject: (
    crewId: string,
    channelId: string,
    message: string,
  ) => Promise<ProjectCommitResult>;
  /** Push the bound clone's current branch (never protected trunk). */
  pushProjectBranch: (
    crewId: string,
    channelId: string,
  ) => Promise<ProjectPushBranchResult>;
  /** Pull/fetch the bound clone's current branch (no force, no overwrite). */
  pullProjectBranch: (
    crewId: string,
    channelId: string,
  ) => Promise<ProjectPullResult>;
  /** Recent commits of the bound clone (newest first, capped 20). */
  logProject: (
    crewId: string,
    channelId: string,
    limit?: number,
  ) => Promise<ProjectLogResult>;
  /** Push one chat image into the bound repo as one commit on its shared image branch. */
  pushChatImageToProject: (
    crewId: string,
    channelId: string,
    dataUrl: string,
    name: string,
  ) => Promise<ProjectPushChatImageResult>;
  /** Create+switch to a branch (or switch to an existing local branch). */
  branchProject: (
    crewId: string,
    channelId: string,
    branch: string,
  ) => Promise<ProjectBranchSwitchResult>;
  /** List files/folders in the room's bound repo (relative safe path). */
  listProjectFiles: (
    crewId: string,
    channelId: string,
    relPath?: string,
  ) => Promise<ProjectListFilesResult>;
  /** Read a text file from the room's bound repo (capped, binary rejected). */
  readProjectFile: (
    crewId: string,
    channelId: string,
    relPath: string,
  ) => Promise<ProjectReadFileResult>;
  /** Atomically write a text file inside the room's bound repo. */
  writeProjectFile: (
    crewId: string,
    channelId: string,
    relPath: string,
    content: string,
  ) => Promise<ProjectWriteFileResult>;
  /** Run a build argv in the room's bound repo (no shell). */
  runProjectBuild: (
    crewId: string,
    channelId: string,
    argv: string[],
    timeoutMs?: number,
  ) => Promise<ProjectBuildResult>;
  /** Serve a relative build output folder inside the room's bound repo. */
  publishProjectBuild: (
    crewId: string,
    channelId: string,
    slug: string,
    outputDir: string,
  ) => Promise<HotStartResult>;
  /** Serve this device's local replica for a slug (designated/convention dir). */
  startHotBuild: (
    crewId: string,
    slug: string,
    dir?: string,
    channelId?: string,
    outputDir?: string,
  ) => Promise<HotStartResult>;
  /** Stop serving a slug's local replica (closes server + watcher). */
  stopHotBuild: (crewId: string, slug: string) => Promise<HotResult>;
  /** Content-hash buildId of this device's local replica for a slug. */
  hashHotBuild: (
    crewId: string,
    slug: string,
    dir?: string,
    channelId?: string,
    outputDir?: string,
  ) => Promise<HotHashResult>;
  /** Designated/active status for a slug (no path, no URL). */
  getHotBuildStatus: (crewId: string, slug: string) => Promise<HotStatus>;
  /** Subscribe to settled local build changes ({crewId, slug, buildId}). */
  onHotChanged: (handler: (changed: HotChanged) => void) => () => void;
  /** Local stdio MCP server: initialize + list tools (explicit click only). */
  /** Drop a `netFetch` request by its `requestId`; absent on older shells. */
  netFetchCancel?: (requestId: string) => Promise<void>;
  mcpStdioTools: (args: {
    command: string;
    timeoutMs?: number;
  }) => Promise<McpStdioToolsResult>;
  /** Local stdio MCP server: call one tool (explicit click only). */
  mcpStdioCall: (args: {
    command: string;
    name: string;
    arguments?: Record<string, unknown>;
    timeoutMs?: number;
  }) => Promise<McpStdioCallResult>;
  /** Owner-only LAN whisper intake (external agents -> ElevenLabs speech). */
  getWhisperIntake: () => Promise<WhisperIntakeStatus>;
  setWhisperIntake: (opts: {
    enabled: boolean;
    port: number;
  }) => Promise<WhisperIntakeStatus>;
  regenerateWhisperToken: () => Promise<WhisperIntakeStatus>;
  onWhisperJob: (handler: (job: WhisperIntakeJob) => void) => () => void;
  getPendingWhispers: () => Promise<WhisperIntakeJob[]>;
  ackWhisper: (id: string) => Promise<boolean>;
  /** Per-room Cloudflare Worker whisper config (URL + per-user token). */
  getCloudWhisper: (room: string) => Promise<CloudWhisperConfigStatus>;
  setCloudWhisper: (
    room: string,
    opts: { enabled: boolean; url: string; token: string },
  ) => Promise<CloudWhisperConfigStatus>;
  /** Persist a bounded chat image data URL locally; returns a crew-image:// ref. */
  saveChatImage: (dataUrl: string) => Promise<ChatImageSaveResult>;
  /** A picture linked in chat, fetched by main on a click; absent on older shells. */
  loadPictureLink?: (url: string) => Promise<PictureLinkResult>;
  /** Delete local chat image files not referenced by the given refs. */
  pruneChatImages: (
    refs: string[],
  ) => Promise<{ ok: boolean; removed: number }>;
  /** Save an image via one native Save dialog; resolves ok/canceled/error. */
  saveImageAs: (args: {
    dataUrl: string;
    name?: string;
  }) => Promise<{ ok: boolean; canceled?: boolean; error?: string }>;
  /** Write text to the OS clipboard via the main process. */
  copyText: (text: string) => Promise<boolean>;
  /** Seal a connection secret with OS-backed safeStorage; null if unavailable. */
  sealSecret: (plain: string) => string | null;
  /** Unseal a stored connection secret; null on failure/unavailable. */
  unsealSecret: (sealed: string) => string | null;
  /** Read-only AnySkill GitHub/Gitea skill library status (no token/path). */
  getSkillLibrary: () => Promise<SkillLibraryStatus>;
  /** Save skill library settings; token is sealed in the main process. */
  saveSkillLibrary: (input: SkillLibrarySaveInput) => Promise<SkillLibraryResult>;
  /** Sync the skill index from the configured repo/branch (explicit click). */
  syncSkillLibrary: () => Promise<SkillLibraryResult>;
  /** Read one synced skill's markdown (cached; bounded). */
  readSkill: (name: string) => Promise<SkillReadResult>;
};

export type SkillLibraryProvider = "github" | "gitea";

export type SkillSummary = {
  name: string;
  description: string;
  category: string;
  path: string;
  files?: string[];
};

export type SkillLibraryStatus = {
  enabled: boolean;
  /** True when the built-in 3-skill demo library is active. */
  demo: boolean;
  provider: SkillLibraryProvider;
  /** Gitea server origin (empty for GitHub). */
  giteaBase: string;
  repo: string;
  branch: string;
  hasToken: boolean;
  commitSha: string | null;
  syncedAt: number | null;
  skills: SkillSummary[];
  cached: boolean;
};

export type SkillLibrarySaveInput = {
  enabled: boolean;
  provider?: SkillLibraryProvider;
  /** Gitea server origin, e.g. http://gitea.local:3000. */
  giteaBase?: string;
  repo: string;
  branch: string;
  token?: string;
  clearToken?: boolean;
  /** Activate the built-in demo skills (no repo/token needed). */
  demo?: boolean;
};

export type SkillLibraryResult =
  | { ok: true; status: SkillLibraryStatus }
  | { ok: false; error: string; code?: string; status?: SkillLibraryStatus };

export type SkillReadResult =
  | {
      ok: true;
      name: string;
      category: string;
      description: string;
      text: string;
      truncated?: boolean;
      commitSha: string;
    }
  | { ok: false; error: string };

export type ProjectBranch = {
  name: string;
  /** Short head (12 hex chars). */
  head: string;
  current: boolean;
};

export type ProjectBranchesResult =
  | { ok: true; branches: ProjectBranch[] }
  | { ok: false; error: string };

/** Public read-only repo status from the main process — never a path. */
export type ProjectStatus = {
  /** Directory basename (display only). */
  name: string;
  branch: string | null;
  /** Short HEAD (12 hex chars). */
  head: string;
  dirty: boolean;
  /** Tracked-file changes only (untracked files don't block sync). */
  trackedDirty: boolean;
  untracked: number;
  ahead: number | null;
  behind: number | null;
};

export type ProjectSyncOutcome =
  | "ff"
  | "rebased"
  | "up-to-date"
  | "ahead-only"
  | "conflict";

export type ProjectSyncResult =
  | { ok: true; outcome: ProjectSyncOutcome; status: ProjectStatus | null }
  | { ok: false; error: string };

export type ProjectCommitResult =
  | {
      ok: true;
      clean: boolean;
      head: string;
      subject: string;
      files: number;
      /** New files left out because they can hold passwords or keys. */
      skipped?: number;
    }
  | ProjectOpFailure;

export type ProjectPushBranchResult =
  | { ok: true; remote: string; branch: string; head: string }
  | ProjectOpFailure;

export type ProjectPullResult =
  | { ok: true; outcome: ProjectSyncOutcome; status: ProjectStatus | null }
  | ProjectOpFailure;

export type ProjectLogEntry = {
  sha: string;
  author: string;
  date: string;
  subject: string;
};

export type ProjectLogResult =
  | { ok: true; commits: ProjectLogEntry[] }
  | ProjectOpFailure;

export type ProjectPushChatImageResult =
  | {
      ok: true;
      path: string;
      branch: string;
      remote: string;
      commit: string;
      clean: boolean;
    }
  | ProjectOpFailure;

export type ProjectBranchSwitchResult =
  | { ok: true; branch: string; created: boolean; status: ProjectStatus | null }
  | ProjectOpFailure;

export type ProjectResult =
  | { ok: true; status: ProjectStatus | null }
  | { ok: false; error: string };

/** Clone repo result: cancelling the folder picker returns cancelled with no change. */
export type ProjectCloneResult =
  | { ok: true; status: ProjectStatus | null; cancelled?: boolean }
  | ProjectOpFailure;

export type NewProjectPreview = {
  ok: true;
  /** Name of the chosen base folder, or null when none can be used. */
  baseName: string | null;
  folderName: string | null;
  nameError: string | null;
  baseError: string | null;
};

export type NewProjectBaseResult =
  | { ok: true; cancelled?: boolean }
  | ProjectOpFailure;

export type NewProjectResult =
  | { ok: true; status: ProjectStatus }
  | ProjectOpFailure;

/** Failure shape shared by landing/push/fetch/verify IPC results. */
export type ProjectOpFailure = {
  ok: false;
  /** Stable refusal/error code (gitRunner/landing message table key). */
  code?: string;
  error: string;
};

export type RemoteBranch = {
  name: string;
  /** Full commit sha on the remote. */
  sha: string;
};

export type ProjectRemoteBranchesResult =
  | { ok: true; branches: RemoteBranch[] }
  | ProjectOpFailure;

export type ProjectFetchRefResult =
  | {
      ok: true;
      remote: string;
      branch: string;
      /** Local tracking ref, e.g. refs/remotes/origin/topic. */
      ref: string;
      sha: string;
    }
  | ProjectOpFailure;

export type ProjectPushTopicResult =
  | { ok: true; remote: string; topic: string; head: string }
  | ProjectOpFailure;

export type ProjectDiffFile = {
  path: string;
  insertions: number | null;
  deletions: number | null;
};

export type ProjectDiffStatResult =
  | {
      ok: true;
      base: string;
      head: string;
      files: ProjectDiffFile[];
      fileCount: number;
      filesCapped: boolean;
      insertions: number;
      deletions: number;
      summary: string;
    }
  | ProjectOpFailure;

export type ProjectCommit = {
  sha: string;
  subject: string;
  author: string;
  /** Author timestamp (epoch seconds). */
  ts: number;
};

export type ProjectCommitRangeResult =
  | { ok: true; commits: ProjectCommit[] }
  | ProjectOpFailure;

export type ProjectMergeTreeResult =
  | { ok: true; clean: boolean; conflicts: string[]; tree?: string }
  | ProjectOpFailure;

export type ProjectVerifyResult =
  | {
      ok: true;
      passed: boolean;
      exitCode: number | null;
      timedOut: boolean;
      durationMs: number;
      output: string;
      truncated: boolean;
      /** Main-process proof token required by project:land for this head. */
      verifyProof?: string;
    }
  | ProjectOpFailure;

export type ProjectLandResult =
  | {
      ok: true;
      trunk: string;
      landedSha: string;
      previousTrunkSha: string;
      alreadyLanded?: boolean;
    }
  | ProjectOpFailure;

export type ProjectDeleteBranchResult =
  | {
      ok: true;
      remote: string;
      topic: string;
      trunk: string;
      deletedSha: string;
      trunkSha: string;
    }
  | ProjectOpFailure;

export type ProjectFileEntry = {
  /** Repo-relative path using `/` separators. */
  path: string;
  type: "file" | "dir";
};

export type ProjectListFilesResult =
  | {
      ok: true;
      path: string;
      entries: ProjectFileEntry[];
      truncated: boolean;
    }
  | ProjectOpFailure;

export type ProjectReadFileResult =
  | {
      ok: true;
      path: string;
      text: string;
      /** Full file size in bytes (text may be a capped prefix). */
      bytes: number;
      truncated: boolean;
    }
  | ProjectOpFailure;

export type ProjectWriteFileResult =
  | { ok: true; path: string; bytes: number }
  | ProjectOpFailure;

export type ProjectBuildResult =
  | {
      ok: true;
      passed: boolean;
      exitCode: number | null;
      timedOut: boolean;
      durationMs: number;
      output: string;
      truncated: boolean;
    }
  | ProjectOpFailure;

/**
 * An active local hotload session. `url` carries the per-session token
 * path and is returned ONLY to this device's renderer — never logged,
 * announced, or persisted.
 */
export type HotSessionInfo = {
  url: string;
  buildId: string;
  port: number;
  name: string;
  slug: string;
  fileCount: number;
  totalBytes: number;
};

export type HotStartResult =
  | { ok: true; session: HotSessionInfo | null }
  | { ok: false; error: string };

export type HotHashResult =
  | {
      ok: true;
      buildId: string;
      name: string;
      fileCount: number;
      totalBytes: number;
    }
  | { ok: false; error: string };

export type HotResult = { ok: true } | { ok: false; error: string };

export type HotChanged = {
  crewId: string;
  slug: string;
  buildId: string;
};

export type HotStatus = {
  designated: boolean;
  active: boolean;
  name: string | null;
  buildId: string | null;
};

export type WhisperIntakeConfig = {
  enabled: boolean;
  port: number;
  token: string;
  listening: boolean;
  lanUrls: string[];
  error?: string;
};

export type WhisperIntakeStatus =
  | ({ ok: true } & WhisperIntakeConfig)
  | { ok: false; error: string };

export type WhisperIntakeJob = {
  id: string;
  text: string;
  public: boolean;
  /** Optional image data URL (agent-generated image posted to chat). */
  image?: string;
  imageName?: string;
  sender?: string;
  channelId?: string;
  ts: number;
};

export type CloudWhisperConfigStatus =
  | {
      ok: true;
      room: string;
      enabled: boolean;
      url: string;
      token: string;
    }
  | { ok: false; error: string };

export type ChatImageSaveResult =
  | { ok: true; ref: string }
  | { ok: false; error: string };

export type CrewUpdateInfo = {
  type: "available" | "downloaded" | "error";
  version: string;
  /** True for a cross-major update (manual install via releases page). */
  major?: boolean;
};

declare global {
  interface Window {
    crewDesktop?: CrewDesktop;
  }
}

export function getDesktop(): CrewDesktop | null {
  if (typeof window === "undefined") return null;
  return window.crewDesktop ?? null;
}

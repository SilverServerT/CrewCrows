import { useRef, useState } from "react";
import type {
  CrewDesktop,
  ProjectCommit,
  ProjectDiffStatResult,
  ProjectStatus,
  RemoteBranch,
} from "../lib/desktop";
import { refusalCodeToMessage } from "../lib/gitLanding";
import {
  DEFAULT_VERIFY_COMMAND,
  landingFailureMessage,
  loadVerifyCommandDraft,
  parseVerifyCommand,
  saveVerifyCommandDraft,
  verifyOutputTail,
} from "../lib/landingCommand";

type Props = {
  crewId: string;
  channelId: string;
  /** Room project verify command (used when no local draft was saved). */
  defaultVerifyCommand?: string;
  desktop: CrewDesktop;
  projectStatus: ProjectStatus | null;
  /** Refresh the repo status row after a write (push/land/delete). */
  onRefreshStatus?: () => void;
};

type ConflictCheck = {
  sha: string;
  trunkSha: string;
  clean: boolean;
  conflicts: string[];
};

type LandedState = {
  trunk: string;
  landedSha: string;
  previousTrunkSha: string;
  alreadyLanded: boolean;
  deleted: boolean;
};

type GateState = {
  remoteTopicSha: string | null;
  remoteTrunkSha: string | null;
  verifiedSha: string | null;
  verifyProof: string | null;
  conflict: ConflictCheck | null;
  landed: LandedState | null;
};

type VerifyRun = {
  sha: string;
  passed: boolean;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  output: string;
  truncated: boolean;
};

type PreviewState = {
  baseRef: string;
  headRef: string;
  diff: Extract<ProjectDiffStatResult, { ok: true }>;
  commits: ProjectCommit[];
};

type Busy =
  | "remote"
  | "check"
  | "push"
  | "preview"
  | "conflicts"
  | "verify"
  | "land"
  | "delete"
  | null;

function emptyGate(): GateState {
  return {
    remoteTopicSha: null,
    remoteTrunkSha: null,
    verifiedSha: null,
    verifyProof: null,
    conflict: null,
    landed: null,
  };
}

function shortSha(sha: string | null | undefined): string {
  if (!sha) return "—";
  return sha.length > 7 ? sha.slice(0, 7) : sha;
}

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

/**
 * Member-facing propose → verify → land panel for the bound repo clone.
 * Every op runs on THIS device through the typed desktop bridge; the
 * renderer supplies no path, URL, or shell string. Land stays disabled
 * unless a clean conflict check and a passing verify both match the
 * current remote topic head; the backend re-decides after fetching.
 */
export function LandingPanel({
  crewId,
  channelId,
  defaultVerifyCommand,
  desktop,
  projectStatus,
  onRefreshStatus,
}: Props) {
  const statusBranch = projectStatus?.branch ?? "";
  const [trunk, setTrunk] = useState("master");
  const [topic, setTopic] = useState(statusBranch);
  const [verifyDraft, setVerifyDraft] = useState(() => {
    const saved = loadVerifyCommandDraft();
    if (
      defaultVerifyCommand &&
      saved === DEFAULT_VERIFY_COMMAND
    ) {
      return defaultVerifyCommand;
    }
    return saved;
  });
  const [remoteBranches, setRemoteBranches] = useState<
    RemoteBranch[] | null
  >(null);
  const [gate, setGate] = useState<GateState>(emptyGate);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [verifyRun, setVerifyRun] = useState<VerifyRun | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [confirmLand, setConfirmLand] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const remoteLoadStartedRef = useRef(false);

  const parsedVerify = parseVerifyCommand(verifyDraft);

  // Keep the topic draft synced when the bound clone switches branches
  // (same derived-state pattern as CodePanel's saved-setting drafts).
  const [lastBranch, setLastBranch] = useState(statusBranch);
  if (statusBranch !== lastBranch) {
    setLastBranch(statusBranch);
    setTopic(statusBranch);
    setGate(emptyGate());
    setPreview(null);
    setVerifyRun(null);
    setError(null);
    setInfo(null);
    setConfirmLand(false);
    setConfirmDelete(false);
  }

  function invalidateForConfigChange() {
    setGate(emptyGate());
    setPreview(null);
    setVerifyRun(null);
    setError(null);
    setInfo(null);
    setConfirmLand(false);
    setConfirmDelete(false);
  }

  function changeTrunk(next: string) {
    if (next === trunk) return;
    setTrunk(next);
    invalidateForConfigChange();
  }

  function changeTopic(next: string) {
    if (next === topic) return;
    setTopic(next);
    invalidateForConfigChange();
  }

  function changeVerifyDraft(next: string) {
    setVerifyDraft(next);
    saveVerifyCommandDraft(next);
    setError(null);
  }

  /** Adopt a freshly-read remote topic sha, invalidating stale gate state. */
  function adoptRemoteTopic(sha: string | null) {
    setGate((prev) => {
      const changed = prev.remoteTopicSha !== sha;
      return {
        ...prev,
        remoteTopicSha: sha,
        verifiedSha: changed ? null : prev.verifiedSha,
        verifyProof: changed ? null : prev.verifyProof,
        conflict: changed ? null : prev.conflict,
        landed: changed ? null : prev.landed,
      };
    });
  }

  /** Adopt remote shas fetched from origin; invalidate stale evidence. */
  function applyRemoteShas(
    topicSha: string | null,
    trunkSha: string | null,
  ) {
    setGate((prev) => {
      const topicChanged = prev.remoteTopicSha !== topicSha;
      const trunkChanged = prev.remoteTrunkSha !== trunkSha;
      return {
        remoteTopicSha: topicSha,
        remoteTrunkSha: trunkSha,
        verifiedSha: topicChanged ? null : prev.verifiedSha,
        verifyProof: topicChanged ? null : prev.verifyProof,
        conflict:
          topicChanged || trunkChanged ? null : prev.conflict,
        landed: topicChanged ? null : prev.landed,
      };
    });
  }

  async function readRemote(
    topicName: string,
    trunkName: string,
    fetch: boolean,
  ): Promise<
    | {
        ok: true;
        branches: RemoteBranch[];
        topicSha: string | null;
        trunkSha: string | null;
      }
    | { ok: false; message: string }
  > {
    const listed = await desktop.listRemoteBranches(crewId, channelId, "origin");
    if (!listed.ok) {
      return { ok: false, message: landingFailureMessage(listed) };
    }
    const branches = listed.branches;
    setRemoteBranches(branches);
    const topicEntry = branches.find((b) => b.name === topicName);
    const trunkEntry = branches.find((b) => b.name === trunkName);
    let topicSha = topicEntry?.sha ?? null;
    let trunkSha = trunkEntry?.sha ?? null;
    if (fetch) {
      if (topicEntry) {
        const fetched = await desktop.fetchRef(
          crewId,
          channelId,
          "origin",
          topicName,
        );
        if (!fetched.ok) {
          return { ok: false, message: landingFailureMessage(fetched) };
        }
        topicSha = fetched.sha;
      }
      if (trunkEntry) {
        const fetched = await desktop.fetchRef(
          crewId,
          channelId,
          "origin",
          trunkName,
        );
        if (!fetched.ok) {
          return { ok: false, message: landingFailureMessage(fetched) };
        }
        trunkSha = fetched.sha;
      }
    }
    return { ok: true, branches, topicSha, trunkSha };
  }

  async function loadRemoteList() {
    if (busy !== null) return;
    setBusy("remote");
    setError(null);
    try {
      const listed = await desktop.listRemoteBranches(crewId, channelId, "origin");
      if (!listed.ok) {
        setError(landingFailureMessage(listed));
        return;
      }
      setRemoteBranches(listed.branches);
    } catch {
      setError(landingFailureMessage({ ok: false, code: "fetch-failed" }));
    } finally {
      setBusy(null);
    }
  }

  async function handleCheckTopic() {
    const t = topic.trim();
    const tr = trunk.trim();
    if (!t || !tr) {
      setError("Enter a topic branch and a trunk branch first.");
      return;
    }
    setBusy("check");
    setError(null);
    setInfo(null);
    try {
      const remote = await readRemote(t, tr, true);
      if (!remote.ok) {
        setError(remote.message);
        return;
      }
      applyRemoteShas(remote.topicSha, remote.trunkSha);
      if (remote.topicSha) {
        setInfo(
          `Checked origin/${t} at ${shortSha(remote.topicSha)}` +
            (remote.trunkSha
              ? ` · trunk origin/${tr} at ${shortSha(remote.trunkSha)}`
              : ` · trunk ${tr} is not on origin`),
        );
      } else {
        setInfo(
          `Origin has no branch ${t} yet — push the topic before verify/land.`,
        );
      }
    } catch {
      setError("Couldn't refresh remote info — nothing was changed.");
    } finally {
      setBusy(null);
    }
  }

  async function handlePushTopic() {
    const t = topic.trim();
    if (!t) {
      setError("Enter a topic branch first.");
      return;
    }
    setBusy("push");
    setError(null);
    setInfo(null);
    try {
      const result = await desktop.pushTopic(crewId, channelId, "origin", t);
      if (!result.ok) {
        setError(landingFailureMessage(result));
        return;
      }
      setGate((prev) => ({
        remoteTopicSha: result.head,
        remoteTrunkSha: prev.remoteTrunkSha,
        verifiedSha: null,
        verifyProof: null,
        conflict: null,
        landed: null,
      }));
      setRemoteBranches((prev) => {
        const next = (prev ?? []).filter((b) => b.name !== result.topic);
        next.push({ name: result.topic, sha: result.head });
        next.sort((a, b) => a.name.localeCompare(b.name));
        return next;
      });
      setPreview(null);
      setVerifyRun(null);
      setConfirmLand(false);
      setConfirmDelete(false);
      setInfo(
        `Pushed ${result.topic} → ${result.remote} at ${shortSha(result.head)}. Verify this head before landing.`,
      );
      onRefreshStatus?.();
    } catch {
      setError(landingFailureMessage({ ok: false, code: "push-failed" }));
    } finally {
      setBusy(null);
    }
  }

  async function handlePreview() {
    const t = topic.trim();
    const tr = trunk.trim();
    if (!t || !tr) {
      setError("Enter a topic branch and a trunk branch first.");
      return;
    }
    setBusy("preview");
    setError(null);
    setInfo(null);
    try {
      const remote = await readRemote(t, tr, true);
      if (!remote.ok) {
        setError(remote.message);
        return;
      }
      applyRemoteShas(remote.topicSha, remote.trunkSha);
      const baseRef = remote.trunkSha ? `origin/${tr}` : tr;
      const headRef = remote.topicSha ? `origin/${t}` : t;
      const diff = await desktop.diffStat(crewId, channelId, baseRef, headRef);
      if (!diff.ok) {
        setError(landingFailureMessage(diff));
        return;
      }
      const commits = await desktop.commitRange(crewId, channelId, baseRef, headRef);
      if (!commits.ok) {
        setError(landingFailureMessage(commits));
        return;
      }
      setPreview({
        baseRef,
        headRef,
        diff,
        commits: commits.commits,
      });
    } catch {
      setError("Couldn't preview changes — nothing was changed.");
    } finally {
      setBusy(null);
    }
  }

  async function handleCheckConflicts() {
    const t = topic.trim();
    const tr = trunk.trim();
    if (!t || !tr) {
      setError("Enter a topic branch and a trunk branch first.");
      return;
    }
    setBusy("conflicts");
    setError(null);
    setInfo(null);
    try {
      const remote = await readRemote(t, tr, true);
      if (!remote.ok) {
        setError(remote.message);
        return;
      }
      applyRemoteShas(remote.topicSha, remote.trunkSha);
      if (!remote.topicSha) {
        setError(
          landingFailureMessage({ ok: false, code: "ref-not-found" }),
        );
        return;
      }
      if (!remote.trunkSha) {
        setError(
          `Trunk ${tr} isn't on origin — choose the trunk branch that exists remotely.`,
        );
        return;
      }
      setGate((prev) => ({ ...prev, conflict: null }));
      const result = await desktop.mergeTreeCheck(
        crewId,
        channelId,
        remote.topicSha,
        remote.trunkSha,
      );
      if (!result.ok) {
        setError(landingFailureMessage(result));
        return;
      }
      setGate((prev) => ({
        ...prev,
        conflict: {
          sha: remote.topicSha as string,
          trunkSha: remote.trunkSha as string,
          clean: result.clean,
          conflicts: result.conflicts,
        },
      }));
    } catch {
      setError("Couldn't run the conflict check — nothing was changed.");
    } finally {
      setBusy(null);
    }
  }

  async function handleVerify() {
    const t = topic.trim();
    if (!t) {
      setError("Enter a topic branch first.");
      return;
    }
    const parsed = parseVerifyCommand(verifyDraft);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    saveVerifyCommandDraft(verifyDraft);
    setBusy("verify");
    setError(null);
    setInfo(null);
    try {
      const listed = await desktop.listRemoteBranches(crewId, channelId, "origin");
      if (!listed.ok) {
        setError(landingFailureMessage(listed));
        return;
      }
      setRemoteBranches(listed.branches);
      const entry = listed.branches.find((b) => b.name === t);
      if (!entry) {
        adoptRemoteTopic(null);
        setError(
          `Topic ${t} isn't on origin yet — push it first so verify runs against the proposed head.`,
        );
        return;
      }
      const fetched = await desktop.fetchRef(crewId, channelId, "origin", t);
      if (!fetched.ok) {
        setError(landingFailureMessage(fetched));
        return;
      }
      const sha = fetched.sha;
      adoptRemoteTopic(sha);
      setGate((prev) => ({
        ...prev,
        verifiedSha: null,
        verifyProof: null,
      }));
      const result = await desktop.runVerify(
        crewId,
        channelId,
        parsed.argv,
        parsed.timeoutMs,
        sha,
      );
      if (!result.ok) {
        setError(landingFailureMessage(result));
        return;
      }
      const passed =
        result.passed === true &&
        result.timedOut !== true &&
        result.exitCode === 0;
      setVerifyRun({
        sha,
        passed,
        exitCode: result.exitCode,
        timedOut: result.timedOut,
        durationMs: result.durationMs,
        output: result.output,
        truncated: result.truncated,
      });
      setGate((prev) => ({
        ...prev,
        remoteTopicSha: sha,
        verifiedSha:
          passed && prev.remoteTopicSha === sha ? sha : null,
        verifyProof:
          passed &&
          prev.remoteTopicSha === sha &&
          typeof result.verifyProof === "string"
            ? result.verifyProof
            : null,
      }));
    } catch {
      setError(
        landingFailureMessage({ ok: false, code: "verify-failed" }),
      );
    } finally {
      setBusy(null);
    }
  }

  const conflictFresh =
    gate.conflict !== null &&
    gate.remoteTopicSha !== null &&
    gate.remoteTrunkSha !== null &&
    gate.conflict.sha === gate.remoteTopicSha &&
    gate.conflict.trunkSha === gate.remoteTrunkSha;
  const conflictCleanFresh = conflictFresh && gate.conflict?.clean === true;
  const conflictStale =
    gate.conflict !== null && !conflictFresh && gate.landed === null;
  const verifyFresh =
    verifyRun !== null &&
    gate.remoteTopicSha !== null &&
    verifyRun.sha === gate.remoteTopicSha &&
    gate.verifiedSha === gate.remoteTopicSha &&
    gate.verifyProof !== null &&
    verifyRun.passed === true;
  const verifyStale =
    verifyRun !== null &&
    gate.remoteTopicSha !== null &&
    verifyRun.sha !== gate.remoteTopicSha;
  const readyToLand =
    gate.landed === null &&
    gate.remoteTopicSha !== null &&
    gate.remoteTrunkSha !== null &&
    conflictCleanFresh &&
    verifyFresh;

  async function handleLand() {
    const t = topic.trim();
    const tr = trunk.trim();
    const expected = gate.remoteTopicSha;
    const proof = gate.verifyProof;
    if (!t || !tr || !expected) {
      setError("Check the topic and trunk branches first.");
      setConfirmLand(false);
      return;
    }
    if (!readyToLand || !proof) {
      setError(
        "Landing needs a clean conflict check and a passing verify for the current topic head.",
      );
      setConfirmLand(false);
      return;
    }
    setBusy("land");
    setError(null);
    setInfo(null);
    try {
      const result = await desktop.landTopic(
        crewId,
        channelId,
        "origin",
        t,
        tr,
        expected,
        proof,
      );
      if (!result.ok) {
        setError(landingFailureMessage(result));
        setConfirmLand(false);
        return;
      }
      setGate((prev) => ({
        ...prev,
        remoteTrunkSha: result.landedSha,
        landed: {
          trunk: result.trunk,
          landedSha: result.landedSha,
          previousTrunkSha: result.previousTrunkSha,
          alreadyLanded: result.alreadyLanded === true,
          deleted: false,
        },
      }));
      setRemoteBranches((prev) => {
        if (!prev) return prev;
        const next = prev.map((b) =>
          b.name === result.trunk
            ? { ...b, sha: result.landedSha }
            : b,
        );
        if (!next.some((b) => b.name === result.trunk)) {
          next.push({ name: result.trunk, sha: result.landedSha });
          next.sort((a, b) => a.name.localeCompare(b.name));
        }
        return next;
      });
      setConfirmLand(false);
      onRefreshStatus?.();
    } catch {
      setError(landingFailureMessage({ ok: false, code: "git-failed" }));
      setConfirmLand(false);
    } finally {
      setBusy(null);
    }
  }

  async function handleDeleteRemote() {
    const t = topic.trim();
    const tr = trunk.trim();
    if (!t || !tr) {
      setError("Enter a topic branch and a trunk branch first.");
      setConfirmDelete(false);
      return;
    }
    setBusy("delete");
    setError(null);
    setInfo(null);
    try {
      const result = await desktop.deleteRemoteBranch(
        crewId,
        channelId,
        "origin",
        t,
        tr,
      );
      if (!result.ok) {
        setError(landingFailureMessage(result));
        setConfirmDelete(false);
        return;
      }
      setGate((prev) =>
        prev.landed
          ? {
              ...prev,
              landed: { ...prev.landed, deleted: true },
            }
          : prev,
      );
      setRemoteBranches((prev) =>
        prev ? prev.filter((b) => b.name !== result.topic) : prev,
      );
      setConfirmDelete(false);
      setInfo(
        `Deleted remote branch origin/${result.topic} (was merged into ${result.trunk} at ${shortSha(result.trunkSha)}).`,
      );
      onRefreshStatus?.();
    } catch {
      setError(landingFailureMessage({ ok: false, code: "push-failed" }));
      setConfirmDelete(false);
    } finally {
      setBusy(null);
    }
  }

  if (!projectStatus) {
    return (
      <div className="landing-panel landing-panel--unbound">
        <span className="landing-hint">
          Bind a project to land topics
        </span>
      </div>
    );
  }

  const landed = gate.landed;
  const working = busy !== null;
  const topicTrim = topic.trim();
  const trunkTrim = trunk.trim();

  return (
    <details
      className="landing-panel"
      onToggle={(event) => {
        if (
          event.currentTarget.open &&
          !remoteLoadStartedRef.current
        ) {
          remoteLoadStartedRef.current = true;
          void loadRemoteList();
        }
      }}
    >
      <summary className="landing-summary">
        Landing (verified gate)
        {landed ? (
          <span className="landing-summary__pill landing-ok">
            ✓ Landed {shortSha(landed.landedSha)}
          </span>
        ) : readyToLand ? (
          <span className="landing-summary__pill landing-ok">
            ✓ Ready to land
          </span>
        ) : (
          <span className="landing-summary__pill">
            Needs conflict check + verify
          </span>
        )}
      </summary>

      <div className="landing-body">
        <div className="landing-config">
          <label className="field">
            <span>Trunk branch</span>
            <input
              type="text"
              list="landing-trunk-options"
              value={trunk}
              onChange={(event) => changeTrunk(event.target.value)}
              aria-label="Trunk branch"
              autoComplete="off"
              spellCheck={false}
              placeholder="master"
            />
          </label>
          <datalist id="landing-trunk-options">
            {remoteBranches?.map((branch) => (
              <option key={branch.name} value={branch.name} />
            ))}
          </datalist>
          <label className="field">
            <span>Topic branch</span>
            <input
              type="text"
              value={topic}
              onChange={(event) => changeTopic(event.target.value)}
              aria-label="Topic branch"
              autoComplete="off"
              spellCheck={false}
              placeholder={
                projectStatus.branch
                  ? "agent/you/topic"
                  : "Pick a branch first (detached HEAD)"
              }
            />
          </label>
          <label className="field landing-config__verify">
            <span>Verify command (runs on this device, 180s timeout)</span>
            <input
              type="text"
              value={verifyDraft}
              onChange={(event) =>
                changeVerifyDraft(event.target.value)
              }
              aria-label="Verify command"
              autoComplete="off"
              spellCheck={false}
              placeholder="npm test"
            />
          </label>
        </div>

        {!parsedVerify.ok ? (
          <p className="landing-error" role="alert">
            {parsedVerify.error}
          </p>
        ) : (
          <p className="landing-hint">
            Runs argv only (no shell) in a scratch worktree of this
            topic: {parsedVerify.argv.join(" ")}
          </p>
        )}

        {remoteBranches !== null ? (
          <div className="landing-remote">
            <span className="landing-remote__label">
              origin branches:
            </span>
            {remoteBranches.length === 0 ? (
              <span className="landing-hint">none found</span>
            ) : (
              <>
                {remoteBranches.slice(0, 12).map((branch) => (
                  <button
                    key={branch.name}
                    type="button"
                    className="btn btn--ghost landing-remote__chip"
                    onClick={() => changeTrunk(branch.name)}
                    aria-label={`Use ${branch.name} as trunk`}
                    title={`Use ${branch.name} as trunk`}
                  >
                    {branch.name} · {shortSha(branch.sha)}
                  </button>
                ))}
                {remoteBranches.length > 12 ? (
                  <span className="landing-hint">
                    +{remoteBranches.length - 12} more
                  </span>
                ) : null}
              </>
            )}
          </div>
        ) : null}

        <div className="landing-actions">
          <button
            type="button"
            className="btn btn--ghost"
            aria-label="Check topic"
            disabled={working || !topicTrim || !trunkTrim}
            onClick={() => void handleCheckTopic()}
          >
            {busy === "check" ? "Checking…" : "Check topic"}
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            aria-label="Push topic"
            disabled={working || !topicTrim}
            onClick={() => void handlePushTopic()}
          >
            {busy === "push" ? "Pushing…" : "Push topic"}
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            aria-label="Preview changes"
            disabled={working || !topicTrim || !trunkTrim}
            onClick={() => void handlePreview()}
          >
            {busy === "preview" ? "Loading diff…" : "Preview changes"}
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            aria-label="Check conflicts"
            disabled={working || !topicTrim || !trunkTrim}
            onClick={() => void handleCheckConflicts()}
          >
            {busy === "conflicts"
              ? "Checking conflicts…"
              : "Check conflicts"}
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            aria-label="Run verify"
            disabled={working || !topicTrim || !parsedVerify.ok}
            onClick={() => void handleVerify()}
          >
            {busy === "verify" ? "Running verify…" : "Run verify"}
          </button>
          {landed ? null : confirmLand ? (
            <>
              <span className="landing-confirm">
                Land {topicTrim} ({shortSha(gate.remoteTopicSha)})
                → origin/{trunkTrim}? Fast-forward only, never forced.
              </span>
              <button
                type="button"
                className="btn btn--primary"
                aria-label="Land topic"
                disabled={working || !readyToLand}
                onClick={() => void handleLand()}
              >
                {busy === "land" ? "Landing…" : "Confirm land"}
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                disabled={working}
                onClick={() => setConfirmLand(false)}
              >
                Cancel
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn btn--primary"
              aria-label="Land topic"
              disabled={working || !readyToLand}
              onClick={() => setConfirmLand(true)}
            >
              Land to {trunkTrim || "trunk"}
            </button>
          )}
        </div>

        <div className="landing-gate" aria-label="Landing gate status">
          <span
            className={`landing-check ${
              conflictCleanFresh ||
              (gate.landed !== null && gate.conflict?.clean === true)
                ? "landing-ok"
                : conflictStale
                  ? "landing-warn"
                  : ""
            }`}
          >
            {conflictCleanFresh
              ? `✓ Conflicts clear vs origin/${trunkTrim}`
              : gate.landed !== null && gate.conflict?.clean === true
                ? "✓ Conflict check was clean"
                : conflictStale
                  ? "Conflict check is stale — re-run it"
                  : gate.conflict && !gate.conflict.clean
                    ? "✗ Conflicts found"
                    : "○ Conflict check pending"}
          </span>
          <span
            className={`landing-check ${
              verifyFresh
                ? "landing-ok"
                : verifyStale
                  ? "landing-warn"
                  : ""
            }`}
          >
            {verifyFresh
              ? `✓ Verify passed at ${shortSha(gate.remoteTopicSha)}`
              : verifyStale
                ? `Verify ran on older head ${shortSha(verifyRun?.sha)} — re-run verify`
                : verifyRun && !verifyRun.passed
                  ? `✗ Verify failed at ${shortSha(verifyRun.sha)}`
                  : "○ Verify pending"}
          </span>
          <span
            className={`landing-check ${
              readyToLand ? "landing-ok" : ""
            }`}
          >
            {landed
              ? `✓ Landed ${shortSha(landed.landedSha)}`
              : readyToLand
                ? "✓ Ready to land"
                : "Land locked until both checks match the topic head"}
          </span>
        </div>

        {error ? (
          <p className="landing-error" role="alert">
            {error}
          </p>
        ) : null}
        {info ? (
          <p className="landing-info" role="status">
            {info}
          </p>
        ) : null}

        {gate.conflict && !gate.conflict.clean ? (
          <div className="landing-result landing-result--bad">
            <p className="landing-result__title">
              {refusalCodeToMessage("conflict")}
            </p>
            {gate.conflict.conflicts.length > 0 ? (
              <ul className="landing-files">
                {gate.conflict.conflicts
                  .slice(0, 20)
                  .map((file) => (
                    <li key={file}>{file}</li>
                  ))}
                {gate.conflict.conflicts.length > 20 ? (
                  <li>
                    +{gate.conflict.conflicts.length - 20} more
                  </li>
                ) : null}
              </ul>
            ) : null}
          </div>
        ) : null}

        {preview ? (
          <div className="landing-result">
            <p className="landing-result__title">
              {preview.diff.summary ||
                `${preview.diff.fileCount} files changed`}{" "}
              <span className="landing-hint">
                ({preview.baseRef} → {preview.headRef})
              </span>
            </p>
            <div className="landing-scroll">
              <ul className="landing-files">
                {preview.diff.files.map((file) => (
                  <li key={file.path}>
                    <span className="landing-file-path">
                      {file.path}
                    </span>
                    <span className="landing-file-stat">
                      {file.insertions === null
                        ? "—"
                        : `+${file.insertions}`}{" "}
                      {file.deletions === null
                        ? ""
                        : `-${file.deletions}`}
                    </span>
                  </li>
                ))}
                {preview.diff.filesCapped ? (
                  <li className="landing-hint">
                    Showing {preview.diff.files.length} of{" "}
                    {preview.diff.fileCount} files
                  </li>
                ) : null}
              </ul>
              {preview.commits.length > 0 ? (
                <ul className="landing-commits">
                  {preview.commits.map((commit) => (
                    <li key={commit.sha}>
                      <code>{commit.sha.slice(0, 7)}</code>{" "}
                      {commit.subject}
                      <span className="landing-hint">
                        {" "}
                        — {commit.author}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="landing-hint">
                  No commits between these refs.
                </p>
              )}
            </div>
          </div>
        ) : null}

        {verifyRun ? (
          <div
            className={`landing-result ${
              verifyRun.passed
                ? "landing-result--ok"
                : "landing-result--bad"
            }`}
          >
            <p className="landing-result__title">
              {verifyRun.passed
                ? "✓ Verify passed"
                : verifyRun.timedOut
                  ? "✗ Verify timed out — not a pass"
                  : "✗ Verify failed"}{" "}
              at {shortSha(verifyRun.sha)} · exit{" "}
              {verifyRun.exitCode === null
                ? "—"
                : verifyRun.exitCode}{" "}
              · {formatDuration(verifyRun.durationMs)}
              {verifyStale ? " · stale head — re-run" : ""}
            </p>
            {verifyRun.output.trim() ? (
              <pre className="landing-pre">
                {verifyOutputTail(verifyRun.output)}
                {verifyRun.truncated ? "\n…output truncated" : ""}
              </pre>
            ) : (
              <p className="landing-hint">No output captured.</p>
            )}
          </div>
        ) : null}

        {landed ? (
          <div className="landing-result landing-result--ok">
            <p className="landing-result__title">
              {landed.alreadyLanded
                ? `✓ Trunk origin/${landed.trunk} already contains ${shortSha(landed.landedSha)}`
                : `✓ Landed ${shortSha(landed.landedSha)} to origin/${landed.trunk} (was ${shortSha(landed.previousTrunkSha)})`}
            </p>
            {!landed.deleted ? (
              confirmDelete ? (
                <div className="landing-actions">
                  <span className="landing-confirm">
                    Delete remote branch origin/{topicTrim}? Only
                    allowed because it is merged into the trunk.
                  </span>
                  <button
                    type="button"
                    className="btn btn--ghost"
                    aria-label="Delete remote topic branch"
                    disabled={working}
                    onClick={() => void handleDeleteRemote()}
                  >
                    {busy === "delete"
                      ? "Deleting…"
                      : "Confirm delete"}
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost"
                    disabled={working}
                    onClick={() => setConfirmDelete(false)}
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="landing-actions">
                  <button
                    type="button"
                    className="btn btn--ghost"
                    aria-label="Delete remote topic branch"
                    disabled={working}
                    onClick={() => setConfirmDelete(true)}
                  >
                    Delete remote topic branch
                  </button>
                </div>
              )
            ) : (
              <p className="landing-hint">
                Remote topic branch origin/{topicTrim} deleted.
              </p>
            )}
          </div>
        ) : null}
      </div>
    </details>
  );
}

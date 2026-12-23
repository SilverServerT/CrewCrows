import { useEffect, useState, type FormEvent } from "react";
import {
  getDesktop,
  type SkillLibraryStatus,
} from "../lib/desktop";

const ANY_SKILL_CREATE_URL = "https://github.com/lanyijianke/AnySkill/generate";
const GITHUB_TOKEN_CREATE_URL =
  "https://github.com/settings/personal-access-tokens/new";

/**
 * Optional read-only GitHub skill library (AnySkill-compatible repo format).
 * Clear setup flow: repo + optional private-repo token, Save & sync, preview
 * discovered skills. Token stays in main-process safeStorage; never displayed.
 */
export function SkillLibrarySettings() {
  const desktop = getDesktop();
  const [status, setStatus] = useState<SkillLibraryStatus | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [repo, setRepo] = useState("");
  const [branch, setBranch] = useState("main");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const applyStatus = (next: SkillLibraryStatus) => {
    setStatus(next);
    setEnabled(next.enabled);
    setRepo(next.repo);
    setBranch(next.branch || "main");
    setToken("");
  };

  useEffect(() => {
    if (!desktop) return;
    let alive = true;
    void desktop
      .getSkillLibrary()
      .then((next) => {
        if (!alive) return;
        applyStatus(next);
      })
      .catch(() => {
        if (!alive) return;
        setError("Couldn't load skill library settings.");
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desktop]);

  if (!desktop) {
    return (
      <p className="connections__hint">
        Skill library sync needs the desktop app. Skills are optional — add
        one on the device that runs your AI agent.
      </p>
    );
  }

  const skills = status?.skills ?? [];
  const connected = Boolean(status?.enabled && (status?.commitSha || status?.demo));

  const saveAndSync = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const cleanRepo = repo.trim();
    if (enabled && !cleanRepo) {
      setError(
        "Add a GitHub repo like owner/my-skills before enabling the skill library.",
      );
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const input = {
        enabled,
        repo: cleanRepo,
        branch: branch.trim() || "main",
        ...(token.trim() ? { token: token.trim() } : {}),
      };
      const saved = await desktop.saveSkillLibrary(input);
      if (!saved.ok) {
        if (saved.status) setStatus(saved.status);
        setError(saved.error);
        setBusy(false);
        return;
      }
      if (!saved.status.repo) {
        applyStatus(saved.status);
        setNotice("Saved.");
        setBusy(false);
        return;
      }
      const synced = await desktop.syncSkillLibrary();
      if (!synced.ok) {
        if (synced.status) applyStatus(synced.status);
        setError(synced.error);
        setBusy(false);
        return;
      }
      applyStatus(synced.status);
      const count = synced.status.skills.length;
      if (!synced.status.enabled) {
        setNotice(
          count > 0
            ? `Saved off — synced ${count} skill${count === 1 ? "" : "s"}. Turn on Enable to let shared agents use them.`
            : "Saved off — no skills in the index yet.",
        );
      } else {
        setNotice(
          count > 0
            ? `Synced ${count} skill${count === 1 ? "" : "s"}.`
            : "Connected — no skills in the index yet.",
        );
      }
    } catch {
      setError("Couldn't save the skill library settings.");
    }
    setBusy(false);
  };

  const refresh = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const synced = await desktop.syncSkillLibrary();
      if (!synced.ok) {
        if (synced.status) applyStatus(synced.status);
        setError(synced.error);
      } else {
        applyStatus(synced.status);
        const count = synced.status.skills.length;
        setNotice(
          count > 0
            ? `Refreshed — ${count} skill${count === 1 ? "" : "s"} available.`
            : "Refreshed — no skills in the index yet.",
        );
      }
    } catch {
      setError("Couldn't refresh the skill library.");
    }
    setBusy(false);
  };

  const tryDemo = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await desktop.saveSkillLibrary({
        enabled: true,
        repo: status?.repo || "",
        branch: status?.branch || "main",
        demo: true,
      });
      if (!saved.ok) {
        if (saved.status) setStatus(saved.status);
        setError(saved.error);
      } else {
        applyStatus(saved.status);
        setNotice(
          "Demo skills loaded — shared agents in Build Rooms on this device can list and read them now.",
        );
      }
    } catch {
      setError("Couldn't load the demo skills.");
    }
    setBusy(false);
  };

  const removeToken = async () => {
    if (busy || !status?.hasToken) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await desktop.saveSkillLibrary({
        enabled: status.enabled,
        repo: status.repo,
        branch: status.branch || "main",
        clearToken: true,
      });
      if (!saved.ok) {
        setError(saved.error);
      } else {
        applyStatus(saved.status);
        setNotice(
          "Saved token removed. Public repos still work; private repos need a new token to sync.",
        );
      }
    } catch {
      setError("Couldn't remove the saved token.");
    }
    setBusy(false);
  };

  const commitShort = status?.commitSha ? status.commitSha.slice(0, 7) : null;
  const syncedLabel = status?.syncedAt
    ? new Date(status.syncedAt).toLocaleString()
    : null;
  const skillList =
    skills.length > 0 ? (
      <ul className="skill-library__list" aria-label="Available skills">
        {skills.map((skill) => (
          <li key={skill.name} className="skill-library__item">
            <div className="skill-library__item-head">
              <span className="skill-library__name">{skill.name}</span>
              {skill.category ? (
                <span className="connections__chip connections__chip--tag">
                  {skill.category}
                </span>
              ) : null}
            </div>
            {skill.description ? (
              <p className="connections__meta">{skill.description}</p>
            ) : null}
          </li>
        ))}
      </ul>
    ) : null;

  return (
    <div className="connections skill-library">
      <p className="connections__hint">
        Optional reusable AI playbooks from a GitHub repo in{" "}
        <strong>AnySkill</strong> format. When enabled, shared agents in Build
        Rooms on this device can list and read skills on demand. Read-only:
        CrewCrows never uploads, edits, or runs scripts from your skill repo.
      </p>

      {!status && !error ? (
        <p className="connections__meta">Loading skill library settings…</p>
      ) : null}

      {!status?.demo ? (
        <div className="skill-library__demo">
          <div>
            <strong>Just exploring?</strong> Try three built-in demo skills —
            no GitHub repo or token needed.
          </div>
          <button
            type="button"
            className="btn btn--ghost room-create__btn"
            onClick={() => void tryDemo()}
            disabled={busy}
          >
            Try demo skills
          </button>
        </div>
      ) : null}

      <details className="skill-library__guide">
        <summary>How to set up a skill repo (3 steps)</summary>
        <ol className="skill-library__steps">
          <li>
            Create a private skill repo from the AnySkill template (
            <a
              href={ANY_SKILL_CREATE_URL}
              target="_blank"
              rel="noreferrer"
            >
              Create skill repo ↗
            </a>
            ). Add skills under <code>skills/&lt;name&gt;/SKILL.md</code>.
          </li>
          <li>
            For a private repo, create a fine-grained token scoped to{" "}
            <strong>only that repo</strong> with{" "}
            <strong>Contents: Read-only</strong> (
            <a
              href={GITHUB_TOKEN_CREATE_URL}
              target="_blank"
              rel="noreferrer"
            >
              Create token ↗
            </a>
            ). Public repos need no token.
          </li>
          <li>
            Tick <strong>Enable</strong>, paste the repo below, and click{" "}
            <strong>Save &amp; sync</strong>. Agents get a compact catalog and
            load full skill instructions only when they ask for one.
          </li>
        </ol>
      </details>

      <form
        className="skill-library__form"
        aria-label="Skill library settings"
        onSubmit={(e) => void saveAndSync(e)}
      >
        <label className="audio-filter">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
          />
          <span>
            Enable skill library for shared agents on this device
          </span>
        </label>

        <div className="skill-library__row">
          <label className="field">
            <span>GitHub repo (owner/repo)</span>
            <input
              aria-label="Skill repo"
              value={repo}
              onChange={(e) => setRepo(e.target.value)}
              placeholder="yourname/my-skills"
              maxLength={201}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <label className="field skill-library__branch">
            <span>Branch</span>
            <input
              aria-label="Skill branch"
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
              placeholder="main"
              maxLength={128}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
        </div>

        <label className="field">
          <span>
            GitHub token (optional — private repos only)
          </span>
          <input
            type="password"
            aria-label="Skill repo token"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder={
              status?.hasToken
                ? "Token saved — leave blank to keep"
                : "github_pat_… (not needed for public repos)"
            }
            maxLength={500}
            autoComplete="off"
            spellCheck={false}
          />
          <span className="connections__meta">
            Fine-grained token with <strong>Contents: Read-only</strong> for
            this repo only. Stored encrypted on this device; never shown again,
            shared with peers, or sent anywhere except github.com.
          </span>
        </label>

        {status?.hasToken ? (
          <div className="skill-library__token-row">
            <span className="connections__chip connections__chip--ok">
              Token saved on this device
            </span>
            <button
              type="button"
              className="btn btn--ghost room-create__btn"
              onClick={() => void removeToken()}
              disabled={busy}
            >
              Remove saved token
            </button>
          </div>
        ) : null}

        {error ? (
          <p className="gate__error" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="connections__meta skill-library__notice" role="status">
            {notice}
          </p>
        ) : null}

        <div className="skill-library__actions">
          <button
            type="submit"
            className="btn btn--primary room-create__btn"
            disabled={busy}
          >
            {busy
              ? repo.trim()
                ? "Saving & syncing…"
                : "Saving…"
              : repo.trim()
                ? "Save & sync"
                : "Save"}
          </button>
          {status?.repo ? (
            <button
              type="button"
              className="btn btn--ghost room-create__btn"
              onClick={() => void refresh()}
              disabled={busy}
              title="Fetch the latest index.json and skill list from GitHub"
            >
              {busy ? "Syncing…" : "Refresh skills"}
            </button>
          ) : null}
        </div>
      </form>

      <div className="skill-library__status" role="status" aria-live="polite">
        {!status ? null : status.demo ? (
          <>
            <p className="connections__meta skill-library__connected">
              <span className="connections__chip connections__chip--ok">
                {status.enabled ? "Demo" : "Demo · off"}
              </span>{" "}
              <strong>
                {skills.length} sample skill{skills.length === 1 ? "" : "s"}
              </strong>{" "}
              · built-in demo library · no GitHub needed
            </p>
            <p className="connections__hint">
              Try asking a shared agent in a Build Room to use one of these
              skills (e.g. “read the code-review skill and review my last
              commit”). Connect a GitHub repo below and click{" "}
              <strong>Save &amp; sync</strong> to replace the demo with your own
              skills.
            </p>
            {skillList}
          </>
        ) : !status.repo ? (
          <p className="connections__hint">
            Not set up yet — add a repo above to connect a skill library.
          </p>
        ) : !status.enabled ? (
          <p className="connections__hint">
            <strong>Off</strong> · {status.repo}
            {status.skills.length > 0
              ? ` · ${status.skills.length} skill${status.skills.length === 1 ? "" : "s"} cached`
              : ""}
            . Shared agents won't see skills until you enable it and save.
          </p>
        ) : connected ? (
          <>
            <p className="connections__meta skill-library__connected">
              <span className="connections__chip connections__chip--ok">
                Connected
              </span>{" "}
              <strong>
                {skills.length} skill{skills.length === 1 ? "" : "s"}
              </strong>{" "}
              · {status.repo}
              {status.branch ? ` @ ${status.branch}` : ""}
              {commitShort ? ` · commit ${commitShort}` : ""}
              {syncedLabel ? ` · synced ${syncedLabel}` : ""}
            </p>
            {skills.length > 0 ? (
              skillList
            ) : (
              <p className="connections__hint">
                Connected, but the repo has no skills in <code>index.json</code>{" "}
                yet. Push a skill folder so AnySkill's GitHub Action rebuilds
                the index, then click <strong>Refresh skills</strong>.
              </p>
            )}
          </>
        ) : (
          <p className="connections__hint">
            Saved <strong>{status.repo}</strong> but not synced yet — click{" "}
            <strong>{busy ? "Saving & syncing…" : "Refresh skills"}</strong>{" "}
            to fetch the skill list.
          </p>
        )}
      </div>
    </div>
  );
}

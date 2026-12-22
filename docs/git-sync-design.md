# Per-device local git sync — design doc

Status: **design only, not implemented.** Companions: `docs/agent-contract.md` (principles §1, invite descriptor §2, `crewLivePresence` §3.2, merge-back §6) and `docs/TECHNICAL.md` (storage §3, rigs §10, invites §17). Each device binds **its own local clone**, reports real `HEAD`/branch/dirty as display-only presence, and (later phase) fast-forwards its own clone on explicit click. No peer is ever asked to run, fetch, or switch anything.

Ground truth today (verified): `crewLivePresence` is `{from,topic,head,state}` (`src/lib/livePreview.ts:172`) with `head` always `""` (built empty at `src/components/AppShell.tsx:436`, `:1349`, `:1509`). `parseCrewLivePresence` (`livePreview.ts:232`) rebuilds via `buildCrewLivePresence` (`:195`) copying only the four known fields — extra keys are never read, never throw; that is the back-compat hook §3 relies on. The invite descriptor (`project.repoUrl/defaultBranch`, contract §2) is **proposed, not built** — `CrewInvitePayload` (`src/lib/crews.ts:413`) has no `project`, `payloadFromObject` (`:450`) drops unknown keys; git sync must work without it (§1.2). IPC is narrow named methods only (`electron/main.cjs` `registerIpc()` `:425`, `electron/preload.cjs` `screen:*`, typed in `src/lib/desktop.ts`). Peer chips render in `src/components/CodePanel.tsx:84` as `from · @topic · head · state` — the surface extended here.

Non-goals (all phases): clone, commit, push, merge/rebase/stash pull, submodule updates, diffs, PR awareness, peer-triggered anything. Sync = fetch + fast-forward only.

## 1. UX flow

### 1.1 Bind a local repo (per crew, per device)

- In a `code` channel, `CodePanel` gains a "Local repo (this device only)" row below the presence chips. In a browser build (`getDesktop()` null) it renders one inert line, "Local git needs the desktop app" (mirroring screen-share gating in AppShell); no IPC attempted.
- **Choose local repo…** calls narrow `pickProjectRepo(crewId)` (§3). Main opens `dialog.showOpenDialog` (`openDirectory`) in its own process; the renderer never types a path. Cancel = no-op. The pick must be a worktree root (§2.2); a subdirectory pick gets "Pick the repo root (the folder containing `.git`)".
- On success the row shows, locally only: basename (full path tooltip OK — never leaves device), `branch · short-head · clean/dirty · ↑ahead/↓behind vs upstream`, plus **Refresh / Change… / Unbind**. Unbind removes bind records (§3.2), touches no files.
- One bind per crew in v1 (`crewId`-keyed). Multiple `code` channels/topics in a crew share it; presence `topic` still differs. Per-topic binds: open question (§6).
- The bind lives in this device's profile (`userData` + `localStorage` mirror). It is **never** written to invites, `crew.crews.v1`, presence, chat, exports, or logs.

### 1.2 Invite descriptor interaction

- When contract §2 lands (separate change), an invite carries `project.repoUrl` + `project.defaultBranch` only — no paths, no credentials.
- If the crew has a descriptor and this device has no bind, the row shows "This crew's project: ‹repoUrl›", **Open** only on explicit click via the existing external-link path (Connections rule, TECHNICAL §17). `repoUrl` is **never** a fetch/clone argument; `defaultBranch` is at most a hint ("invite suggests `main`"), never an auto-checkout.
- No descriptor ⇒ picker binding works identically. Git sync does not depend on §2 landing first.

### 1.3 Real presence head

- AppShell keeps in-memory `ProjectGitStatus` (§2.3) for the active crew's bind and builds self-presence from it: full `head` hex, `branch`, `dirty`, `ahead`/`behind` (§3.3). The three `head:""` sites above are replaced by one builder + one sender.
- Read-only introspection runs on: bind/unbind, crew switch, entering a `code` channel, preview-settings save, window focus (throttled ≥10s, single-flight), manual **Refresh**, post-sync. **No interval polling** (§2) — `ahead`/`behind` are honestly "vs last-fetched upstream" until P2 fetches. UI tooltip says so.
- Re-send only when `(topic,head,branch,dirty,ahead,behind)` changes (plus existing room-join re-announce); a `lastSent` ref dedupes focus storms.
- No bind ⇒ envelope exactly as today (`head:""`, no new fields); unbound devices are indistinguishable from current clients.

### 1.4 Chips in CodePanel ("behind / different head")

Base chip text stays (`CodePanel.tsx:84`). A pure, tested helper in `livePreview.ts` derives a suffix per peer, comparing against *self* status:

| Condition (same `topic` as self, both heads non-empty) | Chip suffix |
|---|---|
| peer `head` == self `head` (exact, or ≥7-char prefix either way) | `· same head` |
| heads differ, self `behind>0` (vs own upstream — local fact) | `· you're behind ↓N` |
| heads differ, `ahead>0`, `behind==0` | `· you're ahead ↑N` |
| heads differ, `ahead==behind==0` | `· different head` |
| peer `branch` present, ≠ self branch | `· peer on ‹branch›` |
| peer `dirty===true` | `· peer dirty` (warning style) |

Compare only when `peer.topic===self.topic` (both non-empty); empty/v1 peer head or unbound self ⇒ neutral chip as today — never invent a difference. Peer `ahead`/`behind` are **never** used for comparison (sender-relative); the actionable fact is always self-vs-own-upstream. Values render as React text; nothing is fetched/opened/executed from a chip. Self row adds local-only detail never broadcast: untracked note, upstream name, last-checked time.

### 1.5 Sync button (P2, per device)

- On the **own** Local-repo row only — never on a peer chip, never in response to presence. Label `Sync ↓N` when last-known `behind>0`, else plain `Sync` (a stale `behind==0` proves nothing about the live remote — only the fetch step knows, §1.4 ex. 2); disabled with reason only when *locally* refused (`dirty`/`detached`/`diverged`/`in-progress`, §2.3). Renderer enablement is advisory; main re-decides (§2).
- Click ⇒ inline confirm row: "Fetch `‹remote›`, then fast-forward if behind. Hooks in this repo may run (post-merge)." One confirm covers the whole §2.5 sequence (fetch→re-decide→merge — no second round-trip): if the fetch finds nothing new the row resolves "Up to date" with no merge; if behind>0 it fast-forwards and the result notice reports the count merged. First sync per bind requires the hooks acknowledgement (§4). Cancel before confirm ⇒ nothing fetched.
- Confirm ⇒ `syncProjectRepo(crewId)` ⇒ mapped notice (success: new short head; refusal: fixed reason, §2.4). Success re-introspects + re-announces presence so peers converge to "same head".

Worked examples (two devices, same crew/topic):

1. Both bound, both on `main` at `abc1234`, clean: each chip reads
   `‹name› · @‹topic› · abc1234… · current · same head`. No buttons
   enabled beyond Refresh. This is the steady state the whole
   feature optimizes for — silence.
2. B commits + pushes (outside CrewAiCrows) and refreshes: B's
   presence `head` advances; A still shows `abc1234…` with no
   suffix, because A has not fetched — A honestly does not know it
   is behind yet (§1.3). A clicks **Refresh** — wait, Refresh is
   read-only and still cannot know: `behind` is vs *last-fetched*
   upstream. Only **Sync** (fetch step) discovers it. So A's row
   shows `Sync` enabled-but-unlabelled-by-count, or `Up to date
   (last fetched ‹time›)` — wording must not claim live-remote
   knowledge P1 does not have. Confirm ⇒ fetch reveals ↓2 ⇒
   main re-decides post-fetch (still ff-eligible) and merges in
   the same call; result notice reports "fast-forwarded ↓2" (§2.5).
3. A has uncommitted edits: A's row shows `dirty — sync paused`;
   Sync disabled *before* any fetch temptation, chip on B shows
   `peer dirty`. A commits/stashes in their terminal, Refresh,
   then Sync proceeds. Nothing was stashed by the app, ever.
4. A is on detached `abc1234` (bisecting): row shows `detached
   HEAD`; Sync refuses `detached`; presence sends `branch`
   absent, B's chip can still compare heads. P3 `switch` is the
   only offered remedy, explicit branch chosen by A.

## 2. Main-process git runner

New `electron/gitRunner.cjs`: pure parsers + decision function (unit-testable without Electron) wrapped by an `execFile` runner. `registerIpc()` gains only the §3.1 channels.

### 2.1 Execution discipline

- `execFile("git", argv, {shell:false, windowHide:true})`; argv arrays built in main only. Renderer supplies at most `crewId` (P3: a branch string main re-validates). No shell, no concatenation, no free-form args.
- Global prefix every call: `["--no-pager","-c","credential.helper=","-c","core.pager=false","-c","protocol.ext.allow=never","-C",repoPath,…]`, plus `--no-optional-locks` on reads so introspection never writes the index.
- Allowlisted subcommands — nothing else:

  | Purpose | argv (after prefix) |
  |---|---|
  | head | `rev-parse --verify HEAD` |
  | branch | `symbolic-ref --short -q HEAD` (exit≠0 ⇒ detached) |
  | dirty | `status --porcelain=v1 --untracked-files=normal` |
  | upstream | `rev-parse --abbrev-ref --symbolic-full-name @{upstream}` |
  | ahead/behind | `rev-list --left-right --count HEAD...@{upstream}` |
  | git dir | `rev-parse --git-dir` (in-progress checks) |
  | fetch (P2) | `fetch --quiet --no-tags <remoteName>` |
  | fast-forward (P2) | `merge --ff-only --no-edit @{upstream}` |
  | branches (P3) | `branch --format=%(refname:short)` |
  | switch (P3) | `switch --quiet <validatedBranch>` |

- Timeouts: reads 5s, fetch 60s, merge/switch 30s (kill on expiry, fail closed). Caps: `maxBuffer` 64KiB reads / 256KiB fetch+merge (output discarded, never forwarded); a capped `status` yields `dirty:true`, never clean. Single-flight per repo: concurrent sync/status ⇒ `{ok:false,code:"busy"}`, no queued git processes on one `.git`.
- Env scrubbed, not blindly inherited: drop `GIT_DIR,GIT_WORK_TREE,GIT_INDEX_FILE,GIT_OBJECT_DIRECTORY,GIT_ALTERNATE_OBJECT_DIRECTORIES,GIT_COMMON_DIR,GIT_NAMESPACE,GIT_SSH_COMMAND,GIT_ASKPASS,SSH_ASKPASS`; set `GIT_TERMINAL_PROMPT=0`. Keep `PATH`/`HOME` (find `git`/`ssh`, user's ssh-agent). Auth is delegated to OS ssh-agent/external tooling — app stores **no** git token (§3.2); private-HTTPS needing interactive auth fails closed generically.

### 2.2 Path validation

- Sole path source is the main-process picker (§1.1). Handlers take `crewId`, look up the canonical path in the main-process bind record (§3.2), never accept a renderer path.
- Bind: `realpath` the pick; must exist, be a directory, contain `.git` (dir, or file for linked worktrees); `rev-parse --show-toplevel` must equal the pick (v1).
- Every call: re-`realpath`, require equality with stored canonical + `.git` present, else `not-a-repo` (symlink swaps fail closed). Runs use `-C` with no `cwd`, so stray `GIT_DIR` env cannot redirect ops.

### 2.3 Introspection result and refusal matrix

Sequential (one lock): head+branch+status+upstream+counts ⇒

```
head: full hex (/^[0-9a-f]{40,64}$/ else "")   branch: string|null (null=detached/unborn)
dirty: tracked porcelain>0   untracked: any "??" (local-only, never broadcast)
ahead/behind: int|null (null=no upstream)   upstream: string|null (local-only)
inProgress: MERGE_HEAD|rebase-merge|rebase-apply|CHERRY_PICK_HEAD exists in git dir
```

Presence `dirty` = tracked **or** untracked (any porcelain line); sync decisions use tracked-only (untracked doesn't block ff of tracked files; git refuses overwrite itself ⇒ mapped `dirty`). Refusals evaluated after P2's fetch, against fresh counts:

| Condition | Introspect (P1) | Fetch (P2.1) | ff-merge (P2.2) | switch (P3) |
|---|---|---|---|---|
| no bind / not picked / no `.git` | `not-a-repo` | refuse | refuse | refuse |
| clean, on branch, upstream, behind=0 | ok | ok | no-op "up to date" | ok |
| clean, behind>0, ahead=0 | ok | ok | **ff-merge** | ok |
| untracked only | ok | ok | **ff allowed** | refuse (v1 conservative) |
| tracked dirty | ok (`dirty`) | ok | refuse `dirty` | refuse `dirty` |
| ahead>0, behind=0 | ok | ok | no-op "local commits" | ok |
| ahead>0 & behind>0 | ok | ok | refuse `diverged` | refuse `diverged` |
| detached HEAD | ok (`branch:null`) | ok | refuse `detached` | ok (branch named) |
| no upstream | ok (counts null) | refuse `no-upstream` | refuse | ok (local branch) |
| in-progress op | ok | refuse writes | refuse `in-progress` | refuse `in-progress` |
| `git` ENOENT | `git-missing` | refuse | refuse | refuse |

### 2.4 Error mapping

Handlers resolve (never reject) `{ok:true,status}` or `{ok:false,code,message}`, `code ∈ not-bound|not-a-repo|dirty|diverged|ahead-only|detached|no-upstream|in-progress|fetch-failed|merge-failed|git-missing|timeout|busy|invalid-branch`. `message` is a fixed user-safe string per code ("Uncommitted changes on this device — commit or stash them outside CrewAiCrows, then retry."). Raw stderr is **never** returned/logged (may carry credential URLs, paths, filenames); main logs code+subcommand only.

### 2.5 Sync sequence (P2; fetch→decide→merge, one lock)

1. Resolve bind (§2.2); refuse `not-a-repo`/`git-missing`.
2. Introspect; refuse writes on `inProgress` (before fetch —
   fetching during a rebase is legal git, but v1 refuses all
   writes to keep one mental model: nothing moves mid-op).
3. `fetch --quiet --no-tags <remoteName>` (60s). Failure ⇒
   `fetch-failed`, stop. Fetch *does* update remote-tracking
   refs on later-refusal paths — intended (counts get honest),
   and it never touches worktree/index/HEAD.
4. Re-introspect; run pure `decideSync(status)` (§2.3 rows):
   refuse `dirty|diverged|detached|no-upstream|in-progress`,
   no-op `ahead-only`/up-to-date, proceed `behind>0,ahead==0`.
   Untracked-only proceeds (tracked-dirty is the gate).
5. Renderer confirm already happened (§1.5) — main does **not**
   re-ask, but step 4's fresh `behind` count is returned in the
   pre-merge notice if it grew since the click. (Simpler v1
   alternative: confirm *after* step 3 via a two-phase IPC —
   rejected: two round-trips + half-synced state for no gain;
   counts changing mid-click are still ff-only-safe.)
6. `merge --ff-only --no-edit @{upstream}` (30s). Failure ⇒
   `merge-failed`; git's own refusal leaves HEAD unmoved for
   `--ff-only`, but step 7 re-introspects regardless and the
   returned status is ground truth, not an assumption.
7. Re-introspect; resolve `{ok:true,status}` (even if a hook
   changed files — status reports reality). Renderer §1.5.

## 3. IPC, storage, presence v2

### 3.1 Preload / `desktop.ts` (narrow, named — no generic exec/ipc)

| Method | Channel | Args → result |
|---|---|---|
| `pickProjectRepo(crewId)` | `project:pick` | crewId → `{canceled:true}` \| `{repoPath}` (+ §2.2 validation, first introspect) |
| `clearProjectRepo(crewId)` | `project:clear` | crewId → `boolean` |
| `getProjectStatus(crewId)` | `project:status` | crewId → `ProjectGitStatus` \| error result (P1) |
| `syncProjectRepo(crewId)` | `project:sync` | crewId → sync result (P2 only) |
| `listProjectBranches(crewId)` | `project:branches` | → `string[]` (P3 only) |
| `checkoutProjectBranch(crewId,branch)` | `project:checkout` | → result (P3 only) |

`crewId` validated in main (string ≤128, crews-id charset) before lookup. P3 `branch` must match §3.3 charset **and** appear in main's own `branch` listing fetched in the same call — renderer-invented names refused. `desktop.ts` gains `ProjectGitStatus`/`ProjectSyncResult`; call sites guard `getDesktop()` null. Channels added per phase (§5), not upfront.

Renderer-side types (`src/lib/desktop.ts`, P1 subset first):

```ts
export type ProjectGitStatus = {
  head: string;                 // full hex, "" if none/unborn
  branch: string | null;        // null = detached
  dirty: boolean;               // tracked porcelain non-empty
  untracked: boolean;           // local-only, never broadcast
  ahead: number | null;         // null = no upstream
  behind: number | null;
  upstream: string | null;      // local-only, e.g. "origin/main"
  inProgress: boolean;
};
export type ProjectResult =
  | { ok: true; status: ProjectGitStatus }
  | { ok: false; code: string; message: string };  // §2.4 codes
```

Note `repoPath` appears in IPC results **only** on this device's
own picker return — it is not a field of status, sync results, or
any wire envelope.

### 3.2 Storage: `crew.projectbind.v1` (tokens: none)

Renderer mirror, load-validated like `crew.livepreview.v1` (invalid ⇒ unbound, never throw; unknown keys ignored — a smuggled `token` drops by construction):

```json
{ "v": 1, "byCrewId": { "<crew-id>": { "repoPath": "/home/<user>/…/project", "remoteName": "origin", "hooksAck": true } } }
```

Caps: `repoPath` ≤4096; `remoteName` `/^[A-Za-z0-9._-]{1,64}$/` (default `origin`; fetch names only this, §4). Authoritative copy is main-process `userData/projectbinds.json` (precedent `window.json`, `electron/main.cjs:76`), written **only** by pick/clear handlers; on disagreement main wins, renderer re-reads status from main. Absent key ⇒ unbound ⇒ inert, presence as today. No token key exists for git (vs `crew.whisper.token.v1`) — auth stays with ssh-agent/OS tooling.

### 3.3 Presence envelope v2 + back-compat

Core `{from,topic,head,state}` unchanged; optional additions, sender-computed locally in main (§2.3):

```json
{ "from", "topic", "head", "state", "branch": "feat/x", "dirty": false, "ahead": 0, "behind": 2 }
```

`branch` ≤128, `/^[A-Za-z0-9][A-Za-z0-9._/-]*$/`, no `..`, absent when detached. `dirty` boolean. `ahead`/`behind` ints 0..999999, absent without upstream; receivers never recompute a peer's counts. Parse fail-soft **per field**: core invalid ⇒ drop envelope (as today); invalid optional ⇒ drop just it. `state` enum unchanged (`livePreview.ts:161`) — git dirtiness never overloads it. No `v` field; presence-of-field is the versioning (Principle 5).

Back-compat verified: old client on v2 runs `parseCrewLivePresence` (`livePreview.ts:232`) reading only core fields ⇒ silently ignores optionals, shows full-hex `head` via today's 12-char `formatHead`. New client on v1 gets `undefined` optionals ⇒ neutral chips (§1.4). Tests pin both directions (§5).

### 3.4 Sender-identity caveat

`from` is display name (`session.displayName`), keyed `from`+`topic`. The VDO `sendData` pipe is unauthenticated — any member can craft `crewLivePresence` with any name/head/counts (TECHNICAL §11 no IP identity; §17 no sender-trust). Threats: false "behind/dirty" pressure, self-row impersonation, chip spam. Mitigations within scope: presence is display-only/advisory — Sync enablement and refusal derive from **this device's own post-fetch git counts**, never a peer head, so a spoof costs at most a wasted user-clicked ff-only fetch; caps/drop-invalid bound spam; ephemeral in-memory only (Principle 6); peer values are inert text. Signed presence (device keys) is the deferred passkey-track answer (§11), out of scope here.

## 4. Security invariants

1. **Remote never triggers sync/exec/capture.** Presence handler (`src/lib/vdo.ts:539`) only sets React state. No "please sync" envelope kind; git IPC referenced only from AppShell/CodePanel user-action handlers (grep gate, §5).
2. **Sync = user click on the owning device**, behind §1.5 confirm, touching only that device's recorded bind.
3. **Fetch uses the repo's configured remote only**: argv names bind's `remoteName`; no URL argv ever; invite `repoUrl` never a fetch/clone source. (A repo configured by its owner to point elsewhere is the owner's config; fetch only reads refs.)
4. **Hooks will run — warned, not suppressed.** `fetch` runs none; `merge --ff-only` may run `post-merge`, P3 `switch` may run `post-checkout`, from the user's own clone (`.git/hooks`/`core.hooksPath`). §1.5 warning + first-use `hooksAck` is the control; silently disabling hooks would change user repo semantics.
5. **Secrets/paths never leave the device.** Presence: hex/branch/booleans/counts only — no path, filename, remote URL/host. Errors mapped (§2.4). No token exists to leak. `.gitignore` unchanged: feature writes nothing into a bound repo except git's own P2+ ops; rig clones live in `/tmp/opencode` (§5).
6. **Fail closed:** unknown crewId, path mismatch, capped/malformed git output, timeout ⇒ refuse/no-op notice, never a guessed write.

## 5. Phased rollout

Common gates (contract §6): `npm test`+lint green; parser tests all shapes; additive compat vs pre-change build; two-client rig for visible behavior; `TECHNICAL.md` §3/§17 + contract status in same change; each phase separate/revertible.

Rig recipe (TECHNICAL §10): isolated `HOME=/tmp/opencode/crewtest-home` (A) / `crewtest2-home` (B), Xvfb `:99` (`CREW_OZONE=x11`), Vite **5199** generic env, Electron CDP **9231/9234**, `--mute-audio`, fake media. **Never** 9226/5173, owner's profile/camera; check `uptime` first. Git rig: scratch bare remote + `cloneA`/`cloneB` in `/tmp/opencode/gitsync-rig/` (local-path remote, offline). **Never bind this repo in a rig** — P2+ writes must never touch others' uncommitted work.

### P1 — Read-only introspection + real presence + chips

Files: `electron/gitRunner.cjs` (new: parsers, §2.3 status, runner), `electron/main.cjs` (pick/clear/status, `projectbinds.json`), `electron/preload.cjs`, `src/lib/desktop.ts`, `src/lib/projectBind.ts`(+test), `src/lib/livePreview.ts`(+test), `CodePanel.tsx`, `AppShell.tsx` (replace `head:""` sites), `src/index.css`, docs.

Tests: v2 parse/build both directions (invalid optional dropped, core invalid rejected, v1 parses); `projectBind` round-trip/malformed-drop/no-token; chip helper every §1.4 row; `gitRunner` pure parsers (porcelain tracked/untracked/capped, rev-list, hex/branch validation) in `electron/gitRunner.test.cjs`; grep audit — no handler accepts renderer path/argv, no shell.

Rig proof: A/B bind `cloneA`/`cloneB`; A's chip on B shows real short head+branch; dirty file in A ⇒ B sees `peer dirty` after Refresh/focus; untracked-only ⇒ B dirty, A row says untracked; pre-change-build client joins, ignores v2 fields; browser build inert, zero IPC. Assert repo contents unchanged (and index mtime, thanks to `--no-optional-locks`).

Merge-back: additive envelope ⇒ upstreamable alone once §6 `crewLivePresence` gates pass; picker+read-only git in main flagged as review surface.

### P2 — Stacked-topics sync button (supersedes ff-only trunk sync)

Decision (owner-approved direction, 2026-12-22): sync follows the **stacked-topics** model — Ship topics' semantics on jj-compatible git primitives — instead of everyone fast-forwarding one trunk clone:

- Each peer works a **topic stack**: with `jj`, anonymous change stacks off any commit (stable change IDs survive rewrites — presence carries the change ID, not a rebase-fragile SHA); with plain git, a topic branch `agent/<name>/<topic>` with the same UX. Both are just git objects on the configured remote, so both toolchains interoperate.
- **Sync = fetch → re-decide → replay stack** (`jj rebase` descendants, or `git rebase <upstream>` on the topic branch; ff merge only when the topic *is* the upstream branch). §1.5/§2.5's ff-only sequence is the special case where the stack is empty. Refusal matrix (§2.3) gains: stack base diverged ⇒ rebase attempt records conflicts (jj) or stops at first conflicted commit with worktree preserved (git) — sync never force-resolves, the paused/conflict state surfaces in presence (`state: paused-conflict`) and chips, mirroring Ship's paused vocabulary.
- Landing stays a separate, verified step: merge queue / test gate before a topic lands on the shared trunk (the server-side equivalent of Ship's `--follow=verified`; §2.5's "one lock" becomes per-repo.) Presence `ahead/behind` counts are always vs the topic's upstream, honestly stale until fetch (§4).
- Why not wait for Ship: spikes proved the pinned build has no follow/sync/editor fan-out (see spike reports); jj/git stacks deliver the same room UX today, and if Ship's semantic (definition-level) merge lands later it drops in behind the same presence/IPC contract.

Files: `gitRunner.cjs` (decideSync stack-aware, fetch/rebase/ff), `main.cjs` (`project:sync`), `preload.cjs`, `desktop.ts`, `CodePanel.tsx` (sync row/confirm/notice), `AppShell.tsx` (post-sync re-introspect/re-announce), `index.css`, tests, docs.

Tests: `decideSync` exhaustive over §2.3 + stack rows (empty-stack ff, stack rebase clean, stack rebase conflict ⇒ paused, diverged/detached/dirty/in-progress refused); renderer advisory mapping per code; fake-exec runner test (fetch argv fixed/no URL, rebase/merge never attempted on refusal, timeout≠success).

Rig proof: B commits on trunk + its topic; A clean stack ⇒ Sync fetches, rebases, chip → "same head"/stack depth; conflict case pauses with both worktrees intact. Live refusals: dirty A; diverged stack; detached A; ahead-only A (no-op). Spoof check: CDP-injected fake presence "behind 99" enables nothing; Sync acts only on A's post-fetch counts.

Merge-back: first write/exec surface — needs explicit upstream conversation; if declined, P2 stays fork-only (P1 still upstreamable).

### P3 — Topic branch switching (implemented 2026-12-22)

As built: `listBranches`/`switchBranch` in `electron/gitRunner.cjs`
(same-call membership re-validation, tracked-dirty/in-progress
refusals, detached→named allowed, current-branch no-op, hooks not
suppressed), `project:branches`/`project:switch` IPC, CodePanel
branch list with topic-match suggestion (`suggestBranchForTopic`).
Temp-repo integration checks cover clean switch, dirty refusal,
unknown/invalid branch, detached recovery, in-progress and
untracked-collision refusals (`node --test electron/gitRunner.check.cjs`).

Files: `gitRunner.cjs` (branches/switch), main (`project:branches`/`checkout`), preload/desktop, `CodePanel.tsx` (picker fed by main listing; topic-slug one-click suggestion only if branch exists), tests, docs.

Tests: branch charset + same-call membership re-validation (`-`-leading/`..`/invented refused); switch refusal rows; switching never creates a branch.

Rig proof: A switches to existing topic branch (scratch `post-checkout` hook runs — proves §4 warning real; then remove hook), B sees new branch; dirty/untracked-collision switches refused intact; detached start can switch to a named branch.

Merge-back: only after P2 proven daily; fork-only caveat as P2.

## 6. Open questions for the owner

1. **Auth/hosting:** SSH (`origin` + ssh-agent) assumed? Design disables credential helpers, so private-HTTPS-only ⇒ `fetch-failed`. Accept, or opt-in to keep helpers?
2. **Dirty UX:** hard refusal (designed) vs in-app stash/commit later. Broadcast untracked as `dirty`, or tracked-only?
3. **Monorepo/submodules:** one superproject-root bind, never recurse submodules — confirm. Ever per-topic binds (multiple repos per crew)?
4. **`defaultBranch` ≠ upstream branch:** chips key off the upstream-tracking branch only (designed); invite suggestion is decoration — confirm.
5. **Hooks:** ack once per bind (designed) vs per operation? Any synced repo whose `post-merge` deploys?
6. **Topic = branch convention** for P3 (slug names an existing local branch), or always manual picking?
7. **Windows:** Git-for-Windows `git`/`ssh` on PATH for all users, or extra PATH diagnostic beyond `git-missing`?

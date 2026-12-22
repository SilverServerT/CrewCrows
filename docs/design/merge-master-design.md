# Merge Master AI — design: a crew agent that owns landings

**Status:** design only (read-only mission; no repo files edited).
**Date:** 2026-12-22.
**Premise (verified, not assumed):** there is **no landing loop today**. The audit
(`/tmp/opencode/git-landing-ux.md:11-19`) found no commit/push/create-branch/propose/verify/land
anywhere in `src/` or `electron/` (only test-rig pushes in
`electron/gitRunner.check.cjs`), and the "verified gate" in
`docs/git-sync-design.md:262-263` ("merge queue / test gate … the server-side equivalent of
Ship's `--follow=verified`") is prose with no implementing file. This doc designs the
merge-master agent **on top of** the audit's L0–L3 landing loop — it does not replace it.
Where the audit already decided something (ff-only land, local verify config, landing cards
as `crewLanding` chat rows), this doc builds on it and says so.

Companions: `/tmp/opencode/git-landing-ux.md` (audit + L0–L3 plan + 5 open decisions),
`docs/git-sync-design.md` (stacked topics, refusal matrix, bind/presence), and
`/tmp/opencode/connections-design.md` (adapters/secrets, esp. §C.3 OpenCode P3).

---

## 0. Verified current state (code evidence, 2026-12-22)

| Fact | Evidence |
|---|---|
| Git write surface today = fetch + ff-merge + rebase(+abort) + switch only. Exports: `introspect, parse*, detectInProgress, decideSync, syncRepo, listBranches, switchBranch` | `electron/gitRunner.cjs:400` (`fetch --quiet --no-tags <remote-from-upstream>`), `:429` (`merge --ff-only --no-edit @{upstream}`), `:443,454` (rebase / rebase --abort), `:555` (`switch -- <branch>`); exports `:568-580` |
| Fixed-argv discipline: `execFile("git", …, {shell:false})`, timeouts reads 10s/fetch 60s/merge+switch 30s, 1 MiB cap, `GIT_TERMINAL_PROMPT=0`, raw stderr never escapes (fixed `SYNC_MESSAGES`) | `gitRunner.cjs:17-24,59-96,30-51` |
| Pure decision precedent: `decideSync` (in-progress > dirty > detached > no-upstream) is unit-testable pure logic wrapped by the runner | `gitRunner.cjs:304-325` |
| Bind: path lives **only** in main-process `userData/projectbinds.json`; renderer gets display status, never a path. IPC: `project:pick/status/sync/branches/switch/unbind` | `electron/main.cjs:520-543,548-671`; `src/lib/desktop.ts:41-55` |
| Error codes are stripped at the IPC boundary (`{ok:false, error:string}`) and the message table is duplicated in main (already drifting) — audit gap #6 | `desktop.ts:91-97`; `main.cjs:580-599` vs `gitRunner.cjs:30-51` |
| Sync button only renders when last-fetched `behind > 0`; Refresh never fetches | `src/components/CodePanel.tsx:236-238` (audit §1.2) |
| Remote branches never listed (locals only, `refs/heads/`); peer topic branches can't be checked out from UI — audit gap #8 | `gitRunner.cjs:508-516` |
| Agent jobs: `crewAgentJob`/`crewAgentResult` envelopes, caps prompt ≤8192 / result ≤16384 / hops ≤3, bounded dedupe, channel-visible by design | `src/lib/agentJobs.ts:124-126,135-160,367-392` |
| Agent-share opt-in is **receiver-side, default OFF**, exact agent-name match, optional crew restriction, jobs execute **only on the sharer's device**, one-at-a-time serial chain, re-announced every 15s | `agentJobs.ts:17-25,41-63`; `src/components/AppShell.tsx:956-1048` (`executeAgentJob` :956-1026, serial chain :1043-1045, 15s re-announce :1031-1038) |
| Execution today is **Ollama-only**, even for `kind:"agent"` connections: `POST {base}/api/chat`, `stream:false, think:false`, 120s cap, fixed safe error codes | `src/lib/agentExec.ts:37-66,103-112`; called unconditionally at `AppShell.tsx:975-979` after kind+name+crew checks (`:960-965`) |
| Connections registry: kinds `web\|api\|ws\|bot\|llm\|agent\|mcp`; entry has **no credential fields**; additive `templateId`; secrets live in a separate key `crew.connections.secrets.v1`, fetched at call time | `src/lib/connections.ts:18-40,129-134`; `src/lib/connectionSecrets.ts:14,109-115` |
| Templates now exist (P1 of connections-design landed) incl. OpenCode (`kind:"agent"`, `exec:"opencode"`, Basic `opencode`), but exec is **probe-only**: "in P1 every template is probe/fetch-models only — no template implies runnable" | `src/lib/connectionTemplates.ts:12-13,34,180-190` |
| ⚠️ Runnable-list today is kind-based (`llm\|agent`), **not** runner-based — selecting an OpenCode/cloud template as shared agent would misroute to the Ollama runner | `src/components/AgentShareSettings.tsx:21-23` vs `connectionTemplates.ts:34` (`exec` field unused for gating today) |
| Presence is still v1 (`{from,topic,head,state}`, `paused-conflict` exists in the enum but no sender sets it); branch/dirty/ahead/behind optionals designed but not sent | audit §1.5; `src/lib/livePreview.ts:195` |
| Agent-status pipe (`crewAgentStatus`, kinds thinking/working/tool/done/error, ephemeral, display-only) is the precedent for announcing "the merge master is working" | `src/lib/agentStatus.ts:1-18,93-99` |

Two consequences fall out immediately and shape §4: **(a)** a merge-master brain must gate on
*runner availability* (`template.exec` resolvable to a real runner), never on connection kind
alone — the exact misroute above must not be inherited; **(b)** OpenCode-as-brain is blocked
on connections-design P3 (no `agentRunner.ts`/`opencodeExec.ts` exists today — verified by glob).

---

## 1. Role & authority

### 1.1 What the merge master *is* (a triad, all three required)

1. **A lander device** — one crew member's Crew client with a bound clone (the only device
   whose git writes matter), reachable credentials (ssh-agent/OS tooling; the app stores no
   git token, `docs/git-sync-design.md:103,214`).
2. **A picked brain connection** on that device (`kind llm|agent` + a runnable template exec,
   §4) — explicitly chosen in merge-master settings, §8 decision 5.
3. **Merge-master enabled for that crew** in device-local settings (§6.3), default **OFF**
   (same posture as `crew.agentshare.v1`, `agentJobs.ts:25`).

Announcements are display-only: a peer device broadcasting "I am merge master" (via
`crewAgentStatus` detail, §6.2) never causes any other device to do anything — the same
receiver-side opt-in rule as shared agents (`agentJobs.ts:3-14`). Input envelopes
(`crewLanding` proposals) are **untrusted display data**: the lander re-derives every fact
(heads, ancestry, cleanliness) from its own clone post-fetch before acting, exactly as
`syncRepo` re-decides post-fetch (audit §3 constraint: "peer data never executes anything on
your device").

### 1.2 Authority matrix

| Action | Merge master autonomous (auto-land mode) | Ask-owner mode (default) | Never / escalate |
|---|---|---|---|
| Fetch topic + trunk on lander clone | ✅ | ✅ | — |
| Compute diffstat / commit list / conflict check (read-only) | ✅ | ✅ | — |
| Run verify (lander-approved argv, scratch worktree) | ✅ | ✅ | Peer-supplied argv: **never** (§2.2) |
| Ask brain to review diffstat+verify excerpt | ✅ | ✅ (advisory) | Brain as *sole* gate: never (§4.1) |
| **Land** (ff push to trunk) | ✅ only if *all* gates green (§2.3) | ❌ waits for lander-owner "Land now" click | Verify failed / stale / conflicted: **NEVER** (§5) |
| Resolve a conflicted rebase | ✅ if rebase is clean (no conflicts) | same | Manual marker resolution on author-pushed head: escalate v1 (§4.2 for v2) |
| Bounce a proposal (verify fail, conflict, stale) | ✅ with reasons + excerpt | ✅ | — |
| **Force-push** (any ref, ever) | — | — | **NEVER.** No `--force`, no `--force-with-lease`, no `--no-verify` anywhere in the new ops |
| Override a failed verify | — | — | **NEVER autonomously.** Owner-only path, §1.3 |
| Delete remote topic branch after land | ❌ | ❌ separate explicit confirm (§3, op 9) | Bundled/silent deletion: never |
| Push topic branches, commit, switch author's branches | — | — | Not the master's job (author device only, L1 `pushTopic`) |
| Land to a non-trunk branch / change trunk config | — | — | Escalate (policy edge) |
| Act when lander clone dirty / in-progress / mid-rebase | — | — | Escalate `lander-busy` (never stash, never abort owner's op) |

### 1.3 Owner override rules (bounce override)

- The **only** override is a human click on the lander device ("Land anyway…" on the card,
  §6.1) in the CodePanel — peer envelopes cannot override (§3.4 sender-identity caveat in
  `git-sync-design.md:228-230`: `from` is an unauthenticated display name, so an override
  message from the wire would be spoofable).
- Override still requires: fresh verify run on the exact head *or* a typed attestation note
  (≤140 chars, bound to head, `result:"attested"` — audit §3.3), plus the dry-run summary
  re-posted. It is recorded in the audit log as `actor:"owner-local-override"` (§3.3).
- The brain's verdict can never override verify, and vice versa: verify-fail beats
  brain-"land"; brain-"bounce" beats verify-pass (veto → bounce with reasons). Brain is a
  reviewer, the deterministic gate is the court.

### 1.4 Kill-switches (layered, all fail-closed to "display-only")

1. **Per-crew switch** (settings, §6.3): `enabled:false` → no fetches, no verify runs, no
   brain calls; proposals render as plain cards. This is the normal off switch.
2. **Agent-share-style master pause**: a quick "Pause merge master" toggle on the Topics
   panel (§6.2) — stops *starting* new work; an in-flight verify is killed, an in-flight
   land sequence stops at the next step boundary (steps are: fetch → verify → check → push;
   the push itself is the atomic commit point and is never half-applied by design).
3. **Per-proposal hold**: owner clicks Hold/Hold→Resume on a card (lander-local state).
   Held proposals leave the queue; inbox shows `escalated` reason `owner-hold`.
4. **Connection loss**: brain unreachable / not runnable → that proposal escalates, queue
   continues; it must not wedge the serial lane.

### 1.5 Protected trunk

The trunk (`main`-equivalent: trunk branch of the bound clone's upstream remote, hinted by
invite `defaultBranch` but never taken from the wire, `git-sync-design.md:22,298`) is
**protected in-app**: only the merge-master land path and the lander-owner manual click may
advance it through Crew. Real protection remains remote-side branch protection (audit §3.4:
"the app gate is UX + evidence, stated honestly in copy") — if the remote rejects the push
(`pre-receive` hook/protection), the master escalates `push-rejected` and *never* retries with
force. Author `pushTopic` refuses the trunk branch name by construction (§3, op 3).

---

## 2. Landing protocol (state machine)

### 2.1 Envelope & lifecycle

New pipe sibling `crewLanding` (sendData, like `crewAgentJob`; new file
`src/lib/landing.ts` mirroring `agentJobs.ts` discipline — build/parse with caps, per-field
fail-soft, dedupe). Deviates from audit §3.1-B only by naming the extra intermediate states
the master needs; old clients ignore the unknown pipe entirely.

```ts
type LandingState =
  | "proposed"    // author pushed topic + broadcast (L1)
  | "queued"      // lander accepted into serial queue (local fact, broadcast for UX)
  | "verifying"   // fetch done, scratch verify running
  | "ready"       // dry-run summary posted, awaiting land step (ask-owner) or landing (auto)
  | "landing"     // push in flight
  | "landed"      // trunk advanced; collapsed one-liner
  | "bounced"     // terminal-ish: verify-fail | conflict | stale-head | land-behind | policy
  | "escalated"   // human needed: infra-fail | lander-busy | push-rejected | brain-ambiguous | owner-hold
  | "withdrawn"   // author (or lander) abandon, pre-land
  | "superseded"; // newer head for same branch arrived

type CrewLanding = {
  id: string;            // land-<rand>, JOB_ID discipline (agentJobs.ts:129-130 charset/len)
  seq: number;           // monotonic per id; receivers drop seq <= last seen
  from: string;          // author display name (display-only, unauthenticated)
  topic: string;         // topic slug (livePreview.ts slug rules)
  branch: string;        // agent/<name>/<topic> convention suggested, any valid branch tolerated
  head: string;          // full hex of proposed topic head (author-asserted; lander re-verifies)
  baseHead: string;      // trunk head at proposal time ("base" for diffstat)
  summary?: string;      // ≤140, sender-composed
  state: LandingState;
  reason?: string;       // fixed code (§3.2) — never free-form from the wire beyond caps
  verify?: { result: "pass"|"fail"|"attested"|"timeout"|"not-configured",
             head: string,            // head it ran against; ≠head ⇒ stale, struck through
             note?: string };         // ≤140
  brain?: { verdict: "land"|"bounce"|"escalate", reasons: string[] /* ≤3 × ≤140 */ };
  excerpt?: string;      // redacted, truncated verify output ≤2000 (local UI may keep more, §5)
  diffstat?: { files: number; commits: number; insertions: number; deletions: number };
  newTrunkHead?: string; // on landed
  master?: string;       // lander display name + brain label, e.g. "MergeMaster (Ollama) via Sam"
  ts: number;
};
```

Pure card derivation (`deriveLandingCard`) mirrors `decideSync`'s purity: given the envelope
stream for one `id`, render state, strike stale verify/brain verdicts (`verify.head !== head`),
collapse terminal states (landed/withdrawn/superseded) to one line. Supersession is derived:
a `proposed` for the same `branch`+`topic` with a newer `head` marks older non-terminal
cards `superseded` (lander-local derivation, no extra envelope needed — but the lander also
broadcasts an explicit `superseded` update so late joiners converge).

### 2.2 Flow (the loop, step by step)

1. **Propose (author device, L1 — pre-existing from audit, restated for completeness).**
   Preconditions checked locally by the author client: bound, tracked-clean, on the topic
   branch, upstream settable. Op `pushTopic` (§3) pushes **only** that branch, then broadcasts
   `proposed{head, baseHead}`. Confirm copy names branch+remote and warns hooks may run
   (reusing `git-sync-design.md:237` posture).
2. **Announce + queue (lander).** Any device renders the card. The *lander* (local settings
   say enabled for this crew) appends to its serial FIFO queue (one landing at a time per
   repo — §5) and broadcasts `queued`. Non-lander devices never fetch on receipt (no
   peer-triggered fetch, audit §3.2 step 2).
3. **Fetch + re-derive (lander).** Explicit-refspec fetch of the topic branch + trunk (§3
   op 2). Lander checks: remote topic head **==** card `head` (else `stale-head` → bounce
   "topic moved to X — re-propose"), trunk head recorded as `fetchBase`. If
   `fetchBase !== baseHead` the topic is behind a moved trunk: still verify against the
   *proposed head* (author's tree), but the land step will refuse (`land-behind`) unless the
   author rebases+re-proposes — v1 is strict (§2.4 race rules).
4. **Conflict check (lander, before verify so cheap failures bounce fast).** `mergeTreeCheck`
   (§3 op 5): clean → proceed; conflicts → `bounced{reason:"conflict", …}` with conflict
   *count* on the wire (filenames lander-local only, §5). v1 never auto-resolves.
5. **Verify (lander, scratch worktree).** §2.3. Result binds to `head` (+ verify-config hash,
   §2.2-box). Fail/timeout/not-configured → `bounced` (timeout-infrastructure distinction:
   `verify-timeout` twice in a row on same head/config → `escalated{verify-infra}` so a sick
   lander doesn't spam bounces).
6. **Brain review (v1+, §4.1).** Prompt from diffstat+commits+redacted excerpt (§4.1 budget).
   Verdicts: `land` → step 7; `bounce` → `bounced{brain}` with reasons (+ excerpt expander);
   `escalate`/unparseable/timeout → `escalated{brain}`. Brain runs **only after** verify
   passes — a reviewer brain must never be the thing that talks you out of (or into) running
   tests.
7. **Dry-run post (lander).** Broadcast `ready` with diffstat, verify pass line, brain
   summary, and the exact plain-language push: *"Would fast-forward `origin/main` a1b2c3d →
   e4f5a6b (3 commits, 7 files, +120 −40). No force, no merge commit."* In ask-owner mode the
   flow **stops here** until the lander-owner clicks Land (or Hold). In auto-land mode it
   proceeds immediately, but the `ready` card is still posted first (evidence before action).
8. **Land (lander, deterministic — brain never touches this step).** `landTopic` (§3 op 8):
   re-fetch → recheck (remote topic == head, remote trunk == fetchBase, verify verdict still
   bound to head, queue lock held) → `push --dry-run` → `push <head>:refs/heads/<trunk>`
   (ff-only enforced by remote; **no force flags exist in the argv table**) → refspec result.
   Outcomes: pushed → broadcast `landed{newTrunkHead}`; already == head → `landed` idempotent
   (§2.4); non-ff reject → `bounced{land-race}` (trunk moved; author syncs/rebases, re-proposes);
   other reject → `escalated{push-rejected}` (likely branch protection — show fixed copy).
9. **Cleanup (separate, per config §8-4).** If `deleteTopicAfterLand` on (default off) *and*
   containment proven (`merge-base --is-ancestor head origin/<trunk>`), offer/execute
   `deleteRemoteBranch` as its **own** op with its own confirm — never bundled into step 8.
   Card collapses to one line; peer propagation is presence-head change + each peer's own
   always-visible Sync (L0 fix) — deliberately no peer-triggered fetch (audit §3.6).

**Withdraw:** author (or lander) broadcasts `withdrawn` at any pre-land state; lander drops
it from queue (if mid-verify, kill verify; if in `landing`, the atomic push completes and the
card resolves `landed` — withdraw-after-push-start is a no-op with a note). Remote branch
deletion stays a separate explicit op.

> **Verify authority box (load-bearing).** The verify command is **lander-local config only**
> in v1: `crew.verify.v1` argv array typed by the lander owner (audit §3.3), stored
> device-locally, never peer-supplied. A repo-tracked `.crew/verify.json` (argv+timeout) is
> treated as an **untrusted suggestion**: the lander UI may prefill "Save locally" from it,
> but nothing in it executes until the lander owner reviews + saves it locally (then its hash
> is pinned; a changed file ⇒ `escalated{verify-changed}` until re-approved). Rationale:
> the proposal's author controls the repo file, and verify runs on the *lander's* device —
> auto-trusting it would make a peer envelope able to execute arbitrary argv on another
> member's machine, violating the contract's Principle 2 as encoded in the audit
> ("verify command is local config, never peer-supplied", audit §3.3). See decision §8-2
> for the both-required option.

### 2.3 Verify execution spec

- **Where:** scratch worktree created by main (`git worktree add --detach <main-generated
  path under userData> <headHex>`, §3 op 7), cwd there. The lander's bound main worktree is
  never switched, dirtied, or tested-in for verify. Removed in a `finally` (prune on failure).
- **What:** `execFile(argv[0], argv.slice(1), {shell:false})` — argv from lander-local config
  only. Validation in main: array 1..16 items, each string ≤256, no NUL/newline, executable
  resolved via PATH (same trust as the owner's terminal config, but shape-bounded).
- **Timeout:** config `timeoutMs`, default **180_000** (audit §3.3), hard cap 600_000, min 5_000.
  Timeout ⇒ `verify-timeout` (never pass — rung discipline: "timeout≠pass", audit §4 L2 exit).
- **Output:** captured ≤256 KiB, only for redaction (§5); broadcast excerpt ≤2000 chars
  redacted+truncated; exit code + one-line local summary note ≤140 rides the envelope. Raw
  logs never leave the lander except that excerpt.
- **Env:** scrubbed (drop `GIT_*` redirectors + `SSH_ASKPASS` family listed in
  `git-sync-design.md:103`, set `GIT_TERMINAL_PROMPT=0`); keep `PATH`/`HOME`. No connection
  secrets are injected into verify env, ever — verify output could echo env into chat.
- **Binding:** verdict = `{head, configHash, result, ts}` in the lander audit ledger; land
  requires `configHash` == current approved config hash, so silently editing the local
  command invalidates old verdicts (stale by construction).

### 2.4 Idempotency & races

| Race | Rule |
|---|---|
| Same proposal delivered twice / re-broadcast | Dedupe by `id`+`seq`; identical `head` re-propose returns existing card (dedupe key `branch+head` on lander) |
| Author pushes new head on same branch before land | Older card → `superseded`; if older was mid-verify it's killed at next step; if older already in `landing`, new head queues *after* and re-derives (likely `land-behind` or supersedes the landed base) |
| Trunk moves mid-verify ("two proposals same topic/main moved") | Pre-land recheck compares remote trunk to `fetchBase`: moved ⇒ `bounced{land-behind}` *before* push (author rebases → new proposal → full re-verify). **Never land on a stale verify.** |
| Push races a peer's external land (non-ff at remote) | Remote rejects → re-fetch: trunk == head ⇒ `landed` (already-landed, success); else `bounced{land-race}`. No retry-with-force, ever |
| Two devices both enabled as lander | Both may queue; remote ff semantics make exactly one push win; loser resolves `landed`/`land-race`. UI warns when a second master is announced (§6.2); config is the owner's responsibility to keep single (§1.1) |
| Lander crashes mid-flow | Write-ahead local ledger (§3.3): intent recorded before verify and before push. Restart: pre-push ⇒ re-derive+re-verify; push-intent ⇒ fetch: trunk==head ? `landed` : re-verify then single retry. Max 2 auto attempts per head, then `escalated` |
| Card arrives after land (late joiner) | Derivation from `landed` card + presence heads; no action possible (terminal) |

Double-land safety net: the push argv carries **no force** and the expected-oldvalue is
checked lander-side immediately before (§3 op 8); the remote's non-ff rejection is the final
CAS. Single-flight per repo in main (busy code, precedent `git-sync-design.md:102`) plus the
renderer serial queue (precedent: agent chain `AppShell.tsx:1043-1045`).

### 2.5 Pure decision: `decideLand` (mirrors `decideSync`)

New pure function in `gitRunner.cjs` (unit-tested exhaustively like `decideSync`):

```
decideLand({ inProgress, busy, masterEnabled, remoteTopicHead, cardHead,
             remoteTrunkHead, baseHead, verifyResult, verifyHead, configHashOk,
             conflictClean, brainVerdict, mode, ownerConfirmed })
→ { action: "land"|"bounce"|"escalate"|"wait-owner", reason?: <code> }
```

Precedence: `not-bound/not-a-repo` > `busy` > `in-progress` > `head-mismatch` >
`land-behind`(stale proposal) > `stale-verify` > `verify-failed|verify-timeout` >
`conflict` > brain(`bounce`/`escalate`) > mode gate (`wait-owner` in ask mode without
confirm) > `land`. Every refusal is a fixed code with a fixed safe string (§3.2) — the brain
can only *add* a bounce, never remove one.

---

## 3. Tool surface (delta)

### 3.1 New `gitRunner.cjs` operations (all: fixed argv, `shell:false`, main-built, coded errors, raw stderr never escapes)

| # | Op | argv (after `["-C", repoPath, …]` prefix) | Notes / refusals |
|---|---|---|---|
| 1 | `listRemoteBranches(repoPath, remote)` | `for-each-ref --format=… refs/remotes/<remote>/agent/*` (cap 200, reuse `parseBranchList`) | Read-only. Closes audit gap #8 (remote listing); switch-to-remote stays L3-separate |
| 2 | `fetchRef(repoPath, remote, branch)` | `fetch --quiet --no-tags <remote> refs/heads/<branch>:refs/remotes/<remote>/<branch>` | Branch validated (`isValidBranchArg`) + remote from upstream config only — **never a URL**. Trunk fetch reuses existing `syncRepo` fetch path |
| 3 | `pushTopic(repoPath, branch)` *(author device, L1)* | `push --set-upstream <remote> <branch>` | Refuses trunk branch name, detached/dirty (tracked), in-progress. The **only** new author-initiated push. Master never calls it |
| 4 | `diffStat(repoPath, base, head)` + `commitRange` | `diff --stat --numstat <base>...<head>`; `log --oneline <base>..<head>` | `base`/`head` are hex **resolved in main** and cross-checked against remote refs — renderer supplies card `head` hex only, never a rev expression. Caps: 50 files / 20 commits rendered, counts beyond (audit §3.2) |
| 5 | `mergeTreeCheck(repoPath, trunkHead, head)` | `merge-tree --write-tree --name-only -z <trunkHead> <head>` | Exit 0 = clean; exit 1 = conflicts (parse `--name-only` list capped; wire carries count only). Needs git ≥2.38; older git ⇒ coded `conflict-check-unavailable` → escalate (never guess clean). No worktree touched |
| 6 | `runVerify(scratchPath, argv, timeoutMs)` *(new `electron/verifyRunner.cjs` or section of gitRunner)* | `execFile(argv[0], argv[1..])`, no shell | §2.3. Peer-supplied argv impossible by construction (config read in main) |
| 7 | `createScratchWorktree(repoPath, headHex)` / `removeScratchWorktree(…)` | `worktree add --detach <userDataPath> <headHex>` / `worktree remove --force <path>` + prune | Path generated in main only; cleanup in `finally`; refuses if `.git` in-progress |
| 8 | `landTopic(repoPath, {branch, head, baseHead, trunk, remote})` | fetch → rev-parse checks → `push --dry-run <remote> <head>:refs/heads/<trunk>` → `push <remote> <head>:refs/heads/<trunk>` | **Refspec push of the exact head — no checkout of trunk in the lander worktree, no merge commit, remote enforces ff.** (Trade-off vs audit L3's checkout+`merge --ff-only`: refspec never dirties/switches the lander's clone and makes the race atomic; cost: lander's local trunk branch stays stale until its next Sync, and local `post-merge` hooks don't run — remote hooks still do. If owner prefers checkout-merge semantics, swap step internals; the gate/card contract is unchanged.) No `--force`/`--no-verify` tokens exist in this argv |
| 9 | `deleteRemoteBranch(repoPath, remote, branch)` | `push <remote> --delete <branch>` | Separate op/confirm. Refuses trunk; requires `merge-base --is-ancestor <head> origin/<trunk>` exit 0 in same call |
| 10 | `revParseRef(repoPath, ref)` / `isAncestor(a,b)` (helpers) | `rev-parse --verify <ref>` / `merge-base --is-ancestor` | Read-only building blocks for ops 4/5/8/9 |

IPC additions (narrow, named; preload + `desktop.ts` typed with **`code` included** — fixing
audit gap #6 as part of this work): `project:push-topic`, `project:diff`, `project:remotes`
(list), `project:verify`, `project:land`, `project:delete-branch`. Single message table moves
into `gitRunner.cjs` and main imports it (ends the `main.cjs:580-599` duplication drift).

### 3.2 Refusal-matrix extension (codes; fixed safe strings; `message` per code, raw stderr never)

Existing codes carry over (`not-bound, not-a-repo, dirty, detached, no-upstream, in-progress,
fetch-failed, git-missing, timeout, busy, invalid-branch`). New land codes appended to the
same table:

`head-mismatch` (topic moved since proposal) · `stale-verify` (verdict head/config ≠ card) ·
`verify-failed` · `verify-timeout` · `verify-not-configured` · `verify-changed` (repo
`.crew/verify.json` hash drift, §2.2 box) · `conflict` · `conflict-check-unavailable` ·
`land-behind` · `land-race` · `push-rejected` (protection/hooks) · `already-landed` (success
code, not error) · `lander-busy` · `brain-error`/`brain-ambiguous` · `scratch-failed` ·
`trunk-protected` is folded into `push-rejected` with honest copy ("the remote refused the
push — branch protection or a hook? Crew never force-pushes"). Precedence per §2.5.

### 3.3 Audit log (local persistence + chat mirror)

- **Local (lander only):** append-only `userData/landing-audit.jsonl` (main-only, like
  `projectbinds.json` precedent, `main.cjs:523-543`), one JSON line per transition:
  `{ts, id, crewId, topic, branch, fromHead, baseHead, toHead?, action, reason?, verifyResult?,
  verifyHead?, configHash?, brainVerdict?, actor:"merge-master:<connName>"|"owner-local"|
  "owner-local-override", durationMs?}`. **Never** paths, URLs, secrets, raw verify output
  (excerpt hash only). Rotated/capped (e.g. keep last 500 lines; rewrite-on-cap like
  `saveBinds` tmp+rename). This file is also the crash-recovery ledger (§2.4).
- **Chat mirror:** the `crewLanding` card itself is the mirror (state, reason code→copy,
  diffstat, redacted excerpt ≤2000). Cards are session rows in the code channel (audit §3.1-B:
  rendered like agent-result rows, **not** written via `saveChatHistory` — same ephemeral
  discipline as whisper/agent-status rows, contract §1.6). Late joiners reconstruct terminal
  state from presence + Topics panel (§6), not from history.
- **Every device** (not just lander) derives its card view purely from envelopes; no device
  trusts a peer's `landed` claim for its own git state — its own Sync re-decides (existing
  Principle-2 posture).

---

## 4. Brain options

Both brains share one contract: **the deterministic gate (§2.5) lands; the brain only
reviews.** The brain receives a fixed prompt (§4.1), returns a strict verdict (§4.1), and has
no tool that can push, merge, or delete. Differences are what the brain can *see/do* beyond
that prompt.

### 4.1 Option (a) — LLM-only reviewer (v1, ships with the landing loop)

- **Shape:** an Ask-job-shaped runner call on the lander device, reusing agent-job discipline
  (prompt ≤8192, result ≤16384, hops forced 0 — merge-master jobs never chain, unlike
  `nextJobAfterResult` agent-to-agent chains). Executor rules copied from agent-share:
  lander-local opt-in, connection picked in merge-master settings, exact crew restriction,
  secret fetched at call time from `connectionSecrets` (`getSecret`, precedent
  `AgentShareSettings.tsx:51`) and never present in prompt/card/audit.
- **Runner gating (the §0 misroute fix):** call only if `runnerFor(connection)` resolves —
  today that means **Ollama only** (`agentExec.ts` path); OpenAI-compat/Anthropic/OpenCode
  templates escalate `brain-not-runnable` until connections P2/P3 land their adapters
  (per `connectionTemplates.ts:12-13` "probe only for now"). Never fall back to calling
  `/api/chat` on a non-Ollama base.
- **Prompt budget (≤8192, truncation order fixed):** instructions + `{topic, branch, head,
  baseHead}` + commit subjects (≤20 lines) + diffstat (≤50 files, counts beyond) + verify
  result line + redacted excerpt (≤2000). Diffstat truncates first; verify excerpt and the
  head/base facts never truncate. Explicit privacy line in settings: commit subjects,
  filenames and the excerpt **leave the device** to the picked endpoint (cloud templates) —
  channel-visible already, but destination matters and copy must say so.
- **Verdict parse (strict):** require JSON `{"verdict":"land"|"bounce"|"escalate",
  "reasons":[≤3 strings ≤140], "summary":string ≤280}`. Anything else (prose, missing field,
  oversize) ⇒ `escalated{brain-ambiguous}` — **garbled output can never land**. One retry on
  network/timeout (`AgentExecError` codes, `agentExec.ts:10-23`), then escalate.
- **Authority:** `bounce` vetoes a green gate (reasons shown to author); `land` is necessary
  but never sufficient (verify+conflict+rechecks still rule). This asymmetry is intentional:
  a text-only brain reviewing a diffstat should be able to say "this looks wrong," but only
  executed tests should be able to say "this is right."

### 4.2 Option (b) — OpenCode agent with hands (v2, after connections P3)

Same brain, plus tools — available only under all of these constraints:

- **Prerequisite:** connections-design P3 (`opencodeExec.ts`: session create → prompt →
  poll/wait → extract → permission policy → session delete, 600s timeout,
  `connections-design.md:281-320`) is built **and rig-proven against the real server**
  (P3 exit criterion there). Merge-master v2 inherits its permission policy decisions.
- **Locality constraint (new, load-bearing):** hands only work if the OpenCode server runs
  **on the lander device** and can see the scratch worktree path. A *remote* OpenCode server
  (the HA-host case in connections-design) has a different filesystem: it can be the
  option-(a) reviewer (text in, verdict out) but it cannot touch the lander's clone, and
  Crew's `gitRunner` cannot run on its host. Settings must therefore distinguish
  "OpenCode (reviewer only)" from "OpenCode on this device (hands)"; the latter requires an
  explicit lander-owner acknowledgement that the server executes with the owner's OS
  privileges in that project (connections-design §C.3 safety note: sharing OpenCode exports
  code execution — for merge-master the blast radius is narrowed below, but it is still
  code execution by design).
- **Scratch-only sandbox:** the session's working directory is the §2.3 scratch worktree
  (detached proposal head) — never the bound clone's main worktree, never trunk. The brain
  may: read the diff (`git diff base..head` itself), re-run the approved verify argv,
  attempt a rebase of the scratch head onto trunk, and — only within a narrow definition of
  *trivial* — resolve conflicts **in the scratch tree**: single-file, non-binary conflicts
  whose resolution the brain must then re-verify (fresh verify pass on the resolved tree)
  and diff-show. "Trivial" defaults: rebase clean with zero manual edits (auto), or ≤1 file /
  ≤20 changed lines manual resolution with owner-confirm landing (never auto-land a
  brain-edited tree in v2.0 — the author hasn't seen those bytes; the dryRun card shows the
  resolution diff and the *author* re-proposes the resolved head, or the lander-owner clicks
  Land with the resolution diff in the card).
- **Ask-permissions policy (inverts the chat-job default for exactly this case):**
  connections-design §C.3.4 recommends auto-reject for shared chat jobs (nobody present to
  approve). For merge-master hands, the lander owner pre-approves a **server-side permission
  allowlist** scoped to the scratch path + the verify argv + read-only git; Crew-side polling
  auto-**rejects** every other pending permission (writes outside scratch, network, push,
  delete) and fails the proposal to `escalated{needs-permission}` rather than auto-approving.
  Crew never auto-approves anything on the brain's behalf.
- **Still never:** push/land/delete by the brain (deterministic `landTopic` does the push,
  §3 op 8), force anything, touch the main worktree, or act on a head that isn't the card's.
  Session hygiene: ephemeral session per landing (recommended default in
  connections-design §E-4), deleted after; no reused session carrying context between authors.

### 4.3 Recommendation & sequencing

**(a) LLM reviewer with the landing loop; (b) OpenCode hands only after P3.**
Concretely: L2 ships the deterministic verify gate with the brain as *advisory reviewer only*
(human lander-owner clicks Land) — this is shippable the day L2 is, on today's Ollama runner,
with zero new exec surface. Auto-land mode (brain `land` + green gate ⇒ land without click)
unlocks only after L3's `landTopic` exists. OpenCode hands wait for connections P3 + a
local-server rig, and even then ship behind the explicit local-hands acknowledgement.

---

## 5. Safety rails (consolidated)

1. **Never land unverified.** Verify pass bound to `{head, configHash}` is a hard gate in
   `decideLand`; timeout/skip/not-configured are failures, not passes. Manual attestation is
   a distinct, visually-different verdict (`attested`), never silently upgraded to `pass`.
2. **Never force-push.** No `--force*`, no `--no-verify` in any new argv (grep-gated in
   tests). Remote non-ff/protection rejection ⇒ bounce/escalate + honest copy.
3. **Protected trunk.** Only §3-op-8 land path (merge master) or the lander-owner's manual
   Land click advances trunk through Crew; `pushTopic` refuses trunk by construction.
4. **Dry-run before land, always.** `ready` card (§2.2 step 7) posts diffstat + exact push
   line *before* the push executes — in auto-land mode too (evidence precedes action, even
   if by seconds).
5. **Single-flight + serial queue.** One landing per repo at a time (renderer FIFO + main
   `busy` lock); one verify per card; max 2 auto attempts per head.
6. **Verify output secret hygiene.** Capture ≤256 KiB locally; broadcast excerpt ≤2000 chars
   after redaction: credential-URL patterns, `Bearer ` schemes, long token-shaped strings
   (`[A-Za-z0-9_-]{32,}` heuristically → `[redacted]`), home-path prefixes → `…`. Same
   posture as raw-stderr discipline (`gitRunner.cjs:28-29`): output is guilty until redacted.
   No env/secrets are injected into verify (§2.3), and the brain prompt gets only the
   redacted excerpt.
7. **Peer data never executes.** No peer-supplied argv, rev expressions, paths, or URLs reach
   exec; heads are hex cross-checked against remotes the lander fetched itself; branch names
   pass `BRANCH_RE` + same-call membership (precedent `switchBranch`, `gitRunner.cjs:526-553`).
8. **Fail closed everywhere.** Unknown crew, unbound clone, unparseable brain output,
   unavailable `merge-tree`, garbled git output ⇒ refuse/escalate with fixed codes; unknown
   envelope fields drop per-field (presence-v2 precedent, `git-sync-design.md:224`).
9. **Full audit trail.** §3.3 ledger on the lander + card mirror in chat; every autonomous
   land is reconstructible (who proposed, what head, which verify config hash, brain verdict,
   actor). Overrides are marked, never laundered into ordinary lands.
10. **Blast-radius caps on auto-land.** Configurable maxima (default: ≤50 files, ≤20 commits);
   proposals beyond them escalate to ask-owner even in auto-land mode (a text reviewer +
   tests silently landing a 400-file diff is exactly what the cap exists to prevent).

---

## 6. UX surfacing

### 6.1 Landing cards (in the code channel chat)

Persistent session rows in the code channel (rendered like agent-result rows,
`AppShell.tsx:937-954` precedent), one per `id`, upserted by `seq`:

```
┌ MergeMaster · @my/topic · agent/sam/my-topic · e4f5a6b ── [verifying…]
│ 3 commits · 7 files · +120 −40        base a1b2c3d
│ ✓ verify pass (npm test, 42s) · brain: land — “touches only the parser”
│ Would fast-forward origin/main a1b2c3d → e4f5a6b. No force.
│ [▶ output]  [Land now]  [Hold]                     (buttons: lander only)
└─
```

- State pills: `proposed · queued · verifying · ready · landing · landed ✓ ·
  bounced · escalated · withdrawn · superseded`, colour/state from §2.1; terminal states
  collapse to one line (`✓ landed e4f5a6b → origin/main · verify pass · MergeMaster via Sam`).
- **Output expander** (`<details>`): redacted verify excerpt + brain reasons + refusal copy.
  Stale verdicts render struck-through with "ran on older head" (audit §3.3).
- **Buttons are local intents only** (audit §3.1-B): *Land now / Verify again / Hold*
  enabled only on the lander device (and only when state allows); *Withdraw* sends the
  author's envelope; every other device sees the buttons disabled with a title saying why
  ("Land is Sam's device"). No button ever sends a command to a peer's git.
- Bounce copy is code-keyed + persistent on the card (not an 8s toast): e.g. verify-fail →
  "Verify failed on e4f5a6b — `npm test` exited 1. Output excerpt below. Fix, push, re-propose."
  (§3.2 codes; audit §3.5 table style.)

### 6.2 Topics panel (`CodePanel` section, audit §3.1-A)

- Per-topic rows gain a landing pill derived from cards (`proposing…/verifying/bounced ⚠`)
  beside branch/head/dirty/ahead/behind — display-only derivation.
- **Merge-master status chip** in the repo row: `Merge master: <brain label> via <lander
  display name> · auto-land|ask-me · idle|verifying @topic`. Derived from (a) local settings
  on this device, else (b) peer `crewAgentStatus` announcements with detail prefix
  `merge-master:` (reuse the 15s re-announce pattern, `AppShell.tsx:1031-1038`; kinds
  thinking/working map to verifying/landing). If ≥2 devices announce, chip appends
  `⚠ 2 masters announced — land on one device` (warning only; §2.4 race rules still protect trunk).
- **Pause** button (§1.4 switch 2) + last-landed line (`last land e4f5a6b · 12m ago` from
  local ledger if this is the lander, else from the last `landed` card seen).

### 6.3 Settings (device-local, per crew)

New `crew.mergemaster.v1` (mirrors `agentJobs.ts` settings validation: invalid ⇒ disabled,
caps, fail-soft load), edited from a "Merge master" section beside Agent share:

```ts
type MergeMasterSettings = {
  byCrewId: Record<string, {
    enabled: boolean;            // default false
    connectionId: string;        // explicit brain pick; "" = none (fail closed)
    mode: "ask-owner" | "auto-land";   // default ask-owner (§8-3)
    trunk?: string;              // local override; default = upstream trunk hint
    verifyArgv?: string[];       // lander-local verify command (§2.2 box)
    verifyTimeoutMs?: number;    // default 180000, cap 600000
    deleteTopicAfterLand?: boolean;    // default false (§8-4)
    maxAutoLandFiles?: number;   // default 50 (§5 rail 10)
  }>;
};
```

Picker lists **runnable** connections only (`runnerFor(conn) !== null`, §4.1) with adapter
name in the label (connections-design §B.5 pattern) and the privacy line (§4.1) when a cloud
template is picked. Verify editor: argv text field with "repo suggests `…` from
`.crew/verify.json` — Review & save locally" prefill affordance (§2.2 box), never auto-save.
Lander-device = executor device: settings live on the device that configured them; there is
no wire format for them (mirrors `crew.agentshare.v1` being local-only).

---

## 7. Phased plan (file-level) & test/rig plan

Prerequisite chain: audit L0 (always-visible Sync etc.) → L1 (propose+diff) → L2 (verify) →
L3 (land ops). Merge-master phases slot in as marked; each phase keeps the fork gate ritual
(`npm test` + `node --test electron/gitRunner.check.cjs` + lint/build + two-client rig +
raw-stderr/secret grep audit, audit §4).

**MM-0 — Deterministic gatekeeper, no brain (with audit L2).**
`electron/gitRunner.cjs`: ops 4/5/7 + `decideLand` (pure, exhaustive tests);
new `electron/verifyRunner.cjs` (op 6, fake-exec tests: peer argv impossible, timeout≠pass,
scratch cleanup); `main.cjs` channels `project:diff`/`project:verify` + single message table;
`src/lib/desktop.ts` (code-carrying results, new methods); `src/lib/landing.ts` (envelope +
card derivation + tests); `AppShell.tsx` (receive/upsert/dedupe like agent rows);
`CodePanel.tsx` + `ChatPanel.tsx` (cards, output expander, sticky repo notice per audit §3.1-C).
Exit: author proposes → lander-owner verifies on scratch clone → manual Land click lands
(audit-L3 op 8 needed for the click) or bounces with excerpt.

**MM-1 — LLM reviewer + auto-land (after audit L3's `landTopic`).**
New `src/lib/mergeMaster.ts` (settings load/validate/save; prompt builder with §4.1 budget;
strict verdict parser; fuzz tests: garbled⇒escalate, bounce-veto, verify-beats-brain);
`src/lib/agentRunner.ts` dispatcher (connections P2 — `runnerFor`; until then MM-1 is
Ollama-only behind the same gating); `AppShell.tsx` queue processor (serial,
`agentChainRef` pattern; `crewAgentStatus` merge-master announcements; kill-switch checks
between steps); `CodePanel.tsx` (status chip, Pause, per-crew settings section or
`AgentShareSettings`-sibling panel); audit ledger writer in main (`userData/
landing-audit.jsonl`, §3.3) + recovery-on-startup. Exit: auto-land green-path land +
verify-fail bounce + brain-veto bounce in rig; garbled-brain escalates, never lands.

**MM-2 — OpenCode hands (after connections P3 + local-server rig).**
Depends on `opencodeExec.ts` (P3) + permission allowlist plumbing (§4.2);
`mergeMaster.ts` gains scratch-session driver (ephemeral session, permission poll →
auto-reject-unknown, resolution-diff posting); settings gain the explicit
"OpenCode runs on this device" acknowledgement gate. Exit: rig with localhost OpenCode —
clean-rebase auto case, trivial-conflict owner-confirm case, out-of-scratch permission
auto-rejected, push attempt by brain impossible (no such tool path exists).

**Rig plan (two rigs, `docs/TECHNICAL.md` §10 discipline — isolated HOMEs, Vite 5199,
CDP 9231+, never 9226/5173, `--mute-audio`, fake media; scratch bare remote + cloneA/cloneB
in `/tmp/opencode/`; never bind this repo):**

1. **Happy path:** A pushes topic + proposes → B (lander, Ollama brain) verifies → `ready`
   dry-run card → auto-land (or owner's Land click in ask mode) → `landed` card → A Syncs,
   chip → same head. Assert: trunk advanced exactly to proposal head; ledger line present.
2. **Verify-fail bounce:** topic with a failing test → card `bounced{verify-failed}` + redacted
   excerpt; trunk untouched (rev-parse equal before/after). Secret check: topic's test prints
   a fake credential-shaped string → assert it appears **nowhere** in card/audit/chat (grep rig logs).
3. **Conflict bounce:** B's trunk and A's topic edit the same line → `bounced{conflict}`,
   count shown, no scratch residue (`git worktree list` clean on B).
4. **Race:** verify argv replaced (locally, test-only) with a sleep; during the sleep push an
   external trunk commit from A → lander recheck ⇒ `bounced{land-behind}`, **no push attempted**
   (bare-remote hook logs pushes; assert none). Repeat variant: push lands *between* recheck
   and push (hook-delayed) ⇒ remote non-ff ⇒ `land-race`, single push attempt, no force token.
5. **Brain paths:** stub runner returns (i) bounce-JSON on a green gate ⇒ card bounced with
   reasons; (ii) garbled prose ⇒ `escalated{brain-ambiguous}`, trunk untouched; (iii)
   land-JSON with failing verify ⇒ still bounced (verify wins).
6. **Kill-switch:** pause mid-queue (3 proposals queued) ⇒ in-flight stops at step boundary,
   rest stay `queued`/display-only; resume drains in order. Disable per-crew ⇒ brain never
   called (stub counter).
7. **Idempotency:** propose same head twice ⇒ one card; land twice ⇒ second is
   `already-landed`; supersede: push head2 while head1 verifying ⇒ head1 card `superseded`,
   only head2 can land.
8. **Compat:** pre-change build client joins code channel, ignores `crewLanding`/status
   optionals, its Sync still ff's after a land (old-client-drop test, audit §4 exit criteria).

Unit/Node checks per phase: `landing.ts` parse/caps/dedupe/seq/stale-derivation;
`mergeMaster.ts` settings (invalid⇒disabled, oversize argv⇒disabled), prompt truncation
order, verdict parser; `gitRunner.check.cjs` temp-bare-remote cases for ops 1/2/4/5/8/9
(non-ff reject, already-landed, ancestor-guarded delete, trunk-push refusal in `pushTopic`,
`merge-tree`-unavailable escalation via PATH-stubbed git).

---

## 8. Open owner decisions (≤5, with recommended defaults)

1. **Who may override a bounce?** Empty options range from "author re-proposes fixed" (default
   path, always available) to lander-owner override. **Recommended default:** only the owner
   physically on the lander device, via Land-anyway + fresh verify or attestation + audit mark
   (§1.3). Peer/brain override: never. (No wire override envelope is built at all.)
2. **Verify authority: repo config vs lander local vs both?** **Recommended default:**
   lander-local argv is the sole authority in v1 (§2.2 box); `.crew/verify.json` is a
   suggestion-prefill only until a later hash-pinned approval mode is explicitly opted into.
   "Both" (local argv **and** repo-file approval required) is a config flag available later,
   never the silent default.
3. **Auto-land vs owner-confirm per landing?** **Recommended default:** `ask-owner` — every
   landing waits at the `ready` dry-run card for the lander-owner's click. `auto-land` is a
   per-crew opt-in (with §5 rail-10 caps), so the crew's first landings are watched.
4. **Topic deletion after land?** **Recommended default:** never automatic — a separate
   confirm (author or lander) per topic, ancestor-guarded (§3 op 9). The `deleteTopicAfterLand`
   setting, if ever enabled, still executes the separate op with its own card line, never
   bundled into the land push.
5. **Explicitly-picked connection vs crew-default agent for the brain?** **Recommended
   default:** explicit pick in merge-master settings, fail-closed when unset or not runnable
   (§0 misroute, §4.1). Never silently inherit the AgentShare connection — sharing-for-chat
   and landing-authority are different risk profiles (decisively so for OpenCode, §4.2).

(inherited from audit §5, unchanged: *who* may land is subsumed by §1/§8-3 — the lander is
whichever device the owner configured; remote branch protection remains the real gate.)

---

## 9. Method note

Read-only design. Sources: `/tmp/opencode/git-landing-ux.md` (full),
`docs/git-sync-design.md` (full), `/tmp/opencode/connections-design.md` (full, esp. §C.3/P3);
code reads: `electron/gitRunner.cjs`, `electron/main.cjs:520-689`, `electron/preload.cjs`
(grep), `src/lib/{agentJobs,agentExec,agentStatus,connections,connectionTemplates,
connectionSecrets,desktop,livePreview}.ts`, `src/components/{CodePanel,AppShell,
AgentShareSettings}.tsx` (git/agent sections). Verified absences (no landing ops, no
`agentRunner`/`opencodeExec`, no `landing.ts`) by grep/glob. Current-code divergences from
the audit snapshot are flagged in §0 (templates/secrets landed; exec still probe-only;
runnable-gating still kind-based). No tests run, no ports/processes touched, no repo edits.

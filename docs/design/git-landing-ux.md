# Git bind/sync + verified-gate landing — UX audit & missing-loop design

Date: 2026-12-22 · Auditor: GitLandingAudit (read-only; no repo edits, no test runs — code reading + hash diff only)
Repos: fork `~/Projects/CrewAiCrows` vs crew `~/Projects/crew`
Goal under audit: *"work on code at the same time with own PR/changes that can be merged if wanted"*

## Verdict in one paragraph

P1–P3 as *designed in `docs/git-sync-design.md`* are largely built and mirrored: per-device
bind (native picker, main-side path), real-head presence, fetch→ff/rebase sync with a sound
refusal matrix, and local branch switching. **The landing loop does not exist** — there is no
commit, push, create-branch, diff, propose, verify, or land code anywhere in `src/` or
`electron/` (only test-rig `push` in `electron/gitRunner.check.cjs:248,288,329,368`). The
verified gate named in the design (`docs/git-sync-design.md:262-263`) is design prose only.
Worse, the pull side that *does* exist is hard to discover: the Sync button only appears when
the *stale, last-fetched* `behind > 0` (`src/components/CodePanel.tsx:236-238`), and Refresh
never fetches — so a peer who pushes landed work is invisible until the local behind-count
happens to be stale-positive. Today the "own PR" is: work in your terminal/IDE, commit + push
outside the app, hope peers press Sync. That is the P0 gap; everything below follows from it.

---

## 1. Current-state map (fork, with crew divergence noted)

### 1.0 Fork vs crew divergence

Byte-identical (sha256): `electron/gitRunner.cjs`, `electron/gitRunner.check.cjs`,
`src/lib/projectBind.ts` (+test), `src/lib/desktop.ts`, `src/components/CodePanel.tsx`,
`src/lib/livePreview.ts` (+test), `src/lib/crews.ts`.

Divergent, git-unrelated except as noted:

- `electron/main.cjs` — git section functionally identical; only refusal-string wording
  differs ("outside CrewAiCrows" fork `:582-598` vs "outside this app" crew), plus crew's
  concurrent uncommitted work (netFetch etc., not git).
- `electron/preload.cjs` — crew adds `netFetch` (concurrent Connections work); git channels same.
- `src/components/AppShell.tsx` — line numbers differ (concurrent Stage/viewTiles edits in
  both); git wiring verified equivalent in both (pick/sync/branches/switch/unbind handlers,
  presence send sites).
- `docs/git-sync-design.md` exists **only in the fork**; crew has the shorter summary at
  `docs/TECHNICAL.md:272` (fork: `docs/TECHNICAL.md:273`). `docs/agent-contract.md` (fork)
  still says "P1+P2" at `:7-8` — P3 landed but the status line was not flipped.
- Both repos have uncommitted concurrent edits (Stage/AppShell/vdo, Connections) — untouched
  by this audit.

### 1.1 Q1 — Bind flow

| Aspect | As built | Evidence |
|---|---|---|
| How | Code channel → CodePanel repo row → **Choose repo…** → native `openDirectory` dialog in main; must be worktree root (`.git` + `rev-parse --show-toplevel` equality) | `CodePanel.tsx:281-287`; `electron/main.cjs:548-565`; `gitRunner.cjs:190-214` |
| Storage | One bind **per crewId per device profile**: `userData/projectbinds.json`, main-process only; renderer never sees the path (display status only: basename/branch/head/dirty/ahead/behind) | `main.cjs:520-543`; `desktop.ts:69-82`; `projectBind.ts:3-7` |
| Invite descriptor | `project {repoUrl?, defaultBranch?}` parses/carries (`crews.ts:47-96`, `:481-489`), renders as a Sidebar link (`Sidebar.tsx:515-536`). **Never used for bind/fetch/clone, and there is no UI to author it** — it can only arrive via a hand-crafted invite | `crews.ts:34-41`; `Sidebar.tsx:515-536` |
| Second member/device | Each device must independently pick its own clone. Nothing tells a newcomer where to clone, and bind accepts *any* repo — no check against the descriptor's `repoUrl`/remote, so binding the wrong project under a crew is silent | `main.cjs:556-561` (introspect-only gate) |
| Multi-topic | One bind per crew shared by all code channels (design choice, `git-sync-design.md:16`); topic ≠ branch (see §1.2) | `main.cjs:559` keyed by crewId only |
| Unbind | Immediate (no confirm), deletes the bind record only, clears status/branches; presence falls back to the manual head label; touches no files | `CodePanel.tsx:213-221`; `main.cjs:664-671`; `AppShell.tsx:662-674`; `projectBind.ts:31-36` |
| Browser build | Repo row omitted entirely (design wanted an inert "needs desktop" line — `git-sync-design.md:13`) | `CodePanel.tsx:190` (`onPickRepo ?` … `: null`); `AppShell.tsx:2437-2446` |
| Refresh triggers | Channel-enter + manual Refresh only. No focus/throttled re-introspect (designed §1.3, not built) | `AppShell.tsx:580-594` |

### 1.2 Q2 — Topic flow (create / switch / push / fetch / rebase)

- **Topic** is a free-standing presence slug (`^[a-z0-9][a-z0-9/_-]{0,63}$`,
  `livePreview.ts:89-102`), persisted in `crew.livepreview.v1`, set in the CodePanel form
  (`CodePanel.tsx:466-477`). It is *not* a git branch and nothing creates one.
- **Create branch: absent.** No `branch -c`/`checkout -b`/`switch -c` in the runner.
- **Switch: exists (P3).** *Branches…* lists **local** branches only
  (`gitRunner.cjs:508-516`, `refs/heads/`), marks current + a topic-match suggestion
  (`projectBind.ts:44-56` exact → `/<topic>` suffix → segment), switch = fixed-argv
  `git switch -- <branch>` after same-call membership re-validation + tracked-dirty /
  in-progress refusal (`gitRunner.cjs:526-566`). Remote branches are never listed, so a
  peer's topic branch cannot be fetched/checked out from the UI.
- **Push / commit: absent.** The runner's write surface is exactly fetch + `merge --ff-only`
  + `rebase` (+abort) + `switch` (`gitRunner.cjs:87-100` design table still accurate).
- **Fetch/rebase (Sync): exists (P2)** — `syncRepo` (`gitRunner.cjs:372-471`): introspect →
  in-progress gate → `fetch --quiet --no-tags <remote-from-upstream>` → re-introspect →
  pure `decideSync` (`:304-325`) → ff (`merge --ff-only @{upstream}`, `:425-436`) or stack
  rebase onto `@{upstream}` with abort-on-conflict (`:438-470`). Outcomes:
  `ff|rebased|up-to-date|ahead-only|conflict` (`desktop.ts:84-93`).
- **Sync discoverability bug:** the button renders only when last-known `behind > 0`
  (`CodePanel.tsx:236-238`), labelled `Sync ↓N`; confirm copy "Fetch + replay your stack
  onto the latest?" (`:239-263`). With `behind == 0`/`null` there is *no* Sync affordance —
  yet only a fetch can discover new remote work (design `git-sync-design.md:49,64-69`
  explicitly wanted a plain `Sync` here; not built).
- **Refusal matrix — human-readable, but transient and code-stripped.** Fixed safe strings
  per code in two places (`gitRunner.cjs:30-51` `SYNC_MESSAGES`; duplicated in
  `main.cjs:580-599` `SYNC_ERROR_MESSAGES` — already drifting in wording). Precedence
  in-progress > dirty > detached > no-upstream (`gitRunner.cjs:313-319`); untracked-only
  proceeds (tracked gate `:314`); `ahead>0,behind>0` is **rebased, not refused** (`:324`).
  But main maps code→string and the renderer contract is `{ok:false, error:string}`
  (`desktop.ts:91-97`, `main.cjs:613-616`), so the UI cannot branch on the code; and every
  git error surfaces only via `mediaNotice` — an 8-second auto-dismissing toast
  (`AppShell.tsx:445-451`, rendered `:2517-2529`), not anchored to the repo row the user is
  looking at. Success outcomes (`ff`/`rebased`/`up-to-date`/`ahead-only`) are **silent** —
  only `conflict` notices (`AppShell.tsx:615-625`).

### 1.3 Q3 — Landing flow

**Does not exist.** No propose/land/verify/queue/diff anywhere; no test or build is ever run
by the app's git surface. Concretely:

- *Who can propose land?* Nobody — no button, envelope kind, or IPC.
- *What does "verified" check?* Nothing. The design's "merge queue / test gate … the
  server-side equivalent of Ship's `--follow=verified`" (`git-sync-design.md:263`) has no
  implementing file.
- *Where is review?* Nowhere in-app: no `git diff`/`log` range surface in runner or UI.
  Review today = external editor/GitHub, or asking a shared agent in chat
  (`CodePanel.tsx:324-423` "Ask a shared agent", outputs land as chat rows —
  `AppShell.tsx:937-1053` agent-result precedent).
- *Propagation after a (manual, external) land?* Peer must open a code channel, see the
  stale-behind Sync button (§1.2 bug), confirm, and ff/rebase. Nothing announces "trunk
  moved to `<head>`" — peers only learn indirectly when someone's presence head changes.

### 1.4 Q4 — Conflicts, stale topics, cleanup

- **Rebase conflict:** runner aborts the rebase and restores the pre-sync stack intact,
  returning outcome `conflict` (`gitRunner.cjs:452-470`, integration-tested
  `gitRunner.check.cjs:352-385`). UX: one toast — *"Sync stopped on a conflict and was
  rolled back — resolve it in your clone, then sync again"* (`AppShell.tsx:621-624`).
  Misleading: nothing is left to "resolve in your clone" (the abort already restored you);
  retrying unchanged will conflict identically. No conflicted-file list (stderr discarded
  by design), no persistent state, and presence still announces `state:"current"` (below).
  The `paused-conflict` state exists in the enum (`livePreview.ts:193-200`) but **no sender
  ever sets it** — all three send sites hardcode `"current"` (`AppShell.tsx:720,1978,2183`).
- **Divergence:** handled by rebase when clean; hard-refused when dirty/detached/
  no-upstream/in-progress (table §1.2). In-progress (e.g. a *manual* paused rebase in the
  terminal) refuses all writes — correct, but surfaced only via the 8s toast.
- **Stale topics / cleanup / abandon: absent.** No remote-branch listing, no topic
  registry, no last-seen/head tracking per topic, no delete/abandon branch UI, no GC.
  A peer's abandoned `agent/x/foo` branch is indistinguishable from live work.
- **Untracked-collision switch failures** collapse into generic `switch-failed`
  (`gitRunner.cjs:558-560`, `main.cjs:597-598`) — user gets no hint which file collided.

### 1.5 Q5 — Presence ("who's working on what")

- Envelope is still v1: `{from, topic, head, state, sharing?}` (`livePreview.ts:204-211`,
  build `:229-249`, parse `:273-284`). The designed v2 optionals (`branch`, `dirty`,
  `ahead`, `behind` — `git-sync-design.md:216-226`) are **not sent and not parsed**;
  `parseCrewLivePresence` rebuilds from the four core fields only.
- `head` is real when bound (12-char slice, `gitRunner.cjs:251`; `presenceHeadFor`,
  `projectBind.ts:31-36`; three send sites replace the old `head:""`), else the manual label.
- Chips (`CodePanel.tsx:160-176`): `from · @topic · head · state` (+`sharing screen`,
  +`different head` when peer head ≠ self effective head). No branch, dirty, ahead/behind,
  commit message, changed files, or build/test state. The designed §1.4 suffix table
  ("you're behind ↓N", "peer dirty", "peer on ‹branch›") is not implemented.
- **One chip per member:** receivers upsert by `from` only
  (`AppShell.tsx:1938-1944`: filter `p.from !== presence.from`), so a member switching topic
  overwrites their previous topic chip — two simultaneous topics per member are invisible
  (design keyed `from`+`topic`, `git-sync-design.md:230`).
- Own-row detail (`projectStatusSummary`, `projectBind.ts:10-25`: branch/detached, dirty,
  untracked count, ↑ahead/↓behind) is **local-only**, never broadcast — peers cannot see it.
- Presence is ephemeral/in-memory by principle (contract §1.6) and code-channel-only; the
  preview iframe is each device's own configured URL, not shared state.

---

## 2. Gap list (prioritized)

### P0 — blockers for the "own PR merged if wanted" loop

1. **No landing loop at all.** No create/push-topic, propose, verify, review (diff), land,
   or withdraw. The entire PR half of the goal is external-terminal work (§1.3).
2. **Sync is undiscoverable when it matters.** Button gated on stale `behind>0`
   (`CodePanel.tsx:236-238`); Refresh never fetches. Landed/pushed trunk work silently
   doesn't propagate (§1.2). Fix is small and exists in design (`git-sync-design.md:49`).
3. **No verified gate.** Nothing runs tests/build, records a verdict, or binds a verdict to
   a head — so even a manual "trust me" land has no in-app evidence trail (§1.3).
4. **Conflict UX is a dead end.** Abort-and-restore is correct git behaviour, but the toast
   misdescribes the state, presence never shows `paused-conflict`, and there is no
   file-level hint or next step (§1.4).
5. **Presence can't answer "who's on what, how stale".** No branch/dirty/ahead/behind in
   the envelope; upsert keyed by `from` only (§1.5). Multi-topic concurrent work — the
   headline use case — is literally invisible beyond one topic per member.

### P1 — needed for the loop to be usable/trustworthy

6. **Error codes stripped at the IPC boundary** (`{ok:false,error:string}`,
   `desktop.ts:91-93`); duplicated message tables (`gitRunner.cjs:30-51` vs
   `main.cjs:580-599`) already drift. UI can't show persistent, code-specific recovery rows.
7. **All git feedback is an 8s toast or silence** — refusals transient, successes silent
   (`AppShell.tsx:445-451,615-625`). Needs a persistent notice anchored in the repo row.
8. **No remote-branch visibility.** Peers' topic branches can't be listed/fetched/checked
   out; stale/abandoned topics have no surface and no GC (§1.4).
9. **Bind accepts any repo; descriptor is inert and unauthorable.** No remote-match check
   vs `project.repoUrl`, no onboarding copy for the second member, no UI to set the
   descriptor (§1.1).
10. **No create-branch.** Topic flow assumes branches pre-exist outside the app (§1.2).

### P2 — polish

11. Browser-build repo row vanishes instead of explaining desktop-only (§1.1).
12. Unbind has no confirm; Refresh has no focus trigger (design §1.3) (§1.1).
13. `switch-failed` doesn't name untracked collisions (§1.4).
14. Docs drift: crew lacks `git-sync-design.md`; fork contract status line stale on P3 (§1.0).

---

## 3. UX design for the missing loop (Crew idiom)

Design constraints carried over from the existing system (non-negotiable, already encoded):
peer data never executes anything on your device (contract Principle 2); every git write is a
click on the *owning/landing* device re-decided locally post-fetch; fixed argv, no URLs, no
shell; presence ephemeral, **proposals/verdicts are channel-visible chat-card rows** (the
`crewAgentJob`/`crewAgentResult` precedent: build/parse with caps, dedupe by id, render as
attributed chat rows — `src/lib/agentJobs.ts:135-356`, `AppShell.tsx:937-1053`).

### 3.1 Surfaces

**A. CodePanel "Topics" section** (replaces the lone repo row; same `codepanel__repo` idiom):
own bound-repo row (as today) + a topic list = union of (presence topics from peers,
local/remote `agent/<name>/<topic>` branches from listing). Each row: member, topic,
branch, short head, dirty/ahead/behind (locally computed for self; presence v2 for peers),
state pill (`current` / `paused-conflict` / `proposed`), and per-row actions (below).
Self row keeps `Refresh / Change… / Unbind / Branches… / Sync` — with **Sync always
visible** (`Sync ↓N` when stale-behind>0, plain `Sync — check for updates` otherwise,
disabled only on local refusal with the reason inline).

**B. Landing chat card** (`crewLanding` envelope family, `sendData` siblings like
`crewAgentJob`, rendered as a persistent chat row in the code channel, not history-synced
chat text — session rows like whisper/agent rows). Card fields: `id, from, topic, branch,
head, baseHead, summary? (≤140, sender-composed), state: proposed|verified|landed|
withdrawn|rejected, verify?: {result: pass|fail|skipped, head, note ≤140}`. Buttons on the
card are *local intents only*: "Verify on my clone" (runs verify locally, §3.3),
"Land" (only enabled on the landing device, §3.4), "Withdraw" (author only, display-only),
"Ask agent to review" (existing shared-agent pipe, unchanged).

**C. Persistent repo notice row** in CodePanel (replaces git use of the 8s toast): last
sync/land outcome with code-specific copy (§3.5), a *Retry sync* / *Open terminal note*
affordance, dismissible but sticky until the next repo action. `mediaNotice` remains for
media/agent notices.

### 3.2 Flow: propose → review → verify → land

1. **Propose (author device).** Preconditions checked locally: bound, clean tracked tree,
   on a topic branch (`agent/<name>/<topic>` convention suggested; existing non-topic
   branch allowed with confirm), upstream set or settable. Action **Push topic & propose**:
   new main-side ops (fixed argv): `push -u origin <branch>` for the topic branch only —
   never trunk. Then broadcast `crewLanding{state:proposed, head, baseHead}`. Confirm copy
   names the branch + remote and warns hooks may run on checkout/merge ops (reuse §4 design).
2. **Review (any member, own device).** Card shows diff summary computed on *this* device
   if it has the branch fetched (`fetch` never happens peer-triggered — only via the
   viewer's own Sync/refresh click): `git diff --stat <base>...<head>` + commit list
   (`log --oneline base..head`), capped (e.g. 50 files / 20 commits, counts beyond).
   "Checkout this topic" = existing switch flow after the viewer fetches (remote branches
   added to the listing, §3.6). Review discussion happens in channel chat; the native
   diff view stays the user's editor — the card links nothing peer-supplied.
3. **Verify (any member or author, own device, §3.3).** Verdict broadcasts back with the
   head it ran against. Stale verdicts (head ≠ card head) render struck-through by the
   pure card-derivation helper.
4. **Land (designated lander device only, §3.4).** Re-decides post-fetch (clean, trunk
   behind==0-or-ff-able, verdict head == current topic head, topic head == card head);
   lands; broadcasts `state:landed` with the new trunk head. Peers see trunk moved via
   presence + their own Sync (§3.6) — still no peer-triggered fetch.
5. **Withdraw/abandon (author or lander).** Display state `withdrawn`; optional remote
   branch deletion is a separate explicit local op with its own confirm (never bundled).

### 3.3 Verify gate

- The verify *command* is local config, never peer-supplied: a per-device setting
  (`crew.verify.v1`: argv array the user types, default empty = "not configured") or a
  repo-tracked `.crew/verify.json` the bound clone already contains (argv + timeout).
  Owner decision D2 picks one/both. Runner: `execFile` argv only, 180s cap, output
  discarded except exit code + first-line summary the *local* user writes — verdict
  envelope carries `{result, head, note≤140}`; raw logs never broadcast.
- Pure `decideLand` in the runner (mirror `decideSync`, `gitRunner.cjs:304-325`): refuses
  dirty/detached/in-progress/no-upstream; requires behind==0 vs trunk upstream for ff-land;
  stale-verdict and head-mismatch refuse with fixed codes.
- Manual-attestation fallback (if D2 = manual): checkbox "I ran the tests on this clone at
  `<head>`" on the proposer's own card only — same envelope shape, `result:"attested"`,
  visually distinct from a machine pass. Never let a peer click someone else's attestation.

### 3.4 Land mechanics (owner decision D4)

Recommended v1: on the lander device — fetch → checkout trunk (`defaultBranch` from
descriptor/upstream, displayed) → `merge --ff-only origin/<topic>` (fast-forward only;
non-ff → refuse `would-rebase`, card offers "rebase my topic then re-propose") → `push`
trunk → optional delete topic branch (separate confirm). Merge-commit/squash variants are
later phases. Real protection stays remote-side (branch protection); the app gate is UX +
evidence, stated honestly in copy.

### 3.5 Refusal / conflict copy (examples, code-keyed, shown in the sticky repo row)

| Code | Copy |
|---|---|
| dirty | "Sync paused — uncommitted changes on this device. Commit or stash them in your editor, then Sync again. Nothing was changed." |
| diverged-clean | "Your topic has 2 commits the trunk doesn't, and the trunk moved. Sync will replay your topic onto the latest trunk." (confirm) |
| conflict | "Sync hit a conflict replaying your topic and put your work back exactly as it was. To resolve: run `git rebase origin/main` in your clone, fix the marked files, then Sync again. Your topic is marked paused-conflict for the crew." |
| no-upstream | "This branch isn't tracking a remote yet — Push topic & propose sets that up, or set an upstream in your editor first." |
| detached | "You're on a detached HEAD. Pick a topic branch above, then try again." |
| verify-stale | "That check ran on an older version of this topic (a1b2…), this proposal is now c3d4…. Run verify again to land." |
| land-behind | "The trunk moved since this was proposed. Sync your topic first, re-verify, then land." |
| fetch-failed | "Couldn't reach this repo's remote from this device — check connection/credentials in your editor/OS, then retry." |

Presence `state` becomes `paused-conflict` after a conflict outcome until the next
successful sync (sender-derivable locally — no peer trust needed), and each refusal above
says what the app did *not* do, mirroring existing string discipline (`gitRunner.cjs:28-29`).

### 3.6 Presence / propagation upgrades (supporting the loop)

- Presence v2 optionals exactly as designed (`git-sync-design.md:218-224`): `branch, dirty,
  ahead, behind`, parse-fail-soft per field (old clients ignore, new clients degrade) —
  chips gain the §1.4 suffixes via a pure helper in `livePreview.ts`.
- Receiver upsert key `from`+`topic` (not `from` alone) → member with two topics shows two
  chips. Card/state pills derive from envelope + landing cards, display-only.
- Remote branches in the Branches list (read-only `for-each-ref refs/remotes/origin/agent/*`
  capped like locals `:147-164`); switching to a remote-only topic = `switch -t` after
  same-call membership validation (new op, separate phase).
- After a landed card, peers' own Sync (§1.2 fix: always visible) + presence head change is
  the propagation story — deliberately no auto-fetch.

---

## 4. Phased implementation plan (fork-first, mirror to crew)

Pattern per existing phases: implement + test + rig in fork (`CrewAiCrows`), then mirror
byte-identical git files to crew (adjust only the two message-table wordings, §1.0), flip
status lines in both `docs/TECHNICAL.md` §18 and fork `docs/agent-contract.md`.

**L0 — Discoverability & honesty fixes (no new write ops; small, do first)**
Files: `src/components/CodePanel.tsx` (always-visible Sync `:236-274`; sticky repo notice
row; success notices), `src/components/AppShell.tsx` (`:610-629` map all outcomes;
presence v2 send `:716-738,1971-1990,2177-2195`; upsert key `:1938-1944`),
`src/lib/livePreview.ts` (v2 fields parse/build `:204-284` + tests, chip-suffix helper),
`src/lib/projectBind.ts` (suffix helper), `src/lib/desktop.ts` (add `code` to results
`:84-97`), `electron/main.cjs` (single message table — import from runner instead of
duplicating `:580-599`), tests in `livePreview.test.ts`/`projectBind.test.ts`.
Exit: Sync always reachable; conflict sets `paused-conflict`; peer chips show
branch/dirty/behind per design §1.4; rig: B pushes externally, A sees `Sync` → ff notice.

**L1 — Propose + diff (first new write op: push topic branch only)**
Files: `electron/gitRunner.cjs` (`pushTopic`, `diffStat`, `commitRange` pure parsers +
tests in `gitRunner.check.cjs`; fixed argv, no URL, remote from upstream config),
`electron/main.cjs` (`project:push-topic`, `project:diff`), `electron/preload.cjs`,
`src/lib/desktop.ts` (types with codes), new `src/lib/landing.ts` (+test) mirroring
`agentJobs.ts` envelope discipline (`crewLanding` build/parse/dedupe, caps),
`src/components/CodePanel.tsx` (Topics section + Landing card), `src/components/ChatPanel.tsx`
(card row rendering like agent results), `src/components/AppShell.tsx` (send/receive/dedupe
like `receiveAgentJob/Result :1041-1055,1945-1950`), `src/index.css` (`codepanel__topics`,
landing-card styles reusing existing chat-row classes).
Exit: author pushes + proposes from UI; peers see card + diff summary on their own clone;
withdraw works. Rig: two-clone bare-remote, propose → peer fetch via own Sync → card diff.

**L2 — Verified gate**
Files: `gitRunner.cjs` (`runVerify` argv-from-local-config only, `decideLand` pure),
settings storage `crew.verify.v1` (+ `ConnectionsSettings`-style section or CodePanel
settings — owner D2), CodePanel/AppShell verdict send/render (stale-verdict strikethrough),
tests (fake-exec runner: peer-supplied argv impossible; timeout≠pass).
Exit: machine verdict (or attestation if D2-manual) bound to head on the card.

**L3 — Land + cleanup/GC**
Files: `gitRunner.cjs` (`landTopic`: fetch→decide→checkout trunk→`merge --ff-only`→push;
`deleteRemoteBranch` explicit-separate op; remote-branch listing incl. `agent/*`),
`main.cjs` (`project:land`, `project:delete-branch`), CodePanel Topics rows (stale pill
>14d without presence, Abandon action = withdraw + optional delete), docs status flips.
Exit: propose→verify→land→peer-sync loop end-to-end in rig; landed card collapses to one
line; topic branch cleanup offered, never automatic.

Each phase: `npm test` + `node --test electron/gitRunner.check.cjs` green, additive-compat
vs pre-change build (old client ignores `crewLanding`/v2 fields), two-client rig per
`docs/git-sync-design.md:245`, raw-stderr grep audit. L1+ write surfaces flagged fork-only
until upstream conversation (same caveat as P2/P3, `git-sync-design.md:272,291`).

---

## 5. Open owner decisions (≤5)

1. **Who may land?** Author self-lands on propose+verify / crew owner only / any member
   (card button enabled per-device by a local setting)? (Remote branch protection is the
   real gate either way — this decides only the in-app button + copy.)
2. **Verify = ?** Auto-run a locally-configured command (which default — `npm test`? —
   and config home: device setting vs repo-tracked `.crew/verify.json`) vs manual
   attestation checkbox vs both (machine pass outranks attestation). Whose verdict counts:
   author's, any one member's, or lander's own fresh run required?
3. **Push authority:** app pushes topic branches (new write surface; SSH-agent assumed,
   HTTPS-private fails closed like fetch) — accept fork-only, or keep push in the terminal
   and make "propose" share-only (weaker: card head may not exist remotely)?
4. **Land mechanics:** ff-only merge into trunk (recommended v1) vs merge commit vs squash;
   delete topic branch after land automatically-offered or never?
5. **Topic lifetime/GC:** stale threshold (e.g. 14 days no presence → "abandoned?"), who
   may abandon/delete a peer's remote topic branch (author only?), and does an abandoned
   card stay in channel history or collapse?

## 6. Method note

Read-only audit: full reads of `docs/git-sync-design.md`, `electron/gitRunner.cjs`,
`electron/main.cjs` git section, `src/lib/{desktop,projectBind,livePreview,crews}.ts`,
`src/components/{CodePanel,AppShell,Sidebar}.tsx` git/presence sections, both repos'
`gitRunner.check.cjs`; cross-repo sha256 comparison of the 10 git files; greps for
push/commit/create-branch/land/verify/diff across `src/`+`electron/` (empty outside test
rigs). No tests were run (per instructions; engine behaviour verified against
`gitRunner.check.cjs` cases by reading).

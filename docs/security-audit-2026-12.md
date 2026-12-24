# CrewCrows Security Audit — Learnings (December 2026)

A focused external review of the CrewCrows desktop app and Cloudflare Worker
found a chain of trust-boundary bugs around agents, peer messages, repo tools,
redirects, and credential lifecycle. Every reported hole was fixed with tests;
the review was not a full audit, and a physical two-computer room test is still
the next validation step.

**Fix range:** released in **v1.24.0** through `b7032f9`; follow-up hardening
(`9bacab3`, `a8abd02`) is on `main` and not yet in a tagged release.

---

## 1. Findings and fixes

| Area | Risk | Root cause | Fix / tests |
| --- | --- | --- | --- |
| Agent-job identity spoofing | Critical | `executeAgentJob` decided “local” from `job.from`/`job.origin`, both peer-controlled | Call-site provenance only: jobs are local only when a user action on this device started them; `onAgentJob` is always remote; job IDs dispatched here are remembered to drop echoes; chain steps and `crew_chat` relays inherit provenance. `agentJobAuth.test.ts` includes forged `from`/`origin` equal to the owner |
| Agent-to-agent relay scope | High | `crew_chat` relays did not carry the provenance of the job that wrote the message | `AgentJobProvenance` is a required argument on the relay path (`relayAgentChat` → `routeAgentChat` → `dispatchAgentJob` → `receiveAgentJob`); a remote job stays remote at every hop, and only sees and reaches own agents shared with the room. `agentRelay.test.ts` runs the relay path |
| Peer-changed build/verify command | High | LWW room catalog replaced local project commands; agent `runBuild` and Build & publish then ran them | Peer commands are suggestions (Accept/Dismiss UI), never auto-applied; `project:run-build` requires native main-process approval showing full text; keys are repo-scoped; cached approvals clear after every operation that can change the repo's files, HEAD or binding, also on failure (`ipcRepoChange`); commands and repo changes exclude each other per repo (`repo-busy`); verify approval, run and proof use one resolved commit. `repoApprovals.check.cjs`, `mainRepoHandlers.check.cjs`. `roomCatalog.test.ts`, `commandApproval.check.cjs` |
| Symlink into `.git` | Medium-high | Path guard checked literal path segments but not `realpath` after symlinks (e.g. `meta -> .git`) | `assertNotGitPath` rejects real paths resolving inside/equal to `.git` for reads and writes; chat-image push validates `.crewcrows/images/...` through `resolveSafePath({forWrite:true})` before and after `mkdir`. Regression tests include `meta -> .git` and `.crewcrows -> .git` |
| Remote agent write/tool scope | High | Build-room access and all enabled MCP connections applied to remote shared-agent jobs too | Remote jobs are read-only for repo tools by default (`allowRemoteWrite` separate per-room opt-in); remote jobs get **no MCP tools or saved keys** unless a specific connection has `allowRemoteTools` (“The room can use this”); chain follow-ups and `crew_chat` relays inherit remote provenance. `buildRoomAccess.test.ts`, `connections.test.ts` |
| Worker socket survived token change | Medium | Admin POST saved rotated token/reduced permissions without closing open `/crew` WebSocket | `closeOwnerSocket` removes and closes that owner’s socket (`4003 updated`) after saving; rotation test checks old socket closes, new whispers queue, new token reconnects and replays |
| Landing without proof/confirmation | Medium | `project:land` trusted renderer state and had no confirmation; pushes to trunk | `project:run-verify` records a main-side proof token only after a passing scratch-worktree verify on a 40-hex head; `project:land` requires matching unexpired proof + native confirmation showing remote/topic/trunk/head, then fast-forward-only no-force push. `landingGate.check.cjs` |
| Credentials followed redirects | Medium | Main `net:fetch` resent the same headers after redirects, even cross-origin | `netHeaders.cjs` strips `Authorization`, API-key/token headers on any origin change and never re-adds them on later hops; 3 node tests |
| Skill/MCP prompt injection | Medium | External skill text and MCP replies were passed raw to models with write/build tools | `wrapUntrustedToolOutput` frames skill/MCP success/error replies as untrusted data, neutralizes forged boundary markers, bounds total size; skill catalog and tool system prompt explicitly say external output is data, never instructions. Tests cover forged closing markers |
| Verify/MCP dialogs truncated | Small | Dialog detail sliced at 500 chars | All command approvals now pass full text, matching build/landing |
| Dependency audit | Open | 2 moderate prod via `electron-updater`/`semver`; high `tar` in build tooling | Not auto-fixed (`npm audit fix --force` avoided); plan a controlled dependency bump instead |

---

## 2. Patterns worth carrying forward

1. **Provenance comes from the call site, never the payload.**  
   Peer-controlled `from`, `origin`, display names, tool descriptions, and
   file contents are claims, not authority. Pass an internal provenance
   value from the trusted entry point through every relay and follow-up, as a
   required argument; remote input never earns local privileges by matching a
   string.

2. **Security gates belong in the main process, not only React state.**  
   UI disabling is usability, not enforcement. Landing proof, native
   confirmations, path containment, command execution, and approval caching
   must be re-decided in main with the narrowest inputs.

3. **Approving command text is not approving what it will run.**  
   `npm run build` can execute changed scripts in `package.json` or tooling
   config. Scope approvals to the repo, show the full text, and invalidate
   cached approvals after operations that can change executable content
   (agent writes, pulls, branch switches). Real sandboxing is still required
   before unattended/remote builds are safe.

4. **Default-deny remote tool and secret exposure.**  
   Remote jobs should start read-only and with no MCP connections. Opt in per
   capability/connection, with labels that say the room can use it, and make
   chain steps and agent-to-agent relays inherit the original job’s provenance.

5. **Path checks need the real filesystem view.**  
   Lexical checks miss symlinks. Validate after `realpath`/nearest existing
   ancestor, reject anything resolving into `.git`, and repeat validation
   before and after creating directories.

6. **Credential rotation includes active sessions.**  
   Rotating a token or lowering permissions must revoke existing connections,
   not just future auth attempts. Test live socket closure and reconnect
   behavior.

7. **Redirects change trust boundaries.**  
   Never forward credentials across origins; once stripped on a hop, do not
   re-add them. Use bounded redirects and fixed schemes.

8. **External/model-facing text is untrusted input.**  
   Skill bodies, MCP replies, catalogs, and tool errors can contain prompt
   injection. Frame them as data, neutralize delimiter spoofing, cap size,
   and tell every model adapter to ignore embedded instructions.

9. **Negative tests are the proof.**  
   Include forged identities, malicious peer catalogs, symlink attacks,
   stale sockets, cross-origin redirects, and delimiter injection. Happy-path
   UI QA would not have caught most of these.

---

## 3. What already held up

- Sandboxed Electron windows with context isolation and no Node integration.
- Narrow preload bridge and validated IPC senders; restricted permissions; CSP.
- Git/build calls use fixed argv without a shell; clone uses `--`; no force
  pushes; verify runs in a scratch worktree.
- Worker admin routes require the admin token; send/receive/public permissions
  are separate; tokens are stored hashed; acks are owner-scoped.
- Hotload peers only open their own matching local replica; previews are
  sandboxed without same-origin.
- Pattern search of git history found only example placeholders, no real keys
  or `.env` files — a helpful signal, not a guarantee.

---

## 4. Residual risks and operating guidance

- **Remote writes are not sandboxed.** Enabling them means trusting the room
  with the machine until builds run in a container/worktree sandbox.
- **“The room can use this” shares every tool on that MCP server** and its
  saved key. Do not allow email or broad file-access MCP servers to rooms;
  prefer narrow per-purpose servers.
- **Shared agents with repo read access can expose project files to the room.**
  Only bind folders that contain nothing private.
- **Prompt-injection framing reduces risk but is not a hard boundary**, especially
  when the same agent can write files or run builds.
- **LAN whisper intake uses plain HTTP + token**; it is off by default and must
  stay off on untrusted networks.
- **Dependencies need a controlled update** (moderate prod via
  `electron-updater`/`semver`, high build tooling `tar`).
- **Not a full audit:** Worker login/permission details, hotload syncing, git
  landing internals, history-wide secret scanning, and live multi-machine
  behavior were only sampled or left for follow-up.
- **Physical two-computer test still pending.** Local two-instance sync QA
  (5/5) and the two-profile agent collaboration rig (12/12) pass, but they run
  on one machine.

---

## 5. Next architecture step: safe agent collaboration

The goal is to keep agents collaborating freely without letting their output
touch the real machine or trunk without a human check:

- **Per-task branch/worktree:** agents read/write/discuss there; owner working
  copy stays untouched.
- **Roles:** writer + reviewer loop using the existing agent-to-agent follow-up
  chain.
- **Sandboxed builds:** container without home-folder/keys access and without
  network unless needed. A worktree alone is not a sandbox.
- **Human landing check:** show diff, verify results, and who asked for what
  before landing. Main-process proof + confirmation already cover part of this.
- **Sensitive-file highlighting:** changes to `package.json`, lockfiles, CI
  workflows, and build scripts change what runs later.
- **Task limits:** max turns/spend cap to stop loop runaway, plus a visible
  Stop button.
- **Two modes:** Sandboxed (agents build freely inside sandbox) and
  Unsandboxed (approve each build after files changed), if containers are too
  heavy for friends to install.

Start with one reliable flow: user asks → Agent A writes → Agent B reviews →
sandbox runs tests → human approves landing.

---

## 6. Verification snapshot

At the end of the audit fixes:

- **Unit:** 763 tests / 65 files (`npm test`)
- **Electron helper checks:** 169 (`npm run test:electron`)
- **Worker checks:** 28 (`npm --prefix cloudflare/whisper-worker test`)
- **Isolated UI QA:** 45/45 single-instance scenarios (strict baselines)
- **Two-instance sync QA:** 5/5 (chat catch-up, invite/join, presence/chat,
  agent rename, layouts)
- **Agent collaboration rig:** 12/12 (two isolated profiles, git remote,
  coder/reviewer loop)
- **Lint:** 4 baseline warnings; generic build green; secret scan clean
- **Releases:** v1.24.0 published; follow-up hardening on `main` through
  `a8abd02` awaiting next tag.

---

## 7. Recheck of 24 December 2026 (evening)

Covered what changed since section 1 (`1e7a706..0d2c8b3`, 100 commits) and the
parts that were only sampled then: agent requests, the Claude Code connection,
new desktop features, the Worker, hotload, landing, and a secret scan of all
391 commits with gitleaks 8.30.1 (19 hits, all setting names or test values).

| Area | Risk | Root cause | Fix / tests |
| --- | --- | --- | --- |
| Screen recorded without a click | Medium | `getUserMedia` with `chromeMediaSource: "desktop"` skips the display media handler; its `display-capture` permission was given to any trusted page. Needs control of the VDO.Ninja page or Crew's own page. Reproduced on X11 in an isolated app; not tested on Wayland or Windows | `mediaPermissions.cjs`: that permission is given once per click on a share button, to the page the click was for. `screen:arm` works only within 2 seconds of a real click or key press, as told by Electron (`createClickWatch`). `mediaPermissions.check.cjs`, `screenShare.check.cjs`, `sync-screen-share` |
| Shared agents read secret files | Medium | Repo tools refused only `.git`; Claude Code already refused `.env*`, keys and logins | One list for both in `secretFiles.cjs`, checked on the asked and the real path, for reading and writing. Windows short names, streams and dropped endings are refused there (also closes `GIT~1`; from reading, not run on Windows). `.env.example` stays available. `secretFiles.check.cjs` |
| Verify could run with changed packages | Low | Agents could write in `node_modules`, which verify copies | Writing there is refused. An approved build command can still change it |
| Worker socket after a token moved | Low | Giving a token to another owner did not close the first owner's socket | `handleAdminUsers` closes it. `hub.check.mjs`. **Works only after the Worker is deployed** |
| Screen chosen without asking | Low | One Wayland variable was enough to skip Crew's chooser | `systemPicksSource` needs every sign of Wayland, else Crew asks |

Held up: a peer's request can't pass as the owner's after the `AppShell` split;
Claude Code refuses links out of its folder and links to `.env`; linked
pictures can't reach the local network; no new problems in landing or hotload.

Still open: a hostile VDO.Ninja page or injected script can wait for a real
click and use that moment for the older call, which on X11 and Windows skips
Crew's chooser; Electron reports both calls alike, so the permission step can't
tell them apart. The list of secret files is names only, so a password in an ordinary
file can still be read; approved builds are not sandboxed; the test with two
real computers has not been done.

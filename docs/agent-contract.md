# CrewCrows — Agent Contract (v0)

Status: **v0, partially implemented (2026-12-22).** Implemented:
identity separation (§0), the `crewAgentStatus` / `crewLivePresence`
envelopes (§3, as-built deviations noted inline), screenshot sharing
(§5, getDisplayMedia picker flow), code channels + LivePanel, and per-device
git bind/sync P1+P2 (`docs/git-sync-design.md`), and the invite
project descriptor (§2). Still proposed: the agent endpoint
poll/ack (§4).
Status flips per feature when it meets the merge-back criteria in
§6. Companion doc: `docs/TECHNICAL.md` (§18 fork additions; storage
keys §3, invite format §5, external provisioning §17). §2 was
flipped to implemented on 2026-12-22 (descriptor + tests); §4
remains proposed.

## 0. Identity separation (Phase 0, implemented)

This fork shares the wire formats with upstream Crew (the `crew://`
scheme and the `crew1.…` invite format) but is a distinct Electron
app with its own profile, so both can be installed and run side by
side:

| Identity surface | Upstream Crew | CrewCrows (this fork) |
|---|---|---|
| `build.appId` / top-level `desktopName` | `app.crew.desktop` | `app.crewcrows.desktop` |
| Linux `setDesktopName` | `app.crew` | `app.crewcrows` |
| Electron `userData` pin (`electron/main.cjs`) | `<appData>/crew` | `<appData>/crewcrows` |
| `build.productName` | `Crew Crows` | `CrewCrows` |
| Artifact names | `Crew-Crows-*` | `CrewCrows-*` |
| `build.publish` / auto-update feed | GitHub Releases of upstream | its own GitHub Releases (`SilverServerT/CrewCrows`, via `build.publish` + `UPDATE_RELEASES_URL`); never upstream's |
| Package `name` | `crew` | `crew-crows` |
| `build.protocols` scheme | `crew` | `crew` — **unchanged in Phase 0** (see caveat) |

Isolation comes from `userData`: crews, session, preferences,
`localStorage` (the existing `crew.*` keys keep their names — they
are private to whichever profile holds them), and the Electron
single-instance lock are all per-profile, so the two apps neither
share state nor block each other from running simultaneously.

**Shared-scheme caveat (deliberate, unresolved).** The OS allows
only one handler per URL scheme. Both apps register `crew` —
packaged builds via `build.protocols` and
`app.setAsDefaultProtocolClient("crew")` — so the last installer /
registration wins, and a clicked `crew://join/<code>` link may open
upstream Crew instead of CrewCrows (or vice versa). Because both
apps parse the identical link format, the invite still imports
correctly in whichever app opens; the cost is UX confusion, not
data loss. Renaming this fork's scheme is out of scope for Phase 0:
it needs its own migration (new scheme or dual registration,
invite-link generation, parser mirrors in `src/lib/crews.ts` and
`electron/main.cjs`) and must not land as a drive-by.

## 1. Principles

1. **Standalone and inert by default.** Every agent feature is
   opt-in and off until the user enables it on that device. With no
   endpoint configured, no agent running, and no descriptor/envelope
   support exercised, the app behaves exactly like upstream Crew.
   Connections entries are likewise never fetched or probed
   automatically (`src/lib/connections.ts`).
2. **A device executes only its own agents.** Anything arriving
   over VDO (envelopes, chat, an invite descriptor) or from an
   endpoint is, at most, a request to run an agent *locally
   configured and enabled on this device*, selected by an allowlist
   entry defined on this device. Peer data never executes commands,
   opens paths, fetches URLs, clones repos, or captures the screen
   (§4, §5). A provisioned bot guest is an ordinary VDO peer; there
   is no sender-trust concept (TECHNICAL §17).
3. **Tokens live only in dedicated keys.** Each feature that needs
   a credential gets its own storage key (e.g.
   `crew.connections.secrets.v1`, separate from the entries list). A
   token never appears in
   Connections exports (the export shape in
   `connectionToBridgeExport` is fixed and token-free), in invites
   or the project descriptor (§2), in VDO URLs, in envelopes (§3),
   in screenshot metadata (§5), or in logs — invite codes and
   tokens are never logged (deep-link discipline, TECHNICAL §5).
4. **No hardcoded endpoints.** Agent endpoints are entered and
   confirmed by the user in this device's settings. No host, LAN
   address, port, or token is baked into source, build config,
   invites, or envelopes, and nothing is taken from an invite or a
   peer message as an endpoint (§4). Validation mirrors
   `validateConnection`: parseable URL,
   allowed scheme, host present, no embedded credentials, length
   caps, fail closed.
5. **Additive compatibility.** Invite and wire changes are additive
   optional fields only (TECHNICAL §17): older clients ignore
   unknown invite fields and unknown envelope keys/kinds, and new
   clients drop malformed pieces silently (fail soft, never throw,
   never block the rest of the invite/message).
6. **Ephemeral is ephemeral.** Presence-style signals (§3) live in
   memory only — never in channel history, never in
   `localStorage`, cleared on leave/channel switch/unmount. Only
   explicit user content (chat text/images) persists, under the
   existing history rules.
7. **Broadcast means public.** `sendData` envelopes reach the whole
   channel group; targeted `sendData` is ignored by receivers
   (spike-verified, TECHNICAL §11), so anything sent on this pipe
   must be safe for every peer in the channel to see.

## 2. Invite project descriptor (implemented)

As built (`parseProjectDescriptor`, `src/lib/crews.ts`): additive
optional `project {repoUrl?, defaultBranch?}` on the v1 payload,
persisted on the local `Crew` record, adopted on invite-merge only
when the local crew has none (append-only, like channels). Caps are
tighter than sketched: `repoUrl` ≤ 512 (http/https with host, no
embedded credentials, or scp-like `git@host:path`), `defaultBranch`
≤ 128 branch-shaped token; invalid fields drop silently and the
invite still imports. The Sidebar header links the repo (explicit
click only, http/https only; scp-like URLs render as text).

Current invite payload (`src/lib/crews.ts`, `CrewInvitePayload`):

```json
{ "v": 1, "name": "…", "room": "…", "password": "…", "channels": [ … ] }
```

Proposed additive, optional **project descriptor** — a nested
`project` object with two optional string fields:

```json
{ "v": 1, "name": "…", "room": "…", "password": "…", "channels": [ … ],
  "project": { "repoUrl": "https://example.invalid/team/project", "defaultBranch": "main" } }
```

Rules:

- `project`, `repoUrl`, and `defaultBranch` are each optional;
  omit `project` entirely when both are empty.
- Validate on decode like the other fields: strings trimmed and
  length-capped (proposed: `repoUrl` ≤ 2048, matching the
  connections URL cap; `defaultBranch` ≤ 200), `repoUrl` must be
  `http:`/`https:` with a host and **no embedded credentials**,
  `defaultBranch` single-line with no whitespace/control
  characters. An invalid descriptor is dropped and the invite
  still imports (fail soft, like invalid `channels`).
- The descriptor is **informational only**: never auto-clone,
  fetch, or run anything from it. If shown in UI, the repo URL
  opens only on an explicit user click through the existing
  external-link path. It must never carry credentials, tokens,
  endpoint URLs, or local filesystem paths.
- Compatibility: `payloadFromObject` in current clients ignores
  unknown fields, so a descriptor-bearing invite still joins an
  older CrewCrows/upstream client (the descriptor is lost if
  that client re-encodes the invite). On upsert-merge by
  room+password, the proposed default is: adopt the invite's
  descriptor only when the local crew has none; never overwrite a
  locally set one (mirrors the append-only channel merge).
  Persistence would extend the `Crew` record inside
  `crew.crews.v1` — a future phase.
- Size: `crew://join/<code>` links are capped at 4096 chars total
  (TECHNICAL §5), so descriptors must stay short; pasted codes
  have no such cap in the parser.

## 3. Envelopes (implemented): `sendData` siblings of `crewTyping`

Implementation: `src/lib/agentStatus.ts` (`crewAgentStatus`),
`src/lib/livePreview.ts` (`crewLivePresence`), dispatched by
`VdoPeerTracker` (`onAgentStatus` / `onLivePresence` in
`src/lib/vdo.ts`), rendered as roster badges
(`src/components/Sidebar.tsx`, 5-minute freshness) and CodePanel
chips. As-built deviations from the v0 sketch below: `detail` cap is
140 (not 280) and control characters are not stripped; presence
`state` enum is `current|paused-conflict|paused-diagnostic|gone|
undone|unknown` (Ship paused-state vocabulary; an unrecognised state
degrades to `unknown` rather than dropping the envelope);
`bundleGen` is not implemented (unknown fields are ignored, so a
future sender may add it additively); presence also carries optional
`sharing: true` while the sender publishes a screen share, and the
announced `head` is the bound repo's real short HEAD when a project
bind exists (`presenceHeadFor`, `src/lib/projectBind.ts`).

Transport mirrors typing exactly: outgoing
`{ sendData: { crewTyping: { from } } }` today
(`AppShell.tsx` → `VdoPeerTracker` in `src/lib/vdo.ts`), arriving
as `{ dataReceived: { crewTyping: { … } } }`. The two agent
envelopes ride the same pipe as siblings — NOT chat messages:

```json
{ "sendData": { "crewAgentStatus":  { "from": "Sam's agent", "kind": "working", "detail": "running tests", "ts": 1766443200000 } } }
{ "sendData": { "crewLivePresence": { "from": "Sam's agent", "topic": "crew-crows", "head": "a1b2c3d", "state": "live", "bundleGen": 7 } } }
```

### 3.1 `crewAgentStatus`

| Field | Required | Meaning |
|---|---|---|
| `from` | yes | Sender label (same role as `crewTyping.from` — the display/agent name peers already see). Non-empty string, capped (proposed ≤ 64). |
| `kind` | yes | One of `thinking` \| `working` \| `tool` \| `done` \| `error`. Anything else: drop the envelope. |
| `detail` | no | Short human-readable note (e.g. a tool name). Single line, capped (proposed ≤ 280), control characters stripped. Never secrets, tokens, prompts containing credentials, or local paths. |
| `ts` | yes | Sender timestamp, epoch ms (finite number). Used only for staleness display; receivers tolerate clock skew. |

### 3.2 `crewLivePresence`

| Field | Required | Meaning |
|---|---|---|
| `from` | yes | Sender label, same rules as above. |
| `topic` | yes | What the agent is present for (e.g. project/channel topic). Capped string; display only. |
| `head` | yes | Short head identifier (e.g. short commit id). Capped string; never a local path, never fetched or executed by receivers. |
| `state` | yes | Proposed v0 values: `live` \| `idle` \| `ended`. Unknown values: drop (final enum is an open decision, §7). |
| `bundleGen` | no | Proposed: non-negative integer generation counter for the live bundle, monotonic per `from`+`topic`; receivers ignore a lower generation than the one already shown. |

Receiver/transport rules for both envelopes:

- Parse defensively in the tracker style: wrong types, missing
  `from`, unknown `kind`/`state`, over-cap strings → drop
  silently, never throw, and checking one sibling must not
  suppress the others.
- **Ephemeral, never history:** in-memory UI state keyed by
  sender, never passed to `saveChatHistory`, never persisted;
  cleared on channel leave/switch, sign-out, and unmount.
  `done`/`error` are terminal for the active spinner;
  agent-status UI rows (never written to history) are the existing
  precedent for non-history rows.
- Display only: `topic`/`head`/`detail` are never followed,
  fetched, or executed (Principle 2), and per Principle 7 they
  are public to the channel — no tokens, passwords, or private
  paths, ever.

## 4. Agent endpoint contract (proposed; client-relay v1 implemented)

As built (2026-12-22, `src/lib/agentJobs.ts` + `src/lib/agentExec.ts`):
instead of a bridge poll/ack endpoint, jobs ride the room data pipe
(`crewAgentJob`/`crewAgentResult` envelopes, §3 transport rules) and
execute **only on the sharer's own client** against their own
configured Ollama connection (`/api/chat`, `think:false`, 120s timeout).
Sharing is opt-in per device (`crew.agentshare.v1`: enabled +
connectionId + optional crew restriction, Settings → Agent share);
the executor accepts a job only when enabled, the job's agent label
exactly matches the shared connection's name, and crew restriction
(if set) matches. Prompts/results are channel-visible (caps: prompt
≤8192, result ≤16384), deduped by job id, one job at a time (queued),
with agent-to-agent chaining (`chain` steps, max 3 hops, previous
output embedded) for dev handoffs like coder → reviewer. A job that
came from a peer keeps remote rights through every chain step and
`crew_chat` relay: only shared agents, MCP connections opened to the
room, and write tools with the owner's remote-write opt-in. A client
ignores a peer job whose `channelId` is not the channel it arrived in, and
files a peer result only in the channel remembered for its job. The
bridge-shaped endpoint below remains the proposed alternative when a
bridge-hosted variant is wanted; the client-relay variant needs no
server and works wherever VDO signalling works.

Proposed design: opt-in, user-entered endpoint, dedicated token key,
long-poll with an `after` cursor, ack only after the job has been
handled locally, exponential backoff (1s → 30s), abort on
stop/unmount — proposed keys (names v0):

- Settings: `crew.agent.settings.v1` — `{ enabled: false, endpoint: "<user-entered>" }` (default OFF).
- Token: `crew.agent.token.v1` — dedicated key, never shared with
  other features, never exported (Principle 3). Clearing the token
  removes the key and disables polling.

Validation (same rules as `validateConnection`): endpoint required
when enabled, ≤ 256 chars, `http:`/`https:` only (a future `ws:`
transport needs its own review), host required, embedded
credentials rejected ("use the token field instead"). The
endpoint value comes **only** from this device's settings UI —
never from an invite, descriptor, envelope, Connections export,
or VDO URL.

Poll/ack shape (proposed):

- `GET {endpoint}/agent/next?wait=20&after=<seq>` with header
  `X-Agent-Token: <token>`; response tolerated as
  `{ after: <number>, job?: { id: <number>, job_id: "<string>", agent: "<local agent id>", … } }`,
  parsed defensively: invalid shapes are dropped and polling
  continues with backoff on error.
- `POST {endpoint}/agent/<job_id>/ack` with the same token header,
  sent **only after** the job has been handled locally (started
  or terminally rejected — e.g. unknown agent, §below), mirroring
  "ack after playback starts". Ack failures surface generically
  and never log the token or job payload.
- **Own-agents-only execution:** `job.agent` must match an agent
  configured and enabled *on this device* (a local allowlist).
  Unknown agents are not executed. Jobs name a locally registered
  action with validated, capped parameters — there is no generic
  "run this shell command / open this path" payload, and nothing
  in a job may widen what the local agent definition allows.
- Inert while disabled/misconfigured: no fetch, no probe, no
  startup contact. Errors back off silently (1s → 30s cap) and
  polling aborts on disable, sign-out, or unmount. Settings are
  device-global, so polling survives crew switches
  — but execution is still only ever this device's own agents.

## 5. Screenshot consent rules (implemented, desktop only)

As built: composer **Screen** button → Chromium `getDisplayMedia`
picker (OS/browser source picker; the explicit pick is the consent) →
`grabStreamFrame` grabs one frame (`src/lib/image.ts`, 5s frame
timeout) → bounded JPEG re-encode (`dataUrlToChatImage`) → existing
`crewChatImage` pipe. Deviations from the sketch below: there is no
Electron `desktopCapturer` IPC and no separate post-capture
preview/confirm step — the system picker is the preview/consent
surface and the pick sends immediately; cancelling the picker sends
nothing, and a picked source with no picture surfaces a generic
error. The rules below remain the design record; the
no-silent-capture and own-device-only invariants hold as built.

- **Explicit, local, per-capture consent:** a screenshot is taken
  only from an explicit action by the user on the device that owns
  the screen (a capture button, optionally a per-capture confirm
  naming the source). No peer message, envelope, invite, or
  endpoint job can trigger a capture — the capturing device
  executes only its own user's consent (Principle 2). There is no
  IPC or endpoint path that captures silently.
- **Preview before send:** the user sees the image first and
  confirms or cancels; the send surface states who receives it.
  If sent as a chat image it rides the existing `crewChatImage`
  pipe (broadcast to the channel, *not* private — Principle 7)
  under the existing caps (sendData ≤ 262144 chars); desktop history
  stores a short `crew-image://local/<sha256>.<ext>` ref backed by
  `<userData>/chat-images/` (browser fallback keeps inline images
  ≤ 60000 chars) and then persists under the normal history rules.
  The unsent preview is never persisted or uploaded.
- **No automatic attachment:** screenshots are never attached to
  agent-status envelopes, poll/ack traffic, exports, or logs.
  Metadata is stripped; filenames carry no device, endpoint, or
  token data; the pre-send warning notes a screenshot may contain
  secrets (passwords, codes, source) visible to every recipient.
- Rig/QA screenshots (TECHNICAL §10) stay a development practice on
  isolated fake-device profiles — they are not the in-app feature.

## 6. Merge-back criteria (per feature)

Common gates for every feature below: default-off/inert behavior
unit-tested (e.g. fake-fetch assertions that no request is made
while disabled, fake-fetch style); parser tests for every
accepted/rejected shape (invalid drops silently, unknown enum/key
ignored, caps enforced, never throws); ephemeral signals proven
never to reach `saveChatHistory`; a token-isolation audit (token
strings absent from exports, invites, VDO URLs, envelopes, and log
lines); no hardcoded endpoint/host/token anywhere (grep audit);
additive compatibility verified against a pre-feature build (old
client joins new invite / ignores new envelope); a two-client rig
check (TECHNICAL §10) for any visible behavior; and a
`TECHNICAL.md` update (storage keys §3, flows §4/§17) plus this
contract's status flip when the feature lands. Each feature lands
separately and revertibly — token handling, transport, and
execution are never bundled into one diff.

| Feature | Extra gates |
|---|---|
| Identity separation (§0) | `grep` audit: no `app.crew.desktop` or `"crew"` userData pin left outside docs/history explaining upstream; `npm test` + `npm run lint` green; no `build` run raced against other agents' `dist/` |
| Invite project descriptor (§2) | Old-client decode test (descriptor ignored, invite still imports); invalid descriptor drops without failing the invite; descriptor excluded from any auto-action (no fetch/clone code path) |
| `crewAgentStatus` (§3.1) | Unknown `kind` dropped; `done`/`error` clear active state; reload-after-clear shows no persisted status |
| `crewLivePresence` (§3.2) | Unknown `state`/stale `bundleGen` ignored; `topic`/`head` rendered as text only (no fetch/execute) |
| Agent endpoint (§4) | Unknown-agent job never executes (allowlist test); ack sent only after local handling; backoff/abort tested with fake fetch; disabled ⇒ zero requests |
| Screenshots (§5) | No capture/send path reachable without the consent UI (no endpoint/IPC trigger); cancel sends nothing; sent image obeys existing chat-image caps |

Upstream merge-back note: the Phase 0 identity diff
(appId/desktopName/userData/productName/artifacts/publish removal
plus the null-URL updater guard in `electron/main.cjs`) is the
only part that diverges from upstream's identity; features in
§2–§5 are designed to be upstream-compatible (additive invite
field, additive `sendData` siblings, opt-in poller), so each can
be cherry-picked or dropped independently. Nothing here may
depend on renaming the shared `crew://` scheme (see §0 caveat)
until a scheme migration is planned on its own.

## 7. Open decisions for v1

- `crewLivePresence.state` final enum, and `bundleGen` type +
  monotonicity scope (per `from`, per `topic`).
- Caps and staleness TTLs: `detail`/`topic`/`head` lengths,
  active-status expiry, `done`/`error` retention in UI.
- Descriptor merge rule on upsert (adopt-if-absent proposed in
  §2) and whether the descriptor persists on the `Crew` record.
- Agent job payload schemas per locally registered agent; final
  endpoint routes/header names (§4); whether a `ws:` transport is
  ever approved.
- Screenshot retention beyond normal chat-history rules, and any
  redaction affordance before send.

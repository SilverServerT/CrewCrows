# Future idea: agent health checks (local polling + failure cooldown)

Status: **future idea, not implemented** (written 2026-12-23 after the
Ollama6gb hang exposed a gap in agent availability).

## Problem observed

CrewCrows currently decides whether an agent is "online" from configuration
only: enabled connection + runnable template + saved secret (when required) +
model selected (`connectionAvailability` in `src/lib/agentAvailability.ts`).
It never checks reachability.

Example: the live `Ollama6gb` connection points at
`http://192.168.178.60:11434/` (`qwen3:8b`). The host answered ping and TCP
connected on ports 11434/22, but its Ollama HTTP API and SSH both hung with
zero bytes (`/api/version`, `/api/tags`, `/api/ps`, `/` all timed out). The
roster still showed Ollama6gb as online, `@crows` dispatched to it anyway,
and the job eventually failed with "The agent didn't answer in time."
(Failed agent jobs are now suppressed from chat, but the stale-online state
and wasted dispatch remain.)

Meanwhile the local `Ollama12gb` (`localhost:11434`) was healthy and had
`qwen3.5:9b` loaded.

## Goals / non-goals

**Goals**

- Don't dispatch agent jobs to local/LAN agents that are clearly unreachable.
- Show an honest online / unreachable state in the roster and agents list.
- Stop repeated 120s timeouts after an agent has just failed.
- Preserve privacy: no new automatic traffic to public cloud providers.

**Non-goals**

- No cloud provider quotas/rate-limit burn from background polling.
- No background reachability probing of public internet endpoints.
- No new server/bridge; stays device-local.

## Proposal

### 1. Local/LAN-only reachability polling

Poll only connections whose URL is clearly on the local machine or LAN:

- Loopback: `localhost`, `127.0.0.0/8`, `::1`.
- Private/link-local ranges: `10/8`, `172.16/12`, `192.168/16`,
  `169.254/16`, IPv6 `fc00::/7`, `fe80::/10`.
- `.local` mDNS names.

Use the existing template probe paths from
`src/lib/connectionTemplates.ts` (e.g. Ollama `GET /api/tags`,
OpenCode `GET /api/info`, OpenAI-compatible `GET /v1/models`), using saved
secrets only for auth exactly like the existing explicit **Test** button.

- Interval: ~30s, with small jitter; also one check shortly after a channel
  join/focus (or on demand), not a thundering herd.
- Timeout: ~2s per probe (separate from the job timeout).
- Run through the main-process `net:fetch` proxy (CORS-proof; no credentials
  in renderer logs).
- Pause polling while the window is hidden/minimized or the browser reports
  offline; resume on focus/online.
- Result is cached in renderer state (ephemeral, never exported).

### 2. No automatic cloud polling

Public-internet connections (OpenAI, Gemini, Groq, OpenRouter, Anthropic,
Cloudflare, ElevenLabs, remote MCP/OpenCode URLs, etc.) keep the existing
config-based availability. Their health stays explicit: the **Test**
button (or a new **Check now** action) updates the cached status for that
session. This preserves the documented Connections rule that Crew never
contacts public endpoints automatically.

### 3. Failure cooldown / circuit breaker (all agents)

Independent of polling, learn from real job outcomes:

- On a job timeout, network error, or unreachable-host error, mark that
  connection unhealthy for a cooldown window (suggested: 2–5 minutes) with
  the safe reason and timestamp.
- While unhealthy, `@crows`/mentions skip it instead of dispatching another
  full-timeout job. Show a small notice such as:
  `Ollama6gb unreachable — skipped (timed out 2m ago)`.
- A successful response clears the unhealthy state immediately.
- Auth/config errors (401/403/no model) already surface their own state; keep
  them distinct from transient reachability.
- Cache is in-memory per app session (reload clears it); never stored in
  connection exports or sent over VDO.

## UX sketch

- **Sidebar/Agents & models badges:** green dot only when configured and
  healthy; local agent shows a grey/offline dot + tooltip
  `Unreachable — last checked 12:34` (or `Last job timed out`).
- **`@crows` / mentions:** skip unhealthy agents with one compact notice
  listing skipped names; no chat error lines (already suppressed).
- **Connections row:** show last health result if present; **Test** remains
  the explicit probe for all providers. Local rows may show `Auto-checked`.
- **Settings → Connections:** optional toggle (decision below), e.g.
  “Check local/LAN agents for availability every 30s”.

## Open decisions

1. **Default for local polling:** on by default for local/LAN only (matches
   the desired behavior and still keeps public internet untouched), with an
   explicit off switch? Or opt-in to strictly honor the current “never
   contact automatically” wording? Recommendation: default **on** for
   loopback/LAN with clear Settings copy, and update the Connections policy
   text to say “local/LAN availability checks only; public endpoints are
   explicit-only”.
2. **Private vs public IP classification:** treat DNS names resolving to
   private IPs as local? (Would need a lookup step; simplest v1: literal
   IPs + `localhost` + `.local`, let others stay explicit-only.)
3. **Probe auth failures:** should a 401 from a local provider’s probe count
   as offline or just configured-but-auth-broken? Recommend a distinct
   `auth-error` state shown honestly, not “offline”.

## Implementation sketch (when picked up)

- `src/lib/agentHealth.ts` (pure): URL locality classifier, health record
  `{state: 'unknown'|'online'|'unreachable'|'auth-error', checkedAt,
  reason?}`, cooldown transitions (`markJobFailure`, `markJobSuccess`,
  `isCoolingDown`), `shouldPollUrl(url)`.
- `electron/main.cjs` / preload: reuse `net:fetch` + template probe via a
  narrow `connections:health` IPC (or do probes from renderer using existing
  `netFetch` bridge) with 2s timeout and no secret logging.
- `src/lib/agentAvailability.ts`: accept optional health record in
  `connectionAvailability`; expose `reason`/`checkedAt`.
- `src/hooks/useAgentChat.ts` (`buildAgentDirectory`/`@crows` branch):
  consume health + cooldown to set `online:false` and collect skipped names.
- `src/components/AppShell.tsx`: poller effect (visibility/online aware),
  status cache state, notice for skipped agents.
- `src/components/ConnectionsSettings.tsx` / agents list: badge + tooltip;
  optional toggle in settings.
- Tests: `src/lib/agentHealth.test.ts` (URL classification, cooldown,
  transitions); Vitest fake-timer/probe cases for local-only polling and
  cloud exclusion; QA scenario or unit coverage for `@crows` skipping
  unavailable agents; update `docs/TECHNICAL.md` and Connections policy text
  if the local-polling exception is adopted.

## Acceptance criteria

- `Ollama6gb`-style wedged host is marked unreachable within ~2s of a check
  and skipped by `@crows` without waiting for a 120s job timeout.
- Healthy `localhost`/LAN Ollama/OpenCode shows online and works normally.
- No automatic requests go to public cloud connection URLs.
- A transient job failure puts that agent in cooldown; a successful job
  clears it; skipped agents are explained in one short notice, never as
  chat error lines.
- Poller pauses when app is hidden/offline and does not log URLs with
  secrets or tokens.

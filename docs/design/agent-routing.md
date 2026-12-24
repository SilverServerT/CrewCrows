# Crew-native agent conversation routing

Status: P1 implemented (`src/lib/agentRouting.ts`). Replaces the external bridge
chat bots (CrowAi/Ollama VDO guests + PC2 relay): no external daemon should be
needed to decide who answers a chat message.

## Why

The old setup had two independent "brains" in the room — Crew-native agents
(shared LLM/agent connections) and the external bridge bots. The bridge
forwarded every chat line to an OpenCode session and posted answers as bot
guests, so it answered `@openrouter` / `@gemini-free` / `@cloudflare-workers-ai`
"in their place" and duplicated real agent replies.

## Rules (`routeChatMessage`, pure)

1. **Only human text is routable.** Messages flagged agent-authored/system or
   empty are ignored (loop guard; agent results are rendered as chat rows with
   agent metadata and never re-enter the router).
2. **Explicit `@mention` is exclusive and final.** Aliases = canonical agent
   name + short `@handle` (case-insensitive, longest match first, multi-word /
   parenthesised names supported). Only the matched agents are dispatched;
   mention tokens are stripped to build the prompt (empty → intro prompt).
   Multiple mentions dispatch in mention order.
3. **Unknown `@mention` never falls back.** If the message contains an explicit
   `@token` that matches no known agent, the router returns `unknown-mention`
   and nobody answers (no default agent, no follow-up).
4. **Offline mentioned agents are not dispatched.** They are returned in
   `offline` so the UI can show a notice (e.g. paused / missing key / no model
   / stale peer announcement). Mixed mentions dispatch only online ones.
5. **No mention = quiet by default.** Optional follow-up target (the last agent
   that answered in this channel within `AGENT_FOLLOWUP_WINDOW_MS` = 2 min)
   or a room default agent can answer plain follow-ups; never a broadcast.
   Follow-up takes precedence over default agent; offline targets ignored.
   Only answers to this user's own jobs count. With "ask B, then C" on other
   people's devices, C's step is started by B's device, so the follow-up
   target stays B.
6. **One answer per agent per message**, owner-device execution only, results
   rendered as `[AI] owner: @handle · model`.

## Wiring

- `AppShell.sendChat` builds the directory each send:
  - local connections (`kind llm|agent`, any enabled state) with availability
    from `connectionAvailability(conn, hasSecret)` — paused/missing key/model
    are offline but still mention-resolvable so the user gets an offline
    notice;
  - fresh shared agents (`sharedAgentsRef`: own shared + fresh peer
    announcements) online;
  - local wins name collisions.
- `appendAgentResult` records `lastAgentAnswerRef[channelId] = {agent, ts}` for
  the follow-up window.
- Targets → `dispatchAgentJob(name, prompt, undefined, false)` (no duplicate
  prompt echo row).

## Retiring the bridge chat path (P1)

- `crowai-push.service` (websocket → OpenCode session → PC2 inbox/TTS) is
  stopped and disabled; the CrowAi/Ollama chat bots no longer answer.
- The bridge repo is legacy/retired for Crew; not required for chat,
  agents, tools, models, speech, or routing.
- Optional later: clean up the old bot guests from the PC2 relay/config.

## Roadmap

- **P2:** room default-agent setting (Agents & models room) + UI indicator for
  the active follow-up agent + optional chain mode for multiple mentions
  (pass previous output to next agent, capped hops).
- **P3 (partial):** chat message speech via an ElevenLabs TTS connection
  (`useChatTts`) is implemented; the bridge/PC2 whisper pipeline has been
  removed from Crew.
- **P4:** project coding agent via Crew's OpenCode connection + MCP tools
  (replaces the external OpenCode session/brain).

## Owner-aware identities (multiple members, same provider)

Every member may expose a connection with the same name/handle (e.g. two
`Cloudflare Workers AI` → `@cloudflare-workers-ai`). Agents are therefore
identified by **(owner, agent)**:

- Aliases: full name, `@handle`, and owner-qualified `@handle@Owner` /
  `@name@Owner` (e.g. `@cloudflare-workers-ai@Alice`). Autocomplete adds the
  `@handle@Owner` form when a handle collides.
- Resolution on an unqualified mention that matches several owners:
  1. the **sender's own** agent wins (owner == sender display name);
  2. else the unique online agent wins;
  3. else `ambiguous-mention` — nobody answers and the UI asks to qualify it.
- Jobs carry `targetOwner`; `executeAgentJob` refuses a job whose
  `targetOwner` is not this device's display name, so only the intended
  owner executes.

## Legacy AI guests in presence counts

The old bridge/PC2 bots may still be connected to VDO rooms (e.g. `CrowAi` in
`ai-chat`, `Ollama` in `firstflight`). Even though bridge chat routing is
retired, those guest streams still appear in the director's `getDetails`
reply, so Crew now classifies them (`AGENT_GUEST_LABELS` / `isAgentGuest` in
`src/lib/vdo.ts`) as AI presence rather than people:

- excluded from room people counts (`parsePresenceCounts`), camera/video
  budgets, per-stream video maps and stream/group maps;
- excluded from the human member list (`visiblePeers`) and `In Channel`
  count;
- surfaced as room-list **AI** markers via `parsePresenceAgentGroups` (tooltip
  lists the AI guest names), so rooms with AI still get the badge without
  counting as users.

Anyone can still run their own Crew-native agents (local connections + shared
agents) — those are real roster members with `@handle` and AI badge, and their
availability marks the active room AI as before.

## Shared agent visual indicator (no visible announcements)

Sharing a connection is background presence only — it never posts a chat
notice or an "agent thinking · shared:…" status badge. Peers get a clean
visual indicator instead: a **Shared** pill on the agent in the roster and
in the Agents & models room, plus the existing AI pill / `via Owner` line
and online/offline state. The underlying `crewAgentStatus` envelope is
transport-only metadata; receiving clients treat any `shared:` detail as
presence and never render it as a status.

## Chat-driven model switching (local agents)

Local LLM/agent connections can change models from chat with an explicit
mention (local-only command — not broadcast to the room; confirmation row is
rendered locally with the agent's AI attribution):

- `@handle switch to <model>` / `@handle change model to <model>`
- `@handle use model <model>` / `@handle model <model>` / `@handle use <model-id>`
- `@handle models` / `@handle list models` — list installed/available models

Ollama switches validate against the installed `/api/tags` list and report a
clear error with the `models` hint if the name isn't installed. Handles stay
stable (connection `agentHandle`), and the chosen model persists locally.

### Interactive chat model picker

`@handle models` now renders a compact numbered picker (max 4) chosen for
relevance: favorites (`fav`), the current model (`current`), plus at least one
plain-text (`txt`) and one image/vision-capable (`img`) model when available;
embedding-only models are hidden. Ollama capabilities come from
`/api/tags`. Replying `1`-`4` locally selects that model and loads it
(`warmOllamaModel` → `/api/generate` empty prompt + keep_alive), announcing
`Switching to … — loading…` and then `Switched to … — loaded and ready.`;
`x` cancels. These replies are local-only (never broadcast); the picker expires
after 5 minutes and any other chat message dismisses it.

### Full model list (`@handle list`)

`@handle list` (also `list models`, `list all models`, `all models`,
`models all`, `ls`) returns the provider's complete installed/available model
list, capped at **30** shown (sorted; `Models (30 of N)` + remaining count
hint). `@handle models` remains the 4-option interactive picker.

### Numbered list with purpose notes

`@handle list` now returns a numbered list (up to 30, favorites/current
first, then alphabetical) where every line carries a short purpose hint
derived from capabilities/name: `text chat`, `image understanding (vision;
not image generation)`, `code / programming`, `creative writing / roleplay`,
`embeddings / search`, plus `tools`, `reasoning`, `long context`. The same
list is the pending picker: reply `1`-`30` to switch/load, or `x` to cancel.
`@handle models` picker lines use the same descriptions for its 4 options.

## ComfyUI image generation (local)

New `comfyui-image` connection template (network group, no key, free):
default `http://127.0.0.1:8188`, probe `/system_stats`, Fetch models lists
`/models/checkpoints`, model = checkpoint filename (blank = first installed).
`generateComfyImage` posts a standard txt2img workflow to `/prompt`, polls
`/history/<id>`, downloads `/view` (binary through the main fetch proxy with
`responseType: "base64"`), and returns a data URL to the chat AI image flow.
Shown in the AI image selector alongside Gemini and Cloudflare.

### ComfyUI preload / keep loaded

`warmComfyModel` submits a tiny 64×64 1-step warm-up workflow to `/prompt`
and waits for `/history`, forcing ComfyUI to load and cache the checkpoint.
AppShell preloads enabled `comfyui-image` connections when the AI image bar
opens / selection changes (not on launch), once per URL+model per session with
an in-flight guard; it probes `/system_stats` before freeing Ollama so an
unreachable ComfyUI never evicts another local model. ComfyUI keeps the cached
model warm for subsequent prompts, avoiding the cold-load delay.
`GenerateComfyImage` reuses the loaded model.

### Shared-GPU local model coordination (backend-agnostic)

`src/lib/localGpu.ts` coordinates local backends sharing one GPU/RAM:

- ComfyUI target (warm/generate) → unload loopback Ollama models first
  (`GET /api/ps` then `POST /api/generate {keep_alive: 0}`);
- Ollama target (model switch/warm or agent job) → ask loopback ComfyUI to
  free/unload (`POST /free {unload_models: true, free_memory: true}`).

Only loopback endpoints are touched (LAN Ollama/PC2 is someone else's GPU);
failures are best-effort and never block generation. Preload is now on-demand
when a ComfyUI image connection is selected/opened in the AI image bar (no
launch prewarm that would evict Ollama), then stays cached until another
local backend needs the GPU.

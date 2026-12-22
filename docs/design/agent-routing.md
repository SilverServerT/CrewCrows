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
- Bridge repo stays only as an optional legacy TTS/whisper renderer; not
  required for chat, agents, tools, models, or routing.
- Optional later: clean up the old bot guests from the PC2 relay/config.

## Roadmap

- **P2:** room default-agent setting (Agents & models room) + UI indicator for
  the active follow-up agent + optional chain mode for multiple mentions
  (pass previous output to next agent, capped hops).
- **P3:** native voice/whisper via a TTS connection (OpenAI-compatible
  `/audio/speech`) or local Piper; drop PC2 bridge dependency.
- **P4:** project coding agent via Crew's OpenCode connection + MCP tools
  (replaces the external OpenCode session/brain).

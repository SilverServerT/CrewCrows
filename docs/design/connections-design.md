# CrewAiCrows — Easy Connections: Templates, Prefilled Forms, Adapters, Secrets

**Status:** implemented (P1–P4 landed; as-built notes updated 2026-12-23).
**Date:** 2026-12-22. **Scope:** what agent/LLM/MCP endpoints Crew should support for
*easy adding* (the app's whole goal), prefilled per-method connection forms, better UI,
execution adapters, and secret storage. Mirrors verified in `~/Projects/CrewAiCrows`
(identical `src/lib/connections.ts` also exists in `~/Projects/crew`).

---

## 0. Verified current state (code evidence)

> **Historical pre-P1 snapshot (kept for context).** For the as-built state see §D below, `docs/TECHNICAL.md` §17, and the split UI under `src/components/connections/*` (formerly monolithic `ConnectionsSettings.tsx`; line refs below are historical).

| Fact | Evidence |
|---|---|
| Kinds are `web\|api\|ws\|bot\|llm\|agent\|mcp`; entry = `{id,name,kind,url,note?,crewId?,model?,tags?}` — **no credential fields** | `src/lib/connections.ts:14-44` |
| URLs with embedded credentials are **rejected** at validation | `src/lib/connections.ts:120-125` |
| Storage: `localStorage["crew.connections.v1"]`, best-effort save | `src/lib/connections.ts:50,225-235` |
| Export shape is token-free by design: `{label,kind,base_url,scheme,crew_version}` + optional `crew_id/model/note`; key order is contractual | `src/lib/connections.ts:317-343` |
| Probe today = unauthenticated `GET {url}`, `credentials:"omit"`, 6 s timeout, **any** HTTP status = reachable, result never stored/exported, only on explicit Test click | `src/lib/connections.ts:345-410` (`probeConnection` fetch at :384-388) |
| Model field: free text, max 80 chars ("optional, for export") | `src/lib/connections.ts:55,131-132`; `ConnectionsSettings.tsx:330-339` |
| Generic form only: Name / Kind (select) / URL / Model / Crew link / Tags / Note. No provider picker, no auth fields | `src/components/connections/ConnectionForm.tsx` (formerly `ConnectionsSettings.tsx:293-393`) |
| Agent-share picker lists only `kind llm\|agent` | `src/components/AgentShareSettings.tsx:18-20` |
| Execution today = Ollama native only: `POST {base}/api/chat`, `stream:false, think:false`, `message.content` out; fixed safe error codes; 120 s cap | `src/lib/agentExec.ts:37-66,103-112`; called from the shared-agent job executor in `src/components/AppShell.tsx` (`runAgentJobForConnection`, formerly `AppShell.tsx:952`) after kind+name+crew allowlist checks |
| Renderer sandbox: `contextIsolation:true, nodeIntegration:false, sandbox:true`; preload exposes a curated `crewDesktop` bridge | `electron/main.cjs:295-299`; `electron/preload.cjs:12-57` |
| Electron `safeStorage` now seals connection secrets at rest via narrow preload `sealSecret`/`unsealSecret` (sync IPC `secret:seal`/`secret:unseal`); `contextIsolation`/`sandbox` unchanged. Legacy plaintext records stay readable and migrate on read when available | `electron/main.cjs` secret handlers; `electron/preload.cjs`; `src/lib/connectionSecrets.ts`; `src/lib/desktop.ts` |
| Whisper secret precedent: token in its **own** key `crew.whisper.token.v1`, separate from settings; sent as `X-Whisper-Token` header; never in connections/exports | `src/lib/whisper.ts:17-19,114-136,216,232` |
| Contract principle 3: "Tokens live only in dedicated keys… never in Connections exports" | `docs/agent-contract.md` §1.3 |
| Job/result caps that adapters must respect: prompt ≤8192, result ≤16384 (result auto-sliced), hops ≤3 | `src/lib/agentJobs.ts:124-126,245-249` |

Local OpenCode binary verified: `~/.opencode/bin/opencode --version` → **v2.4.2**;
`opencode serve --help` → *"Start the v2 API and web server"*, flags `--hostname/--port/--cors/--service/--stdio`.
⚠️ **Version matters:** OpenCode v1 and v2 server APIs are incompatible (v2 docs: "Integrations
that call the V1 server API must migrate to the V2 API"). The user's Home Assistant server's
version is **unknown** — the design below auto-detects (see §A.5/§C.3).

---

## A. Template catalog

Conventions: **Probe** = what the Test button calls (always explicit-click only, 6 s).
**Exec** = adapter that runs Ask/share jobs (§C). Auth default is what the template prefills;
the user can override in the auth segmented control (§B). "v1" = ship in first templates wave.

### A.1 On this network (LAN / localhost) — local-first priority

| # | Template | Kind | Default base URL | Probe (method+path+auth) | Exec adapter | Auth field | Model convention | Effort / risk | Wave |
|---|---|---|---|---|---|---|---|---|---|
| 1 | **Ollama** | llm | `http://localhost:11434` | `GET /api/tags`, none | **existing** Ollama | none (optional Bearer for Ollama Cloud) | Fetch list: `models[].name` | S / low | **v1** |
| 2 | **LM Studio** | llm | `http://localhost:1234/v1` | `GET /v1/models`, Bearer-if-set | new OpenAI-compat | none default; Bearer optional (LM Studio token auth is opt-in server-side) | Fetch list: `data[].id` | S / low¹ | **v1** |
| 3 | **llama.cpp (`llama-server`)** | llm | `http://localhost:8080/v1` | `GET /v1/models`, Bearer-if-set (`--api-key`) | new OpenAI-compat | none default; Bearer optional | Fetch list: `data[].id` (often an HF path like `org/model`) | S / low | **v1** |
| 4 | **vLLM** | llm | `http://localhost:8000/v1` | `GET /v1/models`, Bearer-if-set (`--api-key`) | new OpenAI-compat | none default; Bearer optional | Fetch list: `data[].id` (= served model name) | S / low | **v1**² |
| 5 | **OpenCode (auto-detect v1/v2)** | agent | `http://<host>:4096` (placeholder; user types HA LAN addr) | v2: `GET /api/info`; v1 fallback: `GET /global/health`; **Basic `opencode:<password>`** | new OpenCode (v2 first, v1 compat) | **Basic**, user prefilled `opencode`, secret = server password³ | Optional. v2 fetch `GET /api/model` → `{providerID,id}`; single text field convention `"providerID/modelID"` | M / **med-high**⁴ | **v1 template+probe; exec P3** |
| 6 | **MCP server (streamable HTTP)** | mcp | `<host>/mcp` placeholder, e.g. `http://localhost:8080/mcp` | `POST` JSON-RPC `initialize` ping (§C.4), Bearer-if-set | new MCP client (not a text runner) | none default; Bearer optional | n/a (no model) | M / med | probe v1; client P4 |
| 7 | **Custom OpenAI-compatible** | llm | _(empty, placeholder `http://…/v1`)_ | `GET /v1/models`, per auth field | new OpenAI-compat | user picks (none/Bearer) | Fetch where possible, else free text | S / low | **v1** |

¹ LM Studio ships with CORS **off** by default and binds `127.0.0.1`; a renderer-origin probe
may fail preflight even when the server is up. Template hint text must say so (§B.4).
Same class of risk for any LAN server behind `--cors` (OpenCode) — see §D.4/openDecision 8.
² vLLM `--api-key` protects `/v1/*` but **not** all paths on the same server (vLLM docs warn
`/invocations` is unauthenticated) — irrelevant to Crew, but the template hint should not
imply the key secures the whole server.
³ v2: password from `OPENCODE_PASSWORD` (older `OPENCODE_SERVER_PASSWORD` also worked in
2.4.x); username fixed `opencode`; **always-on auth** (random password printed at start if
unset). v1: auth only when `OPENCODE_SERVER_PASSWORD` set, user `opencode` unless
`OPENCODE_SERVER_USERNAME`. Both = HTTP Basic. Local evidence: `opencode serve --help` (v2.4.2)
+ official docs (opencode.ai/docs/cli/web, /docs/build/api, openapi.json).
⁴ OpenCode exec is remote code execution in the server's project directory (§C.3 safety note);
adapter is async session lifecycle, permissions/questions can stall it. Medium-high ≠ hard, but
must not ship casually.

Also covered by #7 without dedicated rows (avoid template bloat): Jan (`http://localhost:1337/v1`),
LocalAI (`http://localhost:8080/v1`), one-api/LiteLLM proxies, any self-hosted OpenAI-compatible gateway.

### A.2 Cloud APIs

| # | Template | Kind | Default base URL | Probe | Exec adapter | Auth field | Model convention | Effort / risk | Wave |
|---|---|---|---|---|---|---|---|---|---|
| 8 | **OpenAI** | llm | `https://api.openai.com/v1` | `GET /v1/models`, Bearer | OpenAI-compat | Bearer (required) | Fetch list `data[].id` (long; cap + filter in UI) | S / low | **v1** |
| 9 | **Groq** | llm | `https://api.groq.com/openai/v1` | `GET /v1/models`, Bearer | OpenAI-compat | Bearer | Fetch list | S / low | **v1** |
| 10 | **OpenRouter** | llm | `https://openrouter.ai/api/v1` | `GET /v1/models`, Bearer | OpenAI-compat | Bearer; optional extra headers `HTTP-Referer`/`X-Title` (defer field) | Fetch list (author-slug ids) | S / low | **v1** |
| 11 | **Together** | llm | `https://api.together.xyz/v1` † | `GET /v1/models`, Bearer | OpenAI-compat | Bearer | Fetch list (`provider/model` ids) | S / low | **v1** |
| 12 | **Gemini (OpenAI-compatible)** | llm | `https://generativelanguage.googleapis.com/v1beta/openai/` | `GET /models`, Bearer (= Gemini key) | OpenAI-compat (reuses #7) | Bearer | Fetch list `data[].id` | S / low | **v1** |
| 13 | **Anthropic (Claude)** | llm | `https://api.anthropic.com/v1` | `GET /v1/models`, `x-api-key` + `anthropic-version: 2023-06-01` | **new Anthropic** adapter | **API-key header** (`x-api-key`) | Fetch list `data[].id` | S–M / low | template/probe v1; exec P2b |
| 14 | **Ollama Cloud** | llm | `https://ollama.com` | `GET /api/tags`, Bearer | existing Ollama native | Bearer | Fetch list | S / low | later (nice-to-have) |

† Together's own docs currently show **both** `api.together.xyz/v1` (curl examples) and
`api.together.ai/v1` (SDK examples) — verify at implementation time; the editable URL field absorbs either.
Gemini alternative (deferred): native `POST /v1beta/models/{model}:generateContent` with
`x-goog-api-key` header — a different body (`contents[].parts[]`) and response
(`candidates[0].content.parts[]`); only worth a second Gemini adapter if compat-endpoint
limitations bite. Query param `?key=` auth is **not offered** in UI (leaks into logs/referrers).

### A.3 Agents beyond OpenCode — investigated, excluded for v1

- **Aider** — CLI only, no HTTP server API → exclude.
- **Open WebUI** — proxies chat but its API is cookie/token-session oriented, not a clean
  documented agent API → exclude (its downstream OpenAI-compatible routes are reachable via #7 anyway).
- **OpenHands / Goose / SWE-agent style runtimes** — heavyweight, app/session-specific
  transports (websockets, event loops); re-evaluate only if a stable documented HTTP session API exists.
- **ACP** (`opencode acp` exists locally) — Agent Client Protocol over stdio, not HTTP → out of scope here.
- Criterion for future agent templates: documented HTTP API with session create → prompt →
  observable completion, over a single base URL. OpenCode is the only current fit.

### A.4 MCP hosted templates (probe-only in v1)

Prefill URL + auth hint only; most need OAuth (deferred, §C.4) or a Bearer token:

| Template | URL | Auth reality |
|---|---|---|
| Context7 | `https://mcp.context7.com/mcp` | none required; optional Bearer API key raises limits — **best v1 demo template** |
| Linear | `https://mcp.linear.app/mcp` (read-only: `/mcp/readonly`) | OAuth 2.1, or Bearer API key accepted |
| Sentry | `https://mcp.sentry.dev/mcp` | OAuth only → probe will honestly say "reached, sign-in needed" |
| GitHub | `https://api.githubcopilot.com/mcp/` | OAuth or PAT as Bearer |
| Local/self-hosted MCP | _(placeholder `http://localhost:<port>/mcp`)_ | usually none/Bearer |

### A.5 One adapter or two? (LLM exec shape decision)

**Two LLM text adapters + one agent adapter, not one universal adapter:**

- **Ollama native** (existing) — stays, because it carries the hard-won lesson
  (`think:false`, `agentExec.ts:40-42`) and Ollama-specific options; probing uses `/api/tags`.
  (Ollama also speaks `/v1/*`, but routing Ollama through OpenAI-compat would lose `think:false`.)
- **OpenAI-compatible** (one new adapter) — `POST {base}/chat/completions`
  `{model, messages:[{role:"user",content}], stream:false}` →
  `choices[0].message.content`. Covers rows 2,3,4,7,8,9,10,11,12 and Jan/LocalAI/proxies.
  Differences vs Ollama are exactly: path, no `think`, response envelope `choices[]` vs `message`.
  Everything else (Bearer-or-none, `/v1/models` list) unifies. **This is the highest-leverage adapter.**
- **Anthropic** (small separate adapter, P2b) — `POST /v1/messages`
  `{model, max_tokens, messages}` → join `content[]` blocks where `type==="text"`;
  headers `x-api-key`, `anthropic-version`, plus `anthropic-dangerous-direct-browser-access: true`
  (required for browser-origin calls; Electron renderer is browser-origin). ~60 lines mirroring
  `agentExec.ts` error-code discipline. Worth it: #2 cloud provider users ask for, and its probe
  (`GET /v1/models`) is free.
- **OpenCode** (separate async adapter, P3) — §C.3.

---

## B. Prefilled-form UX spec

### B.1 Provider picker (new, top of the form)

In `ConnectionsSettings.tsx` form (currently :293-393), add a **Provider** select *above* Name,
grouped with `<optgroup>`:

```
On this network        Cloud APIs              Agents
  Ollama                 OpenAI                    OpenCode server
  LM Studio              Groq                      ─────────────
  llama.cpp              OpenRouter              MCP servers
  vLLM                   Together                  Context7 · Linear · Sentry · GitHub
  OpenAI-compatible…     Gemini (OpenAI-compat)    MCP server (custom) · MCP over SSE (later)
  Custom / other         Anthropic (Claude)
```

Choosing a provider **prefills** (all fields remain editable; picking Custom clears to today's generic form):

- `name` → provider name (e.g. "Ollama", "LM Studio") — only if name is blank or still equals the previous provider's prefill (don't clobber user typing).
- `kind` → locked-by-default to template kind (llm/agent/mcp); Kind select stays visible so Custom/other flows are unchanged.
- `url` → template default **as value** for cloud (fixed hosts), **as placeholder + suggested value** for LAN (`http://localhost:11434` value; OpenCode `http://192.168.1.…:4096` placeholder only — never bake a real LAN address into source; `docs/agent-contract.md` §1.4).
- `authType` segmented control (§B.2) set to template default; `authUser` prefilled `opencode` for OpenCode only.
- `model` placeholder = example (`qwen3:8b`, `gpt-…`, `provider/model`); Fetch-models button enabled where §A says fetchable.
- a one-line hint under URL (template `hint`: CORS note for LM Studio, `--cors`/password note for OpenCode, "key stays on this device" for cloud).

New file `src/lib/connectionTemplates.ts` owns the catalog (single source for picker, probe, adapters):
```ts
export type ConnectionTemplate = {
  id: string; group: "network"|"cloud"|"agent"|"mcp"|"custom";
  label: string; kind: ConnectionKind; name: string;
  defaultUrl?: string; urlPlaceholder?: string;
  authType: AuthType; authHeader?: string; authUser?: string;
  probe: { method: "GET"|"POST"; path: string };
  runnerId: string | null;          // "ollama" | "openai-compat" | "anthropic" | "opencode" | "mcp" | null
  modelListPath?: string;            // e.g. "/v1/models", "/api/tags", "/api/model"
  hint?: string;
};
export const CONNECTION_TEMPLATES: ConnectionTemplate[] = [ …rows of §A… ];
export const templateById(id?: string): ConnectionTemplate | null;
```
Store chosen template as additive `provider?: string` on the entry (§D.1). Editing an existing
entry re-selects its provider (matched by stored `provider`, else Custom) without changing values.

### B.2 Auth fields (segmented control + secret)

Segmented radio group (matches existing `.mic-select`/field styling patterns): **None · Bearer token · API key · Basic (user+password)**.
- None → no secret field.
- Bearer → one `type="password"` field, label "API key / token".
- API key → secret field + **header name** field (prefilled `x-api-key`; Anthropic) — free text validated as an HTTP token (`^[A-Za-z0-9-]+$`, ≤32).
- Basic → username field (prefilled `opencode` only for the OpenCode template) + password field.
- **Edit semantics (important):** if a secret is already saved, show `•••••••• saved on this device` with *Leave blank to keep* / type-to-replace, plus an explicit **Remove saved key** checkbox. Never render the stored secret into the DOM value (whisper precedent: `whisper.ts` UI never round-trips the token either).
- Caption under secret: *"Stored only on this device. Never included in exports or invites."* (true by §D construction).

### B.3 Model field: fetch-list where the API allows

Keep free-text input (offline/custom servers, exact ids) + a **Fetch models** button beside it
when the template has `modelListPath`. Click → same authenticated GET as probe, parse ids
(Ollama `models[].name`; OpenAI-compat `data[].id`, cap rendered list ~200 with a filter hint;
Anthropic `data[].id`; OpenCode v2 `data[]` → display `providerID/id`), populate a `<select>`/
`<datalist>`; picking fills the text field. Fetch failure → plain-language error (same mapping as probe), field stays free text. Raise `MODEL_MAX_LENGTH` 80→128 (HF ids are long; additive/backward-compatible).

### B.4 Test button behaviour per template (honest rendering)

`probeConnection` becomes template-aware (§D.3) and returns an optional `detail` string.
`probeSummary` (extracted shared helper — today duplicated at `ConnectionsSettings.tsx:32-39`
and `AgentShareSettings.tsx:114-122`; de-duplicate into `connections.ts`) renders:

| Result | Plain-language rendering |
|---|---|
| 200 (+parseable body where expected) | `Reachable · HTTP 200 · 123ms` + detail, e.g. `Ollama · 4 models`, `OpenCode v2 · server 2.4.2`, `MCP · server "context7" 1.0` |
| 401 / 403 | `Reachable — but the key/password was rejected (HTTP 401). Check the credential.` |
| 404 on probe path | `Reachable — nothing answered at <path>. Check the URL (wrong port? wrong OpenCode version? MCP needs /mcp?).` — for OpenCode template, specifically suggest trying the other version template |
| other 4xx/5xx | `Reachable · HTTP <n> · <latency>` (unchanged honest fallback) |
| timeout | `No answer within 6s (timed out) — is it running and on this network?` |
| network/CORS throw | `Couldn't reach — network, DNS, or the server blocked the browser (CORS). For LM Studio/OpenCode enable CORS on the server.` |

Test in the *form* (before saving) is a new nicety: run the same probe against current form
values + typed secret (secret used in-memory only, never persisted by Test). Save still requires valid fields; Test never auto-saves. This is the single biggest "easy adding" win after prefill.

### B.5 Exact component changes

**`src/components/ConnectionsSettings.tsx`**
- Add Provider select + template application in one `applyTemplate(t)` handler wired to existing state (:75-82); add state: `provider, authType, authHeader, authUser, secretInput, clearSecret, removeKeySaved`.
- `onSubmit` (:101-124): build input incl. new non-secret fields; after successful add/update, write/drop secret via `setSecret`/`deleteSecret` (§D.2) — only on explicit submit, never on Test.
- `startEdit` (:126-140): hydrate provider/auth fields; secret field starts blank with "saved" indicator (presence via `hasSecret`, never the value).
- Row rendering (:171-288): show provider label + `Key saved`/`No key` chip; keep Open/Copy URL/Copy bridge JSON (unchanged, token-free)/Test/Edit/Delete.
- Form Test button + Fetch-models button (§B.3/B.4); probe summary via shared helper.

**`src/components/AgentShareSettings.tsx`**
- `isRunnable` (:18-20) → `runnerFor(conn) !== null` (provider/kind-based; MCP excluded, probe-only kinds excluded).
- Option label gains adapter name (`Ollama (Ollama)` → e.g. `HA OpenCode (OpenCode)`).
- **Safety copy when selected provider is OpenCode:** *"An OpenCode agent runs in its project directory on that host and can edit files / run tools according to its own config. Anyone in this crew who asks it gets those abilities."* (Ollama/OpenAI-compat are text-only; OpenCode is not — the copy must differ.)
- Test-selected (:44-48): load secret async at click time, pass to probe; use shared `probeSummary`.
- Reload-connections button (:140-150) unchanged.

No changes needed to `agentJobs.ts` envelopes (job asks by agent **name**, caps already handled).

---

## C. Execution adapter plan

### C.1 Interface sketch (new `src/lib/agentRunner.ts`, dispatcher over existing modules)

```ts
import type { ConnectionEntry } from "./connections";

export interface AgentRunner {
  id: "ollama" | "openai-compat" | "anthropic" | "opencode";
  /** Runs one prompt to completion; returns final assistant text (≤ agentJobs caps enforced by caller). */
  runJob(conn: AgentConnection, prompt: string, opts?: {
    signal?: AbortSignal; timeoutMs?: number; onDelta?: (text: string) => void;
  }): Promise<string>;
  listModels?(conn: AgentConnection): Promise<string[]>;
}

/** Non-secret view of a connection + secret fetched at call time (never persisted on the entry). */
export type AgentConnection = Pick<ConnectionEntry,
  "name"|"kind"|"url"|"model"|"provider"|"providerVariant"|"authType"|"authHeader"|"authUser"> & { secret?: string };

export function runnerFor(conn: Pick<ConnectionEntry,"kind"|"provider">): AgentRunner | null;
export async function runJobAgainstConnection(conn: AgentConnection, prompt: string, opts?): Promise<string>;
```

- `runAgentJob` (`agentExec.ts:44`) keeps its signature/behaviour; the Ollama runner wraps it.
  The shared-agent job executor (now `runAgentJobForConnection` in the `AppShell.tsx` path; chat routing/model commands live in `src/hooks/useAgentChat.ts`) swaps `runAgentJob({baseUrl,model,prompt})` →
  `runJobAgainstConnection({...conn, secret: getSecret(conn.id)}, job.prompt)`.
  The `!conn.model` guard at `AppShell.tsx:949-951` moves inside the dispatcher:
  Ollama/OpenAI-compat/Anthropic **require** model; OpenCode model is optional (server default).
- Errors: reuse `AgentExecError` codes (`agentExec.ts:10-23`); add `"needs-permission"` only for
  OpenCode (§C.3). Callers broadcast only the fixed safe messages — never raw upstream bodies.
- Streaming (`onDelta`) is optional/future: today results broadcast whole (`AppShell` agent result);
  adapters implement non-streaming first (Ollama `stream:false` precedent). OpenAI-compat SSE
  parsing is a later additive upgrade, not a v1 requirement.

### C.2 OpenAI-compatible runner (P2)

`POST {base-without-trailing-slash}/chat/completions`, headers from §D.3, body
`{model, stream:false, messages:[{role:"user",content:prompt}]}` (no `max_tokens` — providers
differ; absence is safest), parse `choices[0].message.content` (string; some providers emit
content arrays — join `type:"text"` parts defensively). Non-streaming keeps one code path for
LM Studio/vLLM/llama.cpp/clouds. 120 s timeout reused.

### C.3 OpenCode runner (P3) — verified API shapes

**v2** (local binary 2.4.2; `GET /api/info` probe, Basic `opencode:<password>`, official OpenAPI at opencode.ai/docs/openapi.json):
1. `POST /api/session` `{title:"Crew job", model?:{providerID,id}, agent?}` → `{data:{id}}`.
2. `POST /api/session/{id}/prompt` `{text: prompt}` → returns **immediately** (queued only).
3. Wait for completion — recommended v1 approach: **poll** `GET /api/session/{id}/message`
   (and/or `POST /api/experimental/session/{id}/wait`) until the last assistant message has a
   terminal `finish` (`stop|length|…`) or session leaves `/api/session/active`; extract
   `content[]` parts with `type:"text"`. SSE `GET /api/event` (volatile, no replay — missed
   events are lost) is the prettier path but polling is robust and matches "no streaming yet";
   SSE can upgrade later. Poll interval ~1 s, timeout **600 s** (agent jobs legitimately run
   minutes; exceeds today's 120 s cap — per-adapter timeout).
4. `permission.asked` / `question`-style stalls: while polling, check
   `GET /api/session/{id}/permission`; policy = **auto-reject** each pending request
   (`POST …/permission/{requestID}/reply {decision:"reject"}`; v2 reply vocab per OpenAPI:
   `Permission.Reply`) and continue, **or** fail the job with `needs-permission`.
   *(Owner decision, §E.3 — recommendation: auto-reject + template hint to pre-configure
   server-side permission rules, because a shared chat job has nobody present to approve.)*
5. Cleanup: best-effort `DELETE /api/session/{id}` after collecting the answer (leave no
   orphan sessions on the HA host). Session runs in the **server's default location/directory**
   unless `location.directory` is passed — Crew never invents a path; owner configures the host.

**v1** (compat path; probe `GET /global/health` → `{healthy:true,version}`):
`POST /session {title}` → `POST /session/{id}/message`
`{parts:[{type:"text",text:prompt}], model?{providerID,modelID}, agent?}` — this endpoint is
**synchronous** (200 `{info,parts}`), the simplest adapter of all; or `prompt_async` (204) + poll
`GET /session/{id}/message`. Permissions: `GET /permission`, `POST /permission/{id}/reply {reply}`.
Model text convention `"providerID/modelID"` split on first `/` serves both versions
(v2 `Model.Ref={providerID,id}`; v1 `{providerID,modelID}`).

**Auto-detect:** probe tries v2 `/api/info` first; on 404 tries v1 `/global/health`; stores
outcome as additive `providerVariant?: "v2"|"v1"` on the entry (set by Test button click;
also re-detectable). Runner dispatches on it, defaulting v2. This makes the HA server
"just work" whichever version it runs.

**Safety (load-bearing):** sharing an OpenCode connection exports *code execution* in that
project on that host to anyone in the crew who can ask — categorically different from sharing
Ollama. Existing rails still apply (owner opt-in off-by-default, agent-share allowlist by name
in `AppShell.tsx:941-947`, crew restriction). Add the §B.5 warning copy; consider requiring the
crew restriction field for OpenCode providers. This is owner-visible risk, accepted explicitly or not at all.

### C.4 MCP client scope (P4)

New `src/lib/mcpClient.ts`, streamable HTTP only:
1. `initialize` POST `{jsonrpc:"2.0",id:1,method:"initialize",params:{protocolVersion:"2025-03-26",capabilities:{},clientInfo:{name:"crew-ai-crows",version}}}`,
   headers `Accept: application/json, text/event-stream` (+ auth §D.3). Capture `Mcp-Session-Id`
   response header if present; negotiate `protocolVersion` from result; record `result.serverInfo`.
   **This doubles as the probe** (cheap, no side effects beyond a session).
2. `notifications/initialized` (no id) — required before other calls on stateful servers.
3. `tools/list`, `tools/call {name,arguments}` — parse **either** `application/json` or
   `text/event-stream` responses (scan `data:` frames for matching `id`). Include
   `Mcp-Session-Id` + `MCP-Protocol-Version` on subsequent requests; on 404-with-session-id,
   re-initialize (spec session management). Optional `DELETE` to terminate session.
4. Legacy SSE transport (2024-11-05: GET event stream → endpoint event → POST back) — **defer**;
   spec replaced it and hosted servers keep it only as fallback (Linear `/sse` deprecated).
   Revisit only on demand.
5. **Auth:** Bearer/none in v1. **OAuth (2.1 + dynamic client registration, browser flow) is too
   big for v1** — connections needing OAuth (Sentry etc.) probe as "reachable, sign-in needed"
   and stay unusable until a later OAuth phase. Deferral is explicit, not a silent gap.
6. **Use inside Crew:** MCP is *not* a `runJob` text runner. P4 deliverable = client + Settings
   "List tools" / manual call test on an MCP connection. Wiring MCP tools into Ask jobs needs an
   LLM tool-calling loop (OpenAI-compat `tools[]`) that doesn't exist yet — separate future phase.
7. **stdio MCP (deferred, owner decision):** renderer can't spawn processes (sandboxed).
   Main-process design if wanted: `electron/mcpStdio.cjs` spawns `command+args` (new fields —
   URL field can't hold them), JSON-RPC over stdio pipes, IPC `mcpstdio:start|request|stop`
   via preload. Risk: arbitrary command config = code exec by design (user configures own
   machine, same trust as a terminal, but packaged-app blast radius + update/review surface).
   Recommendation: **out for v1–P4**; revisit if local stdio servers become a stated user need.

---

## D. Secrets design

### D.1 Schema changes (additive, backward-compatible)

`ConnectionEntry` gains optional non-secret config only:
```ts
provider?: string;          // template id, ≤32 slug
providerVariant?: string;   // "v1"|"v2" (OpenCode auto-detect), ≤8
authType?: "none"|"bearer"|"api-key-header"|"basic";   // absent = "none" (legacy entries)
authHeader?: string;        // for api-key-header, default "x-api-key", ≤32 token chars
authUser?: string;          // for basic, default "opencode" for OpenCode template, ≤64, no ':'/controls
```
Validation in `validateConnection` (`connections.ts:88-171`) mirrors existing style
(`cleanOptional` caps): enum-check `authType`, regex-check `authHeader`, reject `:`/whitespace
in `authUser`. `parseStoredConnection` (:181-196) passes new fields through `validateConnection`
so old stored JSON loads unchanged. **`validateConnection` never accepts a secret** — secrets
have a separate API (§D.2), so no code path can accidentally persist one into the entry/export.
Export (`connectionToBridgeExport`, :325-339) **unchanged in P1** (an additive `provider` field
is possible later — consumers tolerate unknown fields, :322 — but auth config stays out of exports).

### D.2 Storage: dedicated key, safeStorage sealing at rest (implemented)

`src/lib/connectionSecrets.ts` keeps the existing storage key and synchronous public API:
```ts
export const CONNECTION_SECRETS_KEY = "crew.connections.secrets.v1"; // { [connectionId]: record }
loadSecrets(storage?, bridge?) / saveSecrets(secrets, storage?, bridge?)
getSecret(id, storage?, bridge?) / hasSecret(id, storage?, bridge?)
setSecret(id, value, storage?, bridge?) / deleteSecret(id, storage?)
```
Exact precedent: `crew.whisper.token.v1` (`whisper.ts:18,114-136`) and contract §1.3.
Deleting a connection also deletes its secret (hook in `removeConnection` call sites /
`ConnectionsSettings` delete handler). Secret trimmed, ≤512 chars (whisper cap precedent),
empty = remove; Basic username ≤64 chars (validated: no `:`/whitespace/control chars).

**At rest in Electron (as built 2026-12-23): OS-backed `safeStorage` sealing.**
New writes are stored as `{ v: 2, enc: "base64", sealed: "<base64>" }` (plus optional
plaintext `username`; the username is not encrypted). Sealing/unsealing goes through the
narrow preload bridge (`window.crewDesktop.sealSecret` / `unsealSecret`, typed in
`src/lib/desktop.ts`) using synchronous IPC `secret:seal` / `secret:unseal` so `getSecret`
stays synchronous. `electron/main.cjs` imports `safeStorage`, validates input types and
bounds (plaintext ≤2048, valid base64 ciphertext ≤8192), rejects when
`safeStorage.isEncryptionAvailable()` is false, returns fixed `null` on unavailability or any
failure, and never logs secret values or ciphertext. Preload wrappers also return `null` on
non-string/throw. `contextIsolation:true`, `sandbox:true`, `nodeIntegration:false` are
unchanged — no generic `ipcRenderer` is exposed.

**Backward compatibility + failure behaviour (honest):**
- Legacy plaintext shapes `{secret, username?}` and bare-string values remain readable.
  When sealing is available they are opportunistically re-encrypted on read (`loadSecrets`
  writes the migrated map back); records that cannot be decrypted are preserved verbatim.
- When `safeStorage` is unavailable (browser dev, Linux without a keyring) writes keep the
  old plaintext shape `{secret, username?}` and reads behave as before — the feature still
  works everywhere.
- Encrypted records fail closed: if the bridge is unavailable or unseal fails/returns null,
  `getSecret`/`loadSecrets` omit the entry and `hasSecret` is false. The stored ciphertext is
  left untouched (no data loss); writes/deletes for other ids preserve undecryptable records.

**Threat note (honest):** in Electron with an available OS keyring, secrets at rest are
keyed to `safeStorage` (ciphertext in the profile's localStorage rather than plaintext).
This still does not defend against a compromised same-user session/unlocked keyring, and
the Basic `username` remains plaintext in the record. In fallback environments (web/dev, or
Linux without a keyring) the old plaintext-in-profile risk remains. Mitigations: separate
deletable key, never exported/logged/invited, embedded-URL credentials banned, password-type
fields, probes/exec only on explicit user action.

**Historical P1/P1.5 note:** the original plan considered a separate main-process vault file
(`userData/connection-secrets.enc.json` with `secrets:set/get/has/delete` async handlers);
that alternative was not shipped — the implemented design keeps the localStorage key,
preserves the synchronous API, and seals only values via the `safeStorage` IPC above.

### D.3 Credential injection points (exact sites)

One helper, used everywhere (new in `connections.ts`):
```ts
export function authHeaders(conn: Pick<ConnectionEntry,"authType"|"authHeader"|"authUser">,
  secret?: string): Record<string,string>;
// none → {}; bearer → {Authorization:`Bearer ${secret}`};
// api-key-header → {[authHeader||"x-api-key"]: secret};
// basic → {Authorization:`Basic ${base64(`${authUser||"opencode"}:${secret}`)}`}  // TextEncoder-safe base64, not raw btoa
```
- **Probe:** `probeConnection` (`connections.ts:373-410`) — widen entry type from `Pick<…,"url">`
  to template-aware input; resolve URL probe path via template (`{base}{path}`, joining that
  tolerates bases already ending in `/v1` etc. — store bases *without* the probe path, templates
  own paths); add `headers: authHeaders(entry, deps.secret)` at the fetch site (:384-388, keep
  `credentials:"omit"`); MCP probe uses POST initialize instead of GET (§C.4). Deps gain
  `secret?: string` — callers fetch it at click time, never persist it in component state beyond the input field.
- **Exec:** `agentExec.ts:55-66` fetch site gets `...authHeaders(conn, secret)`; each new adapter
  (§C.2/C.3/Anthropic) calls the same helper. The shared-agent executor call site passes
  `secret: getSecret(conn.id)` (sync) — secret lives only for the call.
- **Model fetch:** same helper + `modelListPath` from template.
- **Never:** `connectionToBridgeExport`, invites, VDO envelopes (`agentJobs.ts` has no credential
  fields — keep it that way), logs, probe results stored/displayed (status + latency + template detail only).

### D.4 CORS / transport caveat (applies to probe + exec from the renderer)

Renderer `fetch` is subject to server CORS preflight (confirmed risk, not yet rig-verified for
each server): custom `Authorization` headers trigger preflight; LM Studio CORS is **off** by
default; OpenCode needs `--cors` for non-localhost origins; the Electron `file://` origin may
not match any allowlist. Consequences baked into §B.4 copy (honest CORS wording already exists
at `ConnectionsSettings.tsx:38`). If rig testing shows this blocks the HA OpenCode/LAN use case,
the fix is a **main-process fetch proxy** (`net.fetch` via IPC — main process isn't CORS-bound),
which pairs naturally with safeStorage sealing (§D.2). The `net:fetch` proxy is now implemented; secrets are still unsealed in the renderer at call time (so they enter renderer memory for the request), while a future main-side vault could keep them out of the renderer entirely.

---

## E. Phased rollout

### P1 — Templates + auth field + smarter probe + secrets (localStorage; safeStorage sealing added post-P1) · *the "easy adding" wave*
Files: **new** `src/lib/connectionTemplates.ts`, `src/lib/connectionSecrets.ts`;
edit `src/lib/connections.ts` (additive fields §D.1, `authHeaders`, template-aware
`probeConnection` + `listModels`/fetch-models helper, shared `probeSummary`,
`MODEL_MAX_LENGTH` 80→128, `parseStoredConnection` pass-through);
edit `src/components/ConnectionsSettings.tsx` (§B.5: picker, auth segmented+secret edit semantics,
form Test button, Fetch models, key-saved chip, secret write/delete on save/delete);
edit `src/components/AgentShareSettings.tsx` (runner-based list, OpenCode warning, secret-threaded probe);
tests `connections.test.ts` (+auth validation, probe headers/paths per template, export-still-token-free),
new `connectionSecrets.test.ts` / `connectionTemplates.test.ts`.
Scope: all §A.1/A.2 templates selectable; probe does the right authenticated call per template;
OpenCode auto-detect v1/v2 stored; MCP probe = initialize ping; **no new exec adapters yet**
(Ollama jobs keep working; other LLM kinds probe honestly but aren't runnable until P2/P3 —
picker/AgentShare must not imply they are: runnable list stays runner-based).
**As-built update (2026-12-23):** secret values are sealed at rest via Electron `safeStorage`
when available (§D.2); legacy plaintext migrates on read.

### P2 — OpenAI-compatible exec (+ Anthropic bolt-on)
Files: new `src/lib/agentRunner.ts` (dispatcher + `runnerFor`, §C.1); OpenAI-compat runner inside
it or `src/lib/agentExecOpenAI.ts` (§C.2); edit the shared-agent call site in `src/components/AppShell.tsx`
(dispatcher call, secret fetch, model-required rule; chat routing/model picks later moved to `src/hooks/useAgentChat.ts`); Anthropic runner (§A.5) as P2b in same file set;
tests mirroring `agentExec.test.ts` (shape parsing, 401→safe error, empty content).
After P2: LM Studio/llama.cpp/vLLM/Groq/OpenRouter/Together/Gemini/OpenAI all runnable via one adapter.

### P3 — OpenCode exec (v2 + v1 compat)
Files: new `src/lib/opencodeExec.ts` (§C.3: session create → prompt → poll/wait → extract →
permission policy → session delete; per-adapter 600 s timeout; SSE upgrade path noted);
dispatcher gains `opencode` runner; AppShell unchanged beyond P2 swap;
AgentShareSettings warning copy (from P1) becomes load-bearing;
tests with fake fetch replaying recorded-shaped OpenAPI fixtures (v2: `data` envelopes,
`{providerID,id}`; v1: `parts[]`). Requires a rig check against the real HA server (version,
CORS, password) before declaring done.

### P4 — MCP client (streamable HTTP)
Files: new `src/lib/mcpClient.ts` (§C.4 steps 1–3, JSON-or-SSE response parsing, session-id handling);
`ConnectionsSettings.tsx` adds "List tools" (and manual call) on MCP rows reusing the probe secret;
tests against fixture JSON-RPC/SSE frames. OAuth + legacy SSE + stdio explicitly deferred (§C.4).

### E.3 Open decisions for the owner

1. **safeStorage vault in P1 or later?** — **Resolved (implemented 2026-12-23):** kept the separate localStorage key + synchronous API and sealed secret values with OS-backed `safeStorage` via `secret:seal`/`secret:unseal`; legacy plaintext migrates on read when available, plaintext fallback otherwise (§D.2).
2. **stdio MCP in or out?** Recommendation: out through P4 (§C.4.7). Needs new command/args fields + main-process spawner + safety review.
3. **OpenCode permission policy:** auto-reject pending permissions during shared jobs (recommended, with server-side pre-config hint) vs fail job with `needs-permission` (§C.3.4).
4. **OpenCode session hygiene:** delete ephemeral session after each job (recommended) vs reuse one long-lived session per connection (context bleed across askers; simpler, but prompts accumulate in server history).
5. **Anthropic in P2 or after?** Recommendation: P2b (small, high user demand); its probe ships in P1 either way.
6. **Export shape:** keep `connectionToBridgeExport` byte-identical (recommended for P1); optionally add `provider` later (additive, tolerated). Auth config never exported.
7. **HA OpenCode version:** `opencode --version` on the HA host settles v1 vs v2; auto-detect (§C.3) makes this non-blocking for P1, but P3 must rig-test the actual one.
8. **Renderer-CORS blocker?** Rig-test probe/exec against LM Studio + HA OpenCode early in P1/P3. If blocked, main-process fetch proxy (+ vault synergy, §D.4) becomes a P3 prerequisite, not an enhancement.

---

## Sources

**Local (verified by reading/running):** `src/lib/connections.ts`, `src/components/ConnectionsSettings.tsx`,
`src/components/AgentShareSettings.tsx`, `src/lib/agentExec.ts`, `src/lib/agentJobs.ts`,
`src/lib/whisper.ts`, `electron/main.cjs`, `electron/preload.cjs`, `docs/agent-contract.md`;
`~/.opencode/bin/opencode serve --help` / `--version` (v2.4.2, "Start the v2 API and web server").

**OpenCode:** https://opencode.ai/docs/build/api + https://opencode.ai/docs/openapi.json
(`/api/info`, `/api/session`, `/api/session/{id}/prompt` queued-only, `/api/session/{id}/message`,
`/api/experimental/session/{id}/wait`, `/api/event` SSE volatile, `/api/model`, `Model.Ref{providerID,id}`,
permission reply) · https://opencode.ai/docs/cli/web (v2 Basic auth, user `opencode`, `OPENCODE_PASSWORD`,
always-on generated password) · v1 server source/docs (`GET /global/health`, `POST /session`,
`POST /session/:id/message` synchronous, `OPENCODE_SERVER_PASSWORD` Basic).
Ollama: https://ollama.com/docs/api (`/api/tags`, `/api/chat`) + openapi.yaml (`/v1/models`, `/v1/chat/completions`).
LM Studio: https://lmstudio.ai/docs/developer/openai-compat (`/v1/models|chat/completions`, port 1234, opt-in token auth, CORS off default).
llama.cpp `llama-server` + vLLM OpenAI-compatible server docs (`/v1/models`, `/v1/chat/completions`, ports 8080/8000, `--api-key` scope caveat).
Clouds: OpenAI/Groq (`api.groq.com/openai/v1`)/OpenRouter (`openrouter.ai/api/v1`)/Together docs — all Bearer + `/v1/models` + `/v1/chat/completions`.
Anthropic: https://platform.claude.com/docs (Messages API `x-api-key` + `anthropic-version`, `GET /v1/models`, content-block responses, browser-access header).
Gemini: https://ai.google.dev/gemini-api/docs/openai (`generativelanguage.googleapis.com/v1beta/openai/` compat endpoint, Bearer) + native `generateContent`/`x-goog-api-key` reference.
MCP: https://modelcontextprotocol.io/specification/2025-11-25/basic/transports (streamable HTTP: single POST/GET endpoint, `Accept: application/json, text/event-stream`, `Mcp-Session-Id`, `MCP-Protocol-Version`, session 404 re-init, SSE legacy replaced) ·
hosted endpoints: Context7 (`mcp.context7.com/mcp`), Linear (`mcp.linear.app/mcp`), Sentry (`mcp.sentry.dev/mcp`), GitHub (`api.githubcopilot.com/mcp/`).

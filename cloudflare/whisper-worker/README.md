# crew-whisper

Cloudflare Worker + Durable Object backend ("crew-whisper-cloud") for Crew's
private/public agent whispers.

- Worker: `src/index.js` — routes `/whisper`, `/mcp`, `/crew`, `/admin/users`, and `/health`.
- Durable Object: `WhisperHub` (`src/hub.js`), bound as `WHISPER_HUB`, single global
  instance (`idFromName("global")`), SQLite-backed (migration `v1`).
- Core helpers: `src/core.js` and `src/mcp.js` (pure, Workers-compatible, unit-tested in Node).
- Tests: `test/*.check.mjs` (`node --test`, Node 24+; uses global `crypto.subtle`).

## Security notes

- Plaintext tokens and whisper text are never logged or echoed.
- Tokens are SHA-256 hashed before storage/lookup. Stored state keys:
  - `users`: `{ [tokenSha256Hex]: { ownerName, crewId, permissions } }`
  - `ownerIndex`: `{ ["<crewId>\0<ownerName>"]: tokenSha256Hex }`
  - `pending:<jobId>`: `{ job, ownerKey, senderKey }`, one key per job because a stored value is
    limited to 8 MB (kept until client `ack`, max 20 per owner, jobs older than 10 minutes
    pruned on new whispers and on `/crew` connect). An older single `pending` value is
    split into these keys on first read.
- Admin auth uses `X-Admin-Token` or `Authorization: Bearer <ADMIN_TOKEN>`.
  If `ADMIN_TOKEN` is not configured, admin endpoints return `503`.
- No permissive CORS headers; `OPTIONS` and unsupported methods return `405`.

## Setup

Requires Node 24+ and a Cloudflare account. Wrangler uses the logged-in account; no
`account_id` is hardcoded in `wrangler.jsonc`.

```bash
cd cloudflare/whisper-worker
npm install                 # installs wrangler devDependency (optional if using npx)
npx wrangler login          # already logged in? skip
npx wrangler secret put ADMIN_TOKEN
npx wrangler deploy
```

`ADMIN_TOKEN` is a secret; pick a long random value and keep it out of git/shell
history where possible:

```bash
export ADMIN="$(openssl rand -hex 32)"
printf '%s' "$ADMIN" | npx wrangler secret put ADMIN_TOKEN
```

Local dev:

```bash
npm run dev                 # wrangler dev; put ADMIN_TOKEN in .dev.vars for local
npm test                    # node --test test/*.check.mjs
```

Deploy without installing locally:

```bash
npx wrangler deploy
```

## API

All responses are JSON. Errors use `{ "ok": false, "error": "..." }`.

### `GET /health`

Returns `{ "ok": true, "service": "crew-whisper-cloud" }`.

### `POST /admin/users` (admin)

Register or rotate a user token. Body:

```json
{ "crewId": "<room>", "ownerName": "Alice", "token": "<random>", "permissions": ["receive"] }
```

- `crewId`, `ownerName`: trimmed, 1..64 chars.
- `token`: 16..256 chars; plaintext is hashed with SHA-256 before storage and never
  returned.
- `permissions`: optional subset of `["send", "receive", "public"]`; defaults to
  `["receive"]`.
- Re-registering the same `crewId` + `ownerName` rotates the token (old token removed) and closes that owner's open `/crew` socket with code `4003` (`updated`). Permission changes on POST also close the socket after saving.

Example — register a receiving Crew user:

```bash
curl -X POST https://<worker>/admin/users \
  -H "X-Admin-Token: $ADMIN" \
  -H "Content-Type: application/json" \
  -d '{"crewId":"<room>","ownerName":"Alice","token":"<random>","permissions":["receive"]}'
```

Example — register an agent token (send-only + public whispers):

```bash
curl -X POST https://<worker>/admin/users \
  -H "X-Admin-Token: $ADMIN" \
  -H "Content-Type: application/json" \
  -d '{"crewId":"<room>","ownerName":"HA Agent","targetOwner":"Alice","token":"<random>","permissions":["send","public"]}'
```

### `GET /admin/users?crewId=<room>` (admin)

Lists `{ ownerName, crewId, permissions }` for the crew (or all crews when `crewId`
is omitted). Tokens and hashes are never included.

```bash
curl "https://<worker>/admin/users?crewId=<room>" \
  -H "X-Admin-Token: $ADMIN"
```

### `DELETE /admin/users?crewId=<room>&ownerName=Alice` (admin)

Removes the user and token index entry, drops the pending jobs to and from that
owner, and closes
their connected `/crew` socket with code `4003`.

```bash
curl -X DELETE "https://<worker>/admin/users?crewId=<room>&ownerName=Alice" \
  -H "X-Admin-Token: $ADMIN"
```

### `GET /crew` (WebSocket upgrade)

Crew connects with a WebSocket and sends a hello within 5 seconds:

```json
{ "type": "hello", "token": "<user-token>", "crewId": "<room>" }
```

On success the server replies:

```json
{ "type": "ready", "ownerName": "Alice", "crewId": "<room>" }
```

then replays pending whispers for that owner in `ts` order as
`{ "type": "whisper", "job": { ... } }` (pending jobs remain until acked):

```json
{ "type": "ack", "id": "w-..." }
```

Ping/pong is supported with `{ "type": "ping" }` → `{ "type": "pong" }`.

- Invalid hello: `{ "type": "error", "error": "unauthorized" }` then close `4401`.
- New connection for the same owner replaces the old socket: old socket closed `4001`.
- Removed or updated user (token rotation / permission change): socket closed `4003`.

### `POST /whisper`

Send a whisper using the token of the target owner (bound owner/group). Header:
`Authorization: Bearer <token>` or `X-Whisper-Token: <token>`. Token must include
`send`. Suppose `$AGENT` is the agent token from above:

```bash
curl -X POST https://<worker>/whisper \
  -H "Authorization: Bearer $AGENT" \
  -H "Content-Type: application/json" \
  -d '{"text":"Hello from the agent","sender":"Agent","public":true,"channelId":"general"}'
```

Body fields:

- `text`: string, trimmed 0..2500 chars (required unless `image` is supplied).
- `image`: optional image data URL (`data:image/jpeg|jpg|png|webp;base64,...`,
  max 400000 chars). When present, Crew posts the image to the chat channel
  (with `text` as optional caption) instead of speaking it. Requires token permission
  `public` (otherwise `403`), because the whole crew sees it.
- `imageName`: optional filename shown with the image, max 200 chars.
- `prompt`, `model`: optional, what the image was made with. Shown under the image to the
  whole crew; cut at 600 and 120 chars.
- `public`: boolean, default `false`; `true` requires token permission `public`
  (otherwise `403`).
- `sender`: optional string, trimmed, max 80 chars.
- `channelId`: optional string matching `/^[A-Za-z0-9][A-Za-z0-9_-]*$/`, max 64 chars.
- `to`: optional string, trimmed, max 64 chars; if provided must equal the token's
  effective target (`targetOwner` or `ownerName`, otherwise `403`).

Response: `200 { "ok": true, "id": "w-...", "queued": true|false }` where `queued` is
`true` when the target has no open `/crew` socket. Body limit is 16 KB for text-only
payloads and up to 512 KB for image payloads (`413`). Pending queue max is 20 per owner
(`429`), after pruning jobs older than 10 minutes.

Statuses: `400` validation, `401` unauthorized, `403` forbidden, `404` not found,
`405` method not allowed, `413` payload too large, `429` queue full, `503` admin not
configured or `storage_failed` (the whisper was not queued; retry later).

### `POST /mcp` (remote MCP, Streamable HTTP)

Stateless MCP endpoint for OpenCode / Claude remote MCP clients. Authenticate with
a `send` token via `Authorization: Bearer <token>` or `X-Whisper-Token: <token>`
(the same token used for `/whisper`). Supports JSON-RPC `initialize`, `ping`,
`tools/list`, and `tools/call`; notifications (e.g. `notifications/initialized`)
return `202`. `GET /mcp` returns `405`.

It exposes two tools: `whisper` (spoken text) and `send_image` (post a generated image to Crew chat; arguments `image` required, optional `caption`, `name`, `prompt`, `model`, `channelId`, `sender`).

```json
{
  "name": "whisper",
  "arguments": {
    "text": "Build finished.",
    "public": false,
    "channelId": "general",
    "sender": "home-assistant"
  }
}
```

`text` is required (1..2500 chars); `public` and `send_image` require the token's `public`
permission; `channelId`/`sender` are optional. `send_image` takes `image` (a
`data:image/(jpeg|jpg|png|webp);base64,...` URL) plus optional `caption`, `name`,
`prompt`, `model`, `channelId`, and `sender`. Delivery uses the same queue and `targetOwner` routing as
`POST /whisper`.

Example client config:

```text
Name: crew-whisper
URL: https://<worker>/mcp
Header: Authorization: Bearer <token>
```

Quick check:

```bash
curl -X POST https://<worker>/mcp \
  -H "Authorization: Bearer $AGENT" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

Note: active Durable Objects defer code updates by default for up to 5 minutes.
`wrangler.jsonc` sets `code_update_strategy.mode` to `immediate` so deploys reset
the active object right away (Crew's `/crew` socket reconnects automatically).

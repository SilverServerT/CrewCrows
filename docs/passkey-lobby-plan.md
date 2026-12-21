# Passkey lobby admission — design & feasibility plan

**Status:** design only. No code changes proposed as done; no behaviour changed by this document.
**Scope:** per-user passkeys for Crews. First join: invite → Lobby Room (`&datamode`) → owner issues a unique
passkey over the VDO data channel → guest stores it. Later joins: guest presents the stored passkey in the
Lobby; the owner's client verifies it against its local valid-keys list and admits (forward / switch) or
ignores (banned). `&requireapproval` stays on the real server. Owner can download the keys list (Bitwarden
secure note) and import/restore it, including restoring one lost guest key.
**Codebase:** `/home/silverserver/Projects/crew` @ `4fa5373` (v1.12.0). Line refs are to that tree.

---

## 0. TL;DR — verdict per mechanism

| # | Mechanism | Verdict | Why (one line) |
|---|-----------|---------|----------------|
| 1 | `&datamode` Lobby Room (separate room, data-only) | **GO** | Documented, no media prompts; codebase already joins groupless + device-off (`src/lib/vdo.ts:52-53,102`, idle joins `src/lib/vdo.ts:152-158`). |
| 2 | Targeted data-channel issuance (director → one guest) | **GO with proven fallback, spike-gated primary** | Targeted `sendData` from a director is **UNVERIFIED** (Spike S3). Targeted legacy `{action:"sendChat", target, value}` is **proven** by the removed lobby (commit `be98238`). |
| 3 | Guest presents passkey guest → director | **GO with fallback, spike-gated primary** | Guest→director `sendData` from a groupless/datamode guest is **UNVERIFIED** (S2); guest→director legacy `sendChat` is proven (`be98238`). Chat *is* carried over the WebRTC data channel, so this still satisfies "over the data channel" — see §2.4. |
| 4 | Move guest lobby → real room | **CONDITIONAL GO** (Spike S5/S9) | Director `forward` action is documented [S2], but transfers currently **require matching passwords** in both rooms [S3] — that constrains the invite design (§3.3). Fallback: guest self-switches (iframe reload = today's normal join, fully proven). |
| 5 | `&requireapproval` on the real room as the ban gate | **CONDITIONAL — defence-in-depth only, never the sole guarantee** | (a) **Fails open when no director is present** [S1] — a banned user who kept the real room+password walks in while the owner is offline. (b) The programmatic approve command is **undocumented/UNVERIFIED** (S6). (c) Whether a held guest's own director iframe can self-approve is **UNVERIFIED** (S6b) and, if yes, the gate is theatre against insiders. |
| 6 | Key download / import / guest restore | **GO** | Pure localStorage + Blob download; Electron already installs a save-dialog download handler (`electron/main.cjs:108-124`). No VDO dependency. |

**Bottom line:** build it, but sell it honestly internally as *"owner-checked check-in + revocation list"*,
not as a hard ban. The hard guarantee comes only from rotating the real room password (§4.4). Do not start
implementation until Spikes S2/S3/S5/S6 return — they decide the transport and the move mechanism (§7).

---

## 1. Current code map — where everything hooks in

### 1.1 Crews & invites (today)

- `Crew` = `{id, name, room, password, builtin?, owned?, channels, customChannels}` (`src/lib/crews.ts:11-29`),
  persisted whole-array in `localStorage["crew.crews.v1"]` (`src/lib/crews.ts:37,201-211`). No server, no sync.
- Invite = `crew1.<base64url(JSON {v:1, name, room, password, channels?})>` (`src/lib/crews.ts:337-372`);
  decoder also accepts `#/join/<code>` links, raw JSON, and bare vdo.ninja URLs (`src/lib/crews.ts:395-449`);
  `crewFromInvite` mints a fresh local id with `owned:false` (`src/lib/crews.ts:452-465`); `upsertCrew`
  dedupes on room+password (`src/lib/crews.ts:481-485,296-302`).
- Parsing is tolerant: `parseCrew` defaults missing fields (`src/lib/crews.ts:83-108`) — new optional fields
  are backward-compatible by construction. `owned !== false` ⇒ owner-capable; `canRotateCrewCredentials`
  (`src/lib/crews.ts:309-311`) gates rotation UI today.
- Rotation cycles room+password, preserves identity/channels (`src/lib/crews.ts:319-330`). Tokens come from
  `randomToken` (`src/lib/crews.ts:249-263`) — note its `Math.random` fallback at `:260`: **not acceptable
  for passkey secrets** (see D8, §3.1).
- Boot/join wiring: `#/join/<code>` auto-upsert at startup (`src/App.tsx:47-67`), manual join
  (`src/App.tsx:142-163`), rotate/leave (`src/App.tsx:177-201`). Generic binaries skip the legacy invite
  gate (`src/App.tsx:219-230`) and land on `StartScreen` (`src/App.tsx:235-245`).

### 1.2 Join / bridge flow (today)

- `joinChannel` resets media-off and sets the active channel (`src/components/AppShell.tsx:449-472`).
  There is **no admission state** today — joining is direct.
- The stage iframe URL is derived: `buildVdoUrl({room: crew.room, password: crew.password, …})`
  (`src/components/AppShell.tsx:847-862`); `buildVdoUrl` sets `group=<channelId>` unless
  `groupJoin:false` (the old same-room lobby hook, still present: `src/lib/vdo.ts:52-53,102`), always sets
  `hidechat` (`src/lib/vdo.ts:107`). Pop-out stage reuses the same builder (`src/components/AppShell.tsx:522-534`).
- Bridge lifecycle (one per channel/stage): `src/components/AppShell.tsx:638-811`; `onJoinedRoom` re-applies
  prefs (`src/components/AppShell.tsx:776-785`) — this is the natural "connection ready, present passkey"
  trigger point. Incoming pipe messages are classified in `VdoPeerTracker.handle`
  (`src/lib/vdo.ts:306-435`), `dataReceived` branch at `src/lib/vdo.ts:338-377` (`crewChat`,
  `crewChatImage`, `crewTyping` today).
- Outgoing pipe precedents: image chat `sendData:{crewChatImage}` (`src/components/AppShell.tsx:313-321`),
  typing `sendData:{crewTyping}` (`src/components/AppShell.tsx:384-386`), text chat legacy
  `{action:"sendChat", value}` — deliberately legacy because the modern form is suppressed by `&hidechat`
  receivers (`src/components/AppShell.tsx:291-294`). **This constraint applies unchanged to passkey traffic**
  if any receiver is `&hidechat` (all Crew guests are).

### 1.3 Presence director (today) — the piece the lobby reuses

- Every `AppShell` mounts a hidden `&director=<realRoom>` iframe (`src/components/AppShell.tsx:885-889`,
  URL by `buildPresenceUrl` `src/lib/vdo.ts:219-228`) via `PresenceObserver`, which polls `getDetails`
  every 8s + on guest events (`src/components/PresenceObserver.tsx:27-58`) and reports per-group counts
  (`parsePresenceCounts`, `src/lib/vdo.ts:230-244`).
- Today it is **read-only counts**. The removed lobby (commit `be98238`, deleted by `530ab5a`) had already
  extended exactly this component with: guest list parsing (`parsePresenceGuests`), director-chat inbound
  (`onDirectorChat`), and a parent→iframe control ref (`controlRef`) used to send **targeted**
  `{action:"sendChat", target:<guest.streamID>, value:"crew-admitted:<nonce>"}` replies; guests self-released
  with `{action:"joinGroup", value:<channelId>}`. That diff is the proven template — this plan restores its
  shape rather than inventing new plumbing (see §7, Phase 0).

### 1.4 UI surfaces & constraints

- `Sidebar` "Crew settings" `<details>` (owner-only today, `src/components/Sidebar.tsx:700-766`) contains the
  rotate flow with inline confirm + acknowledgement checkbox (`src/components/Sidebar.tsx:703-751`) — the
  pattern to copy for revoke/ban confirms. Footer has Copy invite / Copy link (`src/components/Sidebar.tsx:803-825`).
  Join/leave crew forms: `src/components/Sidebar.tsx:425-486`.
- `StartScreen` crew list (`src/components/StartScreen.tsx:87-110`) and join form (`:142-169`); variant
  joining in the sidebar (`src/components/Sidebar.tsx:425-455`).
- Window: default 760px height, **min 760×520** (`electron/main.cjs:207-212`). Sidebar scrolls internally
  (`src/index.css:266-277`); main window must not gain new scrolling.

- Orphaned CSS from the removed lobby survives and should be reused, not duplicated:
  `.member__admit` (`src/index.css:205-221`) and `.stage-waiting*` (`src/index.css:1402-1440`).

---

## 2. VDO.Ninja mechanics (researched)

Sources: **[S1]** `&requireapproval` docs, **[S2]** API reference (director commands incl. `forward`),
**[S3]** Transfer-rooms guide, **[S4]** `&datamode` docs, **[S5]** iframe API + enhanced director API
(`iframeapi.md`, `iframe_api_enhanced.md`), **[S6]** `&roomkey` docs. Full URLs in Appendix A.
Anything not in these sources is marked **UNVERIFIED** with a spike in Appendix B. No invented API calls
are presented as fact anywhere in this plan.

### 2.1 `&datamode` lobby — GO

"`&datamode` just combines a bunch of flags together; no video, no audio, GUI… It just auto connects with
data-channels only" [S4]; v23 tweak makes it work for both push and view. Guests connect with **no
permission prompts** — ideal for a silent check-in room. Equivalent manual form
(`&videodevice=0&audiodevice=0&webcam&autostart`) is already exercised by Crew's idle/chat-first joins, so
even if `&datamode` misbehaves in an iframe the fallback URL shape is proven in-house.

Open sub-questions for the spike, not blockers: does a `&datamode` guest appear in the lobby director's
`getDetails` with `streamID`+`label` (S1)? Does `joined-room-complete` fire for datamode guests (needed as
the "send your passkey now" trigger; fallback = timed retry until first reply)?

### 2.2 `&requireapproval` — documented behaviour, three hard limits

[ S1 ]: it "enables server-side room admission approval for a claimed room… guests do not auto-join… placed
in a pending state until the active room director approves or denies." Director link carries
`&requireapproval` (optionally `&approvepopup`, `&roomcap`); guest link is a plain `&room=` link.
Matching `&roomkey` bypasses approval [S1][S6] — we will **not** distribute a roomkey to guests.

Limits the owner spec must absorb:

1. **Fail-open without a director.** "If the director is not present, new guests are not blocked by that
   director's live approval setting." [S1] → while the owner's app is closed, `&requireapproval` enforces
   **nothing**. A banned user with the retained real room+password connects directly and is admitted.
   (Spike S8 re-confirms on the live service.)
2. **No documented programmatic approve.** Neither the requireapproval page nor the iframe API reference
   names an approve/deny action; a targeted docs query returned the same silence. The enhanced API documents
   `activateQueuedGuest` — but for `&queue`/`&hold`, not necessarily for requireapproval admission.
   → **UNVERIFIED (S6)**. Candidate forms to try in the spike are listed in Appendix B; none is assumed.
3. **Self-approve threat.** Every Crew client already runs a real-room director iframe
   (`buildPresenceUrl`, `src/lib/vdo.ts:219-228`) using the same room password. Whether a held guest's own
   director (or a co-director claim without `&codirector` [S5]) can approve itself is **UNVERIFIED (S6b)**.
   Until S6b returns "no", treat requireapproval as a speed bump against *casual* direct joins (copy-paste
   link), not against a determined insider reading client code.

What the guest sees while pending: "a pending/waiting message" [S1]. Whether a pending guest can send/receive
data-channel messages, and what `getDetails` shows the director for pending guests, is **UNVERIFIED (S6)** —
the spike must capture both payloads before any correlation logic (label → just-admitted key) is designed
on top of them.

### 2.3 Moving a guest lobby → real room

- **Director `forward` (documented):** `{action:"forward", target:<slot|streamID>, value:"<destination room>"}`
  transfers the guest [S2][S5]. The destination is kept out of the guest's address bar, but [S3] warns
  destination info reaches the browser via signalling — **the real room name is not secret from admitted
  (or forwarded) guests.** Design assumes guests know `room` (the invite carries it anyway, per spec §1).
- **Password-match constraint (critical):** "If you transfer someone to a room, the passwords for both rooms
  need to match. This may change in the future." [S3] → if forward is the move mechanism, **lobby password
  must equal real password** until proven otherwise (S5 tests both). Consequence: the invite's "shared
  password" *is* the real password; lobby/real separation is then **room-name only**, and rotating the
  password rotates both. §3.3 designs for both branches.
- **Interaction with requireapproval:** a guest transferred into a requireapproval room **stays pending**
  until that room's director approves [S1][S3]. So `forward` alone does not complete admission when
  requireapproval is on — the S6 approve command (or manual director UI, unacceptable hidden) is still
  required. If the pending transferred guest disconnects, they may be "lost" and need to rejoin from the
  original flow [S1] — the guest client must therefore be able to re-present its passkey in the lobby and
  be re-forwarded (idempotent admission, §4.2).
- **Guest self-switch (fallback, fully in-house-proven):** owner sends a targeted "admitted" signal in the
  lobby; the guest's `AppShell` swaps the stage iframe to the normal real-room `buildVdoUrl`
  (`src/components/AppShell.tsx:847-862`). Reload-equivalent joins already work for every channel switch,
  mic/camera toggle, and pop-out. Cost: one iframe reload (~1–2s) and the guest briefly re-pends under
  requireapproval (same S6 dependency). Benefit: no password-match constraint, no transfer quirks.
- **`&queue`/`&hold` alternative:** documented guest-queuing with `activateQueuedGuest` [S5] is a
  *same-room* hold/release, not a cross-room move. It could replace requireapproval on the real room —
  but it has the same undocumented-for-our-purpose activation question and the same offline fail-open
  question. Not recommended as primary; noted so the spike can capture it cheaply while S6 is running.

### 2.4 Director ↔ guest data-channel messaging

- Guest → director: guests' `sendData` arrives at peers as `{dataReceived, UUID}` [S5]; Crew already relies
  on this group-internal (`crewChatImage`/`crewTyping`). Whether a **groupless datamode guest's** `sendData`
  reaches the **director iframe's** `dataReceived` is **UNVERIFIED (S2)**. Proven instead: lobby guests'
  legacy `sendChat` arrives at the director as chat (`be98238` `onDirectorChat` + `parseChatLabel`,
  `src/lib/vdo.ts:284-291` survives).
- Director → one guest: targeted `{action:"sendChat", target:<streamID>, value}` is documented [S2][S5]
  and proven in `be98238`. Targeted `sendData` (e.g. `{sendData:{…}, target:<streamID>}`) is **not**
  documented — `sendData` is described as broadcast-to-peers [S5] → **UNVERIFIED (S3)**, and S3 must use
  **two** guests to prove the key doesn't leak to the second lobby occupant. Fallbacks if S3 fails:
  targeted legacy `sendChat` carrying the key (proven), or targeted `sendDirectorChat` overlay [S2]
  (documented, also one-guest, but renders on screen — key visible in screenshots; last resort).
- `&hidechat` caveat: all Crew guests load with `&hidechat` (`src/lib/vdo.ts:107`); the modern
  `{sendChat}` form is suppressed for such receivers (`src/components/AppShell.tsx:291-294`). Any
  chat-shaped fallback must use the legacy action form. `sendData` is unaffected by `&hidechat` as far as
  in-house evidence goes (typing/images work today) — S2/S3 confirm for the lobby case.
- Director rights: targeted commands need the iframe loaded with `&director=` [S5] — Crew's
  `PresenceObserver` already qualifies (`src/components/PresenceObserver.tsx:60-69`); a second instance for
  the lobby room is the same component with a different URL (keyed by room, cf.
  `src/components/AppShell.tsx:885-889`).

### 2.5 `&roomkey` — considered and rejected as the passkey mechanism

`&roomkey` is a **single shared** bypass string per director claim [S6]; it cannot express per-guest keys,
and the claim changes when a different director claims the room. Per-user passkeys must live in Crew's own
data-channel protocol (§4); roomkey is only relevant as "do not hand one out".

---

## 3. Data models

All stores are `localStorage` JSON, mirroring existing patterns (`CrewStorage` injectable storage,
`src/lib/crews.ts:31-35`, for tests). **Secrets never enter the `crews` array** — passkeys live in their
own keys so an invite copy (`encodeCrewInvite`, `src/lib/crews.ts:363-372`) can never accidentally carry one,
and guest restore never mutates the crew record.

### 3.1 Key material

- Secret: 32 chars from the existing Crockford-ish alphabet (`src/lib/crews.ts:249`), drawn **only** from
  `crypto.getRandomValues` — if unavailable, issuance fails with an error (never `Math.random`, cf. D8).
- `kid`: 8 chars, same source. Display form: `crewkey1.<base64url(JSON {v:1, kid, s, room, label})>`
  (single-key paste format for guest restore, §3.5). `room` = real room name (the anchor, §3.3).
- Owner stores only `secretHash = SHA-256(secret)` (reuse `sha256Hex`, `src/lib/invite.ts:39-45`).
  Guest stores the plaintext secret (it must present it; same trust level as today's plaintext room
  passwords in `crews.ts` records, `src/lib/crews.ts:17`).

### 3.2 Stores

```ts
// Guest side — localStorage["crew.guestPasskey.v1"]: Record<crewId, GuestPasskey>
type GuestPasskey = {
  kid: string; secret: string; label: string;   // label = display name at issue time
  crewRoom: string;                              // anchor: must equal crew.room to be usable
  issuedAt: number;
};

// Owner side — localStorage["crew.ownerPasskeys.v1"]: Record<crewId, OwnerKey[]>
type OwnerKey = {
  kid: string; label: string; secretHash: string;
  createdAt: number; lastSeenAt: number | null;
  revokedAt: number | null;                      // tombstone; revoked wins forever (§3.4)
};
```

New module `src/lib/passkeys.ts` (+ `passkeys.test.ts`) owns both stores, generation, verify
(hash-compare of presented secret), export/import (§3.4). Keeps `crews.ts`/`vdo.ts` diffs small and the
crypto-adjacent logic unit-testable without VDO.

### 3.3 Invite v2 & crew record extension

```ts
// src/lib/crews.ts — Crew gains optional fields (parseCrew:83-108 tolerates absence):
lobbyRoom?: string; lobbyPassword?: string; passkeyMode?: boolean; inviteEpoch?: number;

// Invite payload v2 (new prefix `crew2.` — see below):
{ v: 2, name, room, password, channels?,
  lobbyRoom, lobbyPassword, epoch }              // lobby fields present ⇒ passkey check-in required
```

Decisions encoded here:

- **New prefix `crew2.`** (`CREW_INVITE_PREFIX` at `src/lib/crews.ts:41` becomes a pair; decoder accepts
  both). Rationale: an *old* app handed a v2 code must **reject loudly**, not silently join the real room
  and bypass check-in. Old-format codes keep working for direct-mode crews.
- **`createCrew` (`src/lib/crews.ts:278-293`)** generates the lobby pair alongside room/password for new
  crews (`passkeyMode:true`). Builtin/migrated crews (`builtinCrewFromConfig`, `src/lib/crews.ts:146-159`)
  start direct-mode; enabling passkeys there is an explicit owner toggle (§5) that lazily generates the pair.
- **Password branch (decided by S5):**
  - *Branch F (forward works, passwords must match):* `lobbyPassword === password` by construction;
    invite still carries both fields explicitly so a future un-match doesn't break storage. Soft-ban
    rotation (lobby-only) is then impossible — ban rotation = full password rotation (§4.4, "hard" only).
  - *Branch S (self-switch, or forward accepts differing passwords):* independent lobby password;
    soft ban = rotate lobby password only, owner keys survive.
- **`inviteEpoch`** increments on every lobby-password rotation. Guests store the epoch with the crew;
  a stale-epoch invite re-paste warns instead of silently downgrading. Epoch is UX hygiene, not security
  (VDO password check is the enforcement).
- **Anchor = real room name.** Owner keys and guest keys bind to `crew.room`. A hard rotation
  (`rotateCrewCredentials`, `src/lib/crews.ts:319-330`) changes the anchor ⇒ all keys for that crew are
  invalid by design; the rotate confirm must say so (§5) and the owner store entry is cleared on rotate.
  Guest-side, anchor mismatch ⇒ key ignored, flow falls back to first-join issuance under the new invite.

### 3.4 Owner backup format (download / import)

Two equivalent sections in one text file (Bitwarden secure-note friendly; survives copy-paste mangling of
either section alone):

```
CREW CROWS PASSKEY BACKUP v1
Crew: Game Night
Real room: crew-game-night-abc123
Lobby room: crew-game-night-abc123-lobby
Exported: 2026-12-21T18:40:00+01:00
--- ACTIVE ---
Alice	kid=a1b2c3d4	key=crewkey1.eyJ2IjoxLCJraWQiOiJhMWIyYzNkNCIsInMiOiI…In0
--- REVOKED ---
Bob	kid=z9y8x7w6	revoked=2026-12-20T…
--- JSON ---
crewpass1.eyJ2IjoxLCJyb29tIjoiY3Jldy1nYW1lLW5pZ2h0LWFiYzEyMyIs…In0
Checksum: sha256:<hex over everything above this line>
```

- JSON section (`crewpass1.<base64url>`) is the lossless machine form:
  `{v:1, crewName, room, lobbyRoom, exportedAt, keys:[{kid,label,secretHash,createdAt,lastSeenAt,revokedAt}], checksum}`.
  Note it carries **hashes**, so a restored owner list can verify guest presentations but cannot re-issue a
  lost *guest's* secret — guest restore (§3.5) needs the guest-format `crewkey1.…` token, which the owner
  must therefore export separately when handing a replacement device (the keys panel offers per-key
  "copy guest token" — requires storing plaintext owner-side… see tension note below).
- **Plaintext tension (explicit tradeoff):** the spec's "restoring a lost guest key by pasting the owner's
  backed-up key" requires the backup to contain usable guest secrets, not just hashes. Options:
  (a) backup includes plaintext secrets (recovery-complete; backup theft = full impersonation set);
  (b) backup is hashes-only (verify-capable; lost guest re-issues via lobby with owner approval — actually
  fine, because re-issuance is the first-join flow!). **Recommendation: (b) for the bulk backup**, plus
  per-key guest-token copy *from the guest's own device* (their restore path) — and, for the owner-hands-
  replacement case, the owner revokes the old key and runs first-join issuance again with the guest
  present in the lobby. This avoids a plaintext master list in Bitwarden beyond what the owner explicitly
  copies per guest. If the owner wants (a), it's a one-line export flag — flag as open question Q7.
- **Import semantics:** parse text *or* bare `crewpass1.…`/`crewkey1.…`; verify checksum if present;
  **room-mismatch ⇒ reject whole import** with a clear error (anchor ≠ target crew's `room`);
  default **merge** (add missing kids; per-kid keep max `lastSeenAt`, non-null `revokedAt` wins —
  revocation is monotonic so an old backup can't resurrect a ban); **replace** only behind an explicit
  confirm showing counts. Dedupe by `kid`. Malformed lines are skipped with a count in the result,
  never half-applied silently.

### 3.5 Guest single-key restore

Paste `crewkey1.…` → decode → validate shape + `room === crew.room` (anchor) → store as `GuestPasskey`.
Works from two entry points (§5): the lobby waiting overlay and Sidebar "Your passkey". A key for a
different crew/room pastes to a clear mismatch error, never a silent store.

---

## 4. Flows

Message names (pipe keys; transport per §2.4 — `sendData` primary if S2/S3 pass, legacy targeted
`sendChat` fallback with identical payloads, `crew-passkey:<nonce>:<kind>:<json>` mirroring `be98238`):

```
guest→owner  crewPasskeyHello    {from}                          // first-join: request issuance
guest→owner  crewPasskeyPresent  {kid, secret, from}             // subsequent join / restore proof
owner→guest  crewPasskeyIssue    {kid, secret, label}            // targeted, first-join only
owner→guest  crewPasskeyAdmitted {kid}                           // targeted: switch/forward now
owner→guest  crewPasskeyDenied   {}                              // targeted, once (see §4.3)
```

Handler homes: classification in `VdoPeerTracker` (`src/lib/vdo.ts:338-377` `dataReceived` branch +
director-chat branch restored from `be98238`); guest logic in `AppShell` bridge effect
(`src/components/AppShell.tsx:638-811`); owner logic in the lobby `PresenceObserver` callbacks (§1.3).

### 4.1 First join (issuance)

Prereq: owner client **online with this crew active** (lobby director mounts with `AppShell`,
`src/components/AppShell.tsx:885-889` pattern). Guest pastes `crew2.…` invite (`src/App.tsx:142-163` path
extended for v2) → crew saved with lobby pair (`owned:false`). On channel join, `joinChannel`
(`src/components/AppShell.tsx:449-472`) sees `passkeyMode && !guestKey` ⇒ enters **lobby state** instead of
direct real-room join: stage loads the datamode lobby URL (§5.3), overlay shows "Checking in…".
On `joined-room-complete` (`src/components/AppShell.tsx:776-785` hook point) guest sends
`crewPasskeyHello`. Owner lobby-director handler:

1. Resolve guest `streamID`→label from lobby `getDetails` (restored `parsePresenceGuests`).
2. **Collision rule:** if an *active* key already exists for the normalized label, do **not** auto-issue
   (prevents takeover by label impersonation with only the shared lobby password) → reply `Denied`
   (guest UI: "That name already has a key — ask the owner, or restore your backup key").
   Owner resolves manually in the keys panel (revoke old ⇒ re-issue allowed).
3. Else generate key, store owner-side (§3.2), reply targeted `crewPasskeyIssue`. Rate-limit: one issuance
   per `streamID` per 15s; ignore repeats.
4. Guest stores `GuestPasskey`, overlay → "Key received — entering…", then §4.2's admitted path
   (owner sends `Admitted` immediately after issue, or guest treats `Issue` as admission — spike decides
   whether the extra round-trip buys anything; default: treat Issue as admission).

### 4.2 Subsequent join (presentation → admission)

Guest with stored key: lobby join auto-sends `crewPasskeyPresent` on room-join (retry ×3, 2s apart, until
any reply — **retry schedule superseded by §6.1.3 backoff/retry-after**). Owner verifies: `kid` exists, not revoked, `SHA256(secret)` matches, anchor room matches.
Valid ⇒ update `lastSeenAt`, reply targeted `Admitted`, then move the guest by the S5-decided mechanism:
`forward` **or** guest self-switch on receipt. After landing in the real room the guest self-sends
`{action:"joinGroup", value:<channelId>}` (proven, `be98238`/`fa31a87`) if they arrived groupless, and
`AppShell` exits lobby state. Admission is idempotent: a re-presenting guest (e.g. dropped mid-transfer,
§2.3) is simply re-admitted/re-forwarded.

Timeouts: no reply within **25s** ⇒ overlay "The owner may be offline — they'll admit you when they open
Crew" + **Retry** button (re-present). No auto-escalation to direct real-room join (see §4.5 options).

### 4.3 Ban / revoke

Owner keys panel → Revoke (inline confirm, §5.2) sets `revokedAt` tombstone. Presentations from that `kid`
get **one** targeted `Denied`, then silence (debounce per `streamID`) — guest stays in the silent lobby per
spec; the single generic deny exists only so a *legitimate* user with a stale key on a new device gets
feedback instead of an infinite hang. Banned user with a *live invite* re-claiming a fresh key is prevented
by the collision rule (§4.1.2) **plus mandatory invite rotation** (next).

**Rotation interplay (extends `rotateCrewCredentials`, `src/lib/crews.ts:319-330`):**

| Ban type | Revoke key | Rotate lobby password (+epoch) | Rotate real room+password (existing Rotate) | Effect |
|---|---|---|---|---|
| Soft (default) | ✓ | ✓ (Branch S only) | — | Banned user can't enter lobby; old invites dead. Retained real room+password still works **when owner offline** (fail-open §2.2.1) or if S6b self-approve exists. |
| Hard | ✓ | ✓ | ✓ (clears owner keys, §3.3) | Everyone needs a new invite + re-issuance. The only true revocation. |

The ban confirm (§5.2) defaults soft, spells out the offline residual in one sentence, and offers hard as
an explicit checkbox. In Branch F (§3.3) soft collapses into hard (shared password) — the UI copy must say
"rotating the password resets the crew for everyone" there.

### 4.4 Guest restore (lost key / new device)

Guest pastes `crewkey1.…` (§3.5) in the lobby overlay or Sidebar → stored immediately → next presentation
(automatic retry) admits. No owner interaction needed if the key was never revoked. If revoked, owner
re-issues via first-join flow (guest clears stored key via "Forget passkey" in the same Sidebar section —
needed so a revoked-key guest isn't stuck presenting a dead key forever).

### 4.5 Owner offline — mitigation options (decision for owner, Q1)

1. **Accept + message (v1 recommendation):** guests wait in lobby with Retry; owner is reachable out-of-band.
   Zero new machinery. Matches "owner-as-gate" spec honestly.
2. **Background lobby director:** mount lobby directors at `App` level for owned passkey crews (not only
   active-crew `AppShell`), possibly kept alive via the existing tray (`electron/main.cjs:149,367-391`).
   Still requires the app process alive; Chromium hidden-iframe throttling makes reliability **UNVERIFIED**
   without a spike. Phase-2 candidate.
3. **Direct-join fallback toggle (not recommended):** after N minutes, unadmitted guests join the real room
   directly. Defeats ban entirely (§2). Listed only so the choice is explicit; default off, scary confirm.

---

## 5. UX sketch (per surface, existing constraints)

Hard constraints honoured: no new main-window scroll; everything 520px-height-safe; destructive actions
behind the existing inline-confirm pattern (`src/components/Sidebar.tsx:703-751`); no new top-level screens.

### 5.1 `StartScreen` (`src/components/StartScreen.tsx`)

Unchanged structure. Crew rows for passkey crews (`:91-107`) gain a tiny `passkey` tag so guests know
first entry involves check-in. Join form (`:142-169`) accepts `crew2.…` transparently (decoder handles).
No restore field here — the lobby overlay is the restore surface (user is exactly where the key is needed).

### 5.2 Sidebar — owner keys panel (`src/components/Sidebar.tsx:700-766` "Crew settings")

Inside the existing owner-only `<details>`, below Rotate:

```
Crew settings
  Per-user passkeys        [ toggle — legacy/builtin crews only ]
  Keys (4 active)
    Alice   a1b2…  seen 2d ago        [Revoke]
    Bob     z9y8…  revoked             — 
  [ Download backup ]  [ Import backup ]
  Rotate room key & pass   (existing; copy += "…and clears all passkeys")
```

- Rows compact (reuse `.member` density, `src/index.css:861-869`); list capped with internal scroll
  (sidebar already scrolls, `src/index.css:271`) — no window growth.
- Revoke ⇒ inline confirm card (pattern `src/components/Sidebar.tsx:703-751`): "Revoke Bob's passkey?
  [✓] Also rotate the lobby password (recommended) — old invite codes stop working. [Revoke]" (+ hard-rotate
  checkbox line per §4.3). No `window.confirm` (existing `leaveCrew` confirm at `src/components/Sidebar.tsx:167-175` is the exception, not the model).
- Download ⇒ Blob text file `crew-keys-<slug>.txt` (§3.4) via existing Electron save-dialog handler
  (`electron/main.cjs:108-124`); web build uses normal anchor download. Import ⇒ textarea paste
  (reuse `.crew-join-input` style, `src/components/Sidebar.tsx:427-435`) → result line
  ("Added 2, revoked 1, skipped 0") or the room-mismatch error. File-picker import optional Phase 2.

### 5.3 Sidebar — guest passkey section + lobby overlay

Guest section (new `<details>`, visible when `passkeyMode && !owned`, next to Crew settings):

```
Your passkey
  Key a1b2… for Game Night        [Restore…] [Forget]
  (or, with no key stored:)       [Paste a backup passkey]
```

Lobby overlay: reuse `.stage-waiting*` (`src/index.css:1402-1440`) over a visually-hidden datamode iframe
(2px offscreen like `.presence-frame`, `src/index.css:1575-1584` — datamode has no GUI to show):
title "Checking in to {crew}", one status line cycling `Presenting your passkey…` →
`Waiting for the owner…` → `Key received — entering…` / `Not admitted — ask the owner` /
`Owner may be offline — [Retry]`, plus collapsed "Paste a backup passkey" textarea (§4.4) and a **Leave**
button (existing `leaveChannel`, `src/components/AppShell.tsx:430-447`). Pop-out stage during lobby:
disable `toggleStage` until admitted (stage URL would point at the real room — `src/components/AppShell.tsx:522-534`).

### 5.4 Copy invite / Copy link

- "Copy invite" (`src/components/Sidebar.tsx:206-229`) now encodes v2; tooltip updated:
  "Contains lobby + room passwords — DM only".
- "Copy link" (standalone vdo.ninja link, `src/lib/vdo.ts:189-211`) **contains the real password by
  design** and therefore bypasses check-in entirely for anyone who opens it while the owner is offline
  (§2.2.1). UX decision needed (Q3): hide/disable for passkey crews (recommended) or keep with a
  "bypasses passkey check-in" warning tooltip.

---

## 6. Risks & security notes

- **Threat model is local.** Passkeys in `localStorage` plaintext (guest) / SHA-256 (owner) sit at the same
  trust level as today's room passwords (`src/lib/crews.ts:17`) and invite tokens. Anyone with device/profile
  access owns the keys. No regression; per-guest keys add attribution + revocation, which is the actual gain.
- **Lobby password is a shared secret ≈ public** among invite holders. Lobby entry alone proves nothing;
  the passkey is the credential. Anyone holding lobby password + a valid key impersonates that guest —
  keys are bearer secrets, replayable until revoked. Targeted delivery (S3) is what stops *other lobby
  occupants* harvesting keys in transit; if S3 fails and broadcast fallback is used for issuance, keys leak
  to everyone in the lobby — **issuance must then use targeted sendChat/sendDirectorChat only.**
- **Label ≠ identity.** Display names are free-text and spoofable; the collision rule (§4.1) and
  `kid`-keyed verification (never label-keyed trust) are load-bearing. Owner UI should treat labels as hints.
- **Owner = single point of failure** by design (spec): offline owner ⇒ no admissions (§4.5.1), lost owner
  device without backup ⇒ all guests re-issue. The §3.4 backup is the mitigation; prompt for it in the
  keys panel header ("No backup yet — Download") until one export has happened (store a flag).
- **`&requireapproval` guarantees less than it appears to** (§2.2): fail-open offline, undocumented approve
  path, untested self-approve. Never present it to users as "banned users can't get in" without the
  offline qualifier; hard ban = rotate real credentials (§4.3).
- **Rate/abuse:** lobby is open to anyone with the shared password holding a connection open; owner handler
  must debounce per `streamID`, cap stored keys (e.g. 200/crew), and never issue on `Hello` alone from a
  label that already has an active key (§4.1.2).
- **Privacy:** lobby `getDetails` exposes labels/streamIDs to the owner director — already true for the real
  room today; no new exposure class. Datamode guests publish no media (verify in S1: no `getUserMedia`
  prompt, no devices).

### 6.1 Mass-join / rate-limiting (small-group scale)

Crews are for **small groups** (≤24 membership keys by default, ≤6 of them *concurrent on video* — owner decision, §6.1.2). The limits below exist so that one
leaked invite, one buggy client, or one script cannot turn the lobby — or everyone's mixer — into a wall
of joins. Enforcement lives in the **guardian** (Python service per the spike topology, or the owner
client in the no-guardian topology — same rules, worse CPU contention there). **§4.2's "retry ×3, 2s apart"
is superseded by §6.1.3.** The one-line rates bullet in §6 above is replaced by this section.

#### 6.1.1 Threats

- **Leaked-invite flood.** Anyone holding a `crew2.` code can open datamode lobby connections at will.
  Datamode guests cost no media decode, but each occupant still costs the guardian a WebRTC peer +
  `getDetails` entry, enlarges the audience that receives **broadcast presentations** (spike S-B: every
  co-lobby guest received the plaintext key presentation), and grows the spam surface for hellos/proofs.
- **Key-guessing floods.** Online guessing against `kid`/secret (hash design) or proof-spam (pubkey
  design). 32-char crypto secrets (~160 bit, spike S-E) make success hopeless, but *attempts* still burn
  guardian verify CPU, targeted-reply bandwidth, and log volume — and can starve legit arrivals at event
  start (everyone joins at 20:00).
- **Join/leave churn in the real room.** `groupmode` is a mesh: every client decodes every other stream in
  its group and re-lays-out the mixer per join/leave. Twenty rapid joins = twenty renegotiations × N
  clients. The lobby exists to absorb churn *before* the mesh; without caps it merely moves the churn.
- **Guardian saturation.** Spike baseline: guardian Chromium ≈351 MiB RSS-sum + Python ≈35 MiB at 1–2
  guests, CPU unmeasured (G7). The ceiling with many peers/churn is unknown — limits keep us far from an
  unmeasured cliff rather than discovering it in production.
- **Poll amplification.** Every Crew client polls `getDetails` every 8 s plus event-driven refreshes
  (`src/components/PresenceObserver.tsx:27-58`; guardian polls every 2–5 s). Churn events trigger a
  refresh on *every* client (400 ms debounce coalesces per client, but a sustained flood still means a
  poll per burst per client, forever).

#### 6.1.2 Guardian-enforced limits (per crew, owner-configurable)

Canonical store: the guardian's per-crew config (hot-reloaded JSON beside the keys file, spike sketch).
Crew-settings panel (§6.1.4) displays/edits a copy — sync mechanics are Q9. Ranges are clamps, defaults
are the recommendation.

| Limit | Default (range) | Justification (one line) |
|---|---|---|
| Max concurrent lobby occupants | **12** (4–32), counted from lobby `getDetails` | **Raised 8→12 (knock-on):** membership is now ≤24 keys, so a voice-crew event start can legitimately put ~12 people in check-in at once; 12 is half the max membership and still bounds the broadcast-harvest audience (challenge–response makes harvested proofs worthless regardless, S-E). Datamode occupants cost the guardian a peer but no decode. |
| Admissions per minute | **10/min sustained, burst 6** (token bucket) | **Raised 6→10 (knock-on):** a full 24-key crew can now arrive inside ~2 minutes worst-case instead of queuing behind a ≤6-era rate; admissions are cheap once verified — the binding constraints are the verify budget and (with RA on) the ≤2 pending-approval cap, not this bucket. |
| Global verify budget | **60 verifies/min** (10–300) | Legit small-group traffic never approaches 1 verify/s; bounds pubkey-verify CPU (unmeasured, G7) by count, not by hope. |
| Global fail budget → slow mode | **>20 failed presentations/min ⇒ 60 s slow mode** | Circuit breaker: beyond this, new hellos get `retry-after ≥15 s` before verification (legit users delayed too — that is the point; see Q10). |
| Per-`kid` fail cooldown | **60 s, ×2 per consecutive fail, cap 15 min**; success resets | Strongest available identity (knows the kid); slows targeted guessing. Tradeoff: knowing a victim's `kid` (not secret in challenge–response) can lock them out — short initial step + panel visibility (§6.1.4) bound the abuse. |
| Per-label fail cooldown | **3 fails/2 min ⇒ 5 min** | Label is free-text/spoofable, so this only throttles naive floods and honest fat-fingers; short cap avoids punishing a different legit user with the same name. |
| Outstanding challenges (nonces) | **16**, TTL **60 s** | Bounds nonce-table memory and forces excess hellos into cheap-drop (§6.1.5); 60 s matches the spike's recommended nonce shape (S-E). |
| Pending RA approvals | **≤2**, approve **≤1 per verification**, correlation window **10 s** | RA correlation is timing-only (pending shows short uuid, no label — spike S-D); wrong-approve risk grows with pending count, so cap it near zero. |
| **Video concurrency cap (DECIDED, per channel)** | **warn ≥4 concurrent; hard 6 concurrent** in a video channel | P2P mesh math (owner rationale): per-client upload ≈ **(N−1) × per-stream bitrate** and decode likewise — at N=6 that's **5 simultaneous video uploads + 5 decodes per client** (aggregate N(N−1) directed streams in the group); mass transmits hurt fast on home upstream. Per-channel (group) count is the real load metric — clients only mesh with their group. Mesh binds long before VDO's 80 server hard cap [S6]. |
| **Voice concurrency cap (per channel)** | **warn ≥12 concurrent; hard 24 concurrent** in a voice channel | Audio mesh is cheap: per-client upload ≈ (N−1) × per-stream Opus bitrate — Crew's `&oab=128` ceiling (`src/lib/vdo.ts:127`) bounds worst case at 23 × 128 kbps ≈ **2.9 Mbps up at N=24**, typical speech (~32–64 kbps/stream, estimate) ≈ **0.7–1.5 Mbps**; decoding 23 Opus streams is trivial next to *one* video decode. Warn at 12 ≈ 11 uploads ≈ 0.35–1.4 Mbps. |
| **Idle concurrency cap** | **none** | Idle joins publish no media (`audiodevice=0`/`videodevice=0`, `src/lib/vdo.ts:152-158`) — presence + chat only, so nothing scales with N except signalling/`getDetails` size (trivial well past any sane crew). Still bounded by the keys cap below, lobby/admission rates, and VDO's 80 server hard cap as the natural ceiling. |
| **Keys-issuance cap (DECIDED, crew-wide)** | **warn ≥12 active keys; refuse new issuance >24** (owner-overridable, clamp 64) | **Membership ≠ concurrency:** not everyone is on camera at once, so keys decouple from the 6-video cap — 24 keys = 4× video concurrency (absence, devices, rotation slack) and equals max voice concurrency, so the whole admitted set can be voice-present simultaneously. Blocks *new issuance* only; existing keys grandfathered, lowering the cap never kicks anyone. |

**Enforcement order (cheap → expensive, §6.1.5):** (1) lobby count < cap → (1b) target-channel concurrency
< its type cap → (2) global fail/verify budgets → (3) per-`kid`/label cooldown timestamps →
(4) `kid`/pubkey lookup → (5) *only then* hash-compare or pubkey verify. Rejected attempts get **one**
targeted-legacy `crew-throttled:<retryAfterSec>:<nonce>` (the one private down-channel, spike S-C) or
silence during an active cooldown — never a reply per attempt.

**Concurrency counting (guardian):** the presentation carries the target `channelId` (protocol addition
to §4 — `AppShell` already knows the selected channel when the lobby state starts,
`src/components/AppShell.tsx:449-472`). The guardian maps channel → mode from crew config, counts current
occupancy per channel from the real-room director's `getDetails` group fields (the same data behind
`parsePresenceCounts`, `src/lib/vdo.ts:230-244`), and adds **30 s slot reservations** for
admitted-but-not-yet-arrived guests so simultaneous admissions can't overshoot the cap between polls.
A full target channel ⇒ targeted `crew-throttled` with reason `channel-full:<mode>` and a retry-after;
the guest may pick a different channel type in the lobby overlay (§5.3) and re-present immediately —
other types' admissions are unaffected. Existing occupants are never kicked if a cap is lowered.
(Caps only bind while the guardian/owner-director is online — the §2.2.1 fail-open residual applies.)

**Identity honesty.** A datamode guest exposes, per spike S-A/S-B: `streamID`, `UUID`, `label`, `group`,
`miscellaneous.room_init` — **no IP address** is visible to page JS, `streamID`/`UUID` are ephemeral per
connection (reconnect = fresh identity), and `label` is a spoofable free-text string. Cooldowns therefore
slow floods and mistakes; they do not stop a determined attacker rotating label+connection. The only
persistent identity is `kid` (and its secret/pubkey) — hence per-`kid` above, with the lockout tradeoff noted.

#### 6.1.3 Client-side behaviour

- Persist attempts per crew in `localStorage["crew.lobbyAttempts.v1"]`:
  `{lastAttemptAt, failStreak, nextAllowedAt}` — survives reload/restart; cleared on successful admission.
- **Honor `retry-after`:** the presentation scheduler checks `nextAllowedAt` before sending; the manual
  Retry button (§5.3) is disabled with a countdown. Overlay copy for throttling is distinct from ban:
  *"Too many people joining right now — retry in Xs"* vs accept/ban *"Not admitted"* (§4.3).
- **Backoff (supersedes §4.2):** attempts at 0 s, +2 s, +7 s, +20 s, +45 s, then every 60 s, each ±20%
  jitter; honest-client floor of **one presentation per 10 s per crew**.
- **Reconnect decorrelation:** on `online` return, visibility regain, or VDO iframe reload
  (`joined-room-complete`), add 0–5 s random jitter before presenting — a mass reconnect after an outage
  must not stampede the guardian in the same second.
- **Poll floors:** client `getDetails` refreshes get a ≥3 s minimum interval (coalesced; current 400 ms
  event refresh in `src/components/PresenceObserver.tsx:33-36` has no floor beyond debounce). Guardian
  2–5 s polling unchanged.

#### 6.1.4 Owner UX

Limits live in the Crew-settings keys panel (§5.2) as a **Join limits** block:

```
Join limits   lobby now 3/12 · keys 9/24 (warn ≥12) · admitted last min 2
              video 3/6 · voice 5/24 · idle 2/∞    turned away last hour: 0   [Edit limits…]
```

Per-type occupancy is shown from the same `getDetails` group counts the guardian enforces on (§6.1.2),
summed by channel mode; the busiest channel of each type drives its number.

- **Size warnings:** video ≥4 *concurrent* turns the video figure amber (*"Mesh load rising — 4 on video means 3 uploads each; hard cap 6"*); keys ≥12 turns the keys figure amber; at 24 keys issuance controls disable with *"Crew at key cap (24) — raise the limit in Join limits to issue more"*. No warning at any idle count. Broadcast-mode scaling **for video** is deferred research (§6.1.6), not a panel promise; voice needs no such relief.
- **Counts:** members = active-key count (exact, from the key list). Lobby-now and turned-away counts are
  exact when the owner runs a lobby observer (no-guardian topology) and approximated from the guardian's
  status/log line on the same host otherwise (Q9) — the panel must label which it is showing.
- **Ban vs limit copy is load-bearing:** limit = *"try later"* (kid still valid, resume after retry-after);
  ban = *"never"* (`revokedAt` tombstone, §4.3). Never merge the two messages on either surface.
- **Alerting:** threshold crossings (lobby at cap, slow mode engaged, fail budget blown) append a
  guardian JSON-log warn line and, when the owner app is connected, a desktop notification (existing
  `notify` path, `src/components/AppShell.tsx:389-408`); the panel shows an amber *"Throttling active — N
  turned away in the last hour"* until quiet for 10 min. Guardian liveness alerting (spike sketch) remains
  load-bearing: a dead guardian silently drops RA (§2.2.1).

#### 6.1.5 Interaction with spike findings

- **Cheap-reject before verify (S-B/S-E):** presentations broadcast room-wide, so a flood simultaneously
  (a) harvests plaintext in the hash design and (b) forces verify work. The §6.1.2 order means flooded
  attempts die at count/budget/cooldown checks — no signature/hash work, no nonce issuance. Challenge–response
  (required per S-E) makes harvested proofs worthless (nonce-bound), but rate limits are what bound the
  harvest window and exposure count in the first place.
- **Pubkey verify cost:** one ECDSA verify per proof attempt. Spike measured no CPU (G7); budget by
  *count* (60/min global, 16 outstanding nonces) rather than asserting millisecond costs. Hash-design
  verify is ~free (SHA-256 compare) — limits there still pay for themselves in reply/log/network savings
  and lockout semantics.
- **RA pending bounds (S-D):** pending entries expose only a short uuid — no label to bind to the verified
  lobby guest — so correlation is timing-only and error probability grows with pending count. Cap 2 +
  approve-≤1-per-verification + 10 s window keeps the worst case small; excess pending guests are *not*
  approved: they re-present through the lobby after their throttle delay. (Skipping RA removes this class
  entirely — spike sketch's stated fallback.)
- **Reply discipline:** targeted-legacy only (private, S-C); at most one throttled reply per
  stream/`kid`/label per cooldown window, then silence — per-attempt replies would amplify a flood back
  at the guardian.

#### 6.1.6 Deliberately NOT doing

- **No accounts / user passwords** — identity is `kid` + secret/pubkey only (§3).
- **No IP bans or IP throttles** — no IP is exposed to guardian page JS (observed `getDetails` fields,
  §6.1.2), NATs are shared, and `streamID`/`UUID` rotate per connection anyway.
- **No cloud service / central rate-limit DB** — per-guardian in-memory counters + config file only;
  a guardian restart resetting counters is acceptable at small-group scale.
- **No VDO server/signalling changes** and no self-hosted-VDO requirement. (Optional belt-and-braces:
  `&roomcap` on an RA-claimed real room [S1] — interaction with datamode lobby guests UNVERIFIED, cheap
  to check in a later spike; not assumed anywhere above.)
- **No CAPTCHA / proof-of-work** — datamode guests have no UI to solve one, and PoW punishes low-end
  legit clients hardest.
- **No broadcast-mode scaling in v1 (deferred research, owner decision).** Past ~4–6 users the *video* mesh
  math (§6.1.2) bites — voice needs no relief (audio mesh scales to 24, above), so **video remains the only
  broadcast candidate** and its relevance drops further. VDO.Ninja "broadcast mode" is the candidate relief
  path — **one participant's PC acts as broadcaster distributing streams to the rest, so uploaders no longer
  mesh to everyone.** All specifics
  **UNVERIFIED** (no rig run in this delta): what parameter/feature it is, whether a Crew client could
  enable it per-crew from its director/publisher side, what it costs the broadcaster, and compatibility
  with `groupmode`/`&requireapproval`/the passkey lobby. Spike questions for later (**B1–B6**):
  - **B1.** What is the exact VDO.Ninja broadcast-mode parameter/feature name and URL/API form — guest-link param, director setting, or publisher-side action — and in which VDO version did it appear?
  - **B2.** Can a Crew client enable broadcast mode per-crew from its director/publisher side via postMessage (iframe API) without a manual VDO UI click inside the embedded iframe?
  - **B3.** What does broadcast mode cost the broadcaster (upload bandwidth per viewer, CPU encode-or-forward cost, added latency), measured at 3, 6, and 10 viewers?
  - **B4.** Is broadcast mode compatible with `&groupmode` channel groups in one room, or does it force a separate broadcast room/topology — and can a guest hold both roles at once?
  - **B5.** Is broadcast mode compatible with `&requireapproval` admission and the datamode passkey lobby → self-switch/`forward` path (spike S-C/S-D) — do moved guests keep their broadcaster/viewer role?
  - **B6.** What happens when the broadcaster disconnects — do viewers freeze, fall back to mesh, or must someone re-broadcast — and can the broadcaster role hand off to another participant?

---

## 7. Delivery plan

### Phase 0 — Spikes (before any feature code; Appendix B recipes, all isolated rigs)

Order: **S2/S3** (transport) → **S5** (forward + password branch) → **S6/S6b** (approval command +
self-approve) → S1/S9 folded in → S8 (fail-open confirm). Exit criteria per spike in Appendix B.
Decisions gated: transport primary/fallback, Branch F vs S, requireapproval on/off, move mechanism.

### Phase 1 — Data layer (no UI, no behaviour change)

- `src/lib/passkeys.ts` + tests: stores (§3.2), generation (crypto-only), verify, export/import/merge (§3.4),
  guest-token decode (§3.5). Unit tests: round-trip, checksum tamper, room-mismatch reject, merge/revoke
  monotonicity, dedupe, malformed-line skipping.
- `src/lib/crews.ts`: optional lobby fields in `Crew`/`parseCrew` (`:11-29,:83-108`), `crew2.` encode/decode
  (`:337-449`), `createCrew` lobby pair (`:278-293`), sub-rotation helpers (`:309-330` neighbourhood).
  Tests: v2 round-trip, v1 backward-compat decode, old-record load, epoch bump, anchor-clear on hard rotate.

### Phase 2 — Lobby plumbing (dormant behind `passkeyMode:false` default for existing crews)

- `src/lib/vdo.ts`: `buildLobbyUrl` (datamode), `buildPresenceUrl` +`requireApproval` option
  (`:219-228`), tracker handlers for §4 pipe keys (`:338-377`), restored director-chat classification.
- `src/components/PresenceObserver.tsx`: restore `be98238` shape (`onGuests`, `onDirectorChat`,
  `controlRef`, `parsePresenceGuests` in `vdo.ts`) while keeping today's counts API.
- `src/components/AppShell.tsx`: admission state machine in `joinChannel`/bridge effect
  (`:449-472,:638-811`), lobby iframe + overlay (§5.3), owner lobby handler (issue/verify/forward-or-signal),
  real-director approval hook **only if S6 passes**.
- `src/index.css`: keys-panel rows, passkey section, overlay states — reusing `.stage-waiting*` /
  `.member__admit` (`:205-221,:1402-1440`).

### Phase 3 — Owner/guest UI

- `src/components/Sidebar.tsx`: Crew-settings keys panel (§5.2), guest passkey section (§5.3),
  Copy-link decision (§5.4). `src/components/StartScreen.tsx`: passkey tag on crew rows (§5.1).
- `src/App.tsx`: v2 join path only (`:142-163`); no other changes expected (stores are self-contained).

### Phase 4 — Hardening & release

- Two-instance isolated rig E2E (Appendix B rig spec): issue → admit → chat visible in real room;
  banned-guest denial (owner online); restore-paste admission on fresh profile; rotation invalidation.
- `npm test` + `npm run build` + `npm run lint` (existing scripts, `package.json:11-23`); manual Electron
  smoke at 760×520 (keys panel usable, no window scrollbars); version bump.

Files touched summary: **new** `src/lib/passkeys.ts`, `src/lib/passkeys.test.ts`,
`docs/passkey-lobby-plan.md` (this file); **edited** `src/lib/crews.ts`, `src/lib/vdo.ts`,
`src/components/PresenceObserver.tsx`, `src/components/AppShell.tsx`, `src/components/Sidebar.tsx`,
`src/components/StartScreen.tsx`, `src/App.tsx` (join only), `src/index.css`, tests
(`crews.test.ts`, `vdo.test.ts`). `electron/*` untouched (download handler exists).

### Open questions for the owner

- **Q1.** Owner-online requirement (§4.5.1 acceptance vs Phase-2 background director)? Behaviour when owner
  idle on StartScreen/other crew?
- **Q2.** Default ban = soft (revoke + lobby rotate) with hard as opt-in (§4.3)? In Branch F soft≈hard —
  acceptable?
- **Q3.** Disable "Copy link" for passkey crews (§5.4), or keep with warning?
- **Q4.** Builtin/legacy crews: explicit passkey toggle (§5.2) — wanted at all in v1, or created-crews only?
- **Q5.** Label collision (§4.1.2): hard deny (recommended) vs owner-prompted suffix (`Alice (2)`)?
- **Q6.** Co-owners/co-directors (`&codirector` [S5]): in scope? (Multiple owner devices verifying keys
  needs key-list sync — currently out of scope by design.)
- **Q7.** Bulk backup plaintext vs hashes-only (§3.4 recommendation: hashes-only + re-issue)?
- **Q8.** Per-key expiry cadence (e.g. force re-check after 1 year)? Recommended: none in v1.
- **Q9 (§6.1).** Limits editing: guardian config file only in v1 (panel shows counts + a copyable limits
  block), or a small loopback HTTP API so the Crew panel can edit the live guardian? Counts in
  guardian-topology panel (§6.1.4) depend on this choice.
- **Q10 (§6.1).** Slow mode delays *valid* key holders too (recommended yes — indistinguishable before
  verification). Acceptable at event-start?
- **Q11 (§6.1). SUPERSEDED by per-type caps (owner decision):** the single warn-4/hard-6 crew cap is replaced by **per-channel concurrency caps** (video warn 4/hard 6 — unchanged mesh math; voice warn 12/hard 24; idle none) plus a decoupled **keys-issuance cap warn 12/hard 24** (owner-overridable). §6.1.2 is canonical; scaling *video* past ~6 remains the deferred broadcast-mode research (§6.1.6, B1–B6).
- **Q12 (§6.1).** Throttle alerting beyond guardian journal + owner-app notification (e.g. guardian status
  file the panel polls) — needed in v1?

---

## Appendix A — Sources

- [S1] `&requireapproval` — https://docs.vdo.ninja/advanced-settings/director-parameters/and-requireapproval
  (pending state; fail-open without director; roomkey bypass; transfer stays pending).
- [S2] API reference (director `forward`, targeted `sendChat`/`sendDirectorChat`) —
  https://docs.vdo.ninja/advanced-settings/api-and-midi-parameters/api/api-reference
- [S3] Transfer rooms (passwords must match; destination leaks via signalling; refresh returns to landing room) —
  https://docs.vdo.ninja/guides/transfer-rooms
- [S4] `&datamode` (data-only auto-connect, v23 push/view tweak) —
  https://docs.vdo.ninja/advanced-settings/setup-parameters/and-datamode
- [S5] iframe API + enhanced director API (`sendData`→`dataReceived`; `action`+`target` director commands;
  `activateQueuedGuest`; `&codirector`) — https://github.com/steveseguin/vdo.ninja/blob/develop/examples/iframeapi.md ,
  `.../examples/iframe_api_enhanced.md`
- [S6] `&roomkey` (single shared bypass per claim) —
  https://docs.vdo.ninja/advanced-settings/director-parameters/and-roomkey
- In-repo history: `fa31a87` (lobby + self-`joinGroup` verified), `be98238` (director-validated code,
  targeted replies, `controlRef`), `530ab5a` (lobby removed — patterns preserved here).

## Appendix B — Spike recipes (isolated rigs only)

**Rig (all spikes):** two throwaway instances; `HOME=/tmp/opencode/crew-spike-{owner,guest}`,
`Xvfb :99/:100`, CDP `--remote-debugging-port=9333/9334` (**never 9226**), Vite on **5199/5200**
(**never 5173**, never the live Electron profile), flags `--use-fake-device-for-media-stream
--use-fake-ui-for-media-stream --mute-audio`, room names `spike-<random>`, destroy rigs after.
Fake media only — never the real camera/mic. If a spike needs the user's live profile or real devices: stop.

- **S1 datamode lobby basics:** guest `&room=lobby&datamode&label=…`; owner `&director=lobby` iframe polls
  `getDetails`. Pass = guest listed (streamID+label), no media prompt, `joined-room-complete` observed (or not — record).
- **S2 guest→director sendData:** datamode guest posts `{sendData:{crewPasskeyPresent:{…}}}`. Pass = director iframe gets `dataReceived` with payload + sender UUID/streamID resolvable.
- **S3 director→one-guest sendData privacy:** two datamode guests; director posts targeted sendData to guest A
  (try `{sendData:{…}, target:A}` and function-call forms). Pass = only A receives. Fail ⇒ fallback transport (§2.4).
- **S4 targeted legacy sendChat re-verify:** director `{action:"sendChat", target:A, value:"ping"}` to a
  `&hidechat` guest. Pass = A receives, B doesn't. (Expected pass per `be98238`; cheap confirm.)
- **S5 forward:** director `{action:"forward", target:A, value:"realroom"}` (a) same password both rooms,
  (b) different passwords. Pass/fail per branch decides Branch F vs S (§3.3). Observe guest landing state +
  whether guest must `joinGroup` (feeds S9).
- **S6 requireapproval approval:** real room director with `&requireapproval`; guest joins → capture pending
  `getDetails` shape + guest-visible events. Try candidates in order:
  `{function:"activateQueuedGuest", target}`, `{action:"activateQueuedGuest", target}`,
  `{action:"approve", target}`, `{action:"admit", target}` (each with `cib`, watch for reply + guest admission).
  **S6b:** repeat the winning attempt from the *guest's own* director iframe (same password, no codirector).
  Pass = a command admits; S6b result decides whether requireapproval is a gate or a speed bump (§2.2.3).
- **S7 self-switch sanity:** owner targeted-signal → guest reloads iframe to real-room URL → normal join
  (with requireapproval: pend behaviour observed; without: immediate). Pass = chat works.
- **S8 fail-open confirm:** close owner director; fresh guest joins requireapproval real room directly.
  Pass = admitted without approval (docs behaviour) — recorded as the known residual risk.
- **S9 post-forward group:** after S5-forward, check guest group membership in director `getDetails`;
  guest self `{action:"joinGroup", value:"general"}`; confirm chat audibility both ways under `&hidechat`.

## Deviation journal

- **D1 — Spec assumption vs docs (requireapproval):** "banned users cannot skip straight to the real room"
  holds only while the owner-director claims the room; otherwise fail-open [S1]. Evidence: S1 page text;
  spike S8 assigned. Plan downgrades requireapproval to defence-in-depth (§0, §2.2, §4.3).
- **D2 — Spec assumes owner can approve programmatically:** no approve action is documented anywhere
  (requireapproval page, iframe API, enhanced API all silent; docs-query returned the same). Evidence:
  [S1][S5] fetches + GitBook ask. Marked UNVERIFIED; spike S6/S6b hunts candidates; no invented calls in design.
- **D3 — Separate lobby/real passwords assumed by spec's invite sketch:** transfer requires matching
  passwords [S3]. Evidence: transfer guide. Invite v2 designed for both branches (§3.3); S5 decides.
- **D4 — "Via data channel" taken literally (`sendData`):** targeted director `sendData` is undocumented;
  the proven in-repo path is targeted legacy `sendChat` (`be98238` diff: `{action:"sendChat", target:<streamID>, value}`). Evidence: git show be98238; [S2][S5]. Plan: sendData primary-if-S3-passes, sendChat fallback with identical payloads (§4).
- **D5 — Not greenfield:** a lobby was built (fa31a87), director-validated (be98238), then removed (530ab5a);
  orphaned CSS remains (`src/index.css:205-221,1402-1440`) and `groupJoin:false` survives
  (`src/lib/vdo.ts:52-53,102`). Evidence: git log/show. Plan restores proven shapes instead of inventing new ones.
- **D6 — Same-room groupless lobby is a cheaper fallback architecture** (previous design): guests wait in
  the real room without a group. Weaker isolation (shared signalling) but zero transfer machinery. Kept as
  fallback if S5/S6 both fail; not primary because the spec asks for a separate Lobby Room.
- **D7 — Export/import easier than feared:** Electron already shows a save dialog for renderer downloads
  (`electron/main.cjs:108-124`) and has a tray (`electron/main.cjs:149,367-391`) — Phase-2 background-director
  option (§4.5.2) is cheaper than a no-tray assumption, though hidden-iframe liveness stays UNVERIFIED.
- **D8 — Existing token helper unusable for secrets:** `randomToken` falls back to `Math.random`
  (`src/lib/crews.ts:260`). Passkey generation must be crypto-only or fail (§3.1).
- **D9 — No live spike was run for this plan** (design-only assignment; rig time belongs to Phase 0).
  Every load-bearing unknown is therefore UNVERIFIED with a concrete recipe (Appendix B), per instructions.
- **D10 — Concurrent unrelated edits appeared in the tree during this assignment** (`src/components/AppShell.tsx`,
  `src/components/Sidebar.tsx`, `src/index.css` — a settings-popup change, `git diff --stat` 107+/13−;
  tree was clean at assignment start). Not made by this worker and not touched/reverted here; line refs in
  §1 are to the tree as read at assignment start (`4fa5373`) and should be re-checked before Phase 2.
- **D11 — §6.1 numbers are judgement defaults, not measurements.** No rig was run for this delta (per
  assignment). Guardian CPU/ceiling remains unmeasured (G7); mesh-decode reasoning is qualitative.
  Every number is owner-configurable with a stated range (§6.1.2) so defaults can move without redesign.
- **D12 — Assumed the spike's Python-guardian topology as enforcement point** for §6.1 (the original §4
  design had the owner client verifying). Limits are stated guardian-side with the no-guardian owner-client
  variant noted; per-`kid` cooldown lockout tradeoff (attacker knowing a victim `kid` can delay them) is
  accepted and bounded, not solved — see §6.1.2.
- **D13 — `&roomcap` as lobby/RA belt-and-braces left UNVERIFIED** (documented for RA rooms [S1];
  datamode-lobby interaction untested) and assumed nowhere in §6.1.2's enforcement order.
- **D14 — Crew-cap interpretation (owner decision folded in):** override clamp kept at 32 from the prior
  draft (owner said "owner-overridable" without a ceiling); lobby cap stays 8 re-justified as a burst
  absorber above the ≤6 crew cap rather than rescaled; admissions 6/min + burst 4 unchanged (whole crew
  can still arrive inside one event-start minute). Broadcast-mode specifics (B1–B6) are questions only —
  nothing about the feature's existence, shape, or cost is asserted.
- **D15 — Per-type caps interpretation (owner steer folded in):** concurrency caps are **per channel**
  (per `groupmode` group — the actual mesh unit), not crew-wide sums by type; membership keys are the
  only crew-wide count. Voice defaults adopted at the owner's leaning (warn 12 / hard 24) with the
  `&oab=128` ceiling arithmetic shown in §6.1.2 (typical-speech bitrates are estimates, not measurements);
  idle gets **no** concurrency cap (presence/chat only — keys/rate limits still bind). Knock-ons taken:
  lobby cap 8→12 and admissions 6/min+burst 4 → 10/min+burst 6 (D14's "stays 8 / unchanged" is superseded);
  keys-issuance clamp moved 32→64 to sit above the new hard-24 default. Presentation gains a `channelId`
  field (§6.1.2) so the guardian can enforce per-channel concurrency — a §4 protocol addition, flagged
  here rather than silently assumed. Broadcast deferral unchanged; relevance now video-only.

---

## Spike results (Python guardian) — 2026-12-21

**Assignment:** owner proposal (a) hash-only key store (ban = delete hash) and (b) a small always-on Python
"guardian" holding the lobby 24/7. Questions S-A…S-E. **No app behaviour changed; no commits.**
Spike code + logs + results JSON (key values redacted here; test-only key in the raw JSON under /tmp):
`/tmp/opencode/passkey-spike/` — `guardian_spike.py` (S-A/B/C + ban), `spike_sd.py` (S-D/S6b),
`spike_sd2.py` (S-D2), `spike_transport.py`, `spike_transport2.py`; `results*.json`, `run*.log`, screenshots.

**Rig:** Python 3.12 in `/tmp/opencode/pwvenv` (Playwright 1.66.1, already present — no install) driving cached
Chromium headless-shell 1260 (`~/.cache/ms-playwright`, explicit `executable_path` + `PLAYWRIGHT_BROWSERS_PATH`
because the isolated `HOME` hides the cache). Guardian browser `--remote-debugging-port=9333`, guest browser
`9334`, both `--mute-audio --use-fake-device-for-media-stream --use-fake-ui-for-media-stream --no-sandbox`;
`HOME=/tmp/opencode/passkey-spike/home-{guardian,guest}`; `Xvfb :98` started (DISPLAY set, but launches ran
headless — see deviations). Live Electron (9226) / Vite (5173) untouched; no real camera/mic (datamode +
`videodevice=0&audiodevice=0` everywhere). Parent pages are `file://` with **no `&iframetarget=`** (VDO then
posts to the parent; Crew http parents set it — message shapes identical). Guests are minimal VDO-iframe pages
(not the Crew app — allowed fallback; Crew's own shapes were copied from `src/lib/vdo.ts:97-228` and `be98238`).
Rooms `pkspike-<rand6>-{lobby,real,ra,ra2,ra3,tlobby,tlobby2}`, **one test password on all rooms** (forward
untested this spike). All runs green, no errors captured in `results*.json`.

### Verdict table

| Q | Verdict | One-line evidence |
|---|---|---|
| S-A Python guardian (headless Chromium, director iframe, postMessage poll) | **GO** | `getDetails` answered in empty room (cib echo `LXgUewc` + `joined-room-complete`-style events `this-label`/`hss-connection`); guardian browser (CDP 9333) alone = **~351 MiB** summed RSS, Python self **33–37 MiB** (see §Memory). |
| S-B Guest presents key; guardian receives + identifies sender | **GO (transport) / NO-GO (plaintext privacy)** | Legacy `{action:"sendChat",value:"crew-key:<kid>:<key>"}` arrived at director as `chat` in ~1 s; sender resolved via `getDetails` (`streamID JqNdKKX`, `label SpikeGuest`, `group:[]`). **But every other lobby guest also received the key** (both legacy chat and sendData broadcast room-wide) — plaintext presentation is harvestable. |
| S-C Guardian targeted-admits; guest self-releases | **GO (both models)** | Separate-room: targeted legacy `crew-admitted:<nonce>:<realRoom>` received by guest only, guest iframe reload to real room → `getDetails group:['general']`. Same-room: admitted → `{action:"joinGroup",value:"general"}` → `group:[]→['general']`. Targeted legacy = private (other guest saw nothing); "targeted" sendData = broadcast (target ignored). |
| S-D `&requireapproval` on real room + programmatic approval | **GO via undocumented UI call; NO-GO documented postMessage** | Pending guest absent from `getDetails`; director DOM has `.joinApproveBtn onclick="approveJoinRequest('<uuid>')"` (hidden without popup; normal click times out even with `&approvepopup`). **6 postMessage candidates all failed** (incl. `activateQueuedGuest` forms). `frame.evaluate("approveJoinRequest('<uuid>')")` inside the guardian director frame **admitted** the guest (`group:['general']`). Correlation is timing-only: pending modal shows only `Guest <short-uuid>`, no label. |
| S6b Guest self-approve via own director | **NO-GO (all tested forms)** | Guest's Crew-presence-shape director (no `&requireapproval`, no codirector): no approve buttons in its DOM, postMessage candidates failed, `eval approveJoinRequest(own-uuid)` no-op. Guest-crafted director **with** `&requireapproval`: also zero buttons in own DOM, same eval no-op. Loading the presence director did **not** re-evaluate/admit the pending guest. (Residual: `&codirector` links and the popup's ✔ OK button untested.) |
| S-E Hash-only store flows | **GO with one load-bearing flaw** | Guardian `SHA256(presented)==stored[hot-reloaded]` admit/deny demonstrated (ban test below). Flaw: broadcast presentation leaks the plaintext to co-lobby guests → replay until revoked. Fix is challenge–response (see §S-E), which given this evidence is **necessary**, not optional hardening. |

### Per-question evidence

**S-A.** Guardian page = one iframe `?director=<lobby>&password=…&label=GuardianDir&cleanoutput=&autostart=&pauseinvisible=`
(mirrors `buildPresenceUrl`, `src/lib/vdo.ts:219-228`). First `getDetails` answered within the 8 s empty-room
window; replies echo `cib:"spike-guardian"` with per-stream `{streamID,UUID,label,group,…}`. Guest `&datamode`
appearances took ~5 s from page load. No media prompts (datamode). The full spike harness is 416 lines for
S-A…S-E combined (856 lines across all five probes incl. transport); a production guardian keeping only the
S-A/S-B/S-C core is realistically **~250–350 lines of Python** (page mgmt, `getDetails` poll every 2–5 s +
event-driven refresh, chat/`dataReceived` parse, keys-file verify, targeted reply, RA approve call, logging).
Memory (§below): guardian Chromium (1 context, 1 director iframe) **350,868–355,960 KiB summed RSS** across its
processes; Python controller **33 MiB** (early) / **37 MiB** (final, 5 guest contexts + 3 director iframes in
the *guest/two-browser* rig — guardian-only steady state is the 9333 number). RSS sums double-count shared
pages; expect lower PSS. CPU idle not measured.

**S-B.** Guest (datamode, groupless, `&hidechat`) → legacy `{action:"sendChat",value:"crew-key:spike001:<redacted>"}`
arrived at lobby director as `{gotChat:{msg:"crew-key:…",label:"<…>SpikeGuest</span>…"},chat:{…}}` (~1 s).
Guardian identified sender both ways: chat label HTML → `SpikeGuest`, and `getDetails` entry `JqNdKKX`
(`group:[]`, `miscellaneous.room_init:true`). Guest→director `{sendData:{crewPasskeyPresent:{kid,secret}}}` also
arrived (`dataReceived` + sender `UUID`) — tested in the same-room phase. **Privacy (separate transport probes,
two lobby guests A+B):** A→director legacy **and** sendData were both received by B as well
(`A legacy → director:True, B:True`; `A sendData → director:True, B:True`). No private guest→director channel
exists in tested forms: guest→director targeted legacy (`target=<director streamID from getDetails>`) **vanished**
(director received nothing); guest→director targeted sendData broadcast to B too. Director→guest is asymmetric:
targeted legacy `{action:"sendChat",target:<sid>,value}` reached only the target (B:False — privacy GO);
`{sendData:{…},target:<sid>}` reached **both** (target ignored — privacy NO-GO). Guests can also post
`getDetails` themselves and enumerate lobby streamIDs/labels (reply received: True).

**S-C.** Separate-room model (tested): guardian lobby-director targeted-legacy `crew-admitted:n1:<realRoom>` →
guest received (`gotChat` label `GuardianDir`) → guest parent page swapped iframe src to the media-off real-room
URL (`group=general&groupmode&hidechat&videodevice=0&audiodevice=0…`) → real-room director `getDetails`:
`{streamID:PBXPL7y,label:SpikeGuest,group:['general']}`. Same-room groupless model (also tested): guest in real
room with `group:[]`, sendData presentation arrived at director, targeted sendData "admitted" reached the guest
(but also broadcast — see above) and targeted legacy is the private form; guest `{action:"joinGroup",value:"general"}`
→ `group:['general']` in the next `getDetails`. Both models work; **separate-room is the recommended guardian
topology** because the lobby never contains admitted-room peers and the RA gate (S-D) can sit on the real room —
with the caveat that same-room releases are client-honour-system against a modified client (any guest can
self-post `joinGroup`), whereas separate-room + RA is server-enforced while the guardian claims the room.

**S-D.** Real room claimed by guardian director with `&requireapproval=` (password held by guest link as usual).
Released guest self-switching in: **never appears in RA `getDetails`** (only the director's own entry;
25 s poll). Director DOM instead accumulates hidden pending entries:
`<button class="joinApproveBtn" onclick="approveJoinRequest('<pending-uuid>')">Approve</button>`, ancestor text
(with `&approvepopup`): `A guest is waiting for approval. Guest <short-uuid> Approve? ✔ OK ❌ Cancel` — **no
guest label anywhere**, so the guardian cannot bind a pending uuid to a lobby-verified `streamID` except by
timing/window. Approval attempts with the real pending uuid, each verified by poll + DOM re-read:
`{action:"approve",target}`, `{action:"approveJoinRequest",value}`, `{function:"approveJoinRequest",target}`,
`{action:"activateQueuedGuest",target}`, `{function:"activateQueuedGuest",target}`, `{action:"admit",target}` —
**all failed** (pending button persisted). Playwright `.joinApproveBtn.click()` (normal and `force=True`) timed
out — button `visible:False` with and without `&approvepopup` (the popup's own ✔ OK handler was not clicked;
untested). **`frame.evaluate("approveJoinRequest('<uuid>')")` in the guardian director frame worked**: pending
button gone, guest in `getDetails` with `group:['general']` (`guest1_admitted:true, how:"eval approveJoinRequest"`).
Earlier candidates from the plan's Appendix B S6 were re-tried without a target in run 1 (no uuid known yet) —
they are superseded by the uuid-targeted failures above. Guest-visible pending text: HTML contains
`joinRequestPanel / "Pending Join Requests"`; body `innerText` only `Full and User Documentation` and screenshots
of the pending guest/director are blank/dark frames — exact on-screen pending wording **UNVERIFIED** (DOM
evidence only). S6b (above): neither the Crew-presence-shape guest director nor a guest-crafted RA director
could see or press approval (own DOM `.joinApproveBtn` count 0; same eval call no-op server-side). Also observed:
guest mounting a presence director while pending did not disturb the guardian's claim or pending list (two
directors coexisted; the plan's §2.2.3 self-approve fear did **not** materialise in these forms).

**S-E (hash-store mechanics; demonstrated where noted).** Flows from §3/§4 of this plan work unchanged with
`stored = SHA256(secret)` only: guest sends plaintext over the (DTLS-encrypted) WebRTC data channel — signalling
sees stream metadata, not payloads — guardian hashes + constant-time compares (demonstrated: valid key admitted,
`verify_after_ban:false` after the entry was deleted from `keys.json` mid-run and the guest's identical
presentation got targeted `crew-denied` and no admission; entry restored → admitted again. **Ban = delete the
hash (+ hot-reload per presentation) is proven at spike scale.**). Backup = hashes-only export imports cleanly to
a replacement guardian (verify-capable); a lost client secret is unrecoverable **by design** — re-issue via
invite + first-join flow with owner/guardian manual approval (collision rule §4.1.2). Optional plaintext export
for manual handover remains possible but unnecessary (next paragraph). Flaws: (1) **Replay/harvest (empirical,
above): any co-lobby guest receives the plaintext presentation** (legacy chat and sendData both broadcast) and
can replay `kid+secret` until revoked — targeted replies don't help the guest→director leg, and no private
up-channel was found. (2) Online guessing: guardian must rate-limit per streamID/kid, answer unknown-kid and
wrong-secret identically (single generic deny then silence, §4.3). (3) Offline cracking of a stolen hash file is
only as hard as secret entropy — fine for crypto-generated 32-char secrets (~160 bit), fatal for human-chosen
ones; unsalted SHA-256 is acceptable **iff** generation stays crypto-only (§3.1/D8), optionally salt with `kid`.
**Challenge–response verdict: worth it — required, given (1).** Recommended shape (deviation from a literal
"hashes only", same spirit — guardian stores no usable secret): per-guest **ECDSA P-256 keypair**; guardian
stores `{kid,label,pubkeyJWK,revoked}`; flow = guest broadcasts `crew-key-hello:<kid>` (kid is not secret) →
guardian sends single-use 60 s nonce via **targeted legacy** (the one private down-channel) → guest broadcasts
`crew-key-proof:<kid>:<sig>` → guardian verifies. Broadcast proofs are nonce-bound and worthless to harvesters;
hash/pubkey theft yields no impersonation. Cheaper variant preserving the owner's literal hash store:
`proof = HMAC-SHA256(key=SHA256(secret), msg=nonce)` — replay-safe, but the stored hash becomes
pass-the-hash-equivalent (theft of the guardian file = impersonation, though not secret recovery). Owner's
call; pubkey version is strictly better and WebCrypto `subtle.sign` is available in Crew's renderer.
Issuance (first-join) must use targeted legacy only (proven private) — never sendData (broadcast, above).

### Guardian deployment sketch (owner proposal b, as spiked)

- **Where:** one process on the home server / Pi 4 / small VPS (≥1 GB RAM comfortable; Pi Zero-class untested —
  guardian Chromium ~350 MiB RSS-sum + Python ~35 MiB + OS). Runs **headless** (`headless=True` worked; Xvfb not
  required — the spike's Xvfb session was unused by the headless launches). One Chromium per guardian (profile
  dir under its service home, e.g. `/var/lib/crew-guardian/profile`), CDP port bound to loopback only if exposed
  at all (Playwright normally drives via pipe; the 9333 debug port in the spike was for isolation parity).
- **What it holds:** per crew, one guardian page with a lobby director iframe (`&director=<lobby>`) and — if RA
  is used — a real-room director iframe (`&director=<real>&requireapproval`); polls `getDetails` every 2–5 s
  (2 s in spike) plus on guest/join events; listens for `chat`/`dataReceived` presentations; verifies against
  the keys file; replies **only** targeted-legacy; on key-verified admission + guest self-switch, approves the
  matching pending uuid via `frame.evaluate(approveJoinRequest('<uuid>'))` within a short correlation window
  (log every approval with kid + uuid + timestamps; approve-at-most-one pending per verification).
- **Keys file (hot-reload ban):** JSON, mode `0600`, re-read (mtime-cached) on **every** presentation —
  ban/revoke = remove entry or set `revoked:true`, effective immediately (demonstrated). Hash variant:
  `{"rooms":{"lobby":"…","real":"…"},"keys":[{"kid":"…","label":"…","sha256":"<hex>","revoked":false}]}`;
  pubkey variant swaps `sha256` for `pubkey:{kty,crv,x,y}`. Back up the file itself (it is the whole
  credential DB); hashes/pubkeys-only backup restores verification on a new guardian, never lost client secrets.
- **Service basics:** systemd unit `Restart=on-failure`, `Environment=PYTHONUNBUFFERED=1`, dedicated user,
  `MemoryMax=` ~768 MiB sanity cap, JSON-lines logging to journal (never log secrets/proofs — spike logs contain
  the test key by design; production must redact payloads), NTP-synced clock (nonce TTLs), guardian-liveness
  alert if Chromium dies (RA fails **open** without a director — §2.2.1 — so a dead guardian silently drops the
  RA gate until restart; lobby check-in also stops, which guests see as timeouts, but direct real-room joins by
  password holders succeed). Guardian must be the **only RA-claiming** director; Crew presence directors
  (no RA) coexisted harmlessly in the spike, but do not let any client load `&director=<real>&requireapproval`.
- **Update fragility:** the approval path relies on VDO's internal `approveJoinRequest(uuid)` + `.joinApproveBtn`
  DOM (undocumented). Pin a browser/VDO smoke check (this spike) into any upgrade; if VDO renames it, fallback =
  guardian logs "pending approval needed" and owner clicks manually, or drop RA and rely on lobby+password
  rotation (hard ban, §4.3).

### Top risks (updated by spike evidence)

1. **Broadcast presentation leak** (new, empirical): plaintext key presentations are visible to all co-lobby
   guests → replay until revoked. Mitigation: pubkey/HMAC challenge–response (above) — treat as required for
   separate-lobby mode; same-room mode leaks to groupless waiters too.
2. **RA correlation is timing-only**: pending modal exposes only a short uuid, no label; an attacker pending in
   the same window as a legit admission may be approved. Mitigate: approve ≤1 pending per verification, tight
   window, log; accept residual or skip RA (lobby gate + password rotation is the hard ban anyway).
3. **Fail-open without the guardian** (§2.2.1, unchanged): guardian down ⇒ RA unenforced + no check-ins.
   Liveness monitoring is load-bearing.
4. **Undocumented approval internals** (`approveJoinRequest`, DOM class): VDO update can break S-D silently;
   pending guests then hang visibly (detectable) rather than fail open.
5. **Targeted sendData is broadcast** (target ignored, both directions tested): any future code using
   `{sendData,target}` for secrets leaks them room-wide. Targeted legacy only for secrets.
6. Guests can self-`getDetails` (enumerate sids/labels) — lobby metadata is not private; don't put secrets in labels.

### Deviation journal (spike, this assignment)

- **G1 — Guests were minimal iframe pages, not the Crew app** (assignment-allowed fallback; Crew tinkering too
  slow for the timebox). Message shapes copied from `buildVdoUrl`/`buildPresenceUrl` (`src/lib/vdo.ts:97-228`)
  and the removed lobby's proven forms (`be98238`: targeted legacy replies, `joinGroup` self-release).
  Crew-app integration (AppShell state machine, overlay) remains Phase-2 work (§7).
- **G2 — Parent pages `file://`, no `&iframetarget=`** (Crew sets it for http origins). Needed because the
  harness has no http server; VDO posts to parent either way. PostMessage shapes unaffected.
- **G3 — Headless launches under an unused Xvfb :98** (assignment asked Xvfb :98 + isolated HOMEs; headless
  Chromium needed no display). First launch attempt failed: isolated `HOME` hid Playwright's browser cache —
  fixed with explicit `PLAYWRIGHT_BROWSERS_PATH` + `executable_path` to the cached 1260 headless shell (no install).
- **G4 — One password on lobby+real+RA rooms** (simplifies; `forward` and password-branch S5 untested here).
  Separate-room release used guest self-switch (iframe reload), proven; same-room used `joinGroup`, proven.
- **G5 — One flaky `page.goto` load-event timeout** in `spike_sd.py` first run (30 s, large iframe page);
  fixed with `wait_until="domcontentloaded"`. No VDO-side failures; all waits bounded <10 min/step.
- **G6 — Pending-guest on-screen wording UNVERIFIED**: screenshots blank/dark, body text only a menu string;
  DOM (`joinRequestPanel`) is the evidence. Popup ✔ OK click and `&codirector` self-approve untested (timebox).
- **G7 — RSS is summed RSS over processes** (shared pages double-counted), CPU unmeasured; guardian-only figure
  taken from the CDP-9333 process set in `spike_sd.py` (350,868 KiB), not the two-browser rig total.

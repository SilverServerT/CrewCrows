import {
  VIEWPORT,
  applySeedAndReload,
  applySeedAny,
  assert,
  clickElement,
  fillInput,
  readStorage,
  sleep,
  waitFor,
  waitForSelector,
} from "../../lib.mjs";
import { randomSuffix, makeSyncCrewSeed, peerState, readActiveCrewInfo, peerDiagnostics, ACTIVE_CHANNEL_EXPR, joinChannelByName, waitConnectedPeer, waitConnectedPair, joinPeerBFromStart, pairFresh, ensurePeersInGeneral } from "../pairing.mjs";

export default [
  {
    id: "sync-presence-chat",
    title:
      "Both peers in General: Peer A sees Peer B in the In-channel roster and receives chat from A",
    async run(ctx) {
      await ensurePeersInGeneral(ctx);

      // Presence/roster: Peer A's sidebar "In channel" list shows Bella.
      const rosterStarted = Date.now();
      const rosterExpr = `[...document.querySelectorAll(".sidebar .member .member__name")].some(
        (el) => (el.textContent || "").trim() === "Bella"
      )`;
      const rosterSeen = await waitFor(ctx.cdpA, rosterExpr, 25000);
      const rosterElapsedMs = Date.now() - rosterStarted;
      const aStateAfterRoster = await peerState(ctx.cdpA);
      ctx.check(
        assert(
          rosterSeen,
          "Peer A sidebar In-channel roster shows B's display name (Bella)",
          {
            rosterSeen,
            elapsedMs: rosterElapsedMs,
            members: aStateAfterRoster?.members,
            peerAState: rosterSeen
              ? undefined
              : await peerDiagnostics(ctx.cdpA, ctx.appA, "A"),
            peerBState: rosterSeen ? undefined : await peerState(ctx.cdpB),
          },
        ),
      );

      // Chat via VDO from Peer A's composer -> appears on Peer B.
      const message = `Sync QA hello ${randomSuffix()} from Alex to Bella`;
      await fillInput(
        ctx.cdpA,
        '.chat__form textarea[aria-label="Chat message"]',
        message,
      );
      await waitFor(
        ctx.cdpA,
        `Boolean(document.querySelector(".chat__send") && !document.querySelector(".chat__send").disabled)`,
        2000,
      );
      await clickElement(ctx.cdpA, ".chat__send");
      const aSelfSeen = await waitFor(
        ctx.cdpA,
        `[...document.querySelectorAll(".chat__msg")].some((el) => (el.textContent || "").includes(${JSON.stringify(message)}))`,
        3000,
      );
      ctx.check(
        assert(aSelfSeen, "Peer A chat message renders locally after send", {
          message,
          selfSeen: aSelfSeen,
        }),
      );

      const bDeliveredExpr = `(() => {
        const text = ${JSON.stringify(message)};
        const dom = [...document.querySelectorAll(".chat__msg")].some(
          (el) => (el.textContent || "").includes(text),
        );
        if (!dom) return false;
        try {
          const all = JSON.parse(localStorage.getItem("crew.chatHistory.v1") || "{}");
          return Object.values(all).some(
            (list) =>
              Array.isArray(list) &&
              list.some((e) => e && e.text === text && e.from === "Alex" && e.self === false),
          );
        } catch {
          return false;
        }
      })()`;
      const chatStarted = Date.now();
      const delivered = await waitFor(ctx.cdpB, bDeliveredExpr, 25000);
      const chatElapsedMs = Date.now() - chatStarted;
      let bHistoryTail = null;
      if (!delivered) {
        try {
          const all = await readStorage(ctx.cdpB, "crew.chatHistory.v1");
          if (all && typeof all === "object") {
            const flat = [];
            for (const list of Object.values(all)) {
              if (Array.isArray(list)) {
                for (const e of list.slice(-5)) {
                  if (e && typeof e === "object") {
                    flat.push({
                      text: String(e.text || "").slice(0, 100),
                      from: e.from,
                      self: e.self,
                    });
                  }
                }
              }
            }
            bHistoryTail = flat.slice(-8);
          }
        } catch {}
      }
      ctx.check(
        assert(
          delivered,
          "Chat message from Peer A is delivered to Peer B via VDO",
          {
            delivered,
            elapsedMs: chatElapsedMs,
            message,
            bHistoryTail: delivered ? undefined : bHistoryTail,
            peerBState: delivered ? undefined : await peerState(ctx.cdpB),
            peerADiagnostics: delivered
              ? undefined
              : await peerDiagnostics(ctx.cdpA, ctx.appA, "A"),
            peerBDiagnostics: delivered
              ? undefined
              : await peerDiagnostics(ctx.cdpB, ctx.appB, "B"),
          },
        ),
      );

      if (delivered) {
        const liveInfo = JSON.parse(
          await ctx.cdpB.eval(
            `JSON.stringify((() => {
              const text = ${JSON.stringify(message)};
              const domCount = [...document.querySelectorAll(".chat__msg")].filter(
                (el) => (el.textContent || "").includes(text),
              ).length;
              let histCount = 0;
              let entry = null;
              try {
                const all = JSON.parse(localStorage.getItem("crew.chatHistory.v1") || "{}");
                for (const list of Object.values(all)) {
                  if (!Array.isArray(list)) continue;
                  for (const e of list) {
                    if (e && e.text === text) {
                      histCount += 1;
                      entry = e;
                    }
                  }
                }
              } catch {}
              return {
                domCount,
                histCount,
                self: entry ? entry.self : null,
                uid: entry && typeof entry.uid === "string" ? entry.uid : null,
              };
            })())`,
          ),
        );
        let aUid = null;
        try {
          const aAll = await readStorage(ctx.cdpA, "crew.chatHistory.v1");
          for (const list of Object.values(aAll || {})) {
            if (!Array.isArray(list)) continue;
            const hit = list.find((e) => e && e.text === message);
            if (hit && typeof hit.uid === "string") aUid = hit.uid;
          }
        } catch {}
        ctx.check(
          assert(
            liveInfo.domCount === 1 &&
              liveInfo.histCount === 1 &&
              liveInfo.self === false &&
              typeof liveInfo.uid === "string" &&
              liveInfo.uid === aUid,
            "Live chat appears once on Peer B and preserves Peer A's stable uid",
            { ...liveInfo, aUid },
          ),
        );
      }
    },
  },
  {
    id: "sync-chat-catchup",
    title:
      "Peer A chats in General before Peer B joins; Peer B catches up missed text via crewChatSync with stable uids and no duplicates",
    async run(ctx) {
      const suffix = randomSuffix();
      const seedA = makeSyncCrewSeed({ layout: "stack", suffix });
      await applySeedAndReload(ctx.cdpA, seedA, VIEWPORT);
      const aInfo = await readActiveCrewInfo(ctx.cdpA);
      const aCrew = aInfo.crew;
      if (!aCrew) {
        throw new Error("Peer A crew missing after sync seed");
      }
      const aAutoJoined = await waitFor(
        ctx.cdpA,
        ACTIVE_CHANNEL_EXPR("General"),
        5000,
      );
      ctx.check(
        assert(
          aAutoJoined,
          "Peer A auto-joined General for catch-up seed",
          aAutoJoined ? undefined : await peerDiagnostics(ctx.cdpA, ctx.appA, "A"),
        ),
      );
      if (!aAutoJoined) {
        throw new Error("Peer A did not auto-join General for catch-up");
      }
      await waitConnectedPeer(
        ctx,
        ctx.cdpA,
        ctx.appA,
        "A",
        "General",
        25000,
      );

      // Keep Peer B on the fresh start screen (not in the room) while A chats.
      await applySeedAny(ctx.cdpB, {}, VIEWPORT);
      const bFresh = await waitForSelector(ctx.cdpB, ".start-panel", 5000);
      ctx.check(
        assert(
          bFresh,
          "Peer B is on the fresh start screen while Peer A chats",
          bFresh ? undefined : await peerState(ctx.cdpB),
        ),
      );
      if (!bFresh) {
        throw new Error("Peer B start screen did not render for catch-up seed");
      }

      const messages = [
        `Catch-up alpha ${suffix}`,
        `Catch-up beta ${suffix}`,
        `Catch-up gamma ${suffix}`,
      ];
      for (const msg of messages) {
        await fillInput(
          ctx.cdpA,
          '.chat__form textarea[aria-label="Chat message"]',
          msg,
        );
        const ready = await waitFor(
          ctx.cdpA,
          `Boolean(document.querySelector(".chat__send") && !document.querySelector(".chat__send").disabled)`,
          3000,
        );
        if (!ready) {
          throw new Error(`Peer A composer send button not ready for: ${msg}`);
        }
        await clickElement(ctx.cdpA, ".chat__send");
        const selfSeen = await waitFor(
          ctx.cdpA,
          `[...document.querySelectorAll(".chat__msg")].some((el) => (el.textContent || "").includes(${JSON.stringify(msg)}))`,
          4000,
        );
        if (!selfSeen) {
          throw new Error(`Peer A message did not render locally: ${msg}`);
        }
      }

      const aSeededExpr = `(() => {
        try {
          const all = JSON.parse(localStorage.getItem("crew.chatHistory.v1") || "{}");
          const msgs = ${JSON.stringify(messages)};
          const flat = Object.values(all).flatMap((l) => (Array.isArray(l) ? l : []));
          return msgs.every((t) => {
            const hits = flat.filter((e) => e && e.text === t);
            return hits.length === 1 && typeof hits[0].uid === "string" && hits[0].uid.length > 0;
          });
        } catch { return false; }
      })()`;
      const aSeeded = await waitFor(ctx.cdpA, aSeededExpr, 5000);
      ctx.check(
        assert(
          aSeeded,
          "Peer A persisted the 3 messages locally with stable uids before Peer B joins",
          aSeeded ? undefined : await readStorage(ctx.cdpA, "crew.chatHistory.v1"),
        ),
      );
      if (!aSeeded) {
        throw new Error("Peer A did not persist the seeded messages");
      }

      // Now Peer B joins the crew via invite and enters General.
      const { joined } = await joinPeerBFromStart(ctx, aCrew);
      const bJoinedGeneral = await joinChannelByName(ctx.cdpB, "General");
      ctx.check(
        assert(
          bJoinedGeneral,
          "Peer B joined General after Peer A seeded messages",
          bJoinedGeneral ? undefined : await peerState(ctx.cdpB),
        ),
      );
      if (!bJoinedGeneral) {
        throw new Error("Peer B did not join General for catch-up");
      }
      await waitConnectedPair(ctx, { timeoutMs: 25000, channelName: "General" });

      const bCatchupExpr = `(() => {
        const msgs = ${JSON.stringify(messages)};
        const dom = [...document.querySelectorAll(".chat__msg")].map(
          (el) => (el.textContent || ""),
        );
        if (!msgs.every((t) => dom.some((x) => x.includes(t)))) return false;
        try {
          const all = JSON.parse(localStorage.getItem("crew.chatHistory.v1") || "{}");
          const flat = Object.values(all).flatMap((l) => (Array.isArray(l) ? l : []));
          return msgs.every((t) => {
            const hits = flat.filter((e) => e && e.text === t);
            return (
              hits.length === 1 &&
              hits[0].self === false &&
              typeof hits[0].uid === "string" &&
              hits[0].uid.length > 0
            );
          });
        } catch { return false; }
      })()`;
      const catchupStarted = Date.now();
      const caughtUp = await waitFor(ctx.cdpB, bCatchupExpr, 25000);
      const catchupElapsedMs = Date.now() - catchupStarted;

      const bCountsInfo = JSON.parse(
        await ctx.cdpB.eval(
          `JSON.stringify((() => {
            const msgs = ${JSON.stringify(messages)};
            const dom = [...document.querySelectorAll(".chat__msg")].map(
              (el) => (el.textContent || "").trim(),
            );
            let hist = {};
            try {
              hist = JSON.parse(localStorage.getItem("crew.chatHistory.v1") || "{}");
            } catch {}
            const flat = Object.values(hist).flatMap((l) => (Array.isArray(l) ? l : []));
            const domCounts = {};
            const historyCounts = {};
            for (const m of msgs) {
              domCounts[m] = dom.filter((x) => x.includes(m)).length;
              historyCounts[m] = flat.filter((e) => e && e.text === m).length;
            }
            const marked = [...document.querySelectorAll(".chat__via")].map(
              (el) => el.closest(".chat__msg").textContent,
            );
            return { domCounts, historyCounts, marked };
          })())`,
        ),
      );
      ctx.check(
        assert(
          caughtUp,
          "Peer B receives all 3 missed messages via crewChatSync catch-up",
          {
            caughtUp,
            elapsedMs: catchupElapsedMs,
            messages,
            ...bCountsInfo,
            peerA: caughtUp
              ? undefined
              : await peerDiagnostics(ctx.cdpA, ctx.appA, "A"),
            peerB: caughtUp
              ? undefined
              : await peerDiagnostics(ctx.cdpB, ctx.appB, "B"),
          },
        ),
      );
      ctx.check(
        assert(
          messages.every(
            (m) => bCountsInfo.domCounts[m] === 1 && bCountsInfo.historyCounts[m] === 1,
          ),
          "Peer B shows each caught-up message exactly once (DOM + history)",
          bCountsInfo,
        ),
      );

      ctx.check(
        assert(
          bCountsInfo.marked.length === 1 &&
            bCountsInfo.marked[0].includes("Maya") &&
            bCountsInfo.marked[0].includes("from Alex's copy"),
          "Only the message Peer A passed on for someone else says whose copy it is",
          bCountsInfo,
        ),
      );

      let uidMatch = false;
      let uidDetail = null;
      try {
        const aHist = await readStorage(ctx.cdpA, "crew.chatHistory.v1");
        const bHist = await readStorage(ctx.cdpB, "crew.chatHistory.v1");
        const flat = (h) =>
          Object.values(h && typeof h === "object" ? h : {}).flatMap((l) =>
            Array.isArray(l) ? l : [],
          );
        const aEntries = flat(aHist);
        const bEntries = flat(bHist);
        const pairs = messages.map((m) => ({
          text: m,
          a: aEntries.find((e) => e && e.text === m)?.uid ?? null,
          b: bEntries.find((e) => e && e.text === m)?.uid ?? null,
        }));
        uidMatch = pairs.every(
          (p) =>
            typeof p.a === "string" &&
            p.a.length > 0 &&
            p.a === p.b,
        );
        uidDetail = { pairs, peerBJoined: Boolean(joined) };
      } catch (err) {
        uidDetail = { error: String(err?.message || err) };
      }
      ctx.check(
        assert(
          uidMatch,
          "Caught-up messages preserve Peer A's stable uids",
          uidDetail,
        ),
      );
    },
  },
  {
    id: "sync-chat-rooms",
    title:
      "Peer A in General and Peer B in Hangout see each other's chat only as unread; B later catches up General without A's private command",
    async run(ctx) {
      const suffix = randomSuffix();
      await pairFresh(ctx, { layoutA: "stack" });
      await ctx.cdpA.eval(`(() => {
        localStorage.setItem("crew.connections.v1", JSON.stringify([{
          id: "conn-qa-rooms", name: "Roomsbot", kind: "llm",
          url: "http://127.0.0.1:9/", templateId: "ollama", model: "qwen3:8b", enabled: true,
        }]));
        window.dispatchEvent(new Event("crew-connections-changed"));
      })()`);
      const say = async (cdp, text) => {
        await fillInput(cdp, '.chat__form textarea[aria-label="Chat message"]', text);
        await waitFor(cdp, `document.querySelector(".chat__send")?.disabled === false`, 3000);
        await clickElement(cdp, ".chat__send");
        return waitFor(
          cdp,
          `[...document.querySelectorAll(".chat__msg")].some((el) => el.textContent.includes(${JSON.stringify(text)}))`,
          4000,
        );
      };
      const chat = async (cdp) =>
        JSON.parse(
          await cdp.eval(`JSON.stringify({
            shown: document.querySelector(".chat")?.innerText || "",
            stored: JSON.parse(localStorage.getItem("crew.chatHistory.v1") || "{}"),
          })`),
        );
      const count = (state, text) => ({
        shown: state.shown.split(text).length - 1,
        rooms: Object.entries(state.stored).flatMap(([key, list]) =>
          list.filter((e) => e.text.includes(text)).map(() => key.split(":").pop()),
        ),
      });
      const others = (cdp) =>
        cdp.eval(`document.querySelectorAll(".sidebar .member:not(.member--agent)").length`);

      const moved = await joinChannelByName(ctx.cdpB, "Hangout");
      await waitConnectedPeer(ctx, ctx.cdpB, ctx.appB, "B", "Hangout", 25000);
      // Presence reports the rooms every few seconds.
      const apart = await waitFor(
        ctx.cdpA,
        `document.querySelectorAll(".sidebar .member:not(.member--agent)").length === 1`,
        25000,
      );
      ctx.check(
        assert(moved && apart, "Both people are in their own room", {
          a: await others(ctx.cdpA),
          b: await others(ctx.cdpB),
        }),
      );

      // Nobody can reach Bella while Bella's page switches rooms, so wait until
      // Alex's app counts someone in Hangout and has heard that app's version.
      await waitFor(
        ctx.cdpA,
        `[...document.querySelectorAll(".channel")].find((b) => b.innerText.includes("Hangout"))?.querySelector(".channel__count")?.textContent === "1"`,
        25000,
      );
      await sleep(3000);

      const inGeneral = `General only ${suffix}`;
      const inHangout = `Hangout only ${suffix}`;
      const command = "@roomsbot help";
      const typed = [
        await say(ctx.cdpA, inGeneral),
        await say(ctx.cdpB, inHangout),
        await say(ctx.cdpA, command),
      ];
      // While both type, neither may see the other's typing line.
      let sawTyping = false;
      for (let i = 0; i < 4; i += 1) {
        for (const cdp of [ctx.cdpA, ctx.cdpB]) {
          await fillInput(cdp, '.chat__form textarea[aria-label="Chat message"]', `draft ${i}`);
        }
        await sleep(1000);
        for (const cdp of [ctx.cdpA, ctx.cdpB]) {
          sawTyping ||= await cdp.eval(`/is typing|are typing/i.test(document.querySelector(".chat")?.innerText || "")`);
        }
      }
      let a = await chat(ctx.cdpA);
      let b = await chat(ctx.cdpB);
      ctx.check(
        assert(
          typed.every(Boolean) &&
            count(a, inHangout).rooms.join() === "hangout" && count(a, inHangout).shown === 0 &&
            count(b, inGeneral).rooms.join() === "general" && count(b, inGeneral).shown === 0,
          "A message for the other room is kept there and not shown here",
          { typed, a: count(a, inHangout), b: count(b, inGeneral) },
        ),
      );
      const unread = (cdp, room) =>
        cdp.eval(`[...document.querySelectorAll(".channel")].find((b) => b.innerText.includes(${JSON.stringify(room)}))?.querySelector(".channel__unread")?.textContent ?? ""`);
      const marks = [await unread(ctx.cdpA, "Hangout"), await unread(ctx.cdpB, "General")];
      ctx.check(assert(marks[0] === "1" && Number(marks[1]) >= 1, "Both see the other room has something unread", marks));
      ctx.check(assert(!sawTyping, "Typing doesn't show in the other room"));
      ctx.check(
        assert(!/joined Hangout/.test(b.shown), "Hangout announces nobody from General", b.shown.slice(-300)),
      );

      const back = await joinChannelByName(ctx.cdpB, "General");
      await waitConnectedPair(ctx, { timeoutMs: 25000, channelName: "General" });
      const caughtUp = await waitFor(
        ctx.cdpB,
        `(document.querySelector(".chat")?.innerText || "").includes(${JSON.stringify(inGeneral)})`,
        25000,
      );
      const live = `Together ${suffix}`;
      await say(ctx.cdpA, live);
      const liveSeen = await waitFor(
        ctx.cdpB,
        `(document.querySelector(".chat")?.innerText || "").includes(${JSON.stringify(live)})`,
        8000,
      );
      await sleep(1500);
      a = await chat(ctx.cdpA);
      b = await chat(ctx.cdpB);
      const missed = count(b, inGeneral);
      const together = count(b, live);
      ctx.check(
        assert(
          back && caughtUp && liveSeen &&
            missed.shown === 1 && missed.rooms.join() === "general" &&
            together.shown === 1 && together.rooms.join() === "general",
          "Back in General, B has the missed and the new message exactly once",
          { back, caughtUp, liveSeen, missed, together },
        ),
      );
      ctx.check(
        assert(
          count(a, inHangout).rooms.join() === "hangout" && count(b, inHangout).rooms.join() === "hangout",
          "Hangout's message stays in Hangout's history",
          { a: count(a, inHangout), b: count(b, inHangout) },
        ),
      );
      ctx.check(
        assert(
          count(a, command).rooms.length === 1 &&
            !/roomsbot/i.test(b.shown) && !/roomsbot/i.test(JSON.stringify(b.stored)),
          "A's private command and its answer stay on A's device",
          { a: count(a, command) },
        ),
      );
    },
  },
];

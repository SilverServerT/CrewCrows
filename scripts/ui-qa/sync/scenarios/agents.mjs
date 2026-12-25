import {
  assert,
  clickByText,
  clickElement,
  fillInput,
  sleep,
  waitFor,
  waitForSelector,
} from "../../lib.mjs";
import { randomSuffix, makeSyncCrewSeed, peerDiagnostics, joinChannelByName, waitConnectedPair, pairFresh, until } from "../pairing.mjs";
import { startFakeAgentServer, typeChat, CHAT_ROWS, pairWithSharedAgent } from "../agents.mjs";

export default [
  {
    id: "sync-agent-rename",
    title:
      "Peer A shares a custom-named agent, renames it, and Peer B shows the new name once with the old name gone",
    async run(ctx) {
      await pairFresh(ctx, { layoutA: "stack" });

      const seedConnectionsExpr = (agentName) => `(() => {
        const conns = [{
          id: "conn-qa-ollama",
          name: "Ollama12gb",
          agentName: ${JSON.stringify(agentName)},
          kind: "llm",
          url: "http://localhost:11434/",
          templateId: "ollama",
          model: "qwen3:8b",
          enabled: true,
          shared: true,
        }];
        localStorage.setItem("crew.connections.v1", JSON.stringify(conns));
        window.dispatchEvent(new Event("crew-connections-changed"));
        return localStorage.getItem("crew.connections.v1");
      })()`;

      const peerSharedAgentSnapshotExpr = `(() => {
        const members = [...document.querySelectorAll(".sidebar .member--agent")].map((el) => ({
          name: (el.querySelector(".member__name")?.textContent || "").trim(),
          sub: (el.querySelector(".member__sub")?.textContent || "").replace(/\\s+/g, " ").trim(),
          shared: Boolean(el.querySelector(".member__agent--shared")),
        }));
        return JSON.stringify({
          members,
          names: members.map((m) => m.name),
          hasBuilder: members.some((m) => m.name === "Builder"),
          hasCrowbert: members.some((m) => m.name === "Crowbert"),
        });
      })()`;

      // Wait until both VDO peers know each other in the roster before the
      // first shared-agent announcement; otherwise the early sendData can be
      // dropped and only the 15s re-announce interval delivers it.
      const bSeesA = await waitFor(
        ctx.cdpB,
        `[...document.querySelectorAll(".sidebar .member .member__name")].some(
          (el) => (el.textContent || "").trim() === "Alex"
        )`,
        20000,
      );
      const aSeesB = await waitFor(
        ctx.cdpA,
        `[...document.querySelectorAll(".sidebar .member .member__name")].some(
          (el) => (el.textContent || "").trim() === "Bella"
        )`,
        20000,
      );
      ctx.check(
        assert(
          bSeesA && aSeesB,
          "Both peers see each other in the In-channel roster before sharing an agent",
          {
            bSeesA,
            aSeesB,
            peerA: aSeesB
              ? undefined
              : await peerDiagnostics(ctx.cdpA, ctx.appA, "A"),
            peerB: bSeesA
              ? undefined
              : await peerDiagnostics(ctx.cdpB, ctx.appB, "B"),
          },
        ),
      );

      // Seed Peer A's shared agent while already connected; the event makes
      // AppShell reload connections and announce immediately.
      await ctx.cdpA.eval(seedConnectionsExpr("Builder"));
      const persistedBuilder = JSON.parse(
        await ctx.cdpA.eval(`JSON.stringify(JSON.parse(localStorage.getItem("crew.connections.v1") || "[]"))`),
      );
      ctx.check(
        assert(
          Array.isArray(persistedBuilder) &&
            persistedBuilder.length === 1 &&
            persistedBuilder[0]?.id === "conn-qa-ollama" &&
            persistedBuilder[0]?.agentName === "Builder" &&
            persistedBuilder[0]?.shared === true,
          "Peer A seeded one shared connection with custom agentName Builder",
          persistedBuilder,
        ),
      );

      const builderSidebarExpr = `(() => {
        const snap = JSON.parse(${peerSharedAgentSnapshotExpr});
        return snap.hasBuilder && snap.members.length === 1;
      })()`;
      const builderStarted = Date.now();
      const bSawBuilder = await waitFor(ctx.cdpB, builderSidebarExpr, 15000);
      const bBuilderElapsedMs = Date.now() - builderStarted;
      const bBuilderSnap = JSON.parse(
        await ctx.cdpB.eval(peerSharedAgentSnapshotExpr),
      );
      ctx.check(
        assert(
          bSawBuilder &&
            bBuilderSnap.members.length === 1 &&
            bBuilderSnap.members[0]?.name === "Builder" &&
            bBuilderSnap.members[0]?.sub === "@builder · via Alex" &&
            bBuilderSnap.members[0]?.shared === true,
          "Peer B In-channel roster shows shared agent Builder (@builder · via Alex) once",
          {
            bSawBuilder,
            elapsedMs: bBuilderElapsedMs,
            ...bBuilderSnap,
            peerB: bSawBuilder
              ? undefined
              : await peerDiagnostics(ctx.cdpB, ctx.appB, "B"),
          },
        ),
      );

      // Open Agents & models on Peer B and verify the Crew agents list too.
      await clickByText(ctx.cdpB, ".sidebar__agents-room", "Agents & models");
      await waitForSelector(ctx.cdpB, ".agents-room__panel", 3000);
      await waitFor(
        ctx.cdpB,
        `Boolean(document.querySelector(".agents-room__crew-row"))`,
        3000,
      );
      const bRoomBefore = JSON.parse(
        await ctx.cdpB.eval(
          `JSON.stringify((() => {
            const rows = [...document.querySelectorAll(".agents-room__crew-row")].map((row) => ({
              name: (row.querySelector(".agents-room__name")?.textContent || "").trim(),
              handle: (row.querySelector(".agents-room__handle")?.textContent || "").replace(/\\s+/g, " ").trim(),
              model: (row.querySelector(".agents-room__model-chip")?.textContent || "").trim(),
            }));
            return {
              rows,
              count: (document.querySelector('.agents-room__section[aria-label="Crew agents"] .agents-room__count')?.textContent || "").trim(),
              body: (document.querySelector('.agents-room__section[aria-label="Crew agents"]')?.textContent || "").replace(/\\s+/g, " ").trim(),
            };
          })())`,
        ),
      );
      ctx.check(
        assert(
          bRoomBefore.rows.length === 1 &&
            bRoomBefore.rows[0]?.name === "Builder" &&
            bRoomBefore.rows[0]?.handle === "@builder · via Alex" &&
            bRoomBefore.rows[0]?.model === "qwen3:8b" &&
            bRoomBefore.count === "1",
          "Peer B Agents & models Crew agents shows Builder once with handle/model/owner",
          bRoomBefore,
        ),
      );
      await clickElement(ctx.cdpB, ".agents-room__close");
      await waitFor(ctx.cdpB, `!document.querySelector(".agents-room")`, 3000);

      // Rename on Peer A (same connection id) and dispatch the save event.
      await ctx.cdpA.eval(seedConnectionsExpr("Crowbert"));
      const persistedCrowbert = JSON.parse(
        await ctx.cdpA.eval(`JSON.stringify(JSON.parse(localStorage.getItem("crew.connections.v1") || "[]"))`),
      );
      ctx.check(
        assert(
          persistedCrowbert[0]?.agentName === "Crowbert" &&
            persistedCrowbert[0]?.id === "conn-qa-ollama",
          "Peer A renamed the same shared connection to agentName Crowbert",
          persistedCrowbert,
        ),
      );

      const crowdSidebarExpr = `(() => {
        const snap = JSON.parse(${peerSharedAgentSnapshotExpr});
        return (
          snap.hasCrowbert &&
          !snap.hasBuilder &&
          snap.members.length === 1 &&
          snap.members[0]?.sub === "@crowbert · via Alex"
        );
      })()`;
      const renameStarted = Date.now();
      const bSawCrowbert = await waitFor(ctx.cdpB, crowdSidebarExpr, 15000);
      const bRenameElapsedMs = Date.now() - renameStarted;
      const bAfterSnap = JSON.parse(
        await ctx.cdpB.eval(peerSharedAgentSnapshotExpr),
      );
      ctx.check(
        assert(
          bSawCrowbert &&
            bAfterSnap.members.length === 1 &&
            bAfterSnap.members[0]?.name === "Crowbert" &&
            bAfterSnap.members[0]?.sub === "@crowbert · via Alex" &&
            !bAfterSnap.hasBuilder,
          "Peer B roster replaces Builder with Crowbert (no duplicate old name)",
          {
            bSawCrowbert,
            elapsedMs: bRenameElapsedMs,
            ...bAfterSnap,
            peerB: bSawCrowbert
              ? undefined
              : await peerDiagnostics(ctx.cdpB, ctx.appB, "B"),
          },
        ),
      );

      // Peer B Agents & models must also show only the new name.
      await clickByText(ctx.cdpB, ".sidebar__agents-room", "Agents & models");
      await waitForSelector(ctx.cdpB, ".agents-room__panel", 3000);
      await waitFor(
        ctx.cdpB,
        `Boolean(document.querySelector(".agents-room__crew-row"))`,
        3000,
      );
      const bRoomAfter = JSON.parse(
        await ctx.cdpB.eval(
          `JSON.stringify((() => {
            const rows = [...document.querySelectorAll(".agents-room__crew-row")].map((row) => ({
              name: (row.querySelector(".agents-room__name")?.textContent || "").trim(),
              handle: (row.querySelector(".agents-room__handle")?.textContent || "").replace(/\\s+/g, " ").trim(),
              model: (row.querySelector(".agents-room__model-chip")?.textContent || "").trim(),
            }));
            return {
              rows,
              count: (document.querySelector('.agents-room__section[aria-label="Crew agents"] .agents-room__count')?.textContent || "").trim(),
              body: (document.querySelector('.agents-room__section[aria-label="Crew agents"]')?.textContent || "").replace(/\\s+/g, " ").trim(),
            };
          })())`,
        ),
      );
      ctx.check(
        assert(
          bRoomAfter.rows.length === 1 &&
            bRoomAfter.rows[0]?.name === "Crowbert" &&
            bRoomAfter.rows[0]?.handle === "@crowbert · via Alex" &&
            bRoomAfter.rows[0]?.model === "qwen3:8b" &&
            bRoomAfter.count === "1" &&
            !bRoomAfter.body.includes("Builder"),
          "Peer B Agents & models replaces Builder with Crowbert (single crew agent)",
          bRoomAfter,
        ),
      );
      await clickElement(ctx.cdpB, ".agents-room__close");
      await waitFor(ctx.cdpB, `!document.querySelector(".agents-room")`, 3000);

      // Peer A still shows its own renamed agent once.
      const aOwnExpr = `(() => {
        const snap = JSON.parse(${peerSharedAgentSnapshotExpr});
        return snap.hasCrowbert && !snap.hasBuilder && snap.members.length === 1;
      })()`;
      const aOwnSeen = await waitFor(ctx.cdpA, aOwnExpr, 5000);
      const aOwnSnap = JSON.parse(await ctx.cdpA.eval(peerSharedAgentSnapshotExpr));
      ctx.check(
        assert(
          aOwnSeen,
          "Peer A sidebar shows its own agent under the new name Crowbert once",
          { aOwnSeen, ...aOwnSnap },
        ),
      );
    },
  },
  {
    id: "sync-agent-job",
    title:
      "Peer B's agent request runs once on Peer A, only for a shared agent and without write or MCP tools",
    async run(ctx) {
      const fake = await startFakeAgentServer();
      try {
        const connection = (id, agentName, shared) => ({
          id,
          name: agentName,
          agentName,
          kind: "llm",
          url: `${fake.url}/`,
          templateId: "ollama",
          model: "qa",
          enabled: true,
          shared,
        });
        // Peer A: a code room agents may read and write, one shared agent,
        // one private agent and an MCP server not allowed for others.
        const suffix = randomSuffix();
        const [crew] = JSON.parse(makeSyncCrewSeed({ suffix })["crew.crews.v1"]);
        await pairFresh(ctx, {
          suffix,
          extraSeedA: {
            // A second crew of Peer A's, to switch to.
            "crew.crews.v1": JSON.stringify([
              crew,
              { ...crew, id: "qa-other", name: "QA Other", room: `${crew.room}-other` },
            ]),
            "crew.connections.v1": JSON.stringify([
              connection("conn-qa-shared", "Sharedbot", true),
              connection("conn-qa-private", "Privatebot", false),
              {
                id: "conn-qa-mcp",
                name: "QA tools",
                kind: "mcp",
                url: `${fake.url}/mcp`,
                enabled: true,
              },
            ]),
            "crew.buildroom.access.v1": JSON.stringify({
              "qa-crew:build-room": {
                read: true,
                write: true,
                allowRemoteWrite: false,
              },
            }),
          },
        });
        await joinChannelByName(ctx.cdpA, "Build Room");
        await joinChannelByName(ctx.cdpB, "Build Room");
        await waitConnectedPair(ctx, { channelName: "Build Room" });
        const agentSeen = await waitFor(
          ctx.cdpB,
          `[...document.querySelectorAll(".sidebar .member--agent")].some(
            (el) => (el.textContent || "").includes("Sharedbot"))`,
          20000,
        );
        ctx.check(assert(agentSeen, "Peer B sees the shared agent of Peer A"));

        const answers = (cdp, token) =>
          cdp.eval(
            `[...document.querySelectorAll(".chat__msg")].filter((el) =>
              (el.textContent || "").includes(${JSON.stringify(`QA answer for ${token}`)})).length`,
          );
        const answered = (cdp, token) =>
          waitFor(
            cdp,
            `[...document.querySelectorAll(".chat__msg")].some((el) =>
              (el.textContent || "").includes(${JSON.stringify(`QA answer for ${token}`)}))`,
            12000,
          );
        const type = async (cdp, text) => {
          await fillInput(cdp, '.chat__form textarea[aria-label="Chat message"]', text);
          await waitFor(
            cdp,
            `Boolean(document.querySelector(".chat__send") && !document.querySelector(".chat__send").disabled)`,
            2000,
          );
          await clickElement(cdp, ".chat__send");
        };

        await type(ctx.cdpB, "@sharedbot qa-remote");
        const remoteAnswered = await answered(ctx.cdpB, "qa-remote");

        // Peer B's app never addresses an agent it was not told about, so
        // these two jobs go over the real data channel by hand. The shared
        // one follows the private one and proves that the channel delivers.
        const send = (jobId, agent, prompt) =>
          ctx.cdpB.eval(`document.querySelector(".stage__frame").contentWindow
            .postMessage(${JSON.stringify({
              sendData: {
                crewAgentJob: {
                  jobId,
                  from: "Alex",
                  origin: "Alex",
                  agent,
                  channelId: "build-room",
                  prompt,
                  hops: 0,
                  ts: Date.now(),
                },
              },
            })}, "https://vdo.ninja")`);
        await send("job-qaprivate", "Privatebot", "qa-unshared");
        await send("job-qashared", "Sharedbot", "qa-control");
        const controlAnswered = await answered(ctx.cdpB, "qa-control");

        await type(ctx.cdpA, "@privatebot qa-own");
        const ownAnswered = await answered(ctx.cdpA, "qa-own");
        // Time for a second run or a second row to show up.
        await sleep(3000);

        const runs = (token) => fake.requests.filter((r) => r.prompt.includes(token));
        const remote = runs("qa-remote");
        ctx.check(
          assert(
            remoteAnswered &&
              remote.length === 1 &&
              (await answers(ctx.cdpB, "qa-remote")) === 1 &&
              (await answers(ctx.cdpA, "qa-remote")) === 1,
            "Peer B's request runs once on Peer A and both see one answer",
            { remoteAnswered, runs: remote.length },
          ),
        );
        ctx.check(
          assert(
            controlAnswered && runs("qa-control").length === 1 && runs("qa-unshared").length === 0,
            "An agent that is not shared does not run for Peer B",
            {
              controlAnswered,
              control: runs("qa-control").length,
              unshared: runs("qa-unshared").length,
            },
          ),
        );
        const readTools = [
          "crew_chat",
          "knowledge_read",
          "repo_list",
          "repo_log",
          "repo_read",
          "repo_status",
        ];
        const writeTools = [
          "knowledge_write",
          "repo_branch",
          "repo_build",
          "repo_commit",
          "repo_pull",
          "repo_push",
          "repo_write",
        ];
        const same = (got, want) =>
          JSON.stringify(got) === JSON.stringify([...want].sort());
        ctx.check(
          assert(
            same(remote[0]?.tools, readTools),
            "Peer B's job gets the read tools only, no write or MCP tools",
            remote[0]?.tools,
          ),
        );
        const own = runs("qa-own");
        ctx.check(
          assert(
            ownAnswered && own.length === 1 && (await answers(ctx.cdpA, "qa-own")) === 1,
            "Peer A's own request to its own agent runs exactly once",
            { ownAnswered, runs: own.length },
          ),
        );
        ctx.check(
          assert(
            same(own[0]?.tools, [...readTools, ...writeTools, "qa_mcp_tool"]),
            "Peer A's own job gets the write and MCP tools",
            own[0]?.tools,
          ),
        );

        // Peer A leaves the crew while one request runs and one waits.
        fake.hold();
        await type(ctx.cdpB, "@sharedbot qa-held");
        const heldRuns = async (n) => {
          for (let i = 0; i < 40 && runs("qa-held").length < n; i++) await sleep(250);
          return runs("qa-held").length === n;
        };
        const running = await heldRuns(1);
        await type(ctx.cdpB, "@sharedbot qa-waiting");
        // Without this the check below would pass if it never got there.
        const queued = await waitFor(
          ctx.cdpA,
          `(document.querySelector(".agent-work")?.textContent || "").includes("1 waiting")`,
          10000,
        );
        await clickElement(ctx.cdpA, '.crew-tile[aria-label^="QA Other"]');
        await sleep(1000);
        fake.release();
        await sleep(3000);
        ctx.check(
          assert(
            running && queued && runs("qa-waiting").length === 0,
            "A request still waiting when Peer A switches crew never runs",
            { running, queued, waiting: runs("qa-waiting").length },
          ),
        );
      } finally {
        await fake.close();
      }
    },
  },
  {
    id: "sync-agent-one-answer",
    title:
      "An answer that finishes while the owner is in another room stays one row on both sides, also after a restart",
    async run(ctx) {
      const fake = await startFakeAgentServer();
      try {
        await pairWithSharedAgent(ctx, fake);
        const answer = "QA answer for qa-away";
        const rows = async () => [
          await ctx.cdpA.eval(CHAT_ROWS(answer)),
          await ctx.cdpB.eval(CHAT_ROWS(answer)),
        ];
        fake.hold();
        await typeChat(ctx.cdpB, "@sharedbot qa-away");
        const running = await until(() => fake.requests.length === 1);
        await joinChannelByName(ctx.cdpA, "Hangout");
        // The call page is still reloading: nobody is connected yet.
        await sleep(100);
        fake.release();
        const live = await waitFor(ctx.cdpB, `${CHAT_ROWS(answer)} === 1`, 10000);
        await joinChannelByName(ctx.cdpA, "General");
        await waitFor(ctx.cdpA, `${CHAT_ROWS(answer)} >= 1`, 15000);
        // Time for catch-up in both directions.
        await sleep(3000);
        const back = await rows();
        ctx.check(
          assert(
            running && live && back[0] === 1 && back[1] === 1,
            "One answer row on each side after the owner returns",
            { running, live, rows: back },
          ),
        );
        for (const cdp of [ctx.cdpA, ctx.cdpB]) {
          await cdp.eval("location.reload()");
        }
        await sleep(1000);
        await waitConnectedPair(ctx);
        await sleep(3000);
        const restarted = await rows();
        ctx.check(
          assert(
            restarted[0] === 1 && restarted[1] === 1,
            "Still one row on each side after both apps restart",
            { rows: restarted },
          ),
        );
      } finally {
        await fake.close();
      }
    },
  },
  {
    id: "sync-agent-end",
    title:
      "The owner ends a peer's request, turns the next one away and takes questions again",
    async run(ctx) {
      const fake = await startFakeAgentServer();
      try {
        await pairWithSharedAgent(ctx, fake);
        const rows = (needle) => ctx.cdpB.eval(CHAT_ROWS(needle));
        const seen = (needle) =>
          waitFor(ctx.cdpB, `${CHAT_ROWS(needle)} >= 1`, 10000);
        const press = (label) =>
          clickByText(ctx.cdpA, ".agent-work button", label, { exact: true });
        const ENDED = "Ended by the owner before it finished.";
        const CLOSED = "Not taking questions right now.";

        fake.hold();
        await typeChat(ctx.cdpB, "@sharedbot qa-end");
        const line = await waitFor(
          ctx.cdpA,
          `(document.querySelector(".agent-work")?.textContent || "").includes("is answering")`,
          10000,
        );
        await press("End now");
        const ended = await seen(ENDED);
        fake.release();
        await sleep(2000);
        ctx.check(
          assert(
            line && ended && (await rows(ENDED)) === 1 &&
              (await rows("QA answer for")) === 0 && fake.requests.length === 1,
            "End now: Peer B reads the ended text once, gets no answer, and the model gets no second turn",
            { line, ended, rows: await rows(ENDED), requests: fake.requests.length },
          ),
        );

        await typeChat(ctx.cdpB, "@sharedbot qa-closed");
        const refused = await seen(CLOSED);
        await sleep(2000);
        ctx.check(
          assert(
            refused && (await rows(CLOSED)) === 1 && fake.requests.length === 1,
            "A new request is refused once and never reaches the model",
            { refused, rows: await rows(CLOSED), requests: fake.requests.length },
          ),
        );

        await press("Open again");
        await typeChat(ctx.cdpB, "@sharedbot qa-open");
        const answered = await seen("QA answer for qa-open");
        ctx.check(
          assert(
            answered && fake.requests.length === 2,
            "After Open again Peer B gets an answer",
            { answered, requests: fake.requests.length },
          ),
        );
      } finally {
        await fake.close();
      }
    },
  },
];

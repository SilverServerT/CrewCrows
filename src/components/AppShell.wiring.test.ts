import { describe, expect, it } from "vitest";
import raw from "./AppShell.tsx?raw";
import controlBar from "./ControlBar.tsx?raw";
import sidebarMembers from "./SidebarMembers.tsx?raw";
import chatStore from "../hooks/useChatStore.ts?raw";
import chatSync from "../hooks/useChatSync.ts?raw";
import agentShare from "../hooks/useAgentShare.ts?raw";
import agentJobDesk from "../hooks/useAgentJobDesk.ts?raw";
import agentExecutor from "../hooks/useAgentExecutor.ts?raw";
import agentJobIntake from "../hooks/useAgentJobIntake.ts?raw";
import agentDispatch from "../hooks/useAgentDispatch.ts?raw";
import agentSpeech from "../hooks/useAgentSpeech.ts?raw";
import agentPresence from "../hooks/useAgentPresence.ts?raw";
import agentAnnouncements from "../hooks/useAgentAnnouncements.ts?raw";
import agentPresenceLib from "../lib/agentPresence.ts?raw";
import agentRosterLib from "../lib/agentRoster.ts?raw";
import agentRoster from "../hooks/useAgentRoster.ts?raw";
import agentWorkLine from "./AgentWorkLine.tsx?raw";
import peerVolumes from "../hooks/usePeerVolumes.ts?raw";
import uiSounds from "../hooks/useUiSounds.ts?raw";
import roomNotices from "../hooks/useRoomNotices.ts?raw";
import typing from "../hooks/useTyping.ts?raw";
import guestUrlLib from "../lib/guestUrl.ts?raw";
import roomCatalog from "../hooks/useRoomCatalog.ts?raw";
import peerMessages from "../lib/peerMessages.ts?raw";

/**
 * AppShell is not rendered in unit tests, so these checks read its source.
 * They pin the few hand-written spots where a wrong argument would pass
 * every other test but break a security or privacy rule. Comments,
 * whitespace and trailing commas are ignored, so formatting is free.
 */
function flat(code: string): string {
  return code
    .replace(/(^|[\s{])\/\*[\s\S]*?\*\//g, "$1")
    .replace(/(^|\s)\/\/.*$/gm, "$1")
    .replace(/\s+/g, "")
    .replace(/,([)\]}])/g, "$1");
}

// The shared-agent code is checked as one text with AppShell, so a call added
// in any of these files is counted.
// Running code comes before the code that receives and starts jobs.
const source = [
  agentShare,
  agentJobDesk,
  agentExecutor,
  agentJobIntake,
  agentDispatch,
  agentSpeech,
  agentPresence,
  agentAnnouncements,
  agentPresenceLib,
  agentRosterLib,
  agentRoster,
  roomCatalog,
  uiSounds,
  roomNotices,
  typing,
  peerMessages,
  raw,
]
  .map(flat)
  .join("");

/** Bracketed text that follows each occurrence of `marker` in `text`. */
function blocksAfter(marker: string, text = source): string[] {
  const wanted = flat(marker);
  const blocks: string[] = [];
  let from = text.indexOf(wanted);
  while (from >= 0) {
    const start = from + wanted.length - 1;
    let depth = 0;
    let end = start;
    do {
      if ("([{".includes(text[end])) depth += 1;
      if (")]}".includes(text[end])) depth -= 1;
      end += 1;
    } while (depth > 0 && end < text.length);
    blocks.push(text.slice(start, end));
    from = text.indexOf(wanted, start + 1);
  }
  return blocks;
}

function only(marker: string, text = source): string {
  const blocks = blocksAfter(marker, text);
  expect(blocks, marker).toHaveLength(1);
  return blocks[0];
}

const count = (text: string, part: string) => text.split(flat(part)).length - 1;

/** The parts occur in `text`, in this order. */
function expectOrder(text: string, parts: string[]) {
  let at = -1;
  for (const part of parts) {
    const next = text.indexOf(flat(part), at + 1);
    expect(next, part).toBeGreaterThan(at);
    at = next;
  }
}

describe("agent job provenance wiring", () => {
  it("passes the running job's lineage to the runner", () => {
    expect(only("runAgentJobForConnection(")).toContain(
      flat(`, provenance: lineage.provenance, jobId: job.jobId,
        ownerTyped: isOwnerTyped(lineage) }`),
    );
    expect(only("startAgentJob(")).toContain(flat("(job, lineage, {"));
    expect(blocksAfter(".rememberOwn(")).toEqual([
      flat("(job, lineage.provenance)"),
    ]);
  });

  it("gates the MCP tools on the job's own provenance", () => {
    const run = only("const executeAgentJob = useCallback(");
    expect(run).toContain(flat("claudeCode ? [] : mcpConnectionsForJob(loadConnections(), local, crewRef.current.id)"));
  });

  it("keeps the owner name a job was accepted under until it is answered", () => {
    expect(only("const receiveAgentJob = useCallback(")).toContain(
      flat("const selfName = sessionRef.current.displayName;"),
    );
    expect(blocksAfter("executeAgentJob(")).toEqual([
      flat("(job, lineage, selfName, work)"),
    ]);
    // Running and accepting resolve the same way.
    expect(blocksAfter("resolveJobConnection(")).toEqual([
      flat("(job, lineage, selfName)"),
      flat("(job, lineage, selfName)"),
    ]);
    // Marked as run here once accepted, and only then.
    expect(blocksAfter(".markRunHere(")).toEqual([
      flat("(job.jobId, selfName)"),
    ]);
    const results = blocksAfter("buildCrewAgentResult(");
    expect(results).toHaveLength(2); // the answer, and a fixed refusal text
    for (const result of results) {
      expect(result).toContain(flat("owner: selfName,"));
    }
    expect(only("const resolveJobConnection = useCallback(")).toContain(
      flat(`local: isLocalLineage(lineage), typed: isOwnerTyped(lineage),
        selfName,`),
    );
    expect(count(source, "resolveAgentJobConnection(")).toBe(1);
  });

  it("treats every job from the bridge as remote", () => {
    const handler = only("onAgentJob: (job, uuid) => {");
    expect(handler).toContain(flat("ledger.acceptPeer(job, channelId)"));
    expect(blocksAfter("receiveAgentJob(")).toEqual([
      flat('(accepted, { provenance: "remote", rootId }, versionGate, uuid)'),
    ]);
    expect(count(source, '"remote"')).toBe(1);
    // The root is made here, never read from the message, and given back
    // when the request was not accepted.
    expectOrder(handler, [
      "ledger.isOwn(job.jobId)",
      "ledger.acceptPeer(job, channelId)",
      // The connection the job arrived on, never a field of the job.
      "versionTracker.gateAgentJob(uuid, (versionGate) => {",
      "const rootId = remoteJobLimiter.openRoot();",
      `if (!deps.receiveAgentJob(accepted, { provenance: "remote", rootId },
        versionGate, uuid)) {`,
      "remoteJobLimiter.closeRoot(rootId);",
    ]);
    expect(count(source, ".openRoot()")).toBe(1);
  });

  it('uses the local lineage only for user actions', () => {
    const localCalls = blocksAfter("dispatchAgentJob(").filter((args) =>
      args.includes("LOCAL_LINEAGE"),
    );
    expect(localCalls).toEqual([
      flat(`(LOCAL_LINEAGE, agent, prompt,
        owner || sessionRef.current.displayName)`),
    ]);
    // One import in each of the two files that call, then only these calls;
    // no hand-written "local" anywhere.
    // The one other user action: a picture bot named in a typed message.
    expect(count(source, "startImageMention(LOCAL_LINEAGE,")).toBe(1);
    expect(count(source, "LOCAL_LINEAGE")).toBe(2 + localCalls.length);
    expect(count(source, '"local"')).toBe(0);
  });
});

describe("version check of requests from others", () => {
  it("refuses before anything is reserved, queued or relayed", () => {
    expectOrder(only("const receiveAgentJob = useCallback("), [
      "acceptAgentJob(job, lineage, versionGate, {",
      "refuseAgentJob(job, conn, selfName, reason, connection)",
      "if (!accepted) return false;",
      "agentQueueRef.current.add(",
    ]);
    expect(count(source, ".gateAgentJob(")).toBe(1);
  });

  it("answers a refused request with a fixed text, unspoken", () => {
    const body = only("const refuseAgentJob = useCallback(");
    expect(body).toContain(flat("if (!channelId || !allowRefusal(reason, connection ?? \"\")) return;"));
    // Both kinds are throttled.
    expect(source).toContain(
      flat(`return reason === "ended" || reason === "closed"
        ? allowWorkRefusal(\`\${reason} \${connection}\`)
        : allowVersionRefusal(connection);`),
    );
    expect(body).toContain("text:AGENT_REFUSAL_TEXT[reason]");
    expect(body).not.toContain("appendAgentResult(");
  });

  it("learns versions from the connection and forgets them with it", () => {
    expect(source).toContain(
      flat("onPeerData: (uuid, data) => versionTracker.receive(uuid, data),"),
    );
    expect(only("onPeers: (next: VdoPeer[]) => {")).toContain(
      "versionTracker.setPeers(next);",
    );
    expect(only("onJoinedRoom: () => {")).toContain("versionTracker.rejoined();");
  });
});

describe("requests from others and leaving the crew", () => {
  it("ends them when the shell unmounts, and not on a remount", () => {
    expect(source).toContain(
      flat(`const inCrewRef = useRef(true);
      useEffect(() => {
        inCrewRef.current = true;
        return () => { inCrewRef.current = false; };
      }, []);`),
    );
    // Nothing else, such as a room change, ends them.
    expect(count(source, "inCrewRef.current = false")).toBe(1);
  });
});

describe("limits on requests from others", () => {
  it("dedupes, resolves and admits a job before queueing it", () => {
    expectOrder(only("const receiveAgentJob = useCallback("), [
      // acceptAgentJob runs these in this order (see agentJobAuth.test.ts).
      "agentJobDedupeRef.current.add(jobId)",
      "resolveJobConnection(job, lineage, selfName)",
      "admit: admitJob",
      "if (!accepted) return false;",
      "markRunHere(job.jobId, selfName)",
      "agentQueueRef.current.add(isLocalLineage(lineage),",
      "jobStarted(lineage);",
      "executeAgentJob(job, lineage, selfName, work)",
    ]);
  });

  it("never limits the owner's own jobs", () => {
    for (const name of ["admitJob"]) {
      expectOrder(only(`const ${name} = useCallback(`), [
        "if (isLocalLineage(lineage)) return true;",
        "remoteJobLimiter.",
      ]);
    }
    expect(only("const jobStarted = useCallback(")).toContain(
      flat("if (!isLocalLineage(lineage)) remoteJobLimiter.started();"),
    );
  });

  it("reports a limit through both throttles", () => {
    const body = only("const reportJobLimit = useCallback(");
    expect(body).toContain(flat("if (allowLimitNotice()) setMediaNotice("));
    expect(body).toContain(flat('if (allowLimitStatus()) { sendAgentStatus("error",'));
  });
});

describe("agent job addressing", () => {
  it("sends an Ask to the chosen owner", () => {
    expect(count(source, "onAsk={(agent, prompt, owner) =>")).toBe(1);
  });

  it("files a job under its originating channel when it has one", () => {
    const dispatch = only("const dispatchAgentJob = useCallback(");
    expect(dispatch).toContain(
      flat("channelId: channelIdRef.current ?? undefined,"),
    );
    expect(count(dispatch, "channelIdRef.current")).toBe(1);
  });
});

describe("crew edits", () => {
  it.each(["receiveRoomCatalog"])(
    "%s lets the next edit in the same tick build on it",
    (name) => {
      expectOrder(only(`const ${name} = useCallback(`), [
        "crewRef.current = nextCrew;",
        "onUpdateCrew(nextCrew);",
      ]);
    },
  );

  it("keeps a new or deleted room when a catalog arrives before the render", () => {
    expectOrder(only("const persistCustomChannels = useCallback("), [
      "customChannelsRef.current = next;",
      "crewRef.current = nextCrew;",
      "onUpdateCrew(nextCrew);",
    ]);
    // Built on the newest list, not on the one of the last render.
    const lists = blocksAfter("persistCustomChannels(");
    expect(lists).toEqual([
      flat("([...custom, channel])"),
      flat("(customChannelsRef.current.filter((c) => c.id !== id))"),
    ]);
    expect(only("const createRoom = useCallback(")).toContain(
      flat("const custom = customChannelsRef.current;"),
    );
  });
});

describe("chat callbacks", () => {
  // The bridge effect depends on these: a new identity on an ordinary render
  // would tear down and rebuild the call.
  const stable = [
    "sendToRoom",
    "bridgeRef",
    "bumpUnread",
    "channelIdRef",
    "chatIdRef",
    "crewRef",
    "markChannelRead",
    "onHeardInRoom",
    "sessionRef",
    "setChatMessages",
  ];
  it.each([
    ["useChatStore", "appendChat", chatStore],
    ["useChatStore", "replaceChatImage", chatStore],
    ["useChatStore", "upgradeChatUid", chatStore],
    ["useChatStore", "markChannelRead", chatStore],
    ["useChatStore", "bumpUnread", chatStore],
    ["useChatSync", "requestChatSync", chatSync],
    ["useChatSync", "receiveChatSync", chatSync],
  ])("%s keeps %s stable", (_file, name, text) => {
    const start = text.indexOf(`const ${name} = useCallback(`);
    expect(start).toBeGreaterThan(-1);
    const block = text.slice(start, text.indexOf("\n  );", start) + 1 || undefined);
    const inline = text.slice(start).match(/^[\s\S]*?\n {2}\}, \[([^\]]*)\]\);/);
    const lists = [...block.matchAll(/\n {4}\[([^\]]*)\],/g)];
    const deps = lists.at(-1)?.[1] ?? inline?.[1];
    expect(deps).toBeDefined();
    const names = (deps ?? "").split(",").map((d) => d.trim()).filter(Boolean);
    expect(names.filter((d) => !stable.includes(d))).toEqual([]);
  });
});

describe("chat stays in its room", () => {
  const shell = flat(raw);
  it("sends chat and pictures to the crew with their room, and typing to the room", () => {
    expect(shell).toContain("constsendToRoom=useCallback((data:Record<string,unknown>):number=>{consttargets=roomTargets(visibleHumanPeersRef.current,");
    const sending = shell + flat(typing);
    expect(sending).toContain("sendToCrew(channel.id,{crewChat:{text:trimmed,from,uid,channelId:channel.id}}");
    expect(sending).toContain("sendToCrew(channelId,{crewChatImage:{dataUrl,from,name,channelId,");
    expect(sending).toContain("sendToRoom({crewTyping:{");
    for (const kind of ["crewChat", "crewChatImage", "crewTyping"]) {
      expect(sending).not.toContain(`sendData:{${kind}:`);
    }
  });
  it("keeps the callback for people who just came in the same for the whole shell", () => {
    expect(shell).toMatch(/constonHeardInRoom=useCallback\(.*?\},\[\]\);/);
  });
  it("checks the room before showing or storing anything", () => {
    const entrance = flat(peerMessages);
    expect(entrance).toContain("onChat:(msg)=>{constnamed=msg.channelId;if(named&&named!==channelId){if(deps.roomIds().includes(named))keepElsewhere(msg,named);return;}if(!isFromThisRoom(msg))return;");
    expect(entrance).toContain("if(!isFromThisRoom(typing))return;");
  });
  it("shares what an outside AI says only when it is public", () => {
    expect(shell).toContain(flat("...(job.public ? {} : { private: true })"));
    expect(shell).toContain(flat("if (job.public) { sendToCrew(room, { crewChat: { text, from, uid: job.id, agent, channelId: room } }); }"));
    expect(shell).toContain(flat("if (firstTry && mayPublish) writeAiText(job, text);"));
  });
  it("records a command for one's own agent as private", () => {
    expect(shell).toContain("if(handleLocalModelChat(channel.id,trimmed,()=>record(true)))return;record(false);");
  });
});

describe("callbacks of the moved hooks", () => {
  // Also bridge effect dependencies. These stay the same for the whole shell.
  const stable = [
    "applyPeerVolumes",
    "bridgeRef",
    "channelsRef",
    "crewRef",
    "customChannelsRef",
    "desktop",
    "onUpdateCrew",
    "sendRoomCatalog",
    "sessionRef",
    "setCustomChannels",
    "visibleHumanPeersRef",
  ];
  it.each([
    ["usePeerVolumes", "applyPeerVolumes", peerVolumes],
    ["usePeerVolumes", "reapplyPeerVolumes", peerVolumes],
    ["useRoomCatalog", "sendRoomCatalog", roomCatalog],
    ["useRoomCatalog", "receiveRoomCatalog", roomCatalog],
    ["useRoomCatalog", "announceRoomCatalog", roomCatalog],
    ["useRoomNotices", "notify", roomNotices],
  ])("%s keeps %s stable", (_file, name, text) => {
    const block = only(`const ${name} = useCallback(`, flat(text));
    const deps = block.match(/,\[([^[\]]*)\]\)$/);
    expect(deps).not.toBeNull();
    const names = (deps?.[1] ?? "").split(",").filter(Boolean);
    expect(names.filter((d) => !stable.includes(d))).toEqual([]);
  });
});

describe("chat ids", () => {
  it("counts up from the stored history of a channel that is not open", () => {
    const store = flat(chatStore);
    expectOrder(only("const appendChat = useCallback(", store), [
      "const existing = visible ? [] : loadChatHistory(storageKey);",
      "nextChatEntryId(chatIdRef.current, existing)",
    ]);
    for (const text of [source, store, flat(chatSync)]) {
      expect(count(text, "chatIdRef.current += 1")).toBe(0);
    }
  });
});

describe("whisper wiring", () => {
  it("opens one inbox per shell and closes it on unmount", () => {
    const [effect] = blocksAfter("useEffect(").filter((body) =>
      body.includes("createWhisperInbox("),
    );
    expect(effect).toContain(flat("return () => { off?.(); inbox.close();"));
    expect(effect).toMatch(/,\[desktop\]\)$/);
    expect(count(source, "createWhisperInbox(")).toBe(1);
  });

  it("publishes only whispers that arrived in this crew", () => {
    expect(count(source, "if (job.public && channelId && mayPublish)")).toBe(1);
    const at = (part: string) => source.indexOf(flat(part));
    expect(at("if (image && !mayPublish)")).toBeGreaterThan(0);
    expect(at("if (image && !mayPublish)")).toBeLessThan(
      at("sendChatImage(dataUrl, name, aiImage"),
    );
    // Whispers that were already waiting have an unknown origin.
    expect(count(source, "jobs.forEach((job) => receive(job, false))")).toBe(1);
    expect(count(source, "onWhisperJob?.((job) => receive(job, true))")).toBe(1);
  });

  it("hands the sound to the speech, and rings by itself only without it", () => {
    const body = only(
      "const playWhisper: WhisperPlay = async (job, { firstTry, mayPublish, isOpen }) => {",
    );
    expect(count(body, "speakAuto(text, false, whisperCue)")).toBe(2);
    expect(count(body, "text, whisperCue)")).toBe(1);
    expect(count(body, 'playSound("whisper")')).toBe(1);
    expect(body).toContain(flat("const silent = image || !findReadyTtsConnection(); const now = Date.now(); if (silent && firstTry &&"));
  });

  it("starts nothing for a closed shell", () => {
    // After decoding an image, and before the private fallback.
    expect(count(source, 'if (!isOpen()) return "unheard";')).toBe(1);
    expect(count(source, "if (!res.ok && isOpen())")).toBe(1);
  });
});

describe("agent result wiring", () => {
  it("validates a peer result before deduping and showing it", () => {
    const body = only("const receiveAgentResult = useCallback(");
    expectOrder(body, [
      "placePeerAgentResult(result, {",
      "if (!placement) return;",
      "agentResultDedupeRef.current.add(agentResultKey(result))",
      "appendAgentResult(result, placement)",
    ]);
    expect(blocksAfter("placePeerAgentResult(")).toEqual([
      flat(`(result, {
        known: agentJobLedgerRef.current.get(result.jobId),
        ranHereAs: agentJobLedgerRef.current.ranHereAs(result.jobId),
        selfName: sessionRef.current.displayName,
        currentChannelId,
        claimedOwner,
      })`),
    ]);
    expect(blocksAfter("receiveAgentResult(")).toEqual([
      flat("(result, channelId, claimedOwner)"),
    ]);
    expect(count(source, "placeOwnAgentResult(")).toBe(1);
  });

  it("speaks only for results executed here", () => {
    expect(only("const appendAgentResult = useCallback(")).toContain(
      flat(`if (executedHere) {
        agentSpeechRef.current?.(result);
      }`),
    );
    expect(count(source, "agentSpeechRef.current?.(")).toBe(1);
  });
});

describe("microphone privacy", () => {
  it("turns the mic on only from the talk action", () => {
    // Every setMicEnabled turns the mic off (leave, join, guard-fallback)
    // except the single one in the explicit talk action.
    expect(blocksAfter("setMicEnabled(")).toEqual([
      "(false)", // leave
      "(false)", // join
      "(false)", // stopUnprotectedMic
      "(true)", // enableMicForTalk
    ]);
    const enable = only("const enableMicForTalk = (): boolean => {");
    expect(enable).toContain("setMicEnabled(true)");
    expect(enable).toContain("setMicMuted(false)");
    expect(count(source, "setMicMuted(false)")).toBe(1);
    expect(source.match(/prefsRef\.current\.micMuted=[^=;]+/g)).toEqual(
      ["true", "true", "next", "false"].map(
        (value) => `prefsRef.current.micMuted=${value}`,
      ),
    );
  });

  it("goes live only from the mic toggle and hold-to-talk", () => {
    const toggle = only("const toggleMic = () => {");
    const hold = only("const startHoldTalk = () => {");
    const release = only("const endHoldTalk = () => {");
    expect(count(source, "enableMicForTalk()")).toBe(2);
    expect(count(toggle, "enableMicForTalk()")).toBe(1);
    expect(count(hold, "enableMicForTalk()")).toBe(1);
    expect(blocksAfter("applyMicMuted(")).toHaveLength(3);
    expect(blocksAfter("applyMicMuted(", toggle)).toEqual(["(!micMuted)"]);
    expect(blocksAfter("applyMicMuted(", hold)).toEqual(["(false)"]);
    expect(blocksAfter("applyMicMuted(", release)).toEqual(["(true)"]);
  });

  it("sends the guest only the user's current mute state", () => {
    expect(blocksAfter("bridgeRef.current?.setMicMuted(")).toEqual([
      "(prefsRef.current.micMuted)", // applyMicState, after a (re)join
      "(next)", // applyMicMuted
    ]);
    expect(count(source, ".setMicMuted(")).toBe(2);
    expect(count(source, "{ mic:")).toBe(0);
  });

  it("starts every guest muted, whatever the current mute state", () => {
    // One builder, in guestUrl.ts; its test pins the start-muted address.
    expect(only("buildVdoUrl(", flat(guestUrlLib))).toContain("startMuted:true");
    expect(count(source, "buildVdoUrl(")).toBe(0);
    const urls = blocksAfter("guestUrl(");
    expect(urls).toHaveLength(3); // pop-out, pop-out rebuild, inline
    // Reading the mute state here would reload the guest on every toggle.
    for (const args of [...urls, only("const guestSettings = useMemo<GuestSettings | null>(")]) {
      expect(args).not.toContain("micMuted");
    }
  });

  it("restores the mute state when a guest has joined", () => {
    expect(only("onJoinedRoom: () => {")).toContain("applyMicState();");
    // Fallback when the joined event was missed.
    expect(only("onPeers: (next: VdoPeer[]) => {")).toContain(
      flat("if (!micStateApplied) applyMicState();"),
    );
    expect(only("onLevels: (next: Record<string, number>) => {")).toContain(
      flat("if (!micStateApplied) applyMicState();"),
    );
  });

  it("restores the mute state again after the guest is reloaded in place", () => {
    const wired = [
      `const rearmMicState = () => {
        micStateApplied = false;
        micGuardRef.current?.pageChanging();
        bridgeRef.current?.resetPeers();
      };`,
      'addEventListener("load", onGuestLoad)',
      "useEffect(() => { rearmMicStateRef.current?.(); }, [iframeSrc]);",
    ];
    expect(wired.map((part) => count(source, part))).toEqual([1, 1, 1]);
  });

  it("limits the wait for a popped guest, which has no load event", () => {
    expect(source).toContain(
      flat("if (opened) { micGuardRef.current?.pageLoaded();"),
    );
    expect(source).toContain(
      flat("if (stagePopped) guard.pageLoaded(); else guard.pageChanging();"),
    );
  });

  it("tells the user again when a mic turned back on loses its guard", () => {
    expect(only("const enableMicForTalk = (): boolean => {")).toContain(
      flat("micGuardWarnedRef.current = false;"),
    );
  });

  it("guards every page of the guest and stops a mic it cannot guard", () => {
    expect(only("const onGuestLoad = () => {")).toContain(
      flat("micStateApplied = false; micGuardRef.current?.pageLoaded();"),
    );
    expect(only("const applyMicState = () => {")).toContain(
      "micGuardRef.current?.pageJoined();",
    );
    // The guard learns the new state before the guest's own mute command.
    expectOrder(only("const applyMicMuted = (next: boolean) => {"), [
      "prefsRef.current.micMuted = next;",
      "micGuardRef.current?.sync();",
      "bridgeRef.current?.setMicMuted(next);",
    ]);
    expectOrder(only("const stopUnprotectedMic = () => {"), [
      "setMicEnabled(false);",
      "repopStage({ micEnabled: false })",
      "setMediaNotice(",
    ]);
  });

  it("starts every join with mic and camera off", () => {
    const body = only("const joinChannel = useCallback(");
    expect(body).toContain(flat("setMicEnabled(false); setCamEnabled(false);"));
    expect(body).toContain("setMicMuted(true);");
  });
});

describe("device switching", () => {
  it("sends VDO a list position, never a raw deviceId", () => {
    // Every live-switch resolves the position with vdoDeviceIndex and sends
    // the number; no changeAudioDevice/changeVideoDevice ever carries a
    // deviceId string.
    // selectMic, selectCam, onDevices (applySelection + camera effective +
    // camera preferred).
    expect(count(source, "vdoDeviceIndex(")).toBe(5);
    expect(count(source, "[command]: index")).toBe(1); // mic re-apply
    expect(count(source, "changeVideoDevice: index")).toBe(3); // selectCam + 2 reconnect
    expect(count(source, "changeAudioDevice: index")).toBe(1); // selectMic
    // No command ever carries a raw deviceId.
    expect(count(source, "changeAudioDevice: deviceId")).toBe(0);
    expect(count(source, "changeVideoDevice: deviceId")).toBe(0);
    expect(count(source, "changeVideoDevice: effective.deviceId")).toBe(0);
    expect(count(source, "changeVideoDevice: preferred.deviceId")).toBe(0);
  });

  it("never turns an off mic or camera on when switching device", () => {
    const selectMic = only("const selectMic = useCallback(");
    expect(selectMic).toContain("prefsRef.current.micEnabled");
    const selectCam = only("const selectCam = useCallback(");
    expect(selectCam).toContain("prefsRef.current.camEnabled");
    // The reconnect re-apply is gated on the device actually being on.
    expect(only("onDevices: (all: VdoDevice[]) => {")).toContain(
      flat("deviceIsOn &&"),
    );
  });
});

describe("joining the channel you are already in", () => {
  it("returns before touching the live connection", () => {
    expectOrder(only("const joinChannel = useCallback("), [
      "(next: Channel) => { if (channelIdRef.current === next.id) return;",
      "teardownBridge();",
    ]);
  });
});

describe("a flood of chat from one member", () => {
  it("counts every copy that comes in, except our own echo", () => {
    const code = only("onChat: (msg) => {");
    const at = ["isFromThisRoom(msg)", "chatEcho.isOwnEcho(", "chatLimits.mayShow(msg)", "chatEcho.receive(", "appendChat("].map((call) => code.indexOf(flat(call)));
    expect(at).not.toContain(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });
});

describe("work repeated on every render", () => {
  it("keeps the level state when a loudness message changes nothing", () => {
    expect(only("onLevels: (next: Record<string, number>) => {")).toContain(
      flat("levelStore.set((prev) => mergeLevels(prev, next));"),
    );
  });

  it("renders only the meters for a sound level, not the whole shell", () => {
    expect(raw.includes("const [levelStore] = useState(createLevelStore);")).toBe(true);
    expect(raw.includes("levelStore.get(")).toBe(false);
  });

  it("does not decrypt keys while listing the sidebar agents", () => {
    const loop = only("for (const conn of localAgentConnections) {");
    expect(loop).toContain("idsWithSecret.has(conn.id)");
    expect(loop).not.toContain("getSecret(");
  });

  it("does not rely on those renders to end a speaking highlight", () => {
    for (const file of [controlBar, sidebarMembers]) {
      expect(file).toContain("useSpeakingHold(");
      expect(file).not.toContain("Date.now(");
    }
  });

  it("re-checks the age of peer agents in a quiet room", () => {
    expect(only("window.setInterval(() => setFreshnessTick(")).toBe("((n)=>n+1)");
  });
});

describe("desktop bridge", () => {
  it("feeds the hooks the one desktop bridge of this window", () => {
    expect(count(source, "const desktop = useMemo(() => getDesktop(), []);")).toBe(1);
  });
});

describe("agent callbacks", () => {
  // The bridge effect depends on receiveAgentJob, receiveAgentResult and
  // sendAgentStatus, so they and everything they are built from must keep
  // their identity across ordinary renders.
  it.each([
    ["sendAgentStatus", ["bridgeRef", "sessionRef"]],
    ["playSound", []],
    ["whisperCue", []],
    ["handleAgentSpeech", ["speakAuto", "speakPublic", "playSound", "whisperCue", "channelIdRef", "crewRef"]],
    ["appendAgentResult", ["appendChat"]],
    ["resolveJobConnection", ["agentShareRef", "crewRef"]],
    ["reportJobLimit", ["sendAgentStatus", "setMediaNotice"]],
    ["admitJob", ["reportJobLimit"]],
    ["jobStarted", []],
    ["jobDropped", []],
    [
      "executeAgentJob",
      [
        // One set of questions for the whole shell (useToolQuestions).
        "askTool",
        "agentJobLedgerRef",
        "agentResultDedupeRef",
        "appendAgentResult",
        "channelIdRef",
        "crewRef",
        "inCrewRef",
        "resolveJobConnection",
        "sendAgentStatus",
        "setMediaNotice",
        "shareResult",
      ],
    ],
    ["refuseAgentJob", ["agentResultDedupeRef", "appendChat", "shareResult"]],
    [
      "dispatchAgentJob",
      [
        "agentJobLedgerRef",
        "bridgeRef",
        "channelIdRef",
        "receiveAgentJob",
        "sessionRef",
        "setMediaNotice",
      ],
    ],
    [
      "receiveAgentJob",
      [
        "admitJob",
        "agentJobDedupeRef",
        "agentJobLedgerRef",
        "agentQueueRef",
        "executeAgentJob",
        "inCrewRef",
        "jobDropped",
        "jobStarted",
        "refuseAgentJob",
        "resolveJobConnection",
        "sessionRef",
      ],
    ],
    [
      "receiveAgentResult",
      [
        "agentJobLedgerRef",
        "agentResultDedupeRef",
        "appendAgentResult",
        "sessionRef",
      ],
    ],
  ])("keeps %s stable", (name, stable) => {
    const block = only(`const ${name} = useCallback(`);
    const list = block.match(/\[([^[\]]*)\]\)$/);
    expect(list, `${name} dependency list`).not.toBeNull();
    const deps = (list?.[1] ?? "").split(",").filter(Boolean);
    expect(deps.filter((d) => !stable.includes(d))).toEqual([]);
  });

  it("takes the hook results apart instead of depending on them", () => {
    for (const hook of [
      "useAgentShare(crew.id);",
      "useAgentJobDesk({",
      "useAgentExecutor({",
      "useAgentJobIntake({",
      "useAgentDispatch({",
      "useAgentPresence();",
      "useAgentRoster({",
    ]) {
      expect(count(source, `} = ${hook}`), hook).toBe(1);
    }
  });
});

describe("ending work and closed agents", () => {
  it("checks whether others are turned away before anything is queued", () => {
    const body = only("const receiveAgentJob = useCallback(");
    expectOrder(body, [
      "resolveJobConnection(job, lineage, selfName)",
      "closed: () => agentWork.refusesOthers()",
      "admit: admitJob",
      "agentWork.add({",
      "agentQueueRef.current.add(",
      "if (!work.start()) return;",
    ]);
  });

  it("lets only the owner's buttons end or reopen", () => {
    for (const call of [".endNow()", ".endAfterQueue()", ".openAgain()"]) {
      expect(count(source, call), call).toBe(0);
      expect(count(flat(agentWorkLine), call), call).toBe(1);
    }
    expect(count(source, "<AgentWorkLine/>")).toBe(1);
  });

  it("hands the run's stop signal to the runner and checks it after", () => {
    const run = only("const executeAgentJob = useCallback(");
    expectOrder(run, [
      "work.signal.throwIfAborted();",
      "signal: work.signal",
      "await abortable(run, work.signal)",
      "if (abandoned()) return;",
      "if (work.signal.aborted)",
      "buildCrewAgentResult(",
    ]);
  });

  it("stops peers' work when the shell unmounts, not on a remount", () => {
    expect(count(source, "useEffect(() => () => sweepWhenLeft(inCrewRef), []);")).toBe(1);
  });
});

describe("stage call safety", () => {
  const between = (start: string, end: string) => {
    const code = flat(raw);
    const from = code.indexOf(flat(start));
    const to = code.indexOf(flat(end), from);
    expect(from).toBeGreaterThan(-1);
    expect(to).toBeGreaterThan(from);
    return code.slice(from, to);
  };
  const micWrites = /setMic|applyMicMuted|enableMicForTalk|micEnabled=|micMuted=/;

  it("a new name reaches the popped-out call too", () => {
    expect(between("const renameName", "const handleSignOut")).toContain(
      flat("if (stagePopped) void repopStage({ displayName: next.displayName });"),
    );
    expect(between("const repopStage", "await desktop.closeStage()")).toContain(
      flat("displayName: overrides.displayName ?? session.displayName"),
    );
  });

  it("a refused camera and late camera counts leave the mic alone", () => {
    expect(between("const toggleCam = () =>", "const renameName")).not.toMatch(micWrites);
    expect(
      between("capNoticeArmedForRef.current !== channel.id", "const stopUnprotectedMicRef"),
    ).not.toMatch(micWrites);
  });

  it("the call is hung up only after the pop-out was accepted", () => {
    const code = between("const toggleStage =", "const rearmMicStateRef");
    expect(code.indexOf("openStage(")).toBeGreaterThan(-1);
    expect(code.indexOf("hangup()")).toBeGreaterThan(code.indexOf("if(!opened)"));
    expect(code).toContain(flat("Couldn't open the pop-out."));
  });

  it("an AFK room's bridge refuses capture commands, inline and popped", () => {
    const code = flat(raw);
    expect(code).toContain(flat('const capture = { noCapture: channel.mode === "idle" }'));
    expect(code).toContain(flat("handlers, capture)"));
    expect(code).toContain(flat("createVdoBridge(iframe, handlers, capture)"));
  });
});

describe("the entrance for messages from others", () => {
  it("is the only place that handles them, with live values", () => {
    const shell = flat(raw);
    const deps = only("createPeerMessageHandlers({", shell);
    for (const part of [
      "channelId: channel.id,",
      "selfName: () => sessionRef.current.displayName,",
      "crewId: () => crewRef.current.id,",
      "roomMembers: () => roomLookupRef.current,",
      "jobLedger: () => agentJobLedgerRef.current,",
    ]) {
      expect(deps).toContain(flat(part));
    }
    // A handler written here as well would replace the checked one.
    for (const name of [
      "onChat",
      "onTyping",
      "onChatSync",
      "onPeerData",
      "onAgentJob",
      "onAgentResult",
      "onAgentStatus",
      "onCrewRooms",
    ]) {
      expect(count(shell, `${name}:`), name).toBe(0);
    }
  });
});

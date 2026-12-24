import { describe, expect, it } from "vitest";
import raw from "./AppShell.tsx?raw";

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

const source = flat(raw);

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

function only(marker: string): string {
  const blocks = blocksAfter(marker);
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
  it("passes the running job's provenance to relays, chain steps and the runner", () => {
    expect(only("relayAgentChat(")).toContain(flat("{ job, provenance, message,"));
    expect(blocksAfter("executeAgentJobSelf(")).toEqual([
      flat("(job: CrewAgentJob, provenance: AgentJobProvenance, selfName: string)"),
      flat("(next, provenance, selfName)"),
    ]);
    expect(only("await runAgentJobForConnection(")).toContain(
      flat(", provenance }"),
    );
    expect(only("startAgentJob(")).toContain(flat("(job, provenance, {"));
    expect(blocksAfter(".rememberOwn(")).toEqual([
      flat("(next, provenance)"),
      flat("(job, provenance)"),
    ]);
  });

  it("keeps the owner name a job was accepted under until it is answered", () => {
    expect(only("const receiveAgentJob = useCallback(")).toContain(
      flat("const selfName = sessionRef.current.displayName;"),
    );
    expect(blocksAfter("executeAgentJob(")).toEqual([
      flat("(job, provenance, selfName)"),
    ]);
    // Running, continuing a chain and accepting all resolve the same way.
    expect(blocksAfter("claimAgentJob(")).toEqual([
      flat("(job, provenance, selfName)"),
      flat("(next, provenance, selfName)"),
      flat("(job, provenance, selfName)"),
    ]);
    expect(only("buildCrewAgentResult(")).toContain(flat("owner: selfName,"));
    const claim = only("const claimAgentJob = useCallback(");
    expect(claim).toContain(flat('local: provenance === "local", selfName,'));
    expect(claim).toContain(flat("markRunHere(job.jobId, selfName)"));
    expect(count(source, "resolveAgentJobConnection(")).toBe(1);
  });

  it("treats every job from the bridge as remote", () => {
    const handler = only("onAgentJob: (job: CrewAgentJob) => {");
    expect(handler).toContain(flat("ledger.acceptPeer(job, channel.id)"));
    expect(blocksAfter("receiveAgentJob(")).toEqual([
      flat('(accepted, "remote")'),
    ]);
    expect(handler).toContain(flat('receiveAgentJob(accepted, "remote")'));
  });

  it('uses the literal "local" only for user actions', () => {
    const localCalls = blocksAfter("dispatchAgentJob(").filter((args) =>
      args.includes('"local"'),
    );
    expect(localCalls).toEqual([
      flat('("local", agent, prompt, chainStep, true, targetOwner)'),
      flat(`("local", agent, prompt, undefined, false,
        owner || sessionRef.current.displayName)`),
    ]);
    const checks = count(source, 'provenance === "local"');
    expect(checks).toBe(2);
    expect(count(source, '"local"')).toBe(localCalls.length + checks);
  });
});

describe("agent job addressing", () => {
  it("sends an Ask to the chosen owner", () => {
    expect(count(source, "onAsk={(agent, prompt, owner) =>")).toBe(1);
  });

  it("files a job under its originating channel when it has one", () => {
    const dispatch = only("const dispatchAgentJob = useCallback(");
    expect(dispatch).toContain(
      flat("const channelId = context?.channelId ?? channelIdRef.current;"),
    );
    expect(count(dispatch, "channelIdRef.current")).toBe(1);
  });
});

describe("crew edits", () => {
  it.each(["receiveRoomCatalog", "updateRoomProject"])(
    "%s lets the next edit in the same tick build on it",
    (name) => {
      expectOrder(only(`const ${name} = useCallback(`), [
        "crewRef.current = nextCrew;",
        "onUpdateCrew(nextCrew);",
      ]);
    },
  );
});

describe("chat ids", () => {
  it("counts up from the stored history of a channel that is not open", () => {
    expectOrder(only("const appendChat = useCallback("), [
      "const existing = visible ? [] : loadChatHistory(storageKey);",
      "nextChatEntryId(chatIdRef.current, existing)",
    ]);
    expect(count(source, "chatIdRef.current += 1")).toBe(0);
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
      })`),
    ]);
    expect(blocksAfter("receiveAgentResult(")).toEqual([
      flat("(result, channel.id)"),
    ]);
    expect(count(source, "placeOwnAgentResult(")).toBe(1);
  });

  it("chimes and speaks only for results executed here", () => {
    expect(only("const appendAgentResult = useCallback(")).toContain(
      flat(`if (executedHere) {
        playSound("whisper");
        agentSpeechRef.current?.(result);
      }`),
    );
    expect(count(source, "agentSpeechRef.current?.(")).toBe(1);
  });
});

describe("microphone privacy", () => {
  it("turns the mic on only from the talk action", () => {
    expect(blocksAfter("setMicEnabled(")).toEqual([
      "(false)", // leave
      "(false)", // join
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
    const urls = blocksAfter("buildVdoUrl(");
    expect(urls).toHaveLength(3); // pop-out, pop-out rebuild, inline
    for (const args of urls) {
      expect(args).toContain("startMuted:true");
      // Reading the mute state here would reload the guest on every toggle.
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
      "const rearmMicState = () => { micStateApplied = false; };",
      'addEventListener("load", rearmMicState)',
      "useEffect(() => { rearmMicStateRef.current?.(); }, [iframeSrc]);",
    ];
    expect(wired.map((part) => count(source, part))).toEqual([1, 1, 1]);
  });

  it("starts every join with mic and camera off", () => {
    const body = only("const joinChannel = useCallback(");
    expect(body).toContain(flat("setMicEnabled(false); setCamEnabled(false);"));
    expect(body).toContain("setMicMuted(true);");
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

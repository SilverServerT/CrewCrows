import { describe, expect, it } from "vitest";
import {
  approvedKnowledge,
  approveKnowledge,
  approveOwnKnowledgeWrite,
  isKnowledgeFile,
  KNOWLEDGE_APPROVALS_KEY,
  knowledgeForJob,
  loadKnowledgeApprovals,
  needsKnowledgeReview,
  showHiddenCharacters,
} from "./knowledgeApproval";
import { KNOWLEDGE_AGENTS_FILE, KNOWLEDGE_FILE } from "./sharedKnowledge";

const ROOM = { crewId: "crew", channelId: "build" };

function fakeStorage(fail = false) {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (fail) throw new Error("quota");
      map.set(k, v);
    },
  };
}

describe("knowledge approvals", () => {
  it("stores the exact text per room and file", () => {
    const s = fakeStorage();
    const text = "  Notes with edges \r\n";
    expect(approveKnowledge(ROOM, KNOWLEDGE_FILE, text, s)).toBe(true);
    expect(approvedKnowledge(ROOM, KNOWLEDGE_FILE, s)).toBe(text);
    expect(approvedKnowledge(ROOM, KNOWLEDGE_AGENTS_FILE, s)).toBeUndefined();
    expect(
      approvedKnowledge({ ...ROOM, channelId: "other" }, KNOWLEDGE_FILE, s),
    ).toBeUndefined();
    expect(JSON.parse(s.map.get(KNOWLEDGE_APPROVALS_KEY)!)).toEqual({
      "crew:build": { [KNOWLEDGE_FILE]: text },
    });
  });

  it("only knows the two notes files", () => {
    const s = fakeStorage();
    expect(isKnowledgeFile("AGENTS.md")).toBe(true);
    expect(isKnowledgeFile("src/AGENTS.md")).toBe(false);
    expect(approveKnowledge(ROOM, "package.json", "x", s)).toBe(false);
    expect(s.map.size).toBe(0);
  });

  it("treats damaged storage as not approved and reports a failed save", () => {
    const s = fakeStorage();
    for (const raw of ["{", "[]", '{"crew:build":{"AGENTS.md":5}}', "null"]) {
      s.map.set(KNOWLEDGE_APPROVALS_KEY, raw);
      expect(approvedKnowledge(ROOM, KNOWLEDGE_AGENTS_FILE, s)).toBeUndefined();
    }
    s.map.set(
      KNOWLEDGE_APPROVALS_KEY,
      '{"crew:build":{"AGENTS.md":"ok","evil.md":"x"},"__proto__":{"AGENTS.md":"x"}}',
    );
    expect(loadKnowledgeApprovals(s)["crew:build"]).toEqual({
      "AGENTS.md": "ok",
    });
    expect(approveKnowledge(ROOM, KNOWLEDGE_FILE, "x", fakeStorage(true))).toBe(
      false,
    );
  });
});

describe("knowledgeForJob", () => {
  it("gives the owner's jobs the approved text, not the current file", () => {
    expect(
      knowledgeForJob({ local: true, current: "new", approved: "old" }),
    ).toEqual({ text: "old", unapproved: false });
    expect(
      knowledgeForJob({ local: true, current: null, approved: "old" }),
    ).toEqual({ text: "old", unapproved: false });
  });

  it("gives the owner's jobs nothing until notes were approved", () => {
    expect(
      knowledgeForJob({ local: true, current: "new", approved: undefined }),
    ).toEqual({ text: "", unapproved: true });
    expect(
      knowledgeForJob({ local: true, current: "  ", approved: undefined }),
    ).toEqual({ text: "", unapproved: false });
  });

  it("gives jobs from others the current file", () => {
    expect(
      knowledgeForJob({ local: false, current: "new", approved: "old" }),
    ).toEqual({ text: "new", unapproved: false });
    expect(
      knowledgeForJob({ local: false, current: null, approved: "old" }),
    ).toEqual({ text: "", unapproved: false });
  });
});

describe("approveOwnKnowledgeWrite", () => {
  const write = (
    s: ReturnType<typeof fakeStorage>,
    over: Partial<Parameters<typeof approveOwnKnowledgeWrite>[0]> = {},
  ) =>
    approveOwnKnowledgeWrite(
      {
        local: true,
        room: ROOM,
        path: KNOWLEDGE_FILE,
        base: "approved",
        content: "approved plus",
        ...over,
      },
      s,
    );

  it("approves the owner's own write that started from the approved text", () => {
    const s = fakeStorage();
    approveKnowledge(ROOM, KNOWLEDGE_FILE, "approved", s);
    expect(write(s)).toBe(true);
    expect(approvedKnowledge(ROOM, KNOWLEDGE_FILE, s)).toBe("approved plus");
  });

  it.each([
    ["a job of someone else", { local: false }],
    ["a write on top of unapproved text", { base: "changed by a peer" }],
    ["an unknown starting text", { base: null }],
    ["another file", { path: "README.md" }],
  ])("does not approve %s", (_name, over) => {
    const s = fakeStorage();
    approveKnowledge(ROOM, KNOWLEDGE_FILE, "approved", s);
    expect(write(s, over)).toBe(false);
    expect(approvedKnowledge(ROOM, KNOWLEDGE_FILE, s)).toBe("approved");
  });

  it("does not approve when nothing was approved before", () => {
    const s = fakeStorage();
    expect(write(s, { base: "" })).toBe(false);
    expect(approvedKnowledge(ROOM, KNOWLEDGE_FILE, s)).toBeUndefined();
  });
});

describe("review", () => {
  it("asks only when the file and the approved text differ", () => {
    expect(needsKnowledgeReview("a", "a")).toBe(false);
    expect(needsKnowledgeReview("b", "a")).toBe(true);
    expect(needsKnowledgeReview("b", undefined)).toBe(true);
    expect(needsKnowledgeReview("", "a")).toBe(true);
    expect(needsKnowledgeReview("", undefined)).toBe(false);
  });

  it("makes characters visible that could hide or reorder text", () => {
    expect(showHiddenCharacters("a\u202Eb\u200Bc\n\td\u0007")).toBe(
      "a\\u{202e}b\\u{200b}c\n\td\\u{7}",
    );
  });

  it("also spells out blank letters and hidden variation characters", () => {
    expect(showHiddenCharacters("a\u3164b\u{E0101}c\uFE01d\uFE0Fe")).toBe(
      "a\\u{3164}b\\u{e0101}c\\u{fe01}d\\u{fe0f}e",
    );
    expect(showHiddenCharacters("ok \u2764\uFE0F")).toBe("ok \u2764\uFE0F");
  });
});

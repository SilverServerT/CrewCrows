const test = require("node:test");
const assert = require("node:assert/strict");
const skillLibrary = require("./skillLibrary.cjs");

const SHA = "a".repeat(40);

function jsonResponse(status, value, headers = {}) {
  const body = typeof value === "string" ? value : JSON.stringify(value);
  return {
    status,
    ok: status >= 200 && status < 300,
    headers,
    text: async () => body,
  };
}

test("skill library constants match the v1 bounds", () => {
  assert.equal(skillLibrary.MAX_INDEX_BYTES, 262144);
  assert.equal(skillLibrary.MAX_SKILLS, 200);
  assert.equal(skillLibrary.MAX_SKILL_FILE_CHARS, 16000);
  assert.equal(skillLibrary.MAX_SKILL_FETCH_BYTES, 65536);
  assert.equal(skillLibrary.MAX_TOKEN_LENGTH, 500);
  assert.equal(skillLibrary.MAX_REPO_LENGTH, 201);
  assert.equal(skillLibrary.MAX_BRANCH_LENGTH, 128);
});

test("validateSkillRepo accepts owner/name and rejects unsafe values", () => {
  assert.deepEqual(skillLibrary.validateSkillRepo("  owner/my-skills "), {
    ok: true,
    repo: "owner/my-skills",
  });
  assert.equal(skillLibrary.validateSkillRepo("Owner.Name/repo_1").ok, true);
  const error = "Enter a GitHub repo like owner/my-skills.";
  const bad = [
    null,
    42,
    "",
    "   ",
    "owner",
    "owner/repo/extra",
    "owner /repo",
    "owner/repo name",
    ". /repo",
    "owner/.",
    "owner/..",
    "../repo",
    "owner/a..b",
    `${"a".repeat(101)}/repo`,
    `owner/${"b".repeat(101)}`,
  ];
  for (const value of bad) {
    const res = skillLibrary.validateSkillRepo(value);
    assert.equal(res.ok, false, `expected reject for ${String(value)}`);
    assert.equal(res.error, error);
  }
});

test("validateSkillBranch accepts branch names and rejects unsafe values", () => {
  for (const branch of ["main", "release/v1", "feature-x_1.2", " dev "]) {
    const res = skillLibrary.validateSkillBranch(branch);
    assert.equal(res.ok, true, `expected accept for ${branch}`);
  }
  assert.equal(skillLibrary.validateSkillBranch(" dev ").branch, "dev");
  const error = "Enter a branch name like main.";
  const bad = [
    null,
    "",
    "   ",
    "bad branch",
    "a..b",
    "/main",
    "main/",
    "a//b",
    "main\nnext",
    "x".repeat(129),
  ];
  for (const value of bad) {
    const res = skillLibrary.validateSkillBranch(value);
    assert.equal(res.ok, false, `expected reject for ${String(value)}`);
    assert.equal(res.error, error);
  }
});

test("validateSkillToken allows empty tokens and rejects malformed ones", () => {
  assert.deepEqual(skillLibrary.validateSkillToken(""), {
    ok: true,
    token: "",
  });
  assert.deepEqual(skillLibrary.validateSkillToken("   "), {
    ok: true,
    token: "",
  });
  assert.deepEqual(skillLibrary.validateSkillToken("  github_pat_abc  "), {
    ok: true,
    token: "github_pat_abc",
  });
  const error =
    "That token doesn't look right — paste a GitHub fine-grained token without spaces.";
  for (const value of [
    null,
    7,
    "bad token",
    "line\nbreak",
    "tab\there",
    `tok\u0007en`,
    "x".repeat(501),
  ]) {
    const res = skillLibrary.validateSkillToken(value);
    assert.equal(res.ok, false, `expected reject for ${String(value)}`);
    assert.equal(res.error, error);
  }
});

test("apiHeaders adds auth only when a token is present", () => {
  const anon = skillLibrary.apiHeaders("");
  assert.deepEqual(anon, {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "CrewCrows",
  });
  assert.equal("Authorization" in anon, false);
  const auth = skillLibrary.apiHeaders("tok", "application/vnd.github.raw+json");
  assert.equal(auth.Authorization, "Bearer tok");
  assert.equal(auth.Accept, "application/vnd.github.raw+json");
});

test("parseSkillIndex flattens, validates, dedupes and sorts entries", () => {
  const raw = JSON.stringify([
    {
      name: "Zeta",
      description: "  z desc  ",
      category: " beta ",
      path: "skills\\zeta\\SKILL.md",
      files: ["skills/zeta/SKILL.md", "skills/zeta/run.sh", "../bad", "skills/zeta/SKILL.md"],
    },
    {
      name: "alpha",
      file: "skills/alpha/SKILL.md",
    },
    {
      name: "alpha",
      description: "duplicate should lose",
      category: "beta",
      file: "skills/alpha2/SKILL.md",
    },
    {
      name: "Beta",
      description: "b",
      category: "alpha",
      path: "skills/beta",
    },
    {
      name: "NoPath",
      description: "x",
    },
    {
      name: "BadPath",
      path: "other/bad/SKILL.md",
    },
    {
      name: "Traversal",
      path: "skills/../escape/SKILL.md",
    },
    {
      name: "DoubleSlash",
      path: "skills//bad/SKILL.md",
    },
    {
      name: "LeadingSlash",
      path: "/skills/bad/SKILL.md",
    },
    {
      name: "TrailingSlash",
      path: "skills/bad/",
    },
    {
      name: "",
      path: "skills/empty",
    },
    {
      name: "x".repeat(81),
      path: "skills/long-name",
    },
  ]);
  const res = skillLibrary.parseSkillIndex(raw);
  assert.equal(res.ok, true);
  assert.deepEqual(res.skills, [
    {
      name: "alpha",
      description: "",
      category: "",
      path: "skills/alpha",
    },
    {
      name: "Beta",
      description: "b",
      category: "alpha",
      path: "skills/beta",
    },
    {
      name: "Zeta",
      description: "z desc",
      category: "beta",
      path: "skills/zeta",
      files: ["skills/zeta/SKILL.md", "skills/zeta/run.sh"],
    },
  ]);
});

test("parseSkillIndex bounds fields, files and entries", () => {
  const longDescription = "d".repeat(500);
  const longCategory = "c".repeat(200);
  const files = [];
  for (let i = 0; i < 120; i += 1) files.push(`skills/big/file-${i}.txt`);
  const entries = [
    {
      name: "Big",
      description: longDescription,
      category: longCategory,
      file: "skills/big/SKILL.md",
      files,
    },
  ];
  for (let i = 0; i < 230; i += 1) {
    entries.push({ name: `Skill ${i}`, file: `skills/s${i}/SKILL.md` });
  }
  const res = skillLibrary.parseSkillIndex(entries);
  assert.equal(res.ok, true);
  assert.equal(res.skills.length, skillLibrary.MAX_SKILLS);
  const big = res.skills.find((skill) => skill.name === "Big");
  assert.equal(big.description.length, 400);
  assert.equal(big.category.length, 120);
  assert.equal(big.files.length, 100);
  assert.equal(big.path.length <= 400, true);
});

test("parseSkillIndex rejects malformed and non-array input", () => {
  const error = "The skill index isn't in the expected AnySkill format.";
  for (const raw of [
    "{not json",
    "{}",
    "null",
    JSON.stringify({ skills: [] }),
    null,
    123,
  ]) {
    const res = skillLibrary.parseSkillIndex(raw);
    assert.equal(res.ok, false);
    assert.equal(res.error, error);
  }
});

test("parseSkillMarkdown strips controls, normalizes CRLF and truncates", () => {
  const parsed = skillLibrary.parseSkillMarkdown(
    "\u0000# Title\u0007\r\nline\ttab\r\nlast\u007f  ",
  );
  assert.deepEqual(parsed, {
    text: "# Title\nline\ttab\nlast",
    truncated: false,
  });
  assert.deepEqual(skillLibrary.parseSkillMarkdown(""), {
    text: "",
    truncated: false,
  });
  assert.deepEqual(skillLibrary.parseSkillMarkdown(null), {
    text: "",
    truncated: false,
  });
  assert.deepEqual(skillLibrary.parseSkillMarkdown("\u0001 \n"), {
    text: "",
    truncated: false,
  });
  const long = "a".repeat(skillLibrary.MAX_SKILL_FILE_CHARS + 25);
  const capped = skillLibrary.parseSkillMarkdown(long);
  assert.equal(capped.truncated, true);
  assert.equal(capped.text.length, skillLibrary.MAX_SKILL_FILE_CHARS);
});

test("syncSkillLibrary resolves the commit and reads index.json at that sha", async () => {
  const calls = [];
  const fetchFn = async (url, options) => {
    calls.push({ url, options });
    if (url.includes("/commits/feature%2Fx")) {
      return jsonResponse(200, { sha: SHA });
    }
    if (
      url ===
      `https://api.github.com/repos/owner/repo/contents/index.json?ref=${SHA}`
    ) {
      return jsonResponse(
        200,
        JSON.stringify([
          { name: "Alpha", file: "skills/alpha/SKILL.md", category: "cat" },
        ]),
      );
    }
    throw new Error(`unexpected url ${url}`);
  };
  const res = await skillLibrary.syncSkillLibrary({
    repo: "owner/repo",
    branch: "feature/x",
    token: "secret-token",
    fetchFn,
  });
  assert.equal(res.ok, true);
  assert.equal(res.commitSha, SHA);
  assert.equal(typeof res.syncedAt, "number");
  assert.equal(res.skills.length, 1);
  assert.equal(res.skills[0].path, "skills/alpha");
  assert.equal(calls.length, 2);
  assert.equal(
    calls[0].url,
    "https://api.github.com/repos/owner/repo/commits/feature%2Fx",
  );
  assert.equal(
    calls[1].url,
    `https://api.github.com/repos/owner/repo/contents/index.json?ref=${SHA}`,
  );
  for (const call of calls) {
    const parsed = new URL(call.url);
    assert.equal(parsed.hostname, "api.github.com");
  }
  assert.equal(calls[0].options.headers.Authorization, "Bearer secret-token");
  assert.equal(calls[0].options.headers.Accept, "application/vnd.github+json");
  assert.equal(
    calls[1].options.headers.Accept,
    "application/vnd.github.raw+json",
  );
  assert.equal(calls[0].options.headers["User-Agent"], "CrewCrows");
  assert.equal(calls[0].options.headers["X-GitHub-Api-Version"], "2022-11-28");
});

test("syncSkillLibrary omits auth without a token and accepts array commit response", async () => {
  const calls = [];
  const fetchFn = async (url, options) => {
    calls.push({ url, options });
    if (url.includes("/commits/main")) {
      return jsonResponse(200, [{ sha: SHA }]);
    }
    return jsonResponse(200, "[]");
  };
  const res = await skillLibrary.syncSkillLibrary({
    repo: "owner/repo",
    branch: "main",
    token: "",
    fetchFn,
  });
  assert.equal(res.ok, true);
  assert.deepEqual(res.skills, []);
  assert.equal("Authorization" in calls[0].options.headers, false);
});

test("syncSkillLibrary validates inputs before network access", async () => {
  let called = false;
  const fetchFn = async () => {
    called = true;
    return jsonResponse(200, {});
  };
  const badRepo = await skillLibrary.syncSkillLibrary({
    repo: "bad repo",
    branch: "main",
    token: "",
    fetchFn,
  });
  assert.deepEqual(badRepo, {
    ok: false,
    code: "invalid",
    error: "Enter a GitHub repo like owner/my-skills.",
  });
  const badBranch = await skillLibrary.syncSkillLibrary({
    repo: "owner/repo",
    branch: "../main",
    token: "",
    fetchFn,
  });
  assert.equal(badBranch.ok, false);
  assert.equal(badBranch.code, "invalid");
  assert.equal(badBranch.error, "Enter a branch name like main.");
  const badToken = await skillLibrary.syncSkillLibrary({
    repo: "owner/repo",
    branch: "main",
    token: "bad token",
    fetchFn,
  });
  assert.equal(badToken.ok, false);
  assert.equal(badToken.code, "invalid");
  assert.equal(called, false);
});

test("syncSkillLibrary maps GitHub failures to fixed copy and codes", async () => {
  const commitFail = (status, headers = {}) => async () =>
    jsonResponse(status, { message: "raw github body token=leak" }, headers);

  const notFound = await skillLibrary.syncSkillLibrary({
    repo: "owner/repo",
    branch: "main",
    token: "",
    fetchFn: commitFail(404),
  });
  assert.deepEqual(notFound, {
    ok: false,
    code: "not-found",
    error:
      "Couldn't find that repo or branch — check the repo name, branch and token.",
  });

  for (const status of [409, 422]) {
    const noCommits = await skillLibrary.syncSkillLibrary({
      repo: "owner/repo",
      branch: "main",
      token: "",
      fetchFn: commitFail(status),
    });
    assert.deepEqual(noCommits, {
      ok: false,
      code: "not-found",
      error: "That repo has no commits on that branch yet — push a skill first.",
    });
  }

  for (const status of [401, 403]) {
    const auth = await skillLibrary.syncSkillLibrary({
      repo: "owner/repo",
      branch: "main",
      token: "",
      fetchFn: commitFail(status),
    });
    assert.deepEqual(auth, {
      ok: false,
      code: "auth",
      error:
        "GitHub refused access — check the token has Contents: Read-only for this repo.",
    });
  }

  const rate403 = await skillLibrary.syncSkillLibrary({
    repo: "owner/repo",
    branch: "main",
    token: "",
    fetchFn: commitFail(403, { "X-RateLimit-Remaining": "0" }),
  });
  assert.deepEqual(rate403, {
    ok: false,
    code: "rate-limit",
    error: "GitHub rate limit reached — wait a bit and try again.",
  });

  const rate429 = await skillLibrary.syncSkillLibrary({
    repo: "owner/repo",
    branch: "main",
    token: "",
    fetchFn: commitFail(429),
  });
  assert.equal(rate429.code, "rate-limit");

  const other = await skillLibrary.syncSkillLibrary({
    repo: "owner/repo",
    branch: "main",
    token: "",
    fetchFn: commitFail(500),
  });
  assert.deepEqual(other, {
    ok: false,
    code: "github",
    error: "GitHub couldn't answer that request — try again.",
  });

  const network = await skillLibrary.syncSkillLibrary({
    repo: "owner/repo",
    branch: "main",
    token: "",
    fetchFn: async () => {
      throw new Error("ECONNREFUSED /tmp/secret");
    },
  });
  assert.deepEqual(network, {
    ok: false,
    code: "network",
    error: "Couldn't reach GitHub — check the connection and try again.",
  });

  const timeout = await skillLibrary.syncSkillLibrary({
    repo: "owner/repo",
    branch: "main",
    token: "",
    fetchFn: async () => {
      const error = new Error("aborted");
      error.name = "AbortError";
      throw error;
    },
  });
  assert.deepEqual(timeout, {
    ok: false,
    code: "timeout",
    error: "GitHub took too long to answer — try again.",
  });
});

test("syncSkillLibrary maps missing or malformed index and bad sha", async () => {
  const fetchCommit = (shaResponse, indexResponse) => async (url) => {
    if (url.includes("/commits/")) return shaResponse();
    return indexResponse();
  };

  const noIndex = await skillLibrary.syncSkillLibrary({
    repo: "owner/repo",
    branch: "main",
    token: "",
    fetchFn: fetchCommit(
      () => jsonResponse(200, { sha: SHA }),
      () => jsonResponse(404, { message: "nope" }),
    ),
  });
  assert.deepEqual(noIndex, {
    ok: false,
    code: "no-index",
    error:
      "No index.json found in that repo yet — push a skill so AnySkill's GitHub Action can build the index, then Refresh.",
  });

  const malformed = await skillLibrary.syncSkillLibrary({
    repo: "owner/repo",
    branch: "main",
    token: "",
    fetchFn: fetchCommit(
      () => jsonResponse(200, { sha: SHA }),
      () => jsonResponse(200, "{not json"),
    ),
  });
  assert.deepEqual(malformed, {
    ok: false,
    code: "index",
    error: "The skill index isn't in the expected AnySkill format.",
  });

  const badSha = await skillLibrary.syncSkillLibrary({
    repo: "owner/repo",
    branch: "main",
    token: "",
    fetchFn: fetchCommit(
      () => jsonResponse(200, { sha: "not-a-sha" }),
      () => jsonResponse(200, "[]"),
    ),
  });
  assert.deepEqual(badSha, {
    ok: false,
    code: "github",
    error: "GitHub couldn't answer that request — try again.",
  });
});

test("github helpers refuse non-GitHub hosts without fetching", async () => {
  let called = false;
  const res = await skillLibrary.githubFetchJson(
    "https://evil.example/repos/owner/repo",
    {
      headers: skillLibrary.apiHeaders(""),
      fetchFn: async () => {
        called = true;
        return jsonResponse(200, {});
      },
    },
  );
  assert.equal(res.ok, false);
  assert.equal(res.code, "github");
  assert.equal(called, false);
});

test("readSkillContent encodes path segments and ref", async () => {
  const calls = [];
  const fetchFn = async (url, options) => {
    calls.push({ url, options });
    return jsonResponse(200, "\u0007# My Skill\r\n\r\nBody  ");
  };
  const res = await skillLibrary.readSkillContent({
    repo: "owner/repo",
    token: "tok",
    commitSha: SHA,
    path: "skills/my skill/SKILL.md",
    fetchFn,
  });
  assert.deepEqual(res, {
    ok: true,
    text: "# My Skill\n\nBody",
    truncated: false,
  });
  assert.equal(
    calls[0].url,
    `https://api.github.com/repos/owner/repo/contents/skills/my%20skill/SKILL.md?ref=${SHA}`,
  );
  assert.equal(calls[0].options.headers.Authorization, "Bearer tok");
  assert.equal(
    calls[0].options.headers.Accept,
    "application/vnd.github.raw+json",
  );
});

test("readSkillContent rejects invalid input and maps 404/auth", async () => {
  let called = false;
  const fetchFn = async () => {
    called = true;
    return jsonResponse(200, "ok");
  };
  for (const input of [
    { path: "other/foo/SKILL.md", commitSha: SHA },
    { path: "skills/../x/SKILL.md", commitSha: SHA },
    { path: "skills/x/SKILL.md", commitSha: "bad" },
  ]) {
    const res = await skillLibrary.readSkillContent({
      repo: "owner/repo",
      token: "",
      ...input,
      fetchFn,
    });
    assert.equal(res.ok, false);
    assert.equal(res.code, "invalid");
  }
  assert.equal(called, false);

  const notFound = await skillLibrary.readSkillContent({
    repo: "owner/repo",
    token: "",
    commitSha: SHA,
    path: "skills/x/SKILL.md",
    fetchFn: async () => jsonResponse(404, { message: "no" }),
  });
  assert.deepEqual(notFound, {
    ok: false,
    code: "not-found",
    error:
      "That skill file wasn't found in the repo — try refreshing the skill library.",
  });

  const auth = await skillLibrary.readSkillContent({
    repo: "owner/repo",
    token: "",
    commitSha: SHA,
    path: "skills/x/SKILL.md",
    fetchFn: async () => jsonResponse(401, { message: "bad" }),
  });
  assert.equal(auth.code, "auth");
});

test("readSkillContent caps oversized bodies and marks truncation", async () => {
  const huge = "a".repeat(skillLibrary.MAX_SKILL_FETCH_BYTES + 5000);
  const hugeRes = await skillLibrary.readSkillContent({
    repo: "owner/repo",
    token: "",
    commitSha: SHA,
    path: "skills/x/SKILL.md",
    fetchFn: async () => jsonResponse(200, huge),
  });
  assert.equal(hugeRes.ok, true);
  assert.equal(hugeRes.truncated, true);
  assert.equal(hugeRes.text.length, skillLibrary.MAX_SKILL_FILE_CHARS);

  const medium = "b".repeat(20000);
  const mediumRes = await skillLibrary.readSkillContent({
    repo: "owner/repo",
    token: "",
    commitSha: SHA,
    path: "skills/x/SKILL.md",
    fetchFn: async () => jsonResponse(200, medium),
  });
  assert.equal(mediumRes.ok, true);
  assert.equal(mediumRes.truncated, true);
  assert.equal(mediumRes.text.length, skillLibrary.MAX_SKILL_FILE_CHARS);

  const declared = await skillLibrary.readSkillContent({
    repo: "owner/repo",
    token: "",
    commitSha: SHA,
    path: "skills/x/SKILL.md",
    fetchFn: async () =>
      jsonResponse(200, "small", { "content-length": "999999" }),
  });
  assert.equal(declared.ok, true);
  assert.equal(declared.text, "small");
  assert.equal(declared.truncated, true);
});

test("demo skill library exposes three AnySkill-compatible sample skills", () => {
  const { demoSkillSummaries, demoSkillContent, DEMO_SKILLS } = require("./skillLibrary.cjs");
  const summaries = demoSkillSummaries();
  assert.equal(DEMO_SKILLS.length, 3);
  assert.equal(summaries.length, 3);
  assert.ok(summaries.every((s) => s.name && s.description && s.category && s.path.startsWith("skills/")));
  assert.ok(summaries.every((s) => !("text" in s)));
  const review = demoSkillContent(" COde-Review ");
  assert.ok(review && review.ok);
  assert.match(review.text, /^---\nname: code-review/);
  assert.match(review.text, /repo_build/);
  assert.equal(demoSkillContent("missing"), null);
  assert.equal(demoSkillContent(""), null);
});

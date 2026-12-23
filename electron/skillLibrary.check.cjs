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

test("validateSkillProvider defaults to GitHub and accepts Gitea only", () => {
  for (const value of [undefined, null, "", "   "]) {
    assert.deepEqual(skillLibrary.validateSkillProvider(value), {
      ok: true,
      provider: "github",
    });
  }
  assert.deepEqual(skillLibrary.validateSkillProvider("github"), {
    ok: true,
    provider: "github",
  });
  assert.deepEqual(skillLibrary.validateSkillProvider(" Gitea "), {
    ok: true,
    provider: "gitea",
  });
  const error = "Choose GitHub or Gitea for the skill library.";
  for (const value of [42, true, {}, "gitlab", "github.com"]) {
    const res = skillLibrary.validateSkillProvider(value);
    assert.equal(res.ok, false, `expected reject for ${String(value)}`);
    assert.equal(res.error, error);
  }
});

test("validateSkillGiteaBase accepts strict http(s) origins only", () => {
  assert.equal(skillLibrary.MAX_GITEA_BASE_LENGTH, 300);
  for (const [value, base] of [
    ["http://gitea.local:3000", "http://gitea.local:3000"],
    ["  http://gitea.local:3000/  ", "http://gitea.local:3000"],
    ["https://git.example.com", "https://git.example.com"],
    ["http://localhost:3000/", "http://localhost:3000"],
  ]) {
    assert.deepEqual(
      skillLibrary.validateSkillGiteaBase(value),
      { ok: true, base },
      `expected accept for ${value}`,
    );
  }
  const error = "Enter a Gitea server URL like http://gitea.local:3000.";
  const bad = [
    null,
    42,
    "",
    "   ",
    "gitea.local:3000",
    "ftp://gitea.local:3000",
    "javascript:alert(1)",
    "http://",
    "http://user@gitea.local:3000",
    "http://user:pass@gitea.local:3000",
    "http://gitea.local:3000/owner/repo",
    "http://gitea.local:3000/?x=1",
    "http://gitea.local:3000?x=1",
    "http://gitea.local:3000/#frag",
    "http://gitea.local:3000#frag",
    "http://gitea.local:3000 bad",
    "http://gitea.local:3000/bad\npath",
    `http://${"a".repeat(280)}.local:3000`,
  ];
  for (const value of bad) {
    const res = skillLibrary.validateSkillGiteaBase(value);
    assert.equal(res.ok, false, `expected reject for ${String(value)}`);
    assert.equal(res.error, error);
  }
});

test("giteaApiHeaders uses Gitea token auth only when present", () => {
  const anon = skillLibrary.giteaApiHeaders("");
  assert.deepEqual(anon, {
    Accept: "application/json",
    "User-Agent": "CrewCrows",
  });
  assert.equal("Authorization" in anon, false);
  assert.equal("X-GitHub-Api-Version" in anon, false);
  const auth = skillLibrary.giteaApiHeaders("tok", "*/*");
  assert.equal(auth.Authorization, "token tok");
  assert.equal(auth.Accept, "*/*");
  assert.equal(auth["User-Agent"], "CrewCrows");
});

test("syncSkillLibrary resolves a Gitea branch and reads raw index.json at that sha", async () => {
  const calls = [];
  const fetchFn = async (url, options) => {
    calls.push({ url, options });
    if (
      url ===
      "http://gitea.local:3000/api/v1/repos/owner/repo/branches/feature%2Fx"
    ) {
      return jsonResponse(200, { name: "feature/x", commit: { id: SHA } });
    }
    if (
      url ===
      `http://gitea.local:3000/api/v1/repos/owner/repo/raw/index.json?ref=${SHA}`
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
    provider: "gitea",
    giteaBase: "http://gitea.local:3000/",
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
  assert.equal(JSON.stringify(res).includes("secret-token"), false);
  assert.equal(calls.length, 2);
  assert.equal(
    calls[0].url,
    "http://gitea.local:3000/api/v1/repos/owner/repo/branches/feature%2Fx",
  );
  assert.equal(
    calls[1].url,
    `http://gitea.local:3000/api/v1/repos/owner/repo/raw/index.json?ref=${SHA}`,
  );
  for (const call of calls) {
    const parsed = new URL(call.url);
    assert.equal(parsed.origin, "http://gitea.local:3000");
    assert.equal(call.options.headers.Authorization, "token secret-token");
    assert.equal(call.options.headers["User-Agent"], "CrewCrows");
    assert.equal("X-GitHub-Api-Version" in call.options.headers, false);
  }
  assert.equal(calls[0].options.headers.Accept, "application/json");
  assert.equal(calls[1].options.headers.Accept, "*/*");
});

test("syncSkillLibrary tolerates Gitea commit response shapes and omits auth without token", async () => {
  const calls = [];
  const fetchFn = async (url, options) => {
    calls.push({ url, options });
    if (url.includes("/branches/main")) {
      return jsonResponse(200, { commit: { sha: SHA.toUpperCase() } });
    }
    return jsonResponse(200, "[]");
  };
  const res = await skillLibrary.syncSkillLibrary({
    provider: "Gitea",
    giteaBase: "https://git.example.com",
    repo: "owner/repo",
    branch: "main",
    token: "",
    fetchFn,
  });
  assert.equal(res.ok, true);
  assert.equal(res.commitSha, SHA);
  assert.deepEqual(res.skills, []);
  assert.equal("Authorization" in calls[0].options.headers, false);
  assert.equal(
    calls[0].url,
    "https://git.example.com/api/v1/repos/owner/repo/branches/main",
  );
});

test("syncSkillLibrary validates Gitea provider/base/repo/token before network access", async () => {
  let called = false;
  const fetchFn = async () => {
    called = true;
    return jsonResponse(200, {});
  };
  const badProvider = await skillLibrary.syncSkillLibrary({
    provider: "gitlab",
    repo: "owner/repo",
    branch: "main",
    fetchFn,
  });
  assert.deepEqual(badProvider, {
    ok: false,
    code: "invalid",
    error: "Choose GitHub or Gitea for the skill library.",
  });

  const badBase = await skillLibrary.syncSkillLibrary({
    provider: "gitea",
    giteaBase: "ftp://gitea.local:3000",
    repo: "owner/repo",
    branch: "main",
    fetchFn,
  });
  assert.deepEqual(badBase, {
    ok: false,
    code: "invalid",
    error: "Enter a Gitea server URL like http://gitea.local:3000.",
  });

  const missingBase = await skillLibrary.syncSkillLibrary({
    provider: "gitea",
    repo: "owner/repo",
    branch: "main",
    fetchFn,
  });
  assert.equal(missingBase.ok, false);
  assert.equal(missingBase.code, "invalid");
  assert.equal(
    missingBase.error,
    "Enter a Gitea server URL like http://gitea.local:3000.",
  );

  const badRepo = await skillLibrary.syncSkillLibrary({
    provider: "gitea",
    giteaBase: "http://gitea.local:3000",
    repo: "bad repo",
    branch: "main",
    fetchFn,
  });
  assert.deepEqual(badRepo, {
    ok: false,
    code: "invalid",
    error: "Enter a Gitea repo like owner/my-skills.",
  });

  const badToken = await skillLibrary.syncSkillLibrary({
    provider: "gitea",
    giteaBase: "http://gitea.local:3000",
    repo: "owner/repo",
    branch: "main",
    token: "bad token",
    fetchFn,
  });
  assert.deepEqual(badToken, {
    ok: false,
    code: "invalid",
    error: "That token doesn't look right — paste a Gitea access token without spaces.",
  });
  assert.equal(called, false);
});

test("syncSkillLibrary maps Gitea failures to fixed copy and codes", async () => {
  const baseInput = {
    provider: "gitea",
    giteaBase: "http://gitea.local:3000",
    repo: "owner/repo",
    branch: "main",
    token: "secret-token",
  };
  const branchFail = (status, headers = {}) => async () =>
    jsonResponse(status, { message: "raw gitea body token=secret-token" }, headers);

  const notFound = await skillLibrary.syncSkillLibrary({
    ...baseInput,
    fetchFn: branchFail(404),
  });
  assert.deepEqual(notFound, {
    ok: false,
    code: "not-found",
    error:
      "Couldn't find that repo or branch on Gitea — check the repo name, branch, server URL and token.",
  });

  for (const status of [409, 422]) {
    const noCommits = await skillLibrary.syncSkillLibrary({
      ...baseInput,
      fetchFn: branchFail(status),
    });
    assert.deepEqual(noCommits, {
      ok: false,
      code: "not-found",
      error: "That repo has no commits on that branch yet — push a skill first.",
    });
  }

  for (const status of [401, 403]) {
    const auth = await skillLibrary.syncSkillLibrary({
      ...baseInput,
      fetchFn: branchFail(status),
    });
    assert.deepEqual(auth, {
      ok: false,
      code: "auth",
      error: "Gitea refused access — check the token can read this repo.",
    });
  }

  const rate = await skillLibrary.syncSkillLibrary({
    ...baseInput,
    fetchFn: branchFail(429),
  });
  assert.deepEqual(rate, {
    ok: false,
    code: "rate-limit",
    error: "Gitea rate limit reached — wait a bit and try again.",
  });

  const other = await skillLibrary.syncSkillLibrary({
    ...baseInput,
    fetchFn: branchFail(500),
  });
  assert.deepEqual(other, {
    ok: false,
    code: "gitea",
    error: "Gitea couldn't answer that request — try again.",
  });

  const network = await skillLibrary.syncSkillLibrary({
    ...baseInput,
    fetchFn: async () => {
      throw new Error("ECONNREFUSED /tmp/secret");
    },
  });
  assert.deepEqual(network, {
    ok: false,
    code: "network",
    error:
      "Couldn't reach that Gitea server — check the URL and connection and try again.",
  });

  const timeout = await skillLibrary.syncSkillLibrary({
    ...baseInput,
    fetchFn: async () => {
      const error = new Error("aborted");
      error.name = "AbortError";
      throw error;
    },
  });
  assert.deepEqual(timeout, {
    ok: false,
    code: "timeout",
    error: "That Gitea server took too long to answer — try again.",
  });

  for (const result of [notFound, other, network, timeout]) {
    assert.equal(
      JSON.stringify(result).includes("secret-token"),
      false,
      "token must never be returned in errors",
    );
  }
});

test("syncSkillLibrary maps Gitea bad branch sha, missing index and malformed index", async () => {
  const baseInput = {
    provider: "gitea",
    giteaBase: "http://gitea.local:3000",
    repo: "owner/repo",
    branch: "main",
    token: "",
  };
  const fetchBranch = (branchResponse, indexResponse) => async (url) => {
    if (url.includes("/branches/")) return branchResponse();
    return indexResponse();
  };

  const badSha = await skillLibrary.syncSkillLibrary({
    ...baseInput,
    fetchFn: fetchBranch(
      () => jsonResponse(200, { commit: { id: "not-a-sha" } }),
      () => jsonResponse(200, "[]"),
    ),
  });
  assert.deepEqual(badSha, {
    ok: false,
    code: "gitea",
    error: "Gitea couldn't answer that request — try again.",
  });

  const noIndex = await skillLibrary.syncSkillLibrary({
    ...baseInput,
    fetchFn: fetchBranch(
      () => jsonResponse(200, { commit: { id: SHA } }),
      () => jsonResponse(404, { message: "nope" }),
    ),
  });
  assert.deepEqual(noIndex, {
    ok: false,
    code: "no-index",
    error:
      "No index.json found in that repo yet — push a skill and index.json, then Refresh.",
  });

  const malformed = await skillLibrary.syncSkillLibrary({
    ...baseInput,
    fetchFn: fetchBranch(
      () => jsonResponse(200, { commit: { id: SHA } }),
      () => jsonResponse(200, "{not json"),
    ),
  });
  assert.deepEqual(malformed, {
    ok: false,
    code: "index",
    error: "The skill index isn't in the expected AnySkill format.",
  });
});

test("gitea helpers refuse other hosts, non-API paths and bad ref queries", async () => {
  let called = false;
  const fetchFn = async () => {
    called = true;
    return jsonResponse(200, {});
  };
  const base = "http://gitea.local:3000";
  const urls = [
    "http://evil.example/api/v1/repos/owner/repo/branches/main",
    "https://gitea.local:3000/api/v1/repos/owner/repo/branches/main",
    "http://gitea.local:3001/api/v1/repos/owner/repo/branches/main",
    "http://gitea.local:3000/api/v2/repos/owner/repo/branches/main",
    "http://gitea.local:3000/api/v1/repos/owner/repo/branches/main?url=http://evil.example",
    `http://gitea.local:3000/api/v1/repos/owner/repo/raw/index.json?ref=${"a".repeat(40)}#x`,
    "http://user@gitea.local:3000/api/v1/repos/owner/repo/branches/main",
  ];
  for (const url of urls) {
    const res = await skillLibrary.giteaFetchJson(url, {
      giteaBase: base,
      headers: skillLibrary.giteaApiHeaders(""),
      fetchFn,
    });
    assert.equal(res.ok, false, `expected reject for ${url}`);
    assert.equal(res.code, "gitea");
    assert.equal(res.error, "Gitea couldn't answer that request — try again.");
  }
  assert.equal(called, false);
  const ok = await skillLibrary.giteaFetchJson(
    `${base}/api/v1/repos/owner/repo/branches/main`,
    {
      giteaBase: base,
      headers: skillLibrary.giteaApiHeaders(""),
      fetchFn: async () => jsonResponse(200, { commit: { id: SHA } }),
    },
  );
  assert.equal(ok.ok, true);
});

test("readSkillContent reads Gitea raw skill files and maps validation/errors", async () => {
  const calls = [];
  const res = await skillLibrary.readSkillContent({
    provider: "gitea",
    giteaBase: "http://gitea.local:3000/",
    repo: "owner/repo",
    token: "tok",
    commitSha: SHA,
    path: "skills/my skill/SKILL.md",
    fetchFn: async (url, options) => {
      calls.push({ url, options });
      return jsonResponse(200, "\u0007# My Skill\r\n\r\nBody  ");
    },
  });
  assert.deepEqual(res, {
    ok: true,
    text: "# My Skill\n\nBody",
    truncated: false,
  });
  assert.equal(
    calls[0].url,
    `http://gitea.local:3000/api/v1/repos/owner/repo/raw/skills/my%20skill/SKILL.md?ref=${SHA}`,
  );
  assert.equal(calls[0].options.headers.Authorization, "token tok");
  assert.equal(calls[0].options.headers.Accept, "*/*");
  assert.equal(calls[0].options.headers["User-Agent"], "CrewCrows");

  let called = false;
  const failFetch = async () => {
    called = true;
    return jsonResponse(200, "ok");
  };
  for (const input of [
    { provider: "gitlab" },
    { provider: "gitea", giteaBase: "ftp://gitea.local:3000" },
    { provider: "gitea", giteaBase: "http://gitea.local:3000", repo: "bad repo" },
    { provider: "gitea", giteaBase: "http://gitea.local:3000", token: "bad token" },
    { provider: "gitea", giteaBase: "http://gitea.local:3000", path: "other/foo/SKILL.md" },
    { provider: "gitea", giteaBase: "http://gitea.local:3000", path: "skills/../x/SKILL.md" },
    { provider: "gitea", giteaBase: "http://gitea.local:3000", commitSha: "bad" },
  ]) {
    const bad = await skillLibrary.readSkillContent({
      repo: "owner/repo",
      token: "",
      commitSha: SHA,
      path: "skills/x/SKILL.md",
      ...input,
      fetchFn: failFetch,
    });
    assert.equal(bad.ok, false, `expected reject for ${JSON.stringify(input)}`);
    assert.equal(bad.code, "invalid");
  }
  assert.equal(called, false);

  const notFound = await skillLibrary.readSkillContent({
    provider: "gitea",
    giteaBase: "http://gitea.local:3000",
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
    provider: "gitea",
    giteaBase: "http://gitea.local:3000",
    repo: "owner/repo",
    token: "",
    commitSha: SHA,
    path: "skills/x/SKILL.md",
    fetchFn: async () => jsonResponse(401, { message: "bad" }),
  });
  assert.equal(auth.ok, false);
  assert.equal(auth.code, "auth");
  assert.equal(auth.error, "Gitea refused access — check the token can read this repo.");

  const huge = "a".repeat(skillLibrary.MAX_SKILL_FETCH_BYTES + 5000);
  const hugeRes = await skillLibrary.readSkillContent({
    provider: "gitea",
    giteaBase: "http://gitea.local:3000",
    repo: "owner/repo",
    token: "",
    commitSha: SHA,
    path: "skills/x/SKILL.md",
    fetchFn: async () => jsonResponse(200, huge),
  });
  assert.equal(hugeRes.ok, true);
  assert.equal(hugeRes.truncated, true);
  assert.equal(hugeRes.text.length, skillLibrary.MAX_SKILL_FILE_CHARS);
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

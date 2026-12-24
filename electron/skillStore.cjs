const fs = require("node:fs");
const path = require("node:path");
const { app, safeStorage } = require("electron");
const { safeStorageUsable } = require("./safeStorageUsable.cjs");
const skillLibrary = require("./skillLibrary.cjs");

// Read-only AnySkill-compatible GitHub/Gitea skill library (v1).
// Config/cache live in userData with mode 0600; the repo token is only
// ever sealed via safeStorage and never returned to the renderer or logged.
const skillConfigPath = () =>
  path.join(app.getPath("userData"), "skilllibrary.json");
const skillCachePath = () =>
  path.join(app.getPath("userData"), "skilllibrary-cache.json");
const SKILL_CONTENT_CACHE_MAX = 50;

const writePrivateJson = (target, payload) => {
  try {
    const dir = path.dirname(target);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${target}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload), { mode: 0o600 });
    try {
      fs.chmodSync(tmp, 0o600);
    } catch {
      // Best-effort permissions on filesystems without chmod.
    }
    fs.renameSync(tmp, target);
    try {
      fs.chmodSync(target, 0o600);
    } catch {
      // Best-effort permissions on filesystems without chmod.
    }
    return true;
  } catch {
    return false;
  }
};

const loadSkillConfig = () => {
  let raw = null;
  try {
    raw = JSON.parse(fs.readFileSync(skillConfigPath(), "utf8"));
  } catch {
    raw = null;
  }
  const cfg = {
    v: 1,
    enabled: false,
    repo: "",
    branch: "main",
    provider: "github",
    giteaBase: "",
    demo: false,
  };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return cfg;
  cfg.enabled = raw.enabled === true;
  cfg.demo = raw.demo === true;
  const provider = skillLibrary.validateSkillProvider(raw.provider);
  if (provider.ok) cfg.provider = provider.provider;
  if (typeof raw.giteaBase === "string" && raw.giteaBase.trim()) {
    const base = skillLibrary.validateSkillGiteaBase(raw.giteaBase);
    if (base.ok) cfg.giteaBase = base.base;
  }
  if (cfg.provider !== "gitea") cfg.giteaBase = "";
  if (typeof raw.repo === "string" && raw.repo.trim()) {
    const repo = skillLibrary.validateSkillRepo(raw.repo, cfg.provider);
    if (repo.ok) cfg.repo = repo.repo;
  }
  if (typeof raw.branch === "string" && raw.branch.trim()) {
    const branch = skillLibrary.validateSkillBranch(raw.branch);
    if (branch.ok) cfg.branch = branch.branch;
  }
  if (
    typeof raw.tokenSealed === "string" &&
    raw.tokenSealed.length > 0 &&
    raw.tokenSealed.length <= 65536
  ) {
    cfg.tokenSealed = raw.tokenSealed;
  }
  if (cfg.enabled && !cfg.repo && !cfg.demo) cfg.enabled = false;
  return cfg;
};

const saveSkillConfig = (cfg) => {
  const provider = cfg.provider === "gitea" ? "gitea" : "github";
  const payload = {
    v: 1,
    enabled: cfg.enabled === true,
    repo: cfg.repo || "",
    branch: cfg.branch || "main",
    provider,
    giteaBase: provider === "gitea" ? cfg.giteaBase || "" : "",
    ...(cfg.demo === true ? { demo: true } : {}),
  };
  if (typeof cfg.tokenSealed === "string" && cfg.tokenSealed) {
    payload.tokenSealed = cfg.tokenSealed;
  }
  return writePrivateJson(skillConfigPath(), payload);
};

const loadSkillCache = () => {
  let raw = null;
  try {
    raw = JSON.parse(fs.readFileSync(skillCachePath(), "utf8"));
  } catch {
    raw = null;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (raw.v !== 1) return null;
  const provider = skillLibrary.validateSkillProvider(raw.provider);
  if (!provider.ok) return null;
  let giteaBase = "";
  if (provider.provider === "gitea") {
    const base = skillLibrary.validateSkillGiteaBase(raw.giteaBase);
    if (!base.ok) return null;
    giteaBase = base.base;
  }
  const repo = skillLibrary.validateSkillRepo(raw.repo, provider.provider);
  const branch = skillLibrary.validateSkillBranch(raw.branch);
  if (!repo.ok || !branch.ok) return null;
  if (
    typeof raw.commitSha !== "string" ||
    !/^[0-9a-f]{40}$/.test(raw.commitSha)
  ) {
    return null;
  }
  if (typeof raw.syncedAt !== "number" || !Number.isFinite(raw.syncedAt)) {
    return null;
  }
  const parsed = skillLibrary.parseSkillIndex(
    Array.isArray(raw.skills) ? raw.skills : [],
  );
  if (!parsed.ok) return null;
  return {
    v: 1,
    provider: provider.provider,
    giteaBase,
    repo: repo.repo,
    branch: branch.branch,
    commitSha: raw.commitSha,
    syncedAt: raw.syncedAt,
    skills: parsed.skills,
  };
};

const saveSkillCache = (cache) => {
  return writePrivateJson(skillCachePath(), {
    v: 1,
    provider: cache.provider === "gitea" ? "gitea" : "github",
    giteaBase: cache.provider === "gitea" ? cache.giteaBase || "" : "",
    repo: cache.repo,
    branch: cache.branch,
    commitSha: cache.commitSha,
    syncedAt: cache.syncedAt,
    skills: cache.skills,
  });
};

const sealSkillToken = (plain) => {
  if (
    typeof plain !== "string" ||
    plain.length === 0 ||
    !safeStorageUsable()
  ) {
    return null;
  }
  try {
    const encrypted = safeStorage.encryptString(plain);
    return Buffer.isBuffer(encrypted) && encrypted.length > 0
      ? encrypted.toString("base64")
      : null;
  } catch {
    return null;
  }
};

const unsealSkillToken = (sealed) => {
  if (typeof sealed !== "string" || !sealed || sealed.length > 65536) {
    return null;
  }
  try {
    if (!safeStorage.isEncryptionAvailable()) return null;
    const buf = Buffer.from(sealed, "base64");
    if (buf.length === 0) return null;
    const plain = safeStorage.decryptString(buf);
    return typeof plain === "string" && plain.length > 0 ? plain : null;
  } catch {
    return null;
  }
};

const currentSkillCache = (config) => {
  const cache = loadSkillCache();
  const provider = config.provider === "gitea" ? "gitea" : "github";
  const giteaBase = provider === "gitea" ? config.giteaBase || "" : "";
  if (
    !config.repo ||
    !cache ||
    cache.provider !== provider ||
    cache.giteaBase !== giteaBase ||
    cache.repo !== config.repo ||
    cache.branch !== config.branch
  ) {
    return null;
  }
  return cache;
};

const skillStatus = () => {
  const config = loadSkillConfig();
  const provider = config.provider === "gitea" ? "gitea" : "github";
  const giteaBase = provider === "gitea" ? config.giteaBase || "" : "";
  if (config.demo) {
    const demoSkills = skillLibrary.demoSkillSummaries();
    return {
      enabled: config.enabled === true,
      demo: true,
      provider,
      giteaBase,
      repo: config.repo || "",
      branch: config.branch || "main",
      hasToken: Boolean(config.tokenSealed),
      commitSha: null,
      syncedAt: null,
      skills: demoSkills,
      cached: demoSkills.length > 0,
    };
  }
  const cache = currentSkillCache(config);
  const matches = Boolean(cache);
  return {
    enabled: config.enabled === true,
    demo: false,
    provider,
    giteaBase,
    repo: config.repo || "",
    branch: config.branch || "main",
    hasToken: Boolean(config.tokenSealed),
    commitSha: matches ? cache.commitSha : null,
    syncedAt: matches ? cache.syncedAt : null,
    skills: matches ? cache.skills : [],
    cached: matches && cache.skills.length > 0,
  };
};

/** Settings, synced index and token of the skill library, plus the texts read
 * since the app started. */
function createSkillStore() {
  const skillContentCache = new Map();

  const clearSkillCache = () => {
    try {
      fs.rmSync(skillCachePath(), { force: true });
    } catch {
      // Best-effort cache removal.
    }
    skillContentCache.clear();
  };

  const rememberSkillContent = (cacheKey, entry) => {
    if (skillContentCache.size >= SKILL_CONTENT_CACHE_MAX) {
      const oldest = skillContentCache.keys().next().value;
      if (oldest !== undefined) skillContentCache.delete(oldest);
    }
    skillContentCache.set(cacheKey, entry);
  };

  return {
    loadSkillConfig,
    saveSkillConfig,
    saveSkillCache,
    clearSkillCache,
    currentSkillCache,
    sealSkillToken,
    unsealSkillToken,
    skillStatus,
    cachedSkillContent: (cacheKey) => skillContentCache.get(cacheKey),
    rememberSkillContent,
    clearSkillContent: () => skillContentCache.clear(),
  };
}

module.exports = { createSkillStore };

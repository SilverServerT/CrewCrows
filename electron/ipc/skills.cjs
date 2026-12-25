const { safeStorageUsable } = require("../safeStorageUsable.cjs");
const skillLibrary = require("../skillLibrary.cjs");
const { createSkillStore } = require("../skillStore.cjs");

const TOKEN_STORAGE_ERROR =
  "Secure token storage isn't available on this device — use a public repo or enable the system keyring.";
const TOKEN_UNREADABLE_ERROR =
  "Saved token couldn't be read — remove it and paste it again.";
const INVALID_NAME_ERROR = "That skill name isn't valid.";

const refused = (error) => ({ ok: false, error });

const skillTarget = (config) => {
  const provider = config.provider === "gitea" ? "gitea" : "github";
  const giteaBase = provider === "gitea" ? config.giteaBase || "" : "";
  return { provider, giteaBase };
};

const requestFailed = (provider) =>
  provider === "gitea"
    ? "Gitea couldn't answer that request — try again."
    : "GitHub couldn't answer that request — try again.";

/** Which server the settings point at. */
function checkSkillServer(input, { enabled, demo, rawRepo }) {
  const checkedProvider = skillLibrary.validateSkillProvider(input.provider);
  if (!checkedProvider.ok) return refused(checkedProvider.error);
  const provider = checkedProvider.provider;
  const rawGiteaBase =
    typeof input.giteaBase === "string" ? input.giteaBase.trim() : "";
  let giteaBase = "";
  if (provider === "gitea") {
    if (rawGiteaBase) {
      const checkedBase = skillLibrary.validateSkillGiteaBase(rawGiteaBase);
      if (!checkedBase.ok) return refused(checkedBase.error);
      giteaBase = checkedBase.base;
    } else if (!demo && (rawRepo || enabled)) {
      const emptyBase = skillLibrary.validateSkillGiteaBase("");
      return refused(emptyBase.error);
    }
  }
  return { ok: true, provider, giteaBase };
}

/** Everything in the save form except the token. */
function checkSkillSettings(input) {
  const enabled = input.enabled === true;
  const demo = input.demo === true;
  const rawRepo = typeof input.repo === "string" ? input.repo.trim() : "";
  const server = checkSkillServer(input, { enabled, demo, rawRepo });
  if (!server.ok) return server;
  const { provider, giteaBase } = server;
  if (!rawRepo && enabled && !demo) {
    return refused(
      provider === "gitea"
        ? "Add a Gitea repo like owner/my-skills before enabling the skill library."
        : "Add a GitHub repo like owner/my-skills before enabling the skill library.",
    );
  }
  let repo = "";
  if (rawRepo) {
    const checkedRepo = skillLibrary.validateSkillRepo(rawRepo, provider);
    if (!checkedRepo.ok) return refused(checkedRepo.error);
    repo = checkedRepo.repo;
  }
  const rawBranch =
    typeof input.branch === "string" ? input.branch.trim() : "";
  const checkedBranch = skillLibrary.validateSkillBranch(
    rawBranch || "main",
  );
  if (!checkedBranch.ok) return refused(checkedBranch.error);
  const branch = checkedBranch.branch;
  return {
    ok: true,
    settings: { v: 1, enabled, repo, branch, demo, provider, giteaBase },
  };
}

/** The sealed token to keep: the old one, a new one, or none. */
function nextSealedToken(store, input, { provider, existing, targetChanged }) {
  const clearToken = input.clearToken === true;
  let tokenSealed = existing.tokenSealed;
  const rawToken =
    typeof input.token === "string" && input.token.length > 0
      ? input.token
      : "";
  if (clearToken || targetChanged) tokenSealed = undefined;
  if (rawToken) {
    const checkedToken = skillLibrary.validateSkillToken(rawToken, provider);
    if (!checkedToken.ok) return refused(checkedToken.error);
    if (checkedToken.token) {
      if (!safeStorageUsable()) return refused(TOKEN_STORAGE_ERROR);
      const sealed = store.sealSkillToken(checkedToken.token);
      if (!sealed) return refused(TOKEN_STORAGE_ERROR);
      tokenSealed = sealed;
    }
  }
  return { ok: true, tokenSealed };
}

function saveSkillSettings(store, args) {
  const input =
    args && typeof args === "object" && !Array.isArray(args) ? args : {};
  const checked = checkSkillSettings(input);
  if (!checked.ok) return checked;
  const { repo, branch, demo, provider, giteaBase } = checked.settings;
  const existing = store.loadSkillConfig();
  const { provider: existingProvider, giteaBase: existingBase } =
    skillTarget(existing);
  const targetChanged =
    existingProvider !== provider || existingBase !== giteaBase;
  const token = nextSealedToken(store, input, {
    provider,
    existing,
    targetChanged,
  });
  if (!token.ok) return token;
  const nextConfig = { ...checked.settings };
  if (token.tokenSealed) nextConfig.tokenSealed = token.tokenSealed;
  if (!store.saveSkillConfig(nextConfig)) {
    return refused(
      "Couldn't save the skill library settings — check the disk and try again.",
    );
  }
  if (
    !demo &&
    (existing.repo !== repo ||
      existing.branch !== branch ||
      existing.demo ||
      targetChanged)
  ) {
    store.clearSkillCache();
  }
  return { ok: true };
}

/** The saved token in plain text for one request; "" when none is saved. */
function openSkillToken(store, config) {
  let token = "";
  if (config.tokenSealed) {
    const plain = store.unsealSkillToken(config.tokenSealed);
    if (!plain) return refused(TOKEN_UNREADABLE_ERROR);
    token = plain;
  }
  return { ok: true, token };
}

async function fetchSkillIndex(request) {
  const fallbackCode = request.provider === "gitea" ? "gitea" : "github";
  const fallbackError = requestFailed(request.provider);
  let result;
  try {
    result = await skillLibrary.syncSkillLibrary(request);
  } catch {
    result = {
      ok: false,
      code: fallbackCode,
      error: fallbackError,
    };
  }
  if (!result || result.ok !== true) {
    const code =
      result && typeof result.code === "string"
        ? result.code
        : fallbackCode;
    console.warn(`[skills:sync] ${code}`);
    return {
      ok: false,
      error:
        result && typeof result.error === "string"
          ? result.error
          : fallbackError,
      code,
    };
  }
  return result;
}

async function syncSkills(store) {
  const config = store.loadSkillConfig();
  const { provider, giteaBase } = skillTarget(config);
  if (config.demo) return { ok: true };
  if (!config.repo) {
    return refused(
      provider === "gitea"
        ? "Save a Gitea repo first."
        : "Save a GitHub repo first.",
    );
  }
  const opened = openSkillToken(store, config);
  if (!opened.ok) return opened;
  const result = await fetchSkillIndex({
    provider,
    giteaBase,
    repo: config.repo,
    branch: config.branch || "main",
    token: opened.token,
  });
  if (!result.ok) return result;
  const cache = {
    v: 1,
    provider,
    giteaBase,
    repo: config.repo,
    branch: config.branch || "main",
    commitSha: result.commitSha,
    syncedAt: result.syncedAt,
    skills: result.skills,
  };
  if (!store.saveSkillCache(cache)) {
    return refused(
      "Couldn't save the synced skill library — check the disk and try again.",
    );
  }
  store.clearSkillContent();
  return { ok: true };
}

function readDemoSkill(name) {
  const demo = skillLibrary.demoSkillContent(name);
  if (!demo) {
    return refused("Unknown demo skill — check the name and try again.");
  }
  const summary = skillLibrary
    .demoSkillSummaries()
    .find((item) => item.name.toLowerCase() === name.toLowerCase());
  return {
    ok: true,
    name: summary ? summary.name : name,
    category: summary ? summary.category : "",
    description: summary ? summary.description : "",
    text: demo.text,
    truncated: demo.truncated === true,
    commitSha: "demo",
  };
}

async function fetchSkillText(request) {
  const fallbackError = requestFailed(request.provider);
  let result;
  try {
    result = await skillLibrary.readSkillContent(request);
  } catch {
    result = {
      ok: false,
      error: fallbackError,
    };
  }
  if (!result || result.ok !== true) {
    return refused(
      result && typeof result.error === "string"
        ? result.error
        : fallbackError,
    );
  }
  return result;
}

async function readSyncedSkill(store, config, name) {
  const cache = store.currentSkillCache(config);
  if (!cache) return refused("Sync the skill library first.");
  const lowerName = name.toLowerCase();
  const skill = cache.skills.find(
    (item) => item.name.toLowerCase() === lowerName,
  );
  if (!skill) {
    return refused(
      "Unknown skill — refresh the skill library and check the name.",
    );
  }
  const { provider, giteaBase } = skillTarget(config);
  const cacheKey = `${provider}:${giteaBase}:${cache.commitSha}:${skill.name}`;
  const cached = store.cachedSkillContent(cacheKey);
  if (cached) return { ok: true, ...cached };
  const opened = openSkillToken(store, config);
  if (!opened.ok) return opened;
  const result = await fetchSkillText({
    provider,
    giteaBase,
    repo: config.repo,
    token: opened.token,
    commitSha: cache.commitSha,
    path: skill.path,
  });
  if (!result.ok) return result;
  const entry = {
    name: skill.name,
    category: skill.category,
    description: skill.description,
    text: result.text,
    truncated: result.truncated === true,
    commitSha: cache.commitSha,
  };
  store.rememberSkillContent(cacheKey, entry);
  return { ok: true, ...entry };
}

function registerSkillsIpc({ ipcHandle }) {
  const store = createSkillStore();
  const withStatus = (result) => ({ ...result, status: store.skillStatus() });

  ipcHandle("skills:get", () => store.skillStatus());

  ipcHandle("skills:save", (_event, args) =>
    withStatus(saveSkillSettings(store, args)),
  );

  ipcHandle("skills:sync", async () => withStatus(await syncSkills(store)));

  ipcHandle("skills:read", async (_event, nameRaw) => {
    if (typeof nameRaw !== "string") return refused(INVALID_NAME_ERROR);
    const name = nameRaw.trim();
    if (!name || name.length > 80) return refused(INVALID_NAME_ERROR);
    const config = store.loadSkillConfig();
    if (config.demo) return readDemoSkill(name);
    return readSyncedSkill(store, config, name);
  });
}

module.exports = { registerSkillsIpc };

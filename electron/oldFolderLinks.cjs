// Versions up to 1.28 saved which folders on this computer belong to a crew.
// Nothing reads those files any more; leaving a crew still deletes its entries.
// Only the saved entries: the folders themselves are never touched.
const fs = require("node:fs");
const path = require("node:path");

/** Entries are named after a crew, or a crew and room: "crew" or "crew:room". */
const LINK_FILES = ["projectbinds.json", "hotbuilds.json"];

function forgetIn(file, crewId) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    return err?.code === "ENOENT";
  }
  let links;
  try {
    links = JSON.parse(text);
  } catch {
    return true; // Broken: older versions also read this as "no links".
  }
  if (!links || typeof links !== "object" || Array.isArray(links)) return true;
  const entries = Object.entries(links);
  const others = entries.filter(
    ([key]) => key !== crewId && !key.startsWith(`${crewId}:`),
  );
  if (others.length === entries.length) return true;
  try {
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(others)), {
      mode: 0o600,
    });
    fs.renameSync(tmp, file);
    return true;
  } catch {
    return false;
  }
}

/** False when something of this crew may still be saved. */
function forgetFolderLinks(userDataDir, crewId) {
  return LINK_FILES.map((name) =>
    forgetIn(path.join(userDataDir, name), crewId),
  ).every(Boolean);
}

module.exports = { forgetFolderLinks };

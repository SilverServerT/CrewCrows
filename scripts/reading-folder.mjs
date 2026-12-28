/** The folder with rooms PixelCrow may read (electron/roomReader.cjs). */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function fail(message) {
  console.error(`${path.basename(process.argv[1], ".mjs")}: ${message}`);
  process.exit(1);
}

export function readingDir() {
  const home = os.homedir();
  const appData =
    process.platform === "win32"
      ? process.env.APPDATA || path.join(home, "AppData", "Roaming")
      : process.env.XDG_CONFIG_HOME || path.join(home, ".config");
  return path.join(appData, "crewcrows-reading");
}

export function listRooms(dir) {
  try {
    return fs
      .readdirSync(dir)
      .filter((name) => name.endsWith(".jsonl"))
      .map((name) => name.slice(0, -".jsonl".length));
  } catch (err) {
    if (err.code !== "ENOENT") fail(`cannot read ${dir}`);
    return [];
  }
}

export function findRoom(dir, wanted) {
  const found = listRooms(dir).filter(
    (room) => room === wanted || room.endsWith(`.${wanted}`),
  );
  if (found.length !== 1) {
    fail(found.length ? `more than one: ${found.join(", ")}` : `no room ${wanted}`);
  }
  return found[0];
}

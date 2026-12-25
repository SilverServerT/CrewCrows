import type { RoomProject } from "../config";

/** The parts of a room's project that say where its code comes from. */
export type ProjectSource = Pick<
  RoomProject,
  "repoUrl" | "defaultBranch" | "outputDir"
>;

/** Someone in the crew changed a room's project; the owner decides. */
export type ProjectChange = {
  roomId: string;
  /** A claimed name, for showing only. */
  from: string;
  ts: number;
  next: ProjectSource;
};

export const PROJECT_SOURCE_FIELDS = [
  ["repoUrl", "Repo URL"],
  ["defaultBranch", "Branch"],
  ["outputDir", "Output dir"],
] as const;

export function projectSource(project: RoomProject | undefined): ProjectSource {
  return {
    ...(project?.repoUrl ? { repoUrl: project.repoUrl } : {}),
    ...(project?.defaultBranch ? { defaultBranch: project.defaultBranch } : {}),
    ...(project?.outputDir ? { outputDir: project.outputDir } : {}),
  };
}

export const sourceKey = (source: ProjectSource): string =>
  JSON.stringify(PROJECT_SOURCE_FIELDS.map(([field]) => source[field] ?? ""));

/**
 * Changes the owner did not want, per `crewId:roomId`. The crew repeats its
 * room list every few seconds, so a "no" must hold, also after a restart.
 */
export const KEPT_PROJECTS_KEY = "crew.keptProjects.v1";
const MAX_ROOMS = 200;
const MAX_PER_ROOM = 20;

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function load(storage: StorageLike): Array<[string, string[]]> {
  try {
    const saved: unknown = JSON.parse(storage.getItem(KEPT_PROJECTS_KEY) ?? "{}");
    if (typeof saved !== "object" || saved === null) return [];
    return Object.entries(saved).flatMap(([key, list]) =>
      Array.isArray(list)
        ? [[key, list.filter((v) => typeof v === "string")] as [string, string[]]]
        : [],
    );
  } catch {
    return [];
  }
}

/** The changes refused for one room, as `sourceKey`s. */
export function refusedChanges(
  crewId: string,
  roomId: string,
  storage: StorageLike = localStorage,
): string[] {
  const key = `${crewId}:${roomId}`;
  return load(storage).find(([k]) => k === key)?.[1] ?? [];
}

export function setRefusedChanges(
  crewId: string,
  roomId: string,
  refused: string[],
  storage: StorageLike = localStorage,
): void {
  const key = `${crewId}:${roomId}`;
  const others = load(storage).filter(([k]) => k !== key);
  const next: Array<[string, string[]]> = refused.length
    ? [...others, [key, refused.slice(-MAX_PER_ROOM)]]
    : others;
  try {
    storage.setItem(
      KEPT_PROJECTS_KEY,
      JSON.stringify(Object.fromEntries(next.slice(-MAX_ROOMS))),
    );
  } catch {
    // Without it the question comes back; nothing is applied.
  }
}

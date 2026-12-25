/** Rooms where this device chose to skip "Join this project". */
export const PROJECT_JOIN_SKIP_KEY = "crew.projectJoinSkip.v1";
const PROJECT_JOIN_SKIP_MAX_KEYS = 200;

export function loadProjectJoinSkip(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(PROJECT_JOIN_SKIP_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const out: Record<string, boolean> = {};
    let count = 0;
    for (const [key, value] of Object.entries(
      parsed as Record<string, unknown>,
    )) {
      if (count >= PROJECT_JOIN_SKIP_MAX_KEYS) break;
      if (
        !key ||
        key.length > 300 ||
        key === "__proto__" ||
        key === "constructor" ||
        key === "prototype"
      ) {
        continue;
      }
      if (value === true) {
        out[key] = true;
        count += 1;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveProjectJoinSkip(map: Record<string, boolean>): void {
  try {
    localStorage.setItem(PROJECT_JOIN_SKIP_KEY, JSON.stringify(map));
  } catch {
    // Persistence is best-effort.
  }
}

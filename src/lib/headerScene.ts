/** The picture behind the crew name, by the time on this device. */
export type HeaderScene =
  | "dawn"
  | "sunrise"
  | "day"
  | "evening"
  | "night"
  | "christmas";

/** Hour each picture starts. Before the first one it is still night. */
const STARTS: ReadonlyArray<readonly [number, HeaderScene]> = [
  [5, "dawn"],
  [7, "sunrise"],
  [10, "day"],
  [17, "evening"],
  [22, "night"],
];
const MORNING = STARTS[0][0];

/** December 6 to January 1: every other evening, and each one from 24 to 26. */
function isChristmasEvening(month: number, day: number): boolean {
  if (month === 1) return day === 1;
  if (month !== 12 || day < 6) return false;
  return day % 2 === 0 || day === 25;
}

export function headerScene(now: Date): HeaderScene {
  const hour = now.getHours();
  const scene = STARTS.findLast(([start]) => hour >= start)?.[1] ?? "night";
  if (scene !== "evening" && scene !== "night") return scene;
  // After midnight it is still the evening before.
  const evening = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - (hour < MORNING ? 1 : 0),
  );
  return isChristmasEvening(evening.getMonth() + 1, evening.getDate())
    ? "christmas"
    : scene;
}

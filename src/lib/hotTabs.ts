import type { HotTabView } from "../components/CodePanel";
import type { HotSessions } from "../hooks/useHotSessions";
import {
  DEV_HOT_TAB_ID,
  deriveHotBuildState,
  foreignHotTabId,
  hotBuildKey,
  ownHotTabId,
  type CrewHotBuild,
  type HotFollowPrefs,
} from "./hotload";
import { sessionShownFor } from "./hotSessions";

/** What this device's own hash of a build directory said. */
export type HotLocal = Record<
  string,
  { buildId: string | null; hasLocal: boolean }
>;

// Hotload view models: tabs for the dev server, our published build,
// and each announced peer build; chat-card states derive from the
// same locally-verified comparisons (never the builder's claim).

export function buildHotCardStates(
  hotBuilds: Record<string, CrewHotBuild>,
  hotLocal: HotLocal,
): Record<string, string> {
  const hotCardStates: Record<string, string> = {};
  for (const [key, build] of Object.entries(hotBuilds)) {
    if (build.action !== "publish") {
      hotCardStates[key] = "stopped";
      continue;
    }
    const local = hotLocal[key];
    const state = deriveHotBuildState({
      announcedBuildId: build.buildId,
      localBuildId: local?.buildId ?? null,
      hasLocal: local?.hasLocal ?? false,
    });
    hotCardStates[key] =
      state === "current" ? "current on this device" : "sync needed";
  }
  return hotCardStates;
}

export function buildHotTabs({
  previewUrl,
  ownHot,
  hotBuilds,
  hotLocal,
  hotSessions,
  hotPills,
  hotFollow,
  hotViewing,
  hotReloadNonces,
}: {
  previewUrl: string;
  ownHot: { slug: string; url: string; buildId: string } | null;
  hotBuilds: Record<string, CrewHotBuild>;
  hotLocal: HotLocal;
  hotSessions: HotSessions;
  hotPills: Record<string, string>;
  hotFollow: HotFollowPrefs;
  hotViewing: Record<string, string[]>;
  hotReloadNonces: Record<string, number>;
}): HotTabView[] {
  return [
    {
      id: DEV_HOT_TAB_ID,
      label: "Mine · dev server",
      kind: "dev",
      url: previewUrl,
    },
    ...(ownHot
      ? [
          {
            id: ownHotTabId(ownHot.slug),
            label: `Mine · ${ownHot.slug}`,
            kind: "own" as const,
            url: ownHot.url,
            displayBuildId: ownHot.buildId,
            announcedBuildId: ownHot.buildId,
            localBuildId: ownHot.buildId,
            stateLabel: "● current",
            reloadNonce: hotReloadNonces[ownHotTabId(ownHot.slug)] ?? 0,
          },
        ]
      : []),
    ...Object.values(hotBuilds).map((build): HotTabView => {
      const key = hotBuildKey(build.from, build.topic);
      const tabId = foreignHotTabId(build.from, build.topic);
      const local = hotLocal[key];
      const shared = hotSessions[build.topic];
      const sess =
        shared && sessionShownFor(shared, key, build, hotBuilds)
          ? shared
          : undefined;
      const state =
        build.action !== "publish"
          ? "gone"
          : deriveHotBuildState({
              announcedBuildId: build.buildId,
              localBuildId: local?.buildId ?? sess?.displayedBuildId ?? null,
              hasLocal: (local?.hasLocal ?? false) || Boolean(sess),
            });
      // The frame may lag the local dir (paused/unfollowed): that
      // snapshot is never presented as current.
      const displayedStale = Boolean(
        sess &&
          local?.buildId &&
          sess.displayedBuildId !== local.buildId,
      );
      return {
        id: tabId,
        label: `${build.from}'s build`,
        kind: "foreign",
        url: sess?.url ?? null,
        displayBuildId: sess?.displayedBuildId ?? null,
        announcedBuildId: build.buildId,
        localBuildId: local?.buildId ?? sess?.displayedBuildId ?? null,
        stateLabel:
          state === "gone"
            ? "stopped"
            : displayedStale
              ? "↑ update available"
              : state === "current"
                ? "● current"
                : state === "paused-mismatch"
                  ? "⚠ sync needed"
                  : "⚠ not on this device",
        pill: hotPills[tabId] ?? null,
        following: hotFollow.follow[key] === true,
        viewingNames: hotViewing[key] ?? [],
        gone: build.action !== "publish",
        reloadNonce: hotReloadNonces[tabId] ?? 0,
      };
    }),
  ];
}

import type { HotSessions } from "../hooks/useHotSessions";
import type { HotStartResult } from "./desktop";
import { buildIdMatches, type CrewHotBuild } from "./hotload";

// One preview session exists per topic, so people who share a topic share it.
// `openedFor` records whose tab it was opened for, and with which build id.

type HotSession = HotSessions[string];

/** May this person's tab show the session? */
export function sessionShownFor(
  sess: HotSession,
  key: string,
  build: CrewHotBuild,
  hotBuilds: Record<string, CrewHotBuild>,
): boolean {
  const opened = sess.openedFor?.[key];
  if (opened !== sess.displayedBuildId) return false;
  if (sess.buildId === opened || sess.buildId === build.buildId) return true;
  // A paused snapshot stays, unless the server now holds someone else's build.
  return !Object.values(hotBuilds).some(
    (other) =>
      other.topic === build.topic &&
      other.from !== build.from &&
      other.buildId === sess.buildId,
  );
}

/** Show the verified `buildId` in this person's tab, if the session serves it. */
export function showOpened(
  sessions: HotSessions,
  slug: string,
  key: string,
  buildId: string,
  started?: HotSession,
): HotSessions {
  const prev = sessions[slug];
  const base = started ? { ...started, openedFor: prev?.openedFor } : prev;
  if (!base || base.buildId !== buildId) return sessions;
  return {
    ...sessions,
    [slug]: {
      ...base,
      displayedBuildId: buildId,
      openedFor: { ...base.openedFor, [key]: buildId },
    },
  };
}

export function dropSession(sessions: HotSessions, slug: string): HotSessions {
  return Object.fromEntries(
    Object.entries(sessions).filter(([name]) => name !== slug),
  );
}

/** The files behind a session changed. Only announced builds are displayed. */
export function applyLocalChange(
  sessions: HotSessions,
  slug: string,
  buildId: string,
  builders: {
    key: string;
    buildId: string;
    following: boolean;
    active: boolean;
  }[],
): HotSessions {
  const cur = sessions[slug];
  if (!cur) return sessions;
  return builders
    .filter(
      (b) =>
        b.buildId === buildId &&
        (b.following || (b.active && cur.openedFor?.[b.key] !== undefined)),
    )
    .reduce<HotSessions>(
      (next, b) => showOpened(next, slug, b.key, buildId),
      { ...sessions, [slug]: { ...cur, buildId } },
    );
}

/** A reload reads the files as they are now, so they have to be verified. */
export function reloadOpened(
  sessions: HotSessions,
  slug: string,
  key: string,
  announcedBuildId: string,
): HotSessions {
  const cur = sessions[slug];
  const opened = cur?.openedFor?.[key];
  if (!cur || opened === undefined) return sessions;
  if (cur.buildId === announcedBuildId) {
    return showOpened(sessions, slug, key, announcedBuildId);
  }
  if (cur.buildId === opened) return sessions;
  const openedFor = Object.fromEntries(
    Object.entries(cur.openedFor ?? {}).filter(([name]) => name !== key),
  );
  return { ...sessions, [slug]: { ...cur, openedFor } };
}

export type HotEnsureResult =
  /** The session serves the build; `started` is set when it is a new one. */
  | { kind: "ready"; started?: HotSession }
  /** The topic holds our own published build, which is never replaced. */
  | { kind: "own" }
  | { kind: "failed" };

/**
 * Get a session serving `buildId` from this device's files. Starting a topic
 * replaces whatever runs under it, so our own topic is never started or stopped.
 */
export async function ensureHotSession({
  slug,
  buildId,
  sessionsRef,
  ownSlugRef,
  start,
  stop,
}: {
  slug: string;
  buildId: string;
  sessionsRef: { readonly current: HotSessions };
  /** The topic we publish, or are publishing right now. */
  ownSlugRef: { readonly current: string | null };
  start: () => Promise<HotStartResult>;
  stop: () => Promise<unknown>;
}): Promise<HotEnsureResult> {
  if (buildIdMatches(sessionsRef.current[slug]?.buildId, buildId)) {
    return { kind: "ready" };
  }
  if (ownSlugRef.current === slug) return { kind: "own" };
  const result = await start();
  // We may have started publishing while this was on its way.
  if (ownSlugRef.current === slug) return { kind: "own" };
  if (
    result.ok &&
    result.session &&
    buildIdMatches(result.session.buildId, buildId)
  ) {
    const { url, port } = result.session;
    return {
      kind: "ready",
      started: { url, port, buildId, displayedBuildId: buildId, slug },
    };
  }
  try {
    await stop();
  } catch {
    // Nothing was opened either way.
  }
  return { kind: "failed" };
}

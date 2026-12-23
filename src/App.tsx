import { useCallback, useEffect, useState } from "react";
import { APP_NAME } from "./branding";
import { applyAccent, loadAccent } from "./lib/accent";
import { applyThemeMode, loadThemeMode, resolveTheme } from "./lib/theme";
import { config } from "./config";
import { getDesktop } from "./lib/desktop";
import { loadUiSoundSettings, playUiSound } from "./lib/uiSounds";
import { AppShell } from "./components/AppShell";
import { InviteGate } from "./components/InviteGate";
import { StartScreen } from "./components/StartScreen";
import {
  clearSession,
  createLocalSession,
  readSession,
  storedDisplayName,
  stripInviteFromUrl,
  tokenFromLocation,
  updateDisplayName,
  validateSession,
  type Session,
} from "./lib/invite";
import {
  crewFromInvite,
  crewJoinCodeFromLocation,
  createCrew,
  decodeCrewInvite,
  loadActiveCrewId,
  loadCrews,
  canRotateCrewCredentials,
  removeCrew,
  rotateCrewCredentials,
  resolveActiveCrew,
  saveActiveCrewId,
  saveCrews,
  upsertCrew,
  type Crew,
} from "./lib/crews";

type StartResult = { ok: true } | { ok: false; error: string };

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [inviteFromLink, setInviteFromLink] = useState<string | null>(null);
  const [crews, setCrews] = useState<Crew[]>([]);
  const [activeCrewId, setActiveCrewId] = useState<string | null>(null);

  useEffect(() => {
    const mode = loadThemeMode();
    applyAccent(loadAccent(), resolveTheme(mode));
    applyThemeMode(mode);
  }, []);

  // One-shot crow jingle on app startup (respects Settings → Audio toggles).
  useEffect(() => {
    const timer = window.setTimeout(() => {
      playUiSound("startup", loadUiSoundSettings());
    }, 250);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function boot() {
      // Crew invite link opened in this app/web build: `#/join/<code>`.
      let crewsList = loadCrews();
      const joinCode = crewJoinCodeFromLocation();
      if (joinCode) {
        const payload = decodeCrewInvite(joinCode);
        if (payload) {
          const { crews: next, crew } = upsertCrew(
            crewsList,
            crewFromInvite(payload, crewsList.map((c) => c.id)),
          );
          crewsList = next;
          saveCrews(crewsList);
          saveActiveCrewId(crew.id);
        }
        const url = new URL(window.location.href);
        if (url.hash.startsWith("#/join/") || url.hash.startsWith("#join/")) {
          url.hash = "";
        }
        window.history.replaceState({}, "", url.toString());
      }

      const fromLink = tokenFromLocation();
      if (fromLink) {
        setInviteFromLink(fromLink);
        stripInviteFromUrl();
      }

      const existing = await validateSession(readSession());
      if (!cancelled) {
        setCrews(crewsList);
        setActiveCrewId(resolveActiveCrew(crewsList)?.id ?? loadActiveCrewId());
        setSession(existing);
        setBootstrapping(false);
      }
    }

    void boot();
    return () => {
      cancelled = true;
    };
  }, []);

  const persistCrews = useCallback((next: Crew[]) => {
    setCrews(next);
    saveCrews(next);
  }, []);

  // crew://join/<code> deep links (packaged desktop only; no-op in a
  // browser). Mirrors the `#/join/<code>` boot path above: decode,
  // upsert (merging any new channels), persist, and activate. With no
  // session yet the saved crew simply shows on the start screen.
  useEffect(() => {
    const desktop = getDesktop();
    if (!desktop) return;
    return desktop.onJoinLink((code) => {
      const payload = decodeCrewInvite(code);
      if (!payload) return;
      const current = loadCrews();
      const { crews: next, crew } = upsertCrew(
        current,
        crewFromInvite(
          payload,
          current.map((c) => c.id),
        ),
      );
      persistCrews(next);
      setActiveCrewId(crew.id);
      saveActiveCrewId(crew.id);
    });
  }, [persistCrews]);

  /** Establish (or refresh) the local profile session for a display name. */
  const establishSession = useCallback(
    (displayName: string): StartResult => {
      const name = displayName.trim().slice(0, 32);
      if (!name) return { ok: false, error: "Pick a display name." };
      if (session && session.displayName === name) return { ok: true };
      if (session) {
        const next = updateDisplayName(name);
        if (next) {
          setSession(next);
          return { ok: true };
        }
      }
      const created = createLocalSession(name);
      if (!created.ok) return { ok: false, error: created.error };
      setSession(created.session);
      return { ok: true };
    },
    [session],
  );

  const enterCrew = useCallback(
    (crewId: string, displayName: string): StartResult => {
      const result = establishSession(displayName);
      if (!result.ok) return result;
      setActiveCrewId(crewId);
      saveActiveCrewId(crewId);
      return { ok: true };
    },
    [establishSession],
  );

  const handleCreateCrew = useCallback(
    (crewName: string, displayName: string): StartResult => {
      const name = crewName.trim().slice(0, 40);
      if (!name) return { ok: false, error: "Name your crew." };
      const established = establishSession(displayName);
      if (!established.ok) return established;
      const crew = createCrew(name, crews.map((c) => c.id));
      persistCrews([...crews, crew]);
      setActiveCrewId(crew.id);
      saveActiveCrewId(crew.id);
      return { ok: true };
    },
    [crews, establishSession, persistCrews],
  );

  const handleJoinCrew = useCallback(
    (code: string, displayName: string): StartResult => {
      const payload = decodeCrewInvite(code);
      if (!payload) {
        return {
          ok: false,
          error: "That doesn't look like a crew invite code or link.",
        };
      }
      const established = establishSession(displayName);
      if (!established.ok) return established;
      const { crews: next, crew } = upsertCrew(
        crews,
        crewFromInvite(payload, crews.map((c) => c.id)),
      );
      persistCrews(next);
      setActiveCrewId(crew.id);
      saveActiveCrewId(crew.id);
      return { ok: true };
    },
    [crews, establishSession, persistCrews],
  );

  const handleSwitchCrew = useCallback((crewId: string) => {
    setActiveCrewId(crewId);
    saveActiveCrewId(crewId);
  }, []);

  const handleUpdateCrew = useCallback(
    (next: Crew) => {
      persistCrews(crews.map((c) => (c.id === next.id ? next : c)));
    },
    [crews, persistCrews],
  );

  const handleRotateCrew = useCallback(
    (crewId: string) => {
      const target = crews.find((c) => c.id === crewId);
      if (!target || !canRotateCrewCredentials(target)) return;
      persistCrews(
        crews.map((c) =>
          c.id === crewId ? rotateCrewCredentials(c) : c,
        ),
      );
    },
    [crews, persistCrews],
  );

  const handleLeaveCrew = useCallback(
    (crewId: string) => {
      const next = removeCrew(crews, crewId);
      persistCrews(next);
      if (crewId === activeCrewId) {
        const fallback = resolveActiveCrew(next);
        setActiveCrewId(fallback?.id ?? null);
        if (fallback) saveActiveCrewId(fallback.id);
      }
    },
    [activeCrewId, crews, persistCrews],
  );

  const handleSignOut = useCallback(() => {
    clearSession();
    setSession(null);
  }, []);

  if (bootstrapping) {
    return (
      <div className="boot">
        <p>Loading {APP_NAME}…</p>
      </div>
    );
  }

  // Legacy single-server builds (invite hashes / guest password baked
  // in) still gate on the invite. Generic binaries have neither, so
  // they go straight to the crew start screen.
  const legacyGate = config.inviteHashes.length > 0 || Boolean(config.guestPasswordHash);
  if (!session && legacyGate) {
    return (
      <InviteGate
        initialToken={inviteFromLink}
        onAuthenticated={(next) => {
          setSession(next);
          setInviteFromLink(null);
        }}
      />
    );
  }

  const activeCrew =
    crews.find((c) => c.id === activeCrewId) ?? resolveActiveCrew(crews);

  if (!session || !activeCrew) {
    return (
      <StartScreen
        crews={crews}
        initialName={session?.displayName ?? storedDisplayName()}
        onEnterCrew={enterCrew}
        onCreateCrew={handleCreateCrew}
        onJoinCrew={handleJoinCrew}
      />
    );
  }

  return (
    <AppShell
      key={activeCrew.id}
      crew={activeCrew}
      crews={crews}
      session={session}
      onRename={(next) => {
        setSession(next);
      }}
      onSignOut={handleSignOut}
      onSwitchCrew={handleSwitchCrew}
      onCreateCrew={handleCreateCrew}
      onJoinCrew={handleJoinCrew}
      onLeaveCrew={handleLeaveCrew}
      onRotateCrew={handleRotateCrew}
      onUpdateCrew={handleUpdateCrew}
    />
  );
}

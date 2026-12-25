import { useCallback, useEffect, useState } from "react";
import { APP_NAME } from "./branding";
import { applyAccent, loadAccent } from "./lib/accent";
import { applyThemeMode, loadThemeMode, resolveTheme } from "./lib/theme";
import { config } from "./config";
import { moveCloudWhisper } from "./lib/cloudWhisper";
import { getDesktop } from "./lib/desktop";
import { loadUiSoundSettings, playUiSound } from "./lib/uiSounds";
import { AppShell } from "./components/AppShell";
import { InviteGate } from "./components/InviteGate";
import { ConfirmModal } from "./components/ConfirmModal";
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
import { loadAllChatHistory } from "./lib/chatHistory";
import { storedImageRefs } from "./lib/chatStore";
import { createCrewList } from "./lib/crewList";
import { deleteCrewData, rememberLeftCrew, withOldId } from "./lib/leftCrews";
import {
  crewFromInvite,
  crewJoinCodeFromLocation,
  createCrew,
  decodeCrewInvite,
  findCrewByRoomPassword,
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
  type CrewInvitePayload,
} from "./lib/crews";

type StartResult = { ok: true } | { ok: false; error: string };

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [inviteFromLink, setInviteFromLink] = useState<string | null>(null);
  const [crews, setCrews] = useState<Crew[]>([]);
  const [crewList] = useState(() =>
    createCrewList((next) => {
      setCrews(next);
      saveCrews(next);
    }),
  );
  const [activeCrewId, setActiveCrewId] = useState<string | null>(null);
  // Any website can offer an invite link, so a link only asks.
  const [linkInvite, setLinkInvite] = useState<CrewInvitePayload | null>(null);
  const askToJoin = useCallback((code: string) => {
    const payload = decodeCrewInvite(code);
    // An open question stays as it is until it is answered.
    if (payload) setLinkInvite((open) => open ?? payload);
  }, []);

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
      const joinCode = crewJoinCodeFromLocation();
      if (joinCode) {
        askToJoin(joinCode);
        const url = new URL(window.location.href);
        if (url.hash.startsWith("#/join/") || url.hash.startsWith("#join/")) {
          url.hash = "";
        }
        window.history.replaceState({}, "", url.toString());
      }

      // Before the await below: a joined link may add a crew meanwhile.
      crewList.start(loadCrews());

      const fromLink = tokenFromLocation();
      if (fromLink) {
        setInviteFromLink(fromLink);
        stripInviteFromUrl();
      }

      const existing = await validateSession(readSession());
      if (!cancelled) {
        setCrews(crewList.current());
        setActiveCrewId(
          resolveActiveCrew(crewList.current())?.id ?? loadActiveCrewId(),
        );
        setSession(existing);
        setBootstrapping(false);
      }
    }

    void boot();
    return () => {
      cancelled = true;
    };
  }, [askToJoin, crewList]);

  // crew://join/<code> deep links (packaged desktop only; no-op in a
  // browser). Ask, like the `#/join/<code>` boot path above.
  useEffect(() => {
    const desktop = getDesktop();
    if (!desktop) return;
    return desktop.onJoinLink(askToJoin);
  }, [askToJoin]);

  /** Add the crew of an invite (merging any new channels) and open it. */
  const addInvitedCrew = useCallback(
    (payload: CrewInvitePayload) => {
      const current = crewList.current();
      const ids = current.map((c) => c.id);
      const { crews: next, crew } = upsertCrew(
        current,
        withOldId(crewFromInvite(payload, ids), ids),
      );
      crewList.replace(next);
      setActiveCrewId(crew.id);
      saveActiveCrewId(crew.id);
    },
    [crewList],
  );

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
      const current = crewList.current();
      const crew = createCrew(name, current.map((c) => c.id));
      crewList.replace([...current, crew]);
      setActiveCrewId(crew.id);
      saveActiveCrewId(crew.id);
      return { ok: true };
    },
    [crewList, establishSession],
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
      addInvitedCrew(payload);
      return { ok: true };
    },
    [addInvitedCrew, establishSession],
  );

  const handleSwitchCrew = useCallback((crewId: string) => {
    setActiveCrewId(crewId);
    saveActiveCrewId(crewId);
  }, []);

  const handleRotateCrew = useCallback(
    (crewId: string) => {
      const target = crewList.current().find((c) => c.id === crewId);
      if (!target || !canRotateCrewCredentials(target)) return;
      const rotated = rotateCrewCredentials(target);
      crewList.update(rotated);
      const desktop = getDesktop();
      if (!desktop) return;
      void moveCloudWhisper(desktop, target.room, rotated.room).then((moved) => {
        if (moved === "moved") {
          window.dispatchEvent(new Event("crew-cloud-whisper-changed"));
        } else if (moved === "failed") {
          console.warn("Whisper settings did not move to the new room.");
        }
      });
    },
    [crewList],
  );

  const handleLeaveCrew = useCallback(
    async (crewId: string, deleteData: boolean): Promise<string | null> => {
      const left = crewList.current().find((c) => c.id === crewId);
      if (!left) return null;
      if (deleteData) {
        try {
          const done = await getDesktop()?.forgetCrew(crewId, left.room);
          if (done && !done.ok) return done.error;
          deleteCrewData(crewId);
          await getDesktop()?.pruneChatImages(
            storedImageRefs(loadAllChatHistory()),
          );
        } catch {
          return "Couldn't delete everything on this device.";
        }
      } else {
        rememberLeftCrew(left);
      }
      const next = removeCrew(crewList.current(), crewId);
      crewList.replace(next);
      if (crewId === activeCrewId) {
        const fallback = resolveActiveCrew(next);
        setActiveCrewId(fallback?.id ?? null);
        if (fallback) saveActiveCrewId(fallback.id);
      }
      return null;
    },
    [activeCrewId, crewList],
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

  const knownCrew =
    linkInvite &&
    findCrewByRoomPassword(crews, linkInvite.room, linkInvite.password);
  const linkQuestion = linkInvite ? (
    <ConfirmModal
      title={knownCrew ? "Open server?" : "Join server?"}
      confirmLabel={knownCrew ? "Open server" : "Join server"}
      safe
      onCancel={() => setLinkInvite(null)}
      onConfirm={() => {
        setLinkInvite(null);
        addInvitedCrew(linkInvite);
      }}
    >
      {knownCrew ? (
        <>
          You opened an invite link for <strong>{knownCrew.name}</strong>. You
          already have this server.
        </>
      ) : (
        <>
          You opened an invite link for <strong>{linkInvite.name}</strong>. Join
          only if you trust who sent it.
        </>
      )}{" "}
      If you are in a call, you leave that call.
    </ConfirmModal>
  ) : null;

  if (!session || !activeCrew) {
    return (
      <>
        <StartScreen
          crews={crews}
          initialName={session?.displayName ?? storedDisplayName()}
          onEnterCrew={enterCrew}
          onCreateCrew={handleCreateCrew}
          onJoinCrew={handleJoinCrew}
        />
        {linkQuestion}
      </>
    );
  }

  return (
    <>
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
        onUpdateCrew={crewList.update}
      />
      {linkQuestion}
    </>
  );
}

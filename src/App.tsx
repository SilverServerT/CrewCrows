import { useEffect, useState } from "react";
import { AppShell } from "./components/AppShell";
import { InviteGate } from "./components/InviteGate";
import {
  codeHashFromLocation,
  readSession,
  stripInviteFromUrl,
  tokenFromLocation,
  validateSession,
  type Session,
} from "./lib/invite";

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [inviteFromLink, setInviteFromLink] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function boot() {
      const codeHash = codeHashFromLocation();
      if (codeHash) {
        try {
          localStorage.setItem("crew.roomCodeHash.v1", codeHash);
        } catch {
          // Ignore storage failures.
        }
      }
      const fromLink = tokenFromLocation();
      if (fromLink) {
        setInviteFromLink(fromLink);
        stripInviteFromUrl();
      }

      const existing = await validateSession(readSession());
      if (!cancelled) {
        setSession(existing);
        setBootstrapping(false);
      }
    }

    void boot();
    return () => {
      cancelled = true;
    };
  }, []);

  if (bootstrapping) {
    return (
      <div className="boot">
        <p>Loading {import.meta.env.VITE_SERVER_NAME || "Crew"}…</p>
      </div>
    );
  }

  if (!session) {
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

  return (
    <AppShell
      session={session}
      onRename={(next) => {
        setSession(next);
      }}
      onSignOut={() => {
        setSession(null);
      }}
    />
  );
}

import { useCallback, useRef, useState } from "react";
import { isCrewOnboardingDone, markCrewOnboardingDone } from "../lib/onboarding";

type Options = { crewId: string; closeAgentsRoom: () => void };

/** The first-run wizard, and opening Settings from it and coming back. */
export function useOnboarding({ crewId, closeAgentsRoom }: Options) {
  // Onboarding wizard: auto-shows once per crew/device until completed or
  // skipped; replayable from Settings without touching saved settings.
  const [onboardingOpen, setOnboardingOpen] = useState(
    () => !isCrewOnboardingDone(undefined, crewId),
  );
  const [onboardingSuspended, setOnboardingSuspended] = useState(false);
  const [onboardingRun, setOnboardingRun] = useState(0);
  const resumeOnboardingRef = useRef(false);
  // Settings popup/section are owned by Sidebar; requests are sent as a
  // prop instead of driving its DOM from here.
  const [settingsRequest, setSettingsRequest] = useState<{
    section: string;
    seq: number;
  } | null>(null);

  // AppShell is keyed by active crew id in App.tsx, so switching crews
  // remounts this shell and re-evaluates onboarding from storage above.

  const finishOnboarding = useCallback(
    (options: { skipped?: boolean } = {}) => {
      // First run marks completion; replaying an already-completed crew
      // closes without overwriting its original completedAt.
      if (!isCrewOnboardingDone(undefined, crewId)) {
        markCrewOnboardingDone(undefined, crewId, options);
      }
      setOnboardingOpen(false);
      setOnboardingSuspended(false);
      resumeOnboardingRef.current = false;
    },
    [crewId],
  );

  const openConnectionsSettings = useCallback(() => {
    closeAgentsRoom();
    setSettingsRequest((prev) => ({
      section: "connections",
      seq: (prev?.seq ?? 0) + 1,
    }));
  }, [closeAgentsRoom]);

  const handleOpenConnectionsFromWizard = useCallback(() => {
    resumeOnboardingRef.current = true;
    setOnboardingSuspended(true);
    openConnectionsSettings();
  }, [openConnectionsSettings]);

  const handleSettingsOpenChange = useCallback((open: boolean) => {
    if (!open && resumeOnboardingRef.current) {
      resumeOnboardingRef.current = false;
      setOnboardingSuspended(false);
    }
  }, []);

  const replayOnboarding = useCallback(() => {
    resumeOnboardingRef.current = false;
    setOnboardingSuspended(false);
    setOnboardingRun((n) => n + 1);
    setOnboardingOpen(true);
  }, []);

  return {
    onboardingOpen,
    onboardingSuspended,
    onboardingRun,
    settingsRequest,
    finishOnboarding,
    openConnectionsSettings,
    handleOpenConnectionsFromWizard,
    handleSettingsOpenChange,
    replayOnboarding,
  };
}

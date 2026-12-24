import { useCallback, useEffect, useRef, useState } from "react";
import {
  loadAgentShareSettings,
  saveAgentShareSettings,
  type AgentShareSettings,
} from "../lib/agentJobs";
import { ownShareLabel } from "../lib/agentPresence";
import { loadConnections } from "../lib/connections";

/** This device's Agent-share setting (the one-connection opt-in). */
export function useAgentShare(crewId: string) {
  const [agentShare, setAgentShare] = useState<AgentShareSettings>(() =>
    loadAgentShareSettings(),
  );
  const agentShareRef = useRef(agentShare);
  useEffect(() => {
    agentShareRef.current = agentShare;
  }, [agentShare]);
  // Null in a crew the share was not chosen for; settings still shows it.
  const ownSharedLabel = agentShare.enabled
    ? ownShareLabel(agentShare, crewId, loadConnections())
    : null;
  const ownSharedLabelRef = useRef(ownSharedLabel);
  useEffect(() => {
    ownSharedLabelRef.current = ownSharedLabel;
  }, [ownSharedLabel]);
  const saveAgentShare = useCallback(
    (settings: AgentShareSettings): string | null => {
      const saved = saveAgentShareSettings(settings);
      if (!saved.ok) return saved.error;
      setAgentShare(saved.value);
      return null;
    },
    [],
  );

  return {
    agentShare,
    agentShareRef,
    ownSharedLabel,
    ownSharedLabelRef,
    saveAgentShare,
  };
}

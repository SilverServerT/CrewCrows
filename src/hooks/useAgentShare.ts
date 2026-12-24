import { useCallback, useEffect, useRef, useState } from "react";
import {
  agentDisplayName,
  loadAgentShareSettings,
  saveAgentShareSettings,
  type AgentShareSettings,
} from "../lib/agentJobs";
import { loadConnections } from "../lib/connections";

/** This device's Agent-share setting (the one-connection opt-in). */
export function useAgentShare() {
  const [agentShare, setAgentShare] = useState<AgentShareSettings>(() =>
    loadAgentShareSettings(),
  );
  const agentShareRef = useRef(agentShare);
  useEffect(() => {
    agentShareRef.current = agentShare;
  }, [agentShare]);
  const ownSharedLabel = (() => {
    if (!agentShare.enabled) return null;
    const conn = loadConnections().find(
      (c) => c.id === agentShare.connectionId,
    );
    return conn ? agentDisplayName(conn) : null;
  })();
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

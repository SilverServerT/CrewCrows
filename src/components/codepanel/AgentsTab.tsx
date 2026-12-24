import { useState } from "react";
import type { CrewDesktop } from "../../lib/desktop";
import { KnowledgeReview } from "./KnowledgeReview";

type AgentRepoAccess = {
  read: boolean;
  write: boolean;
  allowRemoteWrite: boolean;
};

type Props = {
  sharedAgents?: Array<{ agent: string; owner: string }>;
  ownSharedLabel?: string | null;
  onAskAgent?: (
    agent: string,
    prompt: string,
    chainStep?: { agent: string; prompt: string; targetOwner?: string },
    targetOwner?: string,
  ) => void;
  agentRepoAccess?: AgentRepoAccess;
  onSetAgentRepoAccess?: (next: AgentRepoAccess) => void;
  hasSavedProject: boolean;
  desktop?: CrewDesktop | null;
  crewId?: string;
  channelId?: string;
  /** Changes when the repo may have changed. */
  repoVersion?: string;
};

export function AgentsTab({
  sharedAgents,
  ownSharedLabel,
  onAskAgent,
  agentRepoAccess,
  onSetAgentRepoAccess,
  hasSavedProject,
  desktop,
  crewId,
  channelId,
  repoVersion,
}: Props) {
  const [askAgentKey, setAskAgentKey] = useState("");
  const [askPrompt, setAskPrompt] = useState("");
  const [thenAgentKey, setThenAgentKey] = useState("");
  const [thenPrompt, setThenPrompt] = useState(
    "Review the previous answer and improve it where needed:",
  );
  const agentByKey = (key: string) =>
    sharedAgents?.find((s) => `${s.owner}:${s.agent}` === key);
  const selectedAgent = agentByKey(askAgentKey) ?? sharedAgents?.[0] ?? null;
  const selectedThenAgent = agentByKey(thenAgentKey) ?? null;
  const askReason = !selectedAgent
    ? "Choose an agent first"
    : !askPrompt.trim()
      ? "Write a prompt first"
      : null;
  const canWrite = (agentRepoAccess?.read ?? false) && (agentRepoAccess?.write ?? false);

  return (
    <div
      className="codepanel__panel"
      id="codepanel-panel-agent"
      role="tabpanel"
      aria-labelledby="codepanel-tab-agent"
    >
      {onAskAgent ? (
        <form
          className="codepanel__ask"
          onSubmit={(event) => {
            event.preventDefault();
            if (!selectedAgent || !askPrompt.trim()) return;
            onAskAgent(
              selectedAgent.agent,
              askPrompt.trim(),
              selectedThenAgent
                ? {
                    agent: selectedThenAgent.agent,
                    prompt:
                      thenPrompt.trim() ||
                      "Review the previous answer and improve it where needed:",
                    ...(selectedThenAgent.owner
                      ? { targetOwner: selectedThenAgent.owner }
                      : {}),
                  }
                : undefined,
              selectedAgent.owner,
            );
            setAskPrompt("");
          }}
        >
          <div className="codepanel__ask-head">
            <strong>Ask a shared agent</strong>
            {ownSharedLabel ? <span>· yours: {ownSharedLabel}</span> : null}
          </div>
          <label className="field">
            <span>Agent</span>
            <select
              value={
                selectedAgent
                  ? `${selectedAgent.owner}:${selectedAgent.agent}`
                  : ""
              }
              onChange={(event) => setAskAgentKey(event.target.value)}
              aria-label="Shared agent"
              disabled={!sharedAgents || sharedAgents.length === 0}
            >
              {(!sharedAgents || sharedAgents.length === 0) && (
                <option value="">No shared agents in this room yet</option>
              )}
              {sharedAgents?.map((s) => (
                <option key={`${s.owner}:${s.agent}`} value={`${s.owner}:${s.agent}`}>
                  {s.agent} (via {s.owner})
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Prompt</span>
            <textarea
              rows={3}
              value={askPrompt}
              onChange={(event) => setAskPrompt(event.target.value)}
              placeholder="Ask it to review, explain, draft, debug…"
              aria-label="Agent job prompt"
            />
          </label>
          <label className="field">
            <span>Then ask (optional, agent-to-agent)</span>
            <select
              value={thenAgentKey}
              onChange={(event) => setThenAgentKey(event.target.value)}
              aria-label="Then ask another agent"
            >
              <option value="">— no follow-up —</option>
              {sharedAgents?.map((s) => (
                <option key={`then:${s.owner}:${s.agent}`} value={`${s.owner}:${s.agent}`}>
                  {s.agent} (via {s.owner})
                </option>
              ))}
            </select>
          </label>
          {selectedThenAgent ? (
            <label className="field">
              <span>Follow-up prompt</span>
              <input
                type="text"
                value={thenPrompt}
                onChange={(event) => setThenPrompt(event.target.value)}
                aria-label="Follow-up prompt for the second agent"
              />
            </label>
          ) : null}
          <div className="room-create__row codepanel__action-row">
            <button
              type="submit"
              className="btn btn--primary room-create__btn"
              disabled={Boolean(askReason)}
            >
              Ask agent
            </button>
            {askReason ? (
              <span className="codepanel__hint codepanel__disabled-reason">
                {askReason}
              </span>
            ) : null}
          </div>
          <p className="codepanel__repo-status">
            Runs on the agent owner’s device; prompts and answers are visible
            in this channel.
          </p>
        </form>
      ) : null}
      {desktop && crewId && channelId && agentRepoAccess?.read ? (
        <KnowledgeReview
          key={`${crewId}:${channelId}`}
          desktop={desktop}
          room={{ crewId, channelId }}
          refreshKey={repoVersion ?? ""}
        />
      ) : null}
      {onSetAgentRepoAccess ? (
        <>
          <div className="codepanel__access">
            <span className="codepanel__repo-status">
              AI agents in this room (this device only):
            </span>
            <label>
              <input
                type="checkbox"
                checked={agentRepoAccess?.read ?? false}
                onChange={(event) => {
                  const read = event.target.checked;
                  onSetAgentRepoAccess({
                    read,
                    write: read ? agentRepoAccess?.write ?? false : false,
                    allowRemoteWrite: read
                      ? agentRepoAccess?.allowRemoteWrite ?? false
                      : false,
                  });
                }}
              />{" "}
              Let shared agents read this repo
            </label>
            <label>
              <input
                type="checkbox"
                checked={agentRepoAccess?.write ?? false}
                disabled={!(agentRepoAccess?.read ?? false)}
                onChange={(event) => {
                  const write = event.target.checked;
                  onSetAgentRepoAccess({
                    read: agentRepoAccess?.read ?? false,
                    write,
                    allowRemoteWrite: write
                      ? agentRepoAccess?.allowRemoteWrite ?? false
                      : false,
                  });
                }}
              />{" "}
              Let your own jobs write files + run the build command
            </label>
            {!(agentRepoAccess?.read ?? false) ? (
              <span className="codepanel__hint codepanel__disabled-reason">
                Enable repo read first
              </span>
            ) : null}
          </div>
          <div className="codepanel__remote-write" role="note">
            <strong>Remote write access (unsandboxed)</strong>
            <p className="codepanel__hint">
              Warning: allowing remote room members to write files or run the
              build command trusts them with this computer until builds run in
              a sandbox. Leave off in rooms where you do not trust everyone
              like someone at your keyboard.
            </p>
            <label className="audio-filter">
              <input
                type="checkbox"
                checked={agentRepoAccess?.allowRemoteWrite ?? false}
                disabled={!canWrite}
                onChange={(event) =>
                  onSetAgentRepoAccess({
                    read: agentRepoAccess?.read ?? false,
                    write: agentRepoAccess?.write ?? false,
                    allowRemoteWrite: event.target.checked,
                  })
                }
              />{" "}
              Also let remote room members use write/build tools
            </label>
            {!canWrite ? (
              <span className="codepanel__hint codepanel__disabled-reason">
                Enable repo read + write first
              </span>
            ) : null}
          </div>
        </>
      ) : null}
      {onSetAgentRepoAccess && !hasSavedProject ? (
        <p className="codepanel__hint">
          No project repo configured yet — add one in the Project tab so agents
          know where to work.
        </p>
      ) : null}
      {!onAskAgent && !onSetAgentRepoAccess ? (
        <p className="codepanel__hint">
          No shared agents or repo access controls for this room yet.
        </p>
      ) : null}
    </div>
  );
}

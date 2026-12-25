import { useSyncExternalStore } from "react";
import { ownLevel, type LevelStore } from "../lib/levels";
import { CrowAvatar } from "./CrowAvatar";
import {
  PeerMuteButton,
  SelfMicButton,
  type SelfMic,
} from "./PersonMuteButton";
import { useSpeakingHold } from "../hooks/useSpeakingHold";
import type { VdoPeer } from "../lib/vdo";
import {
  peerVolumeKey,
  type PeerVolumesMap,
} from "../lib/peerVolumes";
import {
  agentStatusBadge,
  isAgentStatusFresh,
  type CrewAgentStatus,
} from "../lib/agentStatus";

function LevelMeter({
  store,
  read,
}: {
  store: LevelStore;
  read: (levels: Record<string, number>) => number | null;
}) {
  const level = useSyncExternalStore(store.subscribe, () => read(store.get()), () => read(store.get()));
  const pct = level === null ? 0 : Math.max(0, Math.min(100, level * 100));
  const speaking = useSpeakingHold(level !== null && level > 0.08);
  return (
    <span
      className={`member__meter${speaking ? " member__meter--speaking" : ""}`}
      aria-hidden
      title={level === null ? undefined : `Volume ${Math.round(pct)}%`}
    >
      <i style={{ transform: `scaleX(${pct / 100})` }} />
    </span>
  );
}

type Props = {
  activeChannelId: string | null;
  selfName: string;
  selfLevelId: string | null;
  levelPeers: VdoPeer[];
  peers: VdoPeer[];
  /** Why a peer is marked as outdated, by connection. */
  versionMarks?: Record<string, string>;
  levelStore: LevelStore;
  agents?: Array<{
    name: string;
    handle: string;
    owner?: string;
    status?: CrewAgentStatus;
    online?: boolean;
    offlineReason?: string;
    /** True when the agent is shared with the crew (own or peer share). */
    shared?: boolean;
  }>;
  agentStatusByFrom?: Record<string, CrewAgentStatus>;
  /** Device-local per-person volume/mute preferences keyed by name. */
  peerVolumes?: PeerVolumesMap;
  onOpenPeerVolume?: (name: string, x: number, y: number) => void;
  onTogglePeerMute?: (name: string) => void;
  selfMic?: SelfMic;
  /** People whose connection dropped and who still have time to return. */
  lostPeers?: Array<{ streamID: string; label?: string }>;
};

const Reconnecting = () => (
  <span className="member__agent member__agent--outdated" title="Lost connection">
    reconnecting
  </span>
);

export function SidebarMembers({
  activeChannelId,
  selfName,
  selfLevelId,
  levelPeers,
  peers,
  versionMarks = {},
  levelStore,
  agents = [],
  agentStatusByFrom,
  peerVolumes = {},
  onOpenPeerVolume,
  onTogglePeerMute,
  selfMic = null,
  lostPeers = [],
}: Props) {
  return (
    <div className="sidebar__section sidebar__section--grow">
      <h2 className="sidebar__label">In channel</h2>
      {activeChannelId ? (
        <>
        <ul className="member-list">
          <li className="member member--self">
            <span className="member__who">
              <CrowAvatar name={selfName} size={26} />
              <span className="member__name">{selfName}</span>
              <span
                className="member__agent member__agent--user"
                title="This is you"
              >
                you
              </span>
            </span>
            {selfMic ? <SelfMicButton mic={selfMic} /> : null}
            <LevelMeter
              store={levelStore}
              read={(levels) => ownLevel(levels, selfLevelId, levelPeers)}
            />
          </li>
          {peers.map((peer) => {
            const status = peer.label
              ? agentStatusByFrom?.[peer.label]
              : undefined;
            const peerName = peer.label || peer.streamID || "Peer";
            const mutedForMe =
              peerVolumes[peerVolumeKey(peerName)]?.muted === true;
            const isLost = lostPeers.some((p) => p.streamID === peer.streamID);
            return (
              <li
                key={peer.uuid}
                className="member"
                onContextMenu={
                  onOpenPeerVolume
                    ? (e) => {
                        e.preventDefault();
                        onOpenPeerVolume(peerName, e.clientX, e.clientY);
                      }
                    : undefined
                }
              >
                <span className="member__who">
                  <CrowAvatar name={peerName} size={26} />
                  <span className="member__name">{peerName}</span>
                  {isLost ? <Reconnecting /> : null}
                  {versionMarks[peer.uuid] ? (
                    <span
                      className="member__agent member__agent--outdated"
                      role="img"
                      title={versionMarks[peer.uuid]}
                      aria-label={versionMarks[peer.uuid]}
                    >
                      old app
                    </span>
                  ) : null}
                  {status &&
                  isAgentStatusFresh(status) &&
                  !status.detail.startsWith("shared:") ? (
                    <span className="member__agent">
                      {agentStatusBadge(status)}
                    </span>
                  ) : null}
                </span>
                {/* A mute is stored by name, so a nameless peer has no button. */}
                {peer.label && onTogglePeerMute ? (
                  <PeerMuteButton
                    name={peer.label}
                    muted={mutedForMe}
                    onToggle={onTogglePeerMute}
                    onOpenVolume={onOpenPeerVolume}
                  />
                ) : null}
                {isLost ? null : (
                  <LevelMeter
                    store={levelStore}
                    read={(levels) =>
                      peer.streamID || peer.label
                        ? (levels[peer.streamID ?? ""] ??
                          (peer.label ? levels[peer.label] : undefined) ??
                          0)
                        : null
                    }
                  />
                )}
              </li>
            );
          })}
          {lostPeers
            .filter((lost) => !peers.some((p) => p.streamID === lost.streamID))
            .map((lost) => (
              <li key={`lost:${lost.streamID}`} className="member">
                <span className="member__who">
                  <CrowAvatar name={lost.label || "Peer"} size={26} />
                  <span className="member__name">{lost.label || "Peer"}</span>
                  <Reconnecting />
                </span>
              </li>
            ))}
          {agents.map((agent) => {
            const offline = agent.online === false;
            return (
              <li
                key={`agent:${agent.owner ?? ""}\u0000${agent.name}`}
                className={`member member--agent${offline ? " member--agent--offline" : ""}`}
                title={`@${agent.handle}${
                  agent.owner ? ` · via ${agent.owner}` : ""
                }${offline ? ` · ${agent.offlineReason ?? "Offline"}` : ""}`}
              >
                <span className="member__who">
                  <CrowAvatar
                    name={`agent-${agent.name}`}
                    size={26}
                    offline={offline}
                    title={agent.offlineReason ?? "Offline"}
                  />
                  <span className="member__agent member__agent--ai">AI</span>
                  <span className="member__namecol">
                    <span className="member__name">{agent.name}</span>
                    <span className="member__sub">
                      @{agent.handle}
                      {agent.owner ? ` · via ${agent.owner}` : ""}
                    </span>
                  </span>
                  {offline ? (
                    <span
                      className="member__offline"
                      title={agent.offlineReason ?? "Offline"}
                    >
                      {agent.offlineReason ?? "Offline"}
                    </span>
                  ) : null}
                  {agent.shared ? (
                    <span
                      className="member__agent member__agent--shared"
                      title={
                        agent.owner
                          ? `Shared by ${agent.owner} — runs on their device with their key`
                          : "Shared with the crew — others can ask this agent; runs on this device with your key"
                      }
                    >
                      Shared
                    </span>
                  ) : null}
                  {agent.status &&
                  isAgentStatusFresh(agent.status) &&
                  !agent.status.detail.startsWith("shared:") ? (
                    <span className="member__agent">
                      {agentStatusBadge(agent.status)}
                    </span>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
        </>
      ) : (
        <p className="sidebar__hint">Join a channel to see who’s here.</p>
      )}
    </div>
  );
}

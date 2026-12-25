/**
 * The entrance for everything other people send over the room's data pipe.
 *
 * Nothing in a message is trusted: `from`, `owner` and `origin` are claims.
 * What counts is the connection it came on and the room this device is in.
 * `vdoBridge.ts` has checked the shape of each message; here is decided what
 * may happen with it. The guest page's own events (mic, joining, levels,
 * devices) are not messages from people and stay in `AppShell`.
 */
import type { AgentJobLineage } from "./agentJobAuth";
import type { RemoteJobLimiter } from "./agentJobLimits";
import type { CrewAgentJob, CrewAgentResult } from "./agentJobs";
import {
  withAgentStatus,
  withPeerAnnouncement,
  type PeerSharedAnnouncements,
} from "./agentPresence";
import type { AgentJobLedger } from "./agentResults";
import { belongsInRoom, type IncomingSource } from "./channelScope";
import type { createChatEcho } from "./chatEcho";
import type { ChatEntry } from "./chatHistory";
import type { CrewChatSync } from "./chatSync";
import type { CrewAgentStatus } from "./agentStatus";
import {
  withNewest,
  type createChatLimits,
} from "./peerLimits";
import type { AgentVersionGate, PeerVersionTracker } from "./peerVersion";
import type { CrewRoomCatalog } from "./roomCatalog";
import { isOwnMessage } from "./speakerName";
import type { TypingUsers } from "./typing";
import type { VdoBridgeHandlers, VdoChatMessage } from "./vdo";

const TYPING_MS = 3000;
const MENTION_CHARS = 120;

type Update<T> = (next: (prev: T) => T) => void;

/**
 * Values that change while the room is open come as functions: the handlers
 * live as long as the bridge, so a plain value would go stale.
 */
export type PeerMessageDeps = {
  /** The room this bridge belongs to. */
  channelId: string;
  selfName: () => string;
  crewId: () => string;
  /** Ids of the rooms this crew has. */
  roomIds: () => readonly string[];
  roomMembers: () => {
    peers: Parameters<typeof belongsInRoom>[1];
    groups: Parameters<typeof belongsInRoom>[2];
  };

  chatEcho: ReturnType<typeof createChatEcho>;
  chatLimits: ReturnType<typeof createChatLimits>;
  appendChat: (
    entry: Omit<ChatEntry, "id">,
    channelId: string,
    crewId: string,
  ) => number;
  upgradeChatUid: (
    id: number,
    uid: string,
    channelId: string,
    crewId: string,
  ) => void;
  replaceChatImage: (
    id: number,
    image: string,
    channelId: string,
    crewId: string,
    original: Omit<ChatEntry, "id">,
  ) => void;
  persistChatImage: (dataUrl: string) => Promise<string>;
  notify: (title: string, body: string) => void;
  hasFocus: () => boolean;
  receiveChatSync: (sync: CrewChatSync, sender: string | null) => void;
  setTypingUsers: Update<TypingUsers>;

  versionTracker: Pick<PeerVersionTracker, "receive" | "gateAgentJob">;
  jobLedger: () => Pick<AgentJobLedger, "isOwn" | "acceptPeer">;
  remoteJobLimiter: Pick<RemoteJobLimiter, "openRoot" | "closeRoot">;
  receiveAgentJob: (
    job: CrewAgentJob,
    lineage: AgentJobLineage,
    versionGate: AgentVersionGate,
    connection: string | null,
  ) => boolean;
  receiveAgentResult: (
    result: CrewAgentResult,
    channelId: string,
    claimedOwner: string,
  ) => void;
  setPeerSharedAnnouncements: Update<PeerSharedAnnouncements>;
  setAgentStatusByFrom: Update<Record<string, CrewAgentStatus>>;

  receiveRoomCatalog: (catalog: CrewRoomCatalog) => void;
};

export type PeerMessageHandlers = Required<
  Pick<
    VdoBridgeHandlers,
    | "onChat"
    | "onTyping"
    | "onChatSync"
    | "onPeerData"
    | "onAgentJob"
    | "onAgentResult"
    | "onAgentStatus"
    | "onCrewRooms"
  >
>;

/** The row for a message. Only fields we know are copied. */
function chatEntryFrom(
  msg: VdoChatMessage,
  selfName: string,
): Omit<ChatEntry, "id"> {
  const from = msg.from || "Peer";
  return {
    text: msg.text,
    from,
    self: isOwnMessage({ from, sender: msg.sender }, selfName),
    time: msg.time,
    ...(msg.uid ? { uid: msg.uid } : {}),
    ...(msg.agent
      ? {
          agent: {
            name: msg.agent.name,
            ...(msg.agent.handle ? { handle: msg.agent.handle } : {}),
            ...(msg.agent.model ? { model: msg.agent.model } : {}),
          },
        }
      : {}),
    ...(msg.image !== undefined ? { image: msg.image } : {}),
    ...(msg.imageName !== undefined ? { imageName: msg.imageName } : {}),
    ...(msg.aiImage ? { aiImage: msg.aiImage } : {}),
  };
}

export function createPeerMessageHandlers(
  deps: PeerMessageDeps,
): PeerMessageHandlers {
  const { channelId, chatEcho, chatLimits, versionTracker, remoteJobLimiter } =
    deps;

  const isFromThisRoom = (source: IncomingSource) => {
    const { peers, groups } = deps.roomMembers();
    return belongsInRoom(source, peers, groups, channelId);
  };

  const mayAddRow = (from: string, sender: string | null | undefined) =>
    chatLimits.mayShow({ from, ...(sender ? { sender } : {}) });

  const mentionsMe = (msg: VdoChatMessage, selfName: string) =>
    Boolean(msg.from) &&
    msg.from !== selfName &&
    Boolean(msg.text) &&
    msg.text.toLowerCase().includes(selfName.toLowerCase());

  const keepImage = (
    entry: Omit<ChatEntry, "id">,
    messageId: number,
    room: string,
    crewId: string,
  ) => {
    const { image } = entry;
    if (!image) return;
    void deps.persistChatImage(image).then((imageRef) => {
      if (imageRef === image) return;
      deps.replaceChatImage(messageId, imageRef, room, crewId, entry);
    });
  };

  const notifyMention = (msg: VdoChatMessage, selfName: string) => {
    if (!mentionsMe(msg, selfName) || deps.hasFocus()) return;
    if (!chatLimits.mayNotify(msg.sender ?? msg.from)) return;
    deps.notify(`${msg.from} mentioned you`, msg.text.slice(0, MENTION_CHARS));
  };

  /** Chat for a room that is not open: kept there, and counted as unread. */
  const keepElsewhere = (msg: VdoChatMessage, room: string) => {
    const selfName = deps.selfName();
    if (chatEcho.isOwnEcho(msg, selfName, Date.now())) return;
    if (!chatLimits.mayShow(msg)) return;
    const crewId = deps.crewId();
    const entry = chatEntryFrom(msg, selfName);
    keepImage(entry, deps.appendChat(entry, room, crewId), room, crewId);
    notifyMention(msg, selfName);
  };

  return {
    onChat: (msg) => {
      const named = msg.channelId;
      if (named && named !== channelId) {
        if (deps.roomIds().includes(named)) keepElsewhere(msg, named);
        return;
      }
      if (!isFromThisRoom(msg)) return;
      const selfName = deps.selfName();
      const now = Date.now();
      if (chatEcho.isOwnEcho(msg, selfName, now)) return;
      // Counts every copy that comes in, so before the copies are matched.
      if (!chatLimits.mayShow(msg)) return;
      const crewId = deps.crewId();
      const verdict = chatEcho.receive(msg, now);
      if (verdict.kind === "drop") return;
      if (verdict.kind === "upgrade") {
        // Only a copy with a uid can upgrade a row.
        if (msg.uid) deps.upgradeChatUid(verdict.id, msg.uid, channelId, crewId);
        return;
      }
      const entry = chatEntryFrom(msg, selfName);
      const messageId = deps.appendChat(entry, channelId, crewId);
      chatEcho.noteShown(msg, messageId, now);
      keepImage(entry, messageId, channelId, crewId);
      notifyMention(msg, selfName);
    },

    onTyping: (typing) => {
      const { from } = typing;
      if (from === deps.selfName()) return;
      if (!isFromThisRoom(typing)) return;
      deps.setTypingUsers((prev) =>
        withNewest(prev, from, Date.now() + TYPING_MS),
      );
    },

    onChatSync: (sync, sender) => {
      if (sync.kind === "request" && !chatLimits.mayCatchUp(sender ?? sync.from)) {
        return;
      }
      deps.receiveChatSync(sync, sender);
    },

    onPeerData: (uuid, data) => versionTracker.receive(uuid, data),

    onAgentJob: (job, uuid) => {
      // Everything arriving through the bridge is remote provenance.
      // Drop echoes of jobs this device started itself; never trust the
      // payload's from/origin label.
      const ledger = deps.jobLedger();
      if (ledger.isOwn(job.jobId)) return;
      const accepted = ledger.acceptPeer(job, channelId);
      if (!accepted) return;
      // Compatibility check, not a security one: a peer can lie about its
      // version, so every check in receiveAgentJob still applies.
      versionTracker.gateAgentJob(uuid, (versionGate) => {
        const rootId = remoteJobLimiter.openRoot();
        if (
          !deps.receiveAgentJob(
            accepted,
            { provenance: "remote", rootId },
            versionGate,
            uuid,
          )
        ) {
          remoteJobLimiter.closeRoot(rootId);
        }
      });
    },

    // Answers become chat rows too, so they count as chat.
    onAgentResult: (result, claimedOwner, sender) => {
      if (!mayAddRow(result.owner, sender)) return;
      deps.receiveAgentResult(result, channelId, claimedOwner);
    },

    onAgentStatus: (status) => {
      if (status.from === deps.selfName()) return;
      if (status.detail.startsWith("shared:")) {
        // Shared-agent presence is background metadata only: it feeds
        // the roster/room visual indicator, never a visible status or
        // chat notice.
        deps.setPeerSharedAnnouncements((prev) =>
          withPeerAnnouncement(prev, status),
        );
        return;
      }
      deps.setAgentStatusByFrom((prev) => withAgentStatus(prev, status));
    },

    onCrewRooms: (catalog) => deps.receiveRoomCatalog(catalog),
  };
}

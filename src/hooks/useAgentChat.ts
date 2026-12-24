import { useCallback, useEffect, useRef } from "react";
import {
  agentDisplayName,
  agentMatchesLabel,
  type AgentShareSettings,
} from "../lib/agentJobs";
import { agentAliasHandles, agentHandleFor } from "../lib/agentHandles";
import {
  isConnectionSharedWithRoom,
  isLocalLineage,
  LOCAL_LINEAGE,
  type AgentJobLineage,
  type AgentJobProvenance,
  type RouteAgentChatOptions,
} from "../lib/agentJobAuth";
import { connectionAvailability } from "../lib/agentAvailability";
import { isOwnerOnlyConnection } from "../lib/claudeCode";
import {
  parseModelChatCommand,
  type ConnectionModelCommand,
} from "../lib/agentModelCommand";
import {
  buildFullModelList,
  formatModelListPrompt,
  formatModelPickerPrompt,
  MODEL_LIST_MAX,
  MODEL_PICKER_TTL_MS,
  parseModelPickerReply,
  pickRelevantModels,
  type ModelPickerOption,
  type ModelPickerReply,
} from "../lib/agentModelPicker";
import {
  AGENT_FOLLOWUP_WINDOW_MS,
  buildCrowsBroadcastPrompt,
  parseCrowsBroadcast,
  routeChatMessage,
} from "../lib/agentRouting";
import type { ChatEntry } from "../lib/chatHistory";
import { getSecret } from "../lib/connectionSecrets";
import {
  fetchModels,
  fetchOllamaModelInfo,
  isConnectionEnabled,
  loadConnections,
  saveConnections,
  updateConnection,
  warmOllamaModel,
} from "../lib/connections";
import { templateById } from "../lib/connectionTemplates";
import type { Session } from "../lib/invite";
import { prepareLocalGpuFor } from "../lib/localGpu";
import { loadModelFavorites } from "../lib/modelPrefs";

export type AgentDispatchContext = {
  /** Relay hop count for agent-to-agent chat (bounded by AGENT_JOB_MAX_HOPS). */
  hops?: number;
  /** Root requester display name preserved across relay hops. */
  origin?: string;
  /** Display name of the agent that relayed the job (for agent-to-agent). */
  from?: string;
  /** Channel the job belongs to; defaults to the one on screen. */
  channelId?: string;
};

type Args = {
  appendChat: (entry: Omit<ChatEntry, "id">, channelId: string) => void;
  refreshConnections: () => void;
  dispatchAgentJob: (
    lineage: AgentJobLineage,
    agent: string,
    prompt: string,
    chainStep?: { agent: string; prompt: string },
    echo?: boolean,
    targetOwner?: string,
    context?: AgentDispatchContext,
  ) => void;
  /** Charge one relayed job; false when a peer's request used them all. */
  takeFollowUp: (lineage: AgentJobLineage) => boolean;
  setMediaNotice: (notice: string | null) => void;
  channelIdRef: { current: string | null };
  /** Channel identity (crew+channel); changing/leaving clears pending pickers. */
  channelKey?: string | null;
  sessionRef: { current: Session };
  sharedAgentsRef: {
    current: Array<{ agent: string; owner: string; handle: string }>;
  };
  lastAgentAnswerRef: {
    current: Record<string, { agent: string; owner?: string; ts: number }>;
  };
  crewRef: { current: { id: string } };
  agentShareRef: { current: AgentShareSettings };
};

export type PendingModelPickerInputDecision =
  | { action: "consume"; reply: ModelPickerReply }
  | { action: "fallthrough"; clear: boolean };

/**
 * Decide how a chat line interacts with a pending in-chat model picker.
 * Only valid picks (1..optionCount) and x/cancel are consumed; out-of-range
 * numbers fall through to normal chat without extending the picker TTL.
 */
export function classifyPendingModelPickerInput(
  picker: { channelId: string; optionCount: number; ts: number },
  channelId: string,
  trimmed: string,
  now: number = Date.now(),
): PendingModelPickerInputDecision {
  if (picker.channelId !== channelId) return { action: "fallthrough", clear: true };
  if (now - picker.ts > MODEL_PICKER_TTL_MS) {
    return { action: "fallthrough", clear: true };
  }
  const reply = parseModelPickerReply(trimmed);
  if (!reply) return { action: "fallthrough", clear: true };
  if (reply.kind === "cancel") return { action: "consume", reply };
  if (reply.index < 1 || reply.index > picker.optionCount) {
    return { action: "fallthrough", clear: false };
  }
  return { action: "consume", reply };
}

/**
 * Chat agent domain: local model-admin commands (picker + switch) and
 * owner-aware conversation routing. Local model commands never broadcast;
 * routing only dispatches explicitly addressed or follow-up agents.
 */
export function useAgentChat({
  appendChat,
  refreshConnections,
  dispatchAgentJob,
  takeFollowUp,
  setMediaNotice,
  channelIdRef,
  channelKey,
  sessionRef,
  sharedAgentsRef,
  lastAgentAnswerRef,
  crewRef,
  agentShareRef,
}: Args) {
  const modelPickerRef = useRef<{
    channelId: string;
    connectionId: string;
    connectionName: string;
    handle: string;
    options: ModelPickerOption[];
    ts: number;
  } | null>(null);

  useEffect(() => {
    modelPickerRef.current = null;
  }, [channelKey]);

  const appendLocalAgentReply = useCallback(
    (
      channelId: string,
      name: string,
      handle: string,
      model: string | undefined,
      text: string,
    ) => {
      appendChat(
        {
          text,
          from: sessionRef.current.displayName,
          agent: {
            name,
            handle,
            ...(model ? { model } : {}),
          },
          self: false,
          time: Date.now(),
          private: true,
        },
        channelId,
      );
    },
    [appendChat, sessionRef],
  );

  const switchLocalAgentModel = useCallback(
    async (
      connectionId: string,
      connectionName: string,
      handle: string,
      nextModelRaw: string,
      channelId: string,
    ) => {
      const all = loadConnections();
      const conn = all.find((c) => c.id === connectionId);
      if (!conn) {
        appendLocalAgentReply(
          channelId,
          connectionName,
          handle,
          undefined,
          "That agent connection is no longer available on this device.",
        );
        return;
      }
      const nextModel = nextModelRaw.trim();
      const displayName = agentDisplayName(conn);
      const updated = updateConnection(all, conn.id, {
        name: conn.name,
        kind: conn.kind,
        url: conn.url,
        note: conn.note,
        crewId: conn.crewId,
        model: nextModel,
        tags: conn.tags,
        templateId: conn.templateId,
        enabled: isConnectionEnabled(conn),
        agentHandle: conn.agentHandle,
        agentName: conn.agentName,
        publicSpeech: conn.publicSpeech,
        shared: conn.shared,
        imageModel: conn.imageModel,
      });
      if (!updated.ok) {
        appendLocalAgentReply(
          channelId,
          displayName,
          handle,
          undefined,
          `Couldn't switch model: ${updated.error}`,
        );
        return;
      }
      saveConnections(updated.connections);
      refreshConnections();
      lastAgentAnswerRef.current[channelId] = {
        agent: displayName,
        owner: sessionRef.current.displayName,
        ts: Date.now(),
      };
      if (conn.templateId === "ollama") {
        appendLocalAgentReply(
          channelId,
          displayName,
          handle,
          nextModel,
          `Switching to ${nextModel} — loading…`,
        );
        const template = templateById(conn.templateId ?? undefined) ?? undefined;
        const secret = getSecret(conn.id);
        await prepareLocalGpuFor(conn, all);
        const loaded = await warmOllamaModel(conn, nextModel, {
          template,
          secret: secret?.secret,
          username: secret?.username,
        });
        if (loaded.ok) {
          appendLocalAgentReply(
            channelId,
            displayName,
            handle,
            nextModel,
            `Switched to ${nextModel} — loaded and ready.`,
          );
        } else {
          appendLocalAgentReply(
            channelId,
            displayName,
            handle,
            nextModel,
            `Switched to ${nextModel}, but loading failed: ${loaded.error}`,
          );
        }
        return;
      }
      appendLocalAgentReply(
        channelId,
        displayName,
        handle,
        nextModel,
        `Model set to ${nextModel}.`,
      );
    },
    [
      appendLocalAgentReply,
      lastAgentAnswerRef,
      refreshConnections,
      sessionRef,
    ],
  );

  const handleModelPickerReply = useCallback(
    async (
      picker: {
        channelId: string;
        connectionId: string;
        connectionName: string;
        handle: string;
        options: ModelPickerOption[];
        ts: number;
      },
      reply: ModelPickerReply,
    ) => {
      if (reply.kind === "cancel") {
        modelPickerRef.current = null;
        const conn = loadConnections().find((c) => c.id === picker.connectionId);
        appendLocalAgentReply(
          picker.channelId,
          picker.connectionName,
          picker.handle,
          conn?.model,
          `Cancelled — keeping ${conn?.model || "the current model"}.`,
        );
        return;
      }
      const option = picker.options[reply.index - 1];
      if (!option) {
        const range =
          picker.options.length > 1 ? `1-${picker.options.length}` : "1";
        appendLocalAgentReply(
          picker.channelId,
          picker.connectionName,
          picker.handle,
          undefined,
          `Pick ${range} or x to cancel.`,
        );
        return;
      }
      modelPickerRef.current = null;
      await switchLocalAgentModel(
        picker.connectionId,
        picker.connectionName,
        picker.handle,
        option.model,
        picker.channelId,
      );
    },
    [appendLocalAgentReply, switchLocalAgentModel],
  );

  // Chat-driven local model switching: "@ollama models" shows a small
  // numbered picker (favorites/current/text/image), "@ollama use <model>"
  // switches directly. Local-only admin: never broadcast to the room.
  const runModelChatCommand = useCallback(
    async (cmd: ConnectionModelCommand) => {
      const channelId = channelIdRef.current;
      if (!channelId) return;
      const all = loadConnections();
      const conn = all.find((c) => c.id === cmd.connectionId);
      if (!conn) {
        appendLocalAgentReply(
          channelId,
          cmd.connectionName,
          cmd.handle,
          undefined,
          "That agent connection is no longer available on this device.",
        );
        return;
      }
      const displayName = agentDisplayName(conn);
      const reply = (text: string, model?: string) => {
        appendLocalAgentReply(
          channelId,
          displayName,
          cmd.handle,
          model,
          text,
        );
      };
      const template = templateById(conn.templateId ?? undefined) ?? undefined;
      const secret = getSecret(conn.id);
      const fetchDeps = {
        template,
        secret: secret?.secret,
        username: secret?.username,
      };
      if (cmd.kind === "help") {
        const currentModel = conn.model?.trim() || "not set";
        const example =
          conn.templateId === "ollama" || /^ollama$/i.test(agentHandleFor(conn, all))
            ? "qwen3.5:9b"
            : "<model>";
        reply(
          [
            `Current model: ${currentModel}.`,
            `Change it from chat:`,
            `• @${cmd.handle} models — pick a relevant installed model (reply 1-4 or x)`,
            `• @${cmd.handle} list — numbered list (up to 30) with short purpose notes; reply a number to switch`,
            `• @${cmd.handle} use <model> — switch directly, e.g. @${cmd.handle} use ${example}`,
            `• @${cmd.handle} model <model> / switch to <model>`,
            `Ollama loads the new model automatically and announces when it's ready.`,
          ].join("\n"),
        );
        return;
      }
      if (cmd.kind === "list") {
        let infos: Array<{ id: string; capabilities?: string[] }>;
        if (conn.templateId === "ollama") {
          const listed = await fetchOllamaModelInfo(conn, fetchDeps);
          if (!listed.ok) {
            reply(`Couldn't list models: ${listed.error}`);
            return;
          }
          infos = listed.models.map((m) => ({
            id: m.id,
            capabilities: m.capabilities,
          }));
        } else {
          const listed = await fetchModels(conn, fetchDeps);
          if (!listed.ok) {
            reply(`Couldn't list models: ${listed.error}`);
            return;
          }
          infos = listed.models.map((id) => ({ id }));
        }
        if (infos.length === 0) {
          reply("The provider returned no models.");
          return;
        }
        const favorites = loadModelFavorites()[conn.id] ?? [];
        const options = pickRelevantModels(infos, favorites, conn.model ?? "");
        if (options.length === 0) {
          reply("The provider returned no models.");
          return;
        }
        modelPickerRef.current = {
          channelId,
          connectionId: conn.id,
          connectionName: displayName,
          handle: cmd.handle,
          options,
          ts: Date.now(),
        };
        reply(formatModelPickerPrompt(displayName, options));
        return;
      }
      if (cmd.kind === "all") {
        let infos: Array<{ id: string }>;
        if (conn.templateId === "ollama") {
          const listed = await fetchOllamaModelInfo(conn, fetchDeps);
          if (!listed.ok) {
            reply(`Couldn't list models: ${listed.error}`);
            return;
          }
          infos = listed.models;
        } else {
          const listed = await fetchModels(conn, fetchDeps);
          if (!listed.ok) {
            reply(`Couldn't list models: ${listed.error}`);
            return;
          }
          infos = listed.models.map((id) => ({ id }));
        }
        if (infos.length === 0) {
          reply("The provider returned no models.");
          return;
        }
        const favorites = loadModelFavorites()[conn.id] ?? [];
        const options = buildFullModelList(
          infos,
          favorites,
          conn.model ?? "",
          MODEL_LIST_MAX,
        );
        if (options.length === 0) {
          reply("The provider returned no models.");
          return;
        }
        modelPickerRef.current = {
          channelId,
          connectionId: conn.id,
          connectionName: displayName,
          handle: cmd.handle,
          options,
          ts: Date.now(),
        };
        reply(
          formatModelListPrompt(
            displayName,
            options,
            infos.length,
            cmd.handle,
          ),
        );
        return;
      }
      modelPickerRef.current = null;
      let nextModel = cmd.model.trim();
      if (conn.templateId === "ollama") {
        const listed = await fetchModels(conn, fetchDeps);
        if (!listed.ok) {
          reply(`Couldn't check installed Ollama models: ${listed.error}`);
          return;
        }
        const match = listed.models.find(
          (m) => m.toLowerCase() === nextModel.toLowerCase(),
        );
        if (!match) {
          reply(
            `Model "${nextModel}" isn't installed on Ollama. Use @${cmd.handle} models to see installed ones.`,
          );
          return;
        }
        nextModel = match;
      }
      await switchLocalAgentModel(
        conn.id,
        displayName,
        cmd.handle,
        nextModel,
        channelId,
      );
    },
    [appendLocalAgentReply, channelIdRef, switchLocalAgentModel],
  );

  // Pending picker TTL interception + local model-admin commands.
  // Returns true when consumed locally (caller must not broadcast).
  /** `record` stores the line first, so that it comes before its answer. */
  const handleLocalModelChat = useCallback(
    (channelId: string, trimmed: string, record: () => void): boolean => {
      // Pending in-chat model picker: valid numeric/x replies are local-only.
      const pendingPicker = modelPickerRef.current;
      if (pendingPicker) {
        const decision = classifyPendingModelPickerInput(
          {
            channelId: pendingPicker.channelId,
            optionCount: pendingPicker.options.length,
            ts: pendingPicker.ts,
          },
          channelId,
          trimmed,
        );
        if (decision.action === "consume") {
          record();
          void handleModelPickerReply(pendingPicker, decision.reply);
          return true;
        }
        if (decision.clear) modelPickerRef.current = null;
      }
      // Local model-admin command in chat: handled locally (not broadcast).
      const modelCommand = parseModelChatCommand(trimmed, loadConnections());
      if (modelCommand) {
        record();
        void runModelChatCommand(modelCommand);
        return true;
      }
      return false;
    },
    [handleModelPickerReply, runModelChatCommand],
  );

  // Own agents a message may address: all of them for this device's user,
  // only the ones shared with the room when a remote job is behind it.
  const localAgentConnections = useCallback(
    (provenance: AgentJobProvenance) =>
      loadConnections().filter(
        (c) =>
          (c.kind === "llm" || c.kind === "agent") &&
          (provenance === "local" ||
            isConnectionSharedWithRoom(c, {
              crewId: crewRef.current.id,
              agentShare: agentShareRef.current,
            })),
      ),
    [agentShareRef, crewRef],
  );

  const buildAgentDirectory = useCallback((
    provenance: AgentJobProvenance,
    // False for text an agent wrote: owner-only connections are not offered.
    typed: boolean,
  ) => {
    const directory: Array<{
      agent: string;
      handle: string;
      owner: string;
      online: boolean;
      aliases?: string[];
      local?: boolean;
    }> = [];
    const seenAgents = new Set<string>();
    const addDirectoryAgent = (entry: {
      agent: string;
      handle: string;
      owner: string;
      online: boolean;
      aliases?: string[];
      local?: boolean;
    }) => {
      const key = `${entry.owner.toLowerCase()}\u0000${entry.agent.toLowerCase()}`;
      if (seenAgents.has(key)) return;
      seenAgents.add(key);
      directory.push(entry);
    };
    // Names are unique across every connection, not only the ones offered.
    const all = loadConnections();
    for (const c of localAgentConnections(provenance)) {
      if (!typed && isOwnerOnlyConnection(c)) continue;
      const av = connectionAvailability(c, Boolean(getSecret(c.id)?.secret));
      const displayName = agentDisplayName(c);
      const [handle, ...oldHandles] = agentAliasHandles(c, all);
      // The connection's own name still works when an AI agent name is set.
      const legacy =
        displayName.trim().toLowerCase() !== c.name.trim().toLowerCase()
          ? [c.name]
          : [];
      addDirectoryAgent({
        agent: displayName,
        handle,
        aliases: [...oldHandles, ...legacy],
        owner: sessionRef.current.displayName,
        online: av.online,
        local: true,
      });
    }
    for (const s of sharedAgentsRef.current) {
      // Own agents for remote jobs come only from the filtered list above.
      if (provenance !== "local" && s.owner === sessionRef.current.displayName) {
        continue;
      }
      addDirectoryAgent({
        agent: s.agent,
        handle: s.handle,
        owner: s.owner,
        online: true,
      });
    }
    return directory;
  }, [localAgentConnections, sessionRef, sharedAgentsRef]);

  // Crew-native conversation router: explicit @mentions are exclusive;
  // a plain follow-up within the window goes to the agent that just
  // answered in this channel; otherwise nothing answers (no broadcast).
  const routeChat = useCallback(
    (trimmed: string) => {
      const channelId = channelIdRef.current;
      const directory = buildAgentDirectory("local", true);
      const localConnections = localAgentConnections("local");
      const broadcast = parseCrowsBroadcast(trimmed);
      if (broadcast.broadcast) {
        const online = directory.filter((a) => a.online !== false);
        if (online.length === 0) {
          setMediaNotice(
            directory.length === 0
              ? "No agents are available yet — add or share an agent to use @crows."
              : "No agents are online right now — check their connections on the owner's device.",
          );
          return;
        }
        const prompt = buildCrowsBroadcastPrompt(broadcast.rest);
        const dispatched = new Set<string>();
        for (const target of online) {
          let agent = target.agent;
          if (
            target.local ||
            !target.owner ||
            target.owner === sessionRef.current.displayName
          ) {
            const local = localConnections.find((c) =>
              agentMatchesLabel(c, target.agent),
            );
            if (local) agent = agentDisplayName(local);
          }
          const key = `${(target.owner ?? "").trim().toLowerCase()}\u0000${agent.toLowerCase()}`;
          if (dispatched.has(key)) continue;
          dispatched.add(key);
          dispatchAgentJob(LOCAL_LINEAGE, agent, prompt, undefined, false, target.owner);
        }
        return;
      }
      let followUpAgent: { agent: string; owner?: string } | undefined;
      if (channelId) {
        const last = lastAgentAnswerRef.current[channelId];
        if (last && Date.now() - last.ts <= AGENT_FOLLOWUP_WINDOW_MS) {
          followUpAgent = { agent: last.agent, ...(last.owner ? { owner: last.owner } : {}) };
        }
      }
      const route = routeChatMessage({
        text: trimmed,
        agents: directory,
        senderName: sessionRef.current.displayName,
        followUpAgent,
      });
      if (route.reason === "ambiguous-mention") {
        setMediaNotice(
          "Several agents match that @handle — qualify it as @handle@Owner.",
        );
      } else if (route.reason === "unknown-mention") {
        setMediaNotice("No agent matches that @mention.");
      } else if (route.offline.length > 0 && route.targets.length === 0) {
        setMediaNotice(
          `${route.offline[0]} is offline — check its connection in Agents & models.`,
        );
      }
      for (const target of route.targets) {
        // Always send the AI agent display name in job envelopes; legacy
        // connection-name mentions still route through the alias above.
        let agent = target.agent;
        if (!target.owner || target.owner === sessionRef.current.displayName) {
          const local = localConnections.find((c) =>
            agentMatchesLabel(c, agent),
          );
          if (local) agent = agentDisplayName(local);
        }
        dispatchAgentJob(
          LOCAL_LINEAGE,
          agent,
          route.prompt,
          undefined,
          false,
          target.owner,
        );
      }
    },
    [
      buildAgentDirectory,
      channelIdRef,
      dispatchAgentJob,
      lastAgentAnswerRef,
      localAgentConnections,
      sessionRef,
      setMediaNotice,
    ],
  );

  /**
   * Agent-authored chat relay: only explicit @mentions of known agents
   * dispatch a job (never follow-ups or defaults), never relays to self,
   * and the caller enforces the hop limit before calling this. Dispatched
   * jobs keep the lineage of the job that wrote the message. Returns a
   * short plain-text note for the tool result.
   */
  const routeAgentChat = useCallback(
    (
      text: string,
      opts: RouteAgentChatOptions,
    ): { relayed: string[]; note: string } => {
      const trimmed = (text ?? "").trim();
      if (!trimmed) return { relayed: [], note: "" };
      const currentChannelId = channelIdRef.current;
      if (opts.channelId && opts.channelId !== currentChannelId) {
        return {
          relayed: [],
          note: "Message saved to the origin channel; mention relay skipped because the active room changed.",
        };
      }
      const provenance = isLocalLineage(opts.lineage) ? "local" : "remote";
      const directory = buildAgentDirectory(provenance, false);
      const localConnections = localAgentConnections(provenance);
      const route = routeChatMessage({
        text: trimmed,
        agents: directory,
        senderName: sessionRef.current.displayName,
      });
      if (route.targets.length === 0) {
        if (route.reason === "ambiguous-mention") {
          return {
            relayed: [],
            note: "Mention not relayed: several agents match — qualify it as @handle@Owner.",
          };
        }
        if (route.reason === "unknown-mention") {
          return { relayed: [], note: "Mention not relayed: no agent matches that @handle." };
        }
        if (route.reason === "offline") {
          return { relayed: [], note: "Mention not relayed: that agent is offline." };
        }
        return { relayed: [], note: "" };
      }
      const relayed: string[] = [];
      const skipped: string[] = [];
      const seen = new Set<string>();
      let limited = false;
      for (const target of route.targets) {
        // Aliases first, so one cannot hide a self-mention or a duplicate.
        let agent = target.agent;
        if (!target.owner || target.owner === sessionRef.current.displayName) {
          const local = localConnections.find((c) => agentMatchesLabel(c, agent));
          if (local) agent = agentDisplayName(local);
        }
        const isSelf =
          Boolean(opts.fromAgent) &&
          typeof target.owner === "string" &&
          target.owner.toLowerCase() === opts.fromAgent!.owner.toLowerCase() &&
          agent.toLowerCase() === opts.fromAgent!.name.toLowerCase();
        if (isSelf) {
          if (!skipped.includes(agent)) skipped.push(agent);
          continue;
        }
        const key = `${(target.owner ?? "").toLowerCase()}\u0000${agent.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (!takeFollowUp(opts.lineage)) {
          limited = true;
          break;
        }
        relayed.push(target.owner ? `${agent}@${target.owner}` : agent);
        const fromLabel = opts.fromAgent?.name
          ? `Message from agent ${opts.fromAgent.name}${
              opts.fromAgent.handle ? ` (@${opts.fromAgent.handle})` : ""
            } (owner ${opts.fromAgent.owner}):`
          : "";
        const relayPrompt = fromLabel
          ? `${fromLabel} ${route.prompt}`
          : route.prompt;
        dispatchAgentJob(
          opts.lineage,
          agent,
          relayPrompt,
          undefined,
          false,
          target.owner,
          {
            ...(typeof opts.hops === "number" ? { hops: opts.hops } : {}),
            ...(opts.origin ? { origin: opts.origin } : {}),
            ...(opts.fromAgent?.name ? { from: opts.fromAgent.name } : {}),
            ...(opts.channelId ? { channelId: opts.channelId } : {}),
          },
        );
      }
      let note = "";
      if (relayed.length > 0) {
        note = `Mention relayed to ${relayed.join(", ")}.`;
      }
      if (skipped.length > 0) {
        note += `${note ? " " : ""}Skipped self-mention (${skipped.join(", ")}).`;
      }
      if (limited) {
        note += `${note ? " " : ""}Mention relay stopped: this request reached its follow-up limit.`;
      }
      return { relayed, note };
    },
    [
      buildAgentDirectory,
      channelIdRef,
      dispatchAgentJob,
      localAgentConnections,
      sessionRef,
      takeFollowUp,
    ],
  );

  return { handleLocalModelChat, routeChat, routeAgentChat };
}

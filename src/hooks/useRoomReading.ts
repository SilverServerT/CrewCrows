import { useCallback, useEffect, useRef, useState } from "react";
import { loadChatHistory, onChatSaved, type ChatEntry } from "../lib/chatHistory";
import { newChatUid } from "../lib/chatSync";
import type { CrewDesktop } from "../lib/desktop";
import {
  loadReadRooms,
  messagesToRead,
  needsReadingNotice,
  READER_AGENT,
  READER_NAME,
  readChannelIds,
  readingNoticeUid,
  saveReadRoom,
} from "../lib/roomReading";

/** A message's second copy, or its stored picture, has come in by then. */
const SETTLE_MS = 2_000;
const POSTS_MS = 1_500;

/** The switch per room that lets PixelCrow read along, and what it does. */
export function useRoomReading({
  desktop,
  crewId,
  channelId,
  connected,
  selfName,
  appendChat,
  sendToCrew,
  onTrouble,
}: {
  desktop: CrewDesktop | null;
  crewId: string;
  /** The open room. */
  channelId: string | null;
  connected: boolean;
  selfName: string;
  appendChat: (entry: Omit<ChatEntry, "id">, channelId: string, crewId: string) => unknown;
  sendToCrew: (channelId: string, data: Record<string, unknown>) => void;
  onTrouble: (text: string) => void;
}) {
  const [rooms, setRooms] = useState(() => loadReadRooms());
  const roomKey = channelId ? `${crewId}:${channelId}` : null;
  const reading = Boolean(roomKey && rooms[roomKey] !== undefined);
  const troubleRef = useRef(onTrouble);
  useEffect(() => {
    troubleRef.current = onTrouble;
  }, [onTrouble]);

  useEffect(() => {
    if (!desktop) return;
    const waiting = new Map<string, ReturnType<typeof setTimeout>>();
    const handOver = async (key: string) => {
      waiting.delete(key);
      // Read again: it may have been turned off in the meantime.
      const since = loadReadRooms()[key];
      if (since === undefined) return;
      const messages = messagesToRead(loadChatHistory(key), since, Date.now());
      if (!messages.length) return;
      const at = key.indexOf(":");
      try {
        const done = await desktop.appendRoomMessages({
          crewId: key.slice(0, at),
          channelId: key.slice(at + 1),
          messages,
        });
        if (!done.ok) troubleRef.current(done.error);
      } catch {
        troubleRef.current(`Couldn't save messages for ${READER_NAME}.`);
      }
    };
    const soon = (key: string) => {
      if (waiting.has(key) || loadReadRooms()[key] === undefined) return;
      waiting.set(key, setTimeout(() => void handOver(key), SETTLE_MS));
    };
    // What came in just before the app was closed.
    Object.keys(loadReadRooms()).forEach(soon);
    const stop = onChatSaved(soon);
    return () => {
      stop();
      for (const [key, timer] of waiting) {
        clearTimeout(timer);
        void handOver(key);
      }
    };
  }, [desktop]);

  const say = useCallback(
    (text: string, room: string, uid = readingNoticeUid(newChatUid())) => {
      const agent = READER_AGENT;
      appendChat({ text, from: selfName, self: true, time: Date.now(), uid, agent }, room, crewId);
      sendToCrew(room, { crewChat: { text, from: selfName, uid, agent, channelId: room } });
    },
    [appendChat, crewId, selfName, sendToCrew],
  );

  // Its answers, as silent text. Only while friends can get them: until then
  // they stay in the outbox, where their writer can take them back.
  useEffect(() => {
    if (!desktop || !connected || !channelId) return;
    const channelIds = readChannelIds(rooms, crewId);
    if (!channelIds.length) return;
    let busy = false;
    const timer = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        const posts = await desktop.takeRoomPosts({ crewId, channelIds });
        for (const post of posts) say(post.text, post.channelId, post.uid);
      } catch {
        troubleRef.current(`Couldn't show what ${READER_NAME} said.`);
      } finally {
        busy = false;
      }
    }, POSTS_MS);
    return () => clearInterval(timer);
  }, [desktop, connected, channelId, crewId, rooms, say]);

  // Turned on, or the last notice has scrolled out of the stored chat.
  useEffect(() => {
    if (!desktop || !connected || !channelId || !roomKey) return;
    const since = rooms[roomKey];
    if (since === undefined) return;
    if (!needsReadingNotice(loadChatHistory(roomKey), since)) return;
    say(
      `I read along in this room, on ${selfName}'s computer. New messages and pictures here are saved there for me.`,
      channelId,
    );
  }, [desktop, connected, channelId, roomKey, rooms, say, selfName]);

  const setReading = useCallback(
    (on: boolean) => {
      if (!roomKey || !channelId) return;
      try {
        setRooms(saveReadRoom(roomKey, on ? Date.now() : null));
      } catch {
        onTrouble("Couldn't save that setting. Nothing was changed.");
        return;
      }
      if (!on) say("I no longer read along in this room.", channelId);
    },
    [channelId, onTrouble, roomKey, say],
  );

  /** A deleted room takes along what was saved of it. */
  const forgetRoom = useCallback(
    (id: string) => {
      const key = `${crewId}:${id}`;
      if (loadReadRooms()[key] !== undefined) setRooms(saveReadRoom(key, null));
      void desktop?.forgetRoomMessages(crewId, id).catch(() => false).then((done) => {
        if (!done) onTrouble(`Couldn't delete what was saved for ${READER_NAME}.`);
      });
    },
    [crewId, desktop, onTrouble],
  );

  return { reading, setReading, forgetRoom };
}

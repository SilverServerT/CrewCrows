import { useCallback, useEffect, useRef, useState } from "react";
import type { WhisperIntakeJob } from "../lib/desktop";
import { getDesktop, type CrewDesktop } from "../lib/desktop";
import {
  buildCloudWhisperSocketUrl,
  parseCloudWhisperMessage,
  type CloudWhisperStatus,
} from "../lib/cloudWhisper";

export type CloudWhisperConnectionStatus =
  | "off"
  | "connecting"
  | "connected"
  | "error";

export type CloudWhisperStatusDetail = {
  room: string;
  status: CloudWhisperConnectionStatus;
  error: string | null;
  ownerName: string | null;
};

type CloudWhisperDesktop = CrewDesktop & {
  getCloudWhisper?: (room: string) => Promise<CloudWhisperStatus>;
};

const MAX_RETRY_MS = 30_000;
const BASE_RETRY_MS = 1_000;

const latestStatusByRoom = new Map<string, CloudWhisperStatusDetail>();

/** Latest known connection status for a room (for panels opened later). */
export function getCloudWhisperStatus(
  room: string,
): CloudWhisperStatusDetail | null {
  return latestStatusByRoom.get(room) ?? null;
}

function authCloseMessage(code: number): string | null {
  if (code === 4401) return "Cloud whisper authentication failed.";
  if (code === 4403 || code === 4003) {
    return "Cloud whisper connection was forbidden.";
  }
  return null;
}

function isAuthStopCode(code: number): boolean {
  return code === 4401 || code === 4403 || code === 4003;
}

export function useCloudWhisper({
  room,
  onJob,
}: {
  room: string;
  onJob: (job: WhisperIntakeJob) => void;
}): {
  status: CloudWhisperConnectionStatus;
  error: string | null;
  ownerName: string | null;
  reconnect: () => void;
} {
  const [status, setStatus] = useState<CloudWhisperConnectionStatus>("off");
  const [error, setError] = useState<string | null>(null);
  const [ownerName, setOwnerName] = useState<string | null>(null);
  const [reconnectTick, setReconnectTick] = useState(0);
  const onJobRef = useRef(onJob);

  useEffect(() => {
    onJobRef.current = onJob;
  }, [onJob]);

  const reconnect = useCallback(() => {
    setReconnectTick((n) => n + 1);
  }, []);

  useEffect(() => {
    let disposed = false;
    let loadSeq = 0;
    let socket: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    let lastKey = "";

    function publish(
      nextStatus: CloudWhisperConnectionStatus,
      nextError: string | null,
      nextOwner: string | null,
    ) {
      if (disposed) return;
      setStatus(nextStatus);
      setError(nextError);
      setOwnerName(nextOwner);
      const key = `${nextStatus}|${nextError ?? ""}|${nextOwner ?? ""}`;
      if (key !== lastKey) {
        lastKey = key;
        const detail: CloudWhisperStatusDetail = {
          room,
          status: nextStatus,
          error: nextError,
          ownerName: nextOwner,
        };
        latestStatusByRoom.set(room, detail);
        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent<CloudWhisperStatusDetail>(
              "crew-cloud-whisper-status",
              { detail },
            ),
          );
        }
      }
    }

    function clearRetryTimer() {
      if (retryTimer !== null) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
    }

    function closeSocket() {
      const old = socket;
      socket = null;
      if (!old) return;
      old.onopen = null;
      old.onmessage = null;
      old.onerror = null;
      old.onclose = null;
      try {
        old.close();
      } catch {
        // Already closed.
      }
    }

    function scheduleRetry() {
      if (disposed || retryTimer !== null) return;
      const delay = Math.min(MAX_RETRY_MS, BASE_RETRY_MS * 2 ** attempt);
      attempt += 1;
      retryTimer = setTimeout(() => {
        retryTimer = null;
        if (disposed) return;
        void load();
      }, delay);
    }

    function openSocket(baseUrl: string, token: string) {
      if (disposed) return;
      closeSocket();
      if (typeof WebSocket === "undefined") {
        publish("error", "WebSocket is not available.", null);
        return;
      }
      const socketUrl = buildCloudWhisperSocketUrl(baseUrl);
      if (!socketUrl) {
        publish("error", "Cloud whisper URL is invalid.", null);
        return;
      }
      publish("connecting", null, null);
      let ws: WebSocket;
      try {
        ws = new WebSocket(socketUrl);
      } catch {
        publish("error", "Couldn't open the cloud whisper connection.", null);
        scheduleRetry();
        return;
      }
      socket = ws;

      ws.onopen = () => {
        if (disposed || socket !== ws) return;
        try {
          ws.send(
            JSON.stringify({ type: "hello", token, crewId: room }),
          );
        } catch {
          // The close handler schedules a retry.
        }
      };

      ws.onmessage = (event) => {
        if (disposed || socket !== ws) return;
        const message = parseCloudWhisperMessage(event.data);
        if (!message) return;
        if (message.type === "ready") {
          attempt = 0;
          publish("connected", null, message.ownerName ?? null);
          return;
        }
        if (message.type === "whisper") {
          try {
            onJobRef.current(message.job);
          } catch {
            // Keep the socket alive even if the local handler throws.
          }
          try {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: "ack", id: message.job.id }));
            }
          } catch {
            // Socket closed while acking; onclose handles reconnect.
          }
          return;
        }
        if (message.type === "error") {
          publish(
            "error",
            message.error ?? "Cloud whisper reported an error.",
            null,
          );
        }
      };

      ws.onerror = () => {
        if (disposed || socket !== ws) return;
        // Browser WebSocket error is followed by close; onclose handles
        // status and retry so we don't double-schedule.
      };

      ws.onclose = (event) => {
        if (disposed || socket !== ws) return;
        socket = null;
        const code = typeof event.code === "number" ? event.code : 0;
        if (isAuthStopCode(code)) {
          publish(
            "error",
            authCloseMessage(code) ?? "Cloud whisper authentication failed.",
            null,
          );
          return;
        }
        if (code === 4001) {
          publish("error", "Cloud whisper replaced this connection.", null);
        } else if (code !== 1000) {
          publish("error", "Cloud whisper disconnected.", null);
        } else {
          publish("error", "Cloud whisper disconnected.", null);
        }
        scheduleRetry();
      };
    }

    async function load() {
      // Yield before touching state so the effect never sets state
      // synchronously during commit.
      await Promise.resolve();
      if (disposed) return;
      const seq = ++loadSeq;
      const desktop = getDesktop() as CloudWhisperDesktop | null;
      if (!desktop || typeof desktop.getCloudWhisper !== "function") {
        publish("off", null, null);
        return;
      }
      let result: CloudWhisperStatus;
      try {
        result = await desktop.getCloudWhisper(room);
      } catch {
        if (disposed || seq !== loadSeq) return;
        publish("off", "Couldn't load cloud whisper settings.", null);
        return;
      }
      if (disposed || seq !== loadSeq) return;
      if (!result.ok) {
        publish("off", result.error, null);
        return;
      }
      if (!result.enabled || !result.url || !result.token) {
        publish("off", null, null);
        return;
      }
      openSocket(result.url, result.token);
    }

    function handleChanged() {
      if (disposed) return;
      closeSocket();
      clearRetryTimer();
      attempt = 0;
      void load();
    }

    void load();
    window.addEventListener("crew-cloud-whisper-changed", handleChanged);

    return () => {
      disposed = true;
      clearRetryTimer();
      closeSocket();
      window.removeEventListener("crew-cloud-whisper-changed", handleChanged);
    };
  }, [room, reconnectTick]);

  return { status, error, ownerName, reconnect };
}

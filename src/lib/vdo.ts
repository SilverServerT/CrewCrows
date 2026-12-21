import { config, type Channel } from "../config";

export type BuildVdoUrlOptions = {
  displayName: string;
  channel: Channel;
};

export function buildVdoUrl(opts: BuildVdoUrlOptions): string {
  const url = new URL(config.vdoOrigin + "/");
  url.searchParams.set("room", config.vdoRoom);
  url.searchParams.set("password", config.vdoPassword);
  url.searchParams.set("label", opts.displayName);
  url.searchParams.set("group", opts.channel.id);
  // Boolean flags: empty value is enough for VDO.Ninja
  url.searchParams.set("groupmode", "");
  url.searchParams.set("cleanoutput", "");
  url.searchParams.set("autostart", "");
  url.searchParams.set("hidechat", "");
  url.searchParams.set("quality", "0");
  // Restrict which origin receives VDO events. Skipped for opaque origins
  // (e.g. file:// in Electron), where VDO falls back to posting to the parent.
  if (
    typeof window !== "undefined" &&
    window.location.origin.startsWith("http")
  ) {
    url.searchParams.set("iframetarget", window.location.origin);
  }

  if (opts.channel.mode === "voice") {
    url.searchParams.set("videodevice", "0");
  } else {
    url.searchParams.set("webcam", "");
  }

  return url.toString();
}

export type VdoPeer = {
  uuid: string;
  streamID?: string;
  label?: string;
};

type PeerState = {
  uuid: string;
  streamID?: string;
  label?: string;
  view: boolean;
  push: boolean;
};

export type VdoBridge = {
  send: (message: Record<string, unknown>) => void;
  setMicMuted: (muted: boolean) => void;
  toggleMic: () => void;
  setCamera: (enabled: boolean) => void;
  hangup: () => void;
  destroy: () => void;
};

export type VdoBridgeHandlers = {
  onPeers?: (peers: VdoPeer[]) => void;
  onJoinedRoom?: () => void;
};

/**
 * Turns raw VDO.Ninja iframe event payloads into peer/joined state.
 * Shared by the inline iframe bridge and the popped-out stage window
 * (where events arrive over IPC instead of a same-page iframe).
 */
export class VdoPeerTracker {
  private peers = new Map<string, PeerState>();
  private handlers: VdoBridgeHandlers;

  constructor(handlers: VdoBridgeHandlers = {}) {
    this.handlers = handlers;
  }

  handle(payload: Record<string, unknown>): void {
    const action = String(payload.action ?? "");
    if (!action) return;

    if (action === "joined-room-complete") {
      this.handlers.onJoinedRoom?.();
      return;
    }

    const uuid = typeof payload.UUID === "string" ? payload.UUID : null;
    if (!uuid) return;
    const streamID =
      typeof payload.streamID === "string" ? payload.streamID : undefined;

    if (action === "view-connection" || action === "push-connection") {
      const direction = action === "view-connection" ? "view" : "push";
      const connected = payload.value === true;
      const peer = this.peers.get(uuid) ?? { uuid, view: false, push: false };
      peer[direction] = connected;
      if (streamID) peer.streamID = streamID;
      if (!peer.view && !peer.push) {
        this.peers.delete(uuid);
      } else {
        this.peers.set(uuid, peer);
      }
      this.emitPeers();
      return;
    }

    if (
      action === "view-connection-info" ||
      action === "push-connection-info"
    ) {
      const info = payload.value;
      if (!info || typeof info !== "object") return;
      const label = (info as { label?: unknown }).label;
      if (typeof label !== "string" || !label) return;
      const peer = this.peers.get(uuid) ?? { uuid, view: false, push: false };
      peer.label = label;
      if (streamID) peer.streamID = streamID;
      this.peers.set(uuid, peer);
      this.emitPeers();
    }
  }

  private emitPeers(): void {
    this.handlers.onPeers?.(
      [...this.peers.values()].map((p) => ({
        uuid: p.uuid,
        streamID: p.streamID,
        label: p.label,
      })),
    );
  }
}

export type VdoTransport = {
  send: (message: Record<string, unknown>) => void;
  subscribe: (
    handler: (payload: Record<string, unknown>) => void,
  ) => () => void;
};

export function createVdoBridgeForTransport(
  transport: VdoTransport,
  handlers: VdoBridgeHandlers = {},
): VdoBridge {
  const tracker = new VdoPeerTracker(handlers);
  const unsubscribe = transport.subscribe((payload) => tracker.handle(payload));
  const send = transport.send;

  return {
    send,
    // VDO.Ninja `mic` command: true = unmute, false = mute, "toggle" flips.
    setMicMuted: (muted) => {
      send({ mic: !muted });
    },
    toggleMic: () => {
      send({ mic: "toggle" });
    },
    // VDO.Ninja `camera` command: true = on, false = off, "toggle" flips.
    setCamera: (enabled) => {
      send({ camera: enabled });
    },
    hangup: () => {
      send({ close: true });
    },
    destroy: () => {
      unsubscribe();
    },
  };
}

export function createVdoBridge(
  iframe: HTMLIFrameElement,
  handlers: VdoBridgeHandlers = {},
): VdoBridge {
  const targetOrigin = config.vdoOrigin;

  return createVdoBridgeForTransport(
    {
      send: (message) => {
        iframe.contentWindow?.postMessage(message, targetOrigin);
      },
      subscribe: (handler) => {
        const onMessage = (event: MessageEvent) => {
          if (event.source !== iframe.contentWindow) return;
          if (event.origin !== targetOrigin) return;
          const data = event.data;
          if (!data || typeof data !== "object") return;
          handler(data as Record<string, unknown>);
        };
        window.addEventListener("message", onMessage);
        return () => window.removeEventListener("message", onMessage);
      },
    },
    handlers,
  );
}

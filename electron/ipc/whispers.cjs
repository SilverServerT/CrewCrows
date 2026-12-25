// Whispers: the intake on this network and the cloud connection per room.
// Main makes both services after its windows, so they are asked for each time.

function registerWhispersIpc({
  ipcHandle,
  getWhisperIntake,
  getCloudWhisperConfig,
}) {
  // Owner-only LAN whisper intake (external agents -> ElevenLabs speech).
  ipcHandle("whisper:intake:get", () => {
    const whisperIntake = getWhisperIntake();
    if (!whisperIntake) {
      return { ok: false, error: "Whisper intake isn't ready yet." };
    }
    return whisperIntake.getConfig();
  });
  ipcHandle("whisper:intake:set", async (_event, args) => {
    const whisperIntake = getWhisperIntake();
    if (!whisperIntake) {
      return { ok: false, error: "Whisper intake isn't ready yet." };
    }
    if (!args || typeof args !== "object" || Array.isArray(args)) {
      return { ok: false, error: "Invalid whisper settings." };
    }
    return whisperIntake.setConfig({
      enabled: args.enabled === true,
      port: args.port,
    });
  });
  ipcHandle("whisper:intake:regenerate", () => {
    const whisperIntake = getWhisperIntake();
    if (!whisperIntake) {
      return { ok: false, error: "Whisper intake isn't ready yet." };
    }
    return whisperIntake.regenerateToken();
  });
  ipcHandle("whisper:pending", () => getWhisperIntake()?.getPending() ?? []);
  ipcHandle("whisper:ack", (_event, id) =>
    getWhisperIntake()?.ack(typeof id === "string" ? id : "") ?? false,
  );
  // Per-room Cloudflare Worker whisper settings (URL + per-user token).
  ipcHandle("cloud-whisper:get", (_event, room) => {
    const cloudWhisperConfig = getCloudWhisperConfig();
    if (!cloudWhisperConfig) {
      return { ok: false, error: "Cloud whisper isn't ready yet." };
    }
    return cloudWhisperConfig.getConfig(typeof room === "string" ? room : "");
  });
  ipcHandle("cloud-whisper:set", (_event, room, opts) => {
    const cloudWhisperConfig = getCloudWhisperConfig();
    if (!cloudWhisperConfig) {
      return { ok: false, error: "Cloud whisper isn't ready yet." };
    }
    if (typeof room !== "string" || !opts || typeof opts !== "object") {
      return { ok: false, error: "Invalid cloud whisper settings." };
    }
    return cloudWhisperConfig.setConfig(room, {
      enabled: opts.enabled === true,
      url: typeof opts.url === "string" ? opts.url : "",
      token: typeof opts.token === "string" ? opts.token : "",
      ...(typeof opts.keyRoom === "string" ? { keyRoom: opts.keyRoom } : {}),
    });
  });
}

module.exports = { registerWhispersIpc };

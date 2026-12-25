// Leaving a crew for good: delete what main stores about it on this device.
// Project folders themselves are never touched.

function registerForgetCrewIpc({
  ipcRepoChange,
  projects,
  hotload,
  getCloudWhisperConfig,
}) {
  const { loadBinds, saveBinds, validCrewId } = projects;
  // Approvals of its rooms' folders need no reset here: linking a folder
  // again does that.
  ipcRepoChange("crew:forget", async (_event, crewIdRaw, _channelId, roomRaw) => {
    const crewId = validCrewId(crewIdRaw);
    if (!crewId || typeof roomRaw !== "string") {
      return { ok: false, error: "Unknown server." };
    }
    const otherBinds = () =>
      Object.entries(loadBinds()).filter(
        ([key]) => key !== crewId && !key.startsWith(`${crewId}:`),
      );
    saveBinds(Object.fromEntries(otherBinds()));
    const cloudWhisperConfig = getCloudWhisperConfig();
    const done = [
      otherBinds().length === Object.keys(loadBinds()).length,
      hotload.forgetHotDesignated(crewId),
      cloudWhisperConfig ? cloudWhisperConfig.forgetRoom(roomRaw) : false,
    ];
    return done.every(Boolean)
      ? { ok: true }
      : { ok: false, error: "Couldn't delete everything on this device." };
  });
}

module.exports = { registerForgetCrewIpc };

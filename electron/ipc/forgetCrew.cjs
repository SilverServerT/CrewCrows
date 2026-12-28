// Leaving a crew for good: delete what main stores about it on this device.
const { forgetFolderLinks } = require("../oldFolderLinks.cjs");
const { forgetRooms } = require("../roomReader.cjs");

function registerForgetCrewIpc({
  ipcHandle,
  userDataDir,
  getCloudWhisperConfig,
}) {
  ipcHandle("crew:forget", (_event, crewId, room) => {
    if (
      typeof crewId !== "string" ||
      !crewId ||
      crewId.length > 128 ||
      typeof room !== "string"
    ) {
      return { ok: false, error: "Unknown server." };
    }
    const cloudWhisperConfig = getCloudWhisperConfig();
    const done = [
      forgetFolderLinks(userDataDir(), crewId),
      forgetRooms(userDataDir(), crewId),
      cloudWhisperConfig ? cloudWhisperConfig.forgetRoom(room) : false,
    ];
    return done.every(Boolean)
      ? { ok: true }
      : { ok: false, error: "Couldn't delete everything on this device." };
  });
}

module.exports = { registerForgetCrewIpc };

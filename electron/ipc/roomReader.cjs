// Rooms PixelCrow may read: the page hands over new messages of a room whose
// switch is on, main writes them next to the profile (../roomReader.cjs). The
// page also collects what PixelCrow wants to say in those rooms.
const { appendRoomMessages, forgetRooms, takeRoomPosts } = require("../roomReader.cjs");

function registerRoomReaderIpc({ ipcHandle, userDataDir }) {
  ipcHandle("room-reader:append", (_event, args) =>
    appendRoomMessages(userDataDir(), args && typeof args === "object" ? args : {}),
  );
  ipcHandle("room-reader:take-posts", (_event, args) =>
    takeRoomPosts(userDataDir(), args && typeof args === "object" ? args : {}),
  );
  ipcHandle("room-reader:forget", (_event, crewId, channelId) =>
    typeof channelId === "string" && channelId !== ""
      ? forgetRooms(userDataDir(), crewId, channelId)
      : false,
  );
}

module.exports = { registerRoomReaderIpc };

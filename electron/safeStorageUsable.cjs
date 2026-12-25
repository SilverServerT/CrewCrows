const { safeStorage } = require("electron");

const safeStorageUsable = () => {
  try {
    if (!safeStorage.isEncryptionAvailable()) return false;
    if (
      process.platform === "linux" &&
      typeof safeStorage.getSelectedStorageBackend === "function"
    ) {
      return safeStorage.getSelectedStorageBackend() !== "basic_text";
    }
    return true;
  } catch {
    return false;
  }
};

module.exports = { safeStorageUsable };

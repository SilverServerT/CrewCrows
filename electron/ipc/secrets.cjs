const { safeStorage } = require("electron");
const { safeStorageUsable } = require("../safeStorageUsable.cjs");

// Connection-secret sealing via Electron safeStorage (synchronous IPC so
// renderer getSecret keeps its sync API). Seal sends the plaintext
// renderer->main only to be encrypted; unseal returns plaintext for the
// renderer's in-memory use; only sealed ciphertext is persisted at rest.
// Secret values are never logged; strict validation and fixed null on
// failure/unavailability.
const SECRET_IPC_MAX_PLAIN = 2048;
const SECRET_IPC_MAX_SEALED = 8192;
const SECRET_SEALED_B64_RE = /^[A-Za-z0-9+/]+=*$/;

function registerSecretsIpc({ ipcOn }) {
  ipcOn("secret:seal", (event, plain) => {
    try {
      if (
        typeof plain !== "string" ||
        plain.length === 0 ||
        plain.length > SECRET_IPC_MAX_PLAIN ||
        !safeStorageUsable()
      ) {
        event.returnValue = null;
        return;
      }
      const encrypted = safeStorage.encryptString(plain);
      event.returnValue = Buffer.isBuffer(encrypted)
        ? encrypted.toString("base64")
        : null;
    } catch {
      event.returnValue = null;
    }
  });
  ipcOn("secret:unseal", (event, sealed) => {
    try {
      if (
        typeof sealed !== "string" ||
        !sealed ||
        sealed.length > SECRET_IPC_MAX_SEALED ||
        sealed.length % 4 !== 0 ||
        !SECRET_SEALED_B64_RE.test(sealed) ||
        !safeStorage.isEncryptionAvailable()
      ) {
        event.returnValue = null;
        return;
      }
      const buf = Buffer.from(sealed, "base64");
      if (buf.length === 0) {
        event.returnValue = null;
        return;
      }
      const plain = safeStorage.decryptString(buf);
      event.returnValue =
        typeof plain === "string" &&
        plain.length > 0 &&
        plain.length <= SECRET_IPC_MAX_PLAIN
          ? plain
          : null;
    } catch {
      event.returnValue = null;
    }
  });
}

module.exports = { registerSecretsIpc };

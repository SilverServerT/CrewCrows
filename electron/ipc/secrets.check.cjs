// Runs the secret handlers with a stand-in for Electron's safeStorage.
const Module = require("node:module");
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const safeStorage = {};
const load = Module._load;
Module._load = function (name, ...rest) {
  return name === "electron" ? { safeStorage } : load.call(this, name, ...rest);
};
const { registerSecretsIpc } = require("./secrets.cjs");
Module._load = load;

const handlers = new Map();
registerSecretsIpc({ ipcOn: (name, fn) => handlers.set(name, fn) });
const send = (name, value) => {
  const event = {};
  handlers.get(name)(event, value);
  return event.returnValue;
};
const seal = (value) => send("secret:seal", value);
const unseal = (value) => send("secret:unseal", value);

const platform = Object.getOwnPropertyDescriptor(process, "platform");
const consoleMethods = ["log", "info", "warn", "error", "debug"];
const realConsole = { ...console };
let logged = [];

beforeEach(() => {
  Object.assign(safeStorage, {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "gnome_libsecret",
    encryptString: (plain) => Buffer.from(`sealed:${plain}`),
    decryptString: (buf) => buf.toString().replace(/^sealed:/, ""),
  });
  logged = [];
  for (const name of consoleMethods) {
    console[name] = (...args) => logged.push(args);
  }
});
afterEach(() => {
  Object.assign(console, realConsole);
  Object.defineProperty(process, "platform", platform);
});

describe("secret IPC", () => {
  it("registers both channels through ipcOn", () => {
    assert.deepEqual([...handlers.keys()], ["secret:seal", "secret:unseal"]);
  });

  it("seals to base64 and gives the text back", () => {
    const sealed = seal("made-up");
    assert.equal(sealed, Buffer.from("sealed:made-up").toString("base64"));
    assert.equal(unseal(sealed), "made-up");
  });

  it("answers null when encryption is unavailable", () => {
    const sealed = seal("made-up");
    safeStorage.isEncryptionAvailable = () => false;
    assert.equal(seal("made-up"), null);
    assert.equal(unseal(sealed), null);
  });

  it("does not seal with the unprotected Linux backend, but still unseals", () => {
    Object.defineProperty(process, "platform", { ...platform, value: "linux" });
    const sealed = seal("made-up");
    safeStorage.getSelectedStorageBackend = () => "basic_text";
    assert.equal(seal("made-up"), null);
    assert.equal(unseal(sealed), "made-up");
  });

  it("limits the plain text to 2048 characters both ways", () => {
    const sealed = seal("a".repeat(2048));
    assert.equal(unseal(sealed), "a".repeat(2048));
    assert.equal(seal("a".repeat(2049)), null);
    safeStorage.decryptString = () => "a".repeat(2049);
    assert.equal(unseal(sealed), null);
  });

  it("limits the sealed text to 8192 characters", () => {
    safeStorage.decryptString = () => "made-up";
    assert.equal(unseal("A".repeat(8192)), "made-up");
    assert.equal(unseal("A".repeat(8196)), null);
  });

  it("refuses values that are not text, and empty text", () => {
    for (const value of [undefined, null, "", 7, {}, ["AAAA"]]) {
      assert.equal(seal(value), null);
      assert.equal(unseal(value), null);
    }
  });

  it("refuses bad base64 without trying to decrypt it", () => {
    safeStorage.decryptString = () => assert.fail("must not decrypt");
    for (const value of ["AAA", "AA-_", "AA A", "AAAA\n", "====", "A=AA"]) {
      assert.equal(unseal(value), null);
    }
  });

  it("answers null and logs nothing when the system store fails", () => {
    const fail = () => {
      throw new Error("made-up detail");
    };
    const sealed = seal("made-up");
    Object.assign(safeStorage, { encryptString: fail, decryptString: fail });
    assert.equal(seal("made-up"), null);
    assert.equal(unseal(sealed), null);
    safeStorage.isEncryptionAvailable = fail;
    assert.equal(seal("made-up"), null);
    assert.equal(unseal(sealed), null);
    assert.deepEqual(logged, []);
  });
});

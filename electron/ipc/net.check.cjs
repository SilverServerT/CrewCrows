// Runs the net handlers with a stand-in for Electron's net: no real requests.
// Cancelling is covered by electron/netFetchCancel.check.cjs, the header rules
// for redirects by electron/netHeaders.check.cjs.
const Module = require("node:module");
const { describe, it, before, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const { registerNetIpc } = require("./net.cjs");

const MAX_RESPONSE = 12 * 1024 * 1024;
const URL_OK = "http://127.0.0.1:1/";
const handlers = new Map();
let requests = [];
let answer = () => new Response("ok");

// Names used below; the real lookup would ask the network.
const ADDRESSES = { "api.example": "93.184.216.34", "cdn.example": "93.184.216.35", "inside.example": "192.168.1.20" };
const resolve = async (host) => {
  if (!ADDRESSES[host]) throw Object.assign(new Error("no"), { code: "ENOTFOUND" });
  return [{ address: ADDRESSES[host], family: 4 }];
};
registerNetIpc({ ipcHandle: (name, fn) => handlers.set(name, fn), resolve });
const fetchWith = (args) =>
  handlers.get("net:fetch")({}, { url: URL_OK, method: "GET", ...args });
const redirect = (status, location) =>
  new Response(null, { status, headers: { location } });
const refuses = async (args, code) => {
  await assert.rejects(fetchWith(args), { message: code, code });
  assert.deepEqual(requests, []);
};

const load = Module._load;
before(() => {
  Module._load = function (name, ...rest) {
    if (name !== "electron") return load.call(this, name, ...rest);
    return {
      net: {
        fetch: async (url, options) => {
          requests.push({ url, ...options });
          return answer(url, options);
        },
      },
    };
  };
});
after(() => {
  Module._load = load;
});
beforeEach(() => {
  requests = [];
  answer = () => new Response("ok");
});

describe("net:fetch checks", () => {
  it("registers both channels through ipcHandle", () => {
    assert.deepEqual([...handlers.keys()], ["net:fetch-cancel", "net:fetch"]);
  });

  it("refuses arguments that are not an object", async () => {
    for (const args of [undefined, null, "x", []]) {
      await assert.rejects(handlers.get("net:fetch")({}, args), {
        code: "net:bad-args",
      });
    }
  });

  it("refuses other schemes and malformed or long addresses", async () => {
    for (const url of [
      "file:///etc/hosts",
      "ftp://127.0.0.1/",
      "javascript:1",
      "data:text/plain,x",
      "not a url",
      "",
      7,
      URL_OK + "a".repeat(2049 - URL_OK.length),
    ]) {
      await refuses({ url }, "net:bad-url");
    }
    await fetchWith({ url: URL_OK + "a".repeat(2048 - URL_OK.length) });
    assert.equal(requests.length, 1);
  });

  it("refuses methods other than GET and POST", async () => {
    for (const method of ["PUT", "DELETE", "get", "", undefined]) {
      await refuses({ method }, "net:bad-method");
    }
  });

  it("refuses forbidden, malformed and too many headers", async () => {
    const many = (count) =>
      Object.fromEntries(Array.from({ length: count }, (_, i) => [`x-${i}`, "1"]));
    for (const headers of [
      null,
      [],
      "x",
      { Host: "a" },
      { cookie: "a" },
      { Connection: "close" },
      { "Content-Length": "1" },
      { "transfer-encoding": "chunked" },
      { "x y": "a" },
      { ["x".repeat(65)]: "a" },
      { "x-a": 7 },
      { "x-a": "a\r\nb: c" },
      { "x-a": "a".repeat(513) },
      many(33),
    ]) {
      await refuses({ headers }, "net:bad-headers");
    }
    const most = { ...many(31), ["x".repeat(64)]: "a".repeat(512) };
    await fetchWith({ headers: most });
    assert.deepEqual(requests[0].headers, most);
  });

  it("limits the request body to 256 K characters", async () => {
    const limit = 256 * 1024;
    await refuses({ method: "POST", body: "a".repeat(limit + 1) }, "net:body-too-large");
    await refuses({ method: "POST", body: {} }, "net:body-too-large");
    await fetchWith({ method: "POST", body: "a".repeat(limit) });
    assert.equal(requests[0].body.length, limit);
  });
});

describe("net:fetch requests", () => {
  it("sends no cookies, follows redirects itself and drops a GET body", async () => {
    await fetchWith({ body: "x" });
    assert.equal(requests[0].credentials, "omit");
    assert.equal(requests[0].redirect, "manual");
    assert.equal("body" in requests[0], false);
  });

  it("turns a redirected POST into a GET and drops credentials elsewhere", async () => {
    answer = () =>
      requests.length === 1 ? redirect(302, "http://127.0.0.2:1/b") : new Response("ok");
    const headers = { Authorization: "made-up", Accept: "text/plain" };
    await fetchWith({ method: "POST", body: "x", headers });
    assert.equal(requests[1].method, "GET");
    assert.equal("body" in requests[1], false);
    assert.deepEqual(requests[1].headers, { Accept: "text/plain" });
  });

  it("keeps method and body on a 307", async () => {
    answer = () => (requests.length === 1 ? redirect(307, "/b") : new Response("ok"));
    await fetchWith({ method: "POST", body: "x" });
    assert.equal(requests[1].url, `${URL_OK}b`);
    assert.equal(requests[1].method, "POST");
    assert.equal(requests[1].body, "x");
  });

  it("stops after three redirects", async () => {
    answer = () => redirect(302, "/again");
    await assert.rejects(fetchWith({}), { code: "net:network" });
    assert.equal(requests.length, 4);
  });

  it("does not follow a redirect to another scheme", async () => {
    answer = () => redirect(302, "file:///etc/hosts");
    await assert.rejects(fetchWith({}), { code: "net:network" });
    assert.equal(requests.length, 1);
  });

  it("hides the cause of a failure", async () => {
    answer = () => {
      throw new Error("private detail");
    };
    await assert.rejects(fetchWith({}), { message: "net:network", code: "net:network" });
  });

  it("gives up after the timeout", async () => {
    answer = (_url, { signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("aborted")));
      });
    await assert.rejects(fetchWith({ timeoutMs: 100 }), { code: "net:timeout" });
  });
});

describe("net:fetch responses", () => {
  it("returns only the safe headers", async () => {
    answer = () =>
      new Response("hi", {
        status: 201,
        headers: {
          "content-type": "text/plain",
          "mcp-session-id": "s1",
          "set-cookie": "a=b",
          "x-other": "1",
        },
      });
    assert.deepEqual(await fetchWith({}), {
      status: 201,
      bodyText: "hi",
      truncated: false,
      headers: { "content-type": "text/plain", "mcp-session-id": "s1" },
    });
  });

  it("returns base64 when asked", async () => {
    answer = () => new Response(new Uint8Array([0, 255, 1]));
    const result = await fetchWith({ responseType: "base64" });
    assert.equal(result.bodyText, "");
    assert.equal(result.bodyBase64, "AP8B");
  });

  it("cuts a streamed response at 12 MB and stops reading", async () => {
    let cancelled = false;
    const chunk = new Uint8Array(5 * 1024 * 1024).fill(97);
    answer = () =>
      new Response(
        new ReadableStream({
          pull: (controller) => controller.enqueue(chunk),
          cancel: () => {
            cancelled = true;
          },
        }),
      );
    const result = await fetchWith({});
    assert.equal(result.truncated, true);
    assert.equal(result.bodyText.length, MAX_RESPONSE);
    assert.equal(cancelled, true);
  });

  it("does not cut a response of exactly 12 MB", async () => {
    answer = () => new Response(new Uint8Array(MAX_RESPONSE));
    const result = await fetchWith({});
    assert.equal(result.truncated, false);
    assert.equal(result.bodyText.length, MAX_RESPONSE);
  });

  it("cuts a response without a stream at 12 MB too", async () => {
    const size = MAX_RESPONSE + 1;
    const plain = {
      status: 200,
      headers: new Headers(),
      text: async () => "a".repeat(size),
      arrayBuffer: async () => new ArrayBuffer(size),
    };
    answer = () => plain;
    const text = await fetchWith({});
    assert.equal(text.truncated, true);
    assert.equal(text.bodyText.length, MAX_RESPONSE);
    const base64 = await fetchWith({ responseType: "base64" });
    assert.equal(base64.truncated, true);
    assert.equal(Buffer.from(base64.bodyBase64, "base64").length, MAX_RESPONSE);
  });
});

describe("net:fetch redirects into the own network", () => {
  const from = async (url, location) => {
    answer = (asked) => (asked === url ? redirect(307, location) : new Response("inside"));
    return fetchWith({ url, method: "POST", body: "{}" });
  };

  it("a server on the internet can't send Crew to this computer or its network", async () => {
    for (const location of [
      "http://127.0.0.1:8080/",
      "http://192.168.1.1/",
      "http://[::1]/",
      "http://169.254.169.254/",
      "https://inside.example/",
    ]) {
      requests = [];
      await assert.rejects(from("https://api.example/v1", location), { code: "net:network" }, location);
      assert.equal(requests.length, 1, location);
    }
  });

  it("follows other redirects as before", async () => {
    for (const [url, location] of [
      ["https://api.example/v1", "https://cdn.example/v1"],
      ["https://api.example/v1", "https://api.example/v2"],
      ["http://192.168.1.5:1234/v1", "http://127.0.0.1:1234/v1"],
      ["https://inside.example/v1", "http://192.168.1.9/"],
      ["https://api.example/v1", "https://unknown.example/"],
    ]) {
      requests = [];
      assert.equal((await from(url, location)).bodyText, "inside", `${url} ${location}`);
      assert.equal(requests.length, 2);
    }
  });
});

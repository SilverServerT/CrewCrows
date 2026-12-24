"use strict";
// Network rules for pictures linked in chat. No test here leaves this machine:
// DNS and the connection are injected, and the server listens on loopback.
const assert = require("node:assert/strict");
const http = require("node:http");
const { after, before, describe, it } = require("node:test");
const {
  LIMITS,
  PICTURE_ERRORS,
  checkPictureUrl,
  connectOptions,
  createPictureLoader,
  isPublicAddress,
  pictureSize,
  sniffPicture,
} = require("./pictureLink.cjs");

const PUBLIC = "93.184.216.34";

function png(width = 2, height = 2) {
  const buf = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

function jpeg(width, height) {
  const app1 = Buffer.from([0xff, 0xe1, 0x00, 0x06, 0xff, 0xc0, 0x00, 0x00]);
  const sof = Buffer.from([0xff, 0xc2, 0x00, 0x0b, 8, 0, 0, 0, 0, 1, 1, 0x11, 0]);
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app1, sof]);
}

function gif(width, height, frame) {
  const head = Buffer.alloc(13);
  head.write("GIF89a", 0, "ascii");
  head.writeUInt16LE(width, 6);
  head.writeUInt16LE(height, 8);
  if (!frame) return head;
  const image = Buffer.alloc(10);
  image[0] = 0x2c;
  image.writeUInt16LE(frame[0], 5);
  image.writeUInt16LE(frame[1], 7);
  const control = Buffer.from([0x21, 0xf9, 4, 0, 0, 0, 0, 0]);
  return Buffer.concat([head, control, image]);
}

function riff(...chunks) {
  const body = Buffer.concat([Buffer.from("WEBP"), ...chunks]);
  const head = Buffer.alloc(8);
  head.write("RIFF", 0, "ascii");
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}
function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.write(type, 0, "ascii");
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data, Buffer.alloc(data.length % 2)]);
}
function vp8x(width, height) {
  const data = Buffer.alloc(10);
  data.writeUIntLE(width - 1, 4, 3);
  data.writeUIntLE(height - 1, 7, 3);
  return chunk("VP8X", data);
}
function vp8(width, height) {
  const data = Buffer.alloc(10);
  Buffer.from([0x9d, 0x01, 0x2a]).copy(data, 3);
  data.writeUInt16LE(width, 6);
  data.writeUInt16LE(height, 8);
  return chunk("VP8 ", data);
}
function vp8l(width, height) {
  const data = Buffer.alloc(5);
  data[0] = 0x2f;
  data.writeUInt32LE(((width - 1) | ((height - 1) << 14)) >>> 0, 1);
  return chunk("VP8L", data);
}

describe("picture address rules", () => {
  const refused = [
    "0.0.0.0", "0.1.2.3", "10.0.0.1", "10.255.255.255", "100.64.0.1",
    "100.127.255.254", "127.0.0.1", "127.255.0.9", "169.254.169.254",
    "172.16.0.1", "172.31.255.255", "192.0.0.8", "192.0.2.1", "192.88.99.1",
    "192.168.1.1", "198.18.0.1", "198.19.255.255", "198.51.100.7",
    "203.0.113.9", "168.63.129.16", "224.0.0.1", "239.255.255.250",
    "240.0.0.1", "255.255.255.255",
    "::", "::1", "::ffff:127.0.0.1", "::ffff:93.184.216.34",
    "::ffff:7f00:1", "0:0:0:0:0:ffff:a00:1", "::ffff:0:10.0.0.1",
    "::127.0.0.1", "64:ff9b::7f00:1", "64:ff9b::5db8:d822", "64:ff9b:1::1",
    "100::1", "2001::1", "2001:0:4136:e378::1", "2001:db8::1", "2002:7f00:1::",
    "2002:5db8:d822::1", "3fff::1", "3ffe::1", "5f00::1", "fc00::1",
    "fd12:3456::1", "fe80::1", "fe80::1%eth0", "fec0::1", "ff02::1",
    "2606:4700::5efe:10.0.0.1", "2606:4700::200:5efe:a00:1",
    "", "example.com", "1.2.3", "2130706433", "0x7f.0.0.1",
  ];
  const allowed = [
    "1.1.1.1", "8.8.8.8", PUBLIC, "100.63.255.255", "100.128.0.1",
    "172.15.0.1", "172.32.0.1", "192.167.0.1", "198.20.0.1", "223.255.255.254",
    "2606:4700:4700::1111", "2a00:1450:4001::200e",
  ];
  for (const address of refused) {
    it(`refuses ${address || "(empty)"}`, () =>
      assert.equal(isPublicAddress(address, []), false));
  }
  for (const address of allowed) {
    it(`allows ${address}`, () => assert.equal(isPublicAddress(address, []), true));
  }
  it("refuses addresses on this computer's own networks", () => {
    const subnets = [
      { address: "81.2.69.10", prefix: 24, family: "IPv4" },
      { address: "2a00:1450:4001:1::5", prefix: 64, family: "IPv6" },
    ];
    assert.equal(isPublicAddress("81.2.69.200", subnets), false);
    assert.equal(isPublicAddress("2a00:1450:4001:1:aaaa::1", subnets), false);
    assert.equal(isPublicAddress("81.2.70.1", subnets), true);
    assert.equal(isPublicAddress("2a00:1450:4001:2::1", subnets), true);
  });
});

describe("picture URL rules", () => {
  it("accepts https on the default port", () => {
    assert.ok(checkPictureUrl("https://example.com/a.png"));
    assert.ok(checkPictureUrl("https://example.com:443/a.png?x=(1)"));
  });
  for (const url of [
    "http://example.com/a.png",
    "ftp://example.com/a.png",
    "file:///etc/passwd",
    "data:image/png;base64,AAAA",
    "javascript:alert(1)",
    "crew-image://local/a.png",
    "https://user@example.com/a.png",
    "https://user:pw@example.com/a.png",
    "https://example.com:8443/a.png",
    "https://example.com:80/a.png",
    "//example.com/a.png",
    "not a url",
    "",
    `https://example.com/${"a".repeat(LIMITS.maxUrlLength)}`,
    null,
    42,
  ]) {
    it(`refuses ${String(url).slice(0, 60)}`, () =>
      assert.equal(checkPictureUrl(url), null));
  }
});

describe("picture type and size", () => {
  it("decides the type by the first bytes", () => {
    assert.equal(sniffPicture(png()), "image/png");
    assert.equal(sniffPicture(jpeg(1, 1)), "image/jpeg");
    assert.equal(sniffPicture(gif(1, 1)), "image/gif");
    assert.equal(sniffPicture(Buffer.from("GIF87a......")), "image/gif");
    assert.equal(sniffPicture(riff(vp8(1, 1))), "image/webp");
    for (const text of [
      "<!doctype html><html></html>",
      "<svg xmlns='http://www.w3.org/2000/svg'/>",
      "<?xml version='1.0'?><svg/>",
      "BM..............",
      "",
    ]) {
      assert.equal(sniffPicture(Buffer.from(text)), null);
    }
  });
  it("reads the pixel size from the header", () => {
    const size = (buf) => pictureSize(buf, sniffPicture(buf));
    assert.deepEqual(size(png(640, 480)), { width: 640, height: 480 });
    assert.deepEqual(size(jpeg(300, 200)), { width: 300, height: 200 });
    assert.deepEqual(size(gif(10, 20)), { width: 10, height: 20 });
    assert.deepEqual(size(gif(1, 1, [50000, 40000])), { width: 50000, height: 40000 });
    assert.deepEqual(size(riff(vp8(33, 44))), { width: 33, height: 44 });
    assert.deepEqual(size(riff(vp8l(55, 66))), { width: 55, height: 66 });
    assert.deepEqual(size(riff(vp8x(70, 80), vp8(70, 80))), { width: 70, height: 80 });
    assert.deepEqual(size(riff(vp8x(1, 1), vp8(9000, 2))), { width: 9000, height: 2 });
    assert.equal(size(png().subarray(0, 14)), null);
    assert.equal(size(jpeg(0, 0)), null);
  });
});

describe("picture loading", () => {
  let server;
  let port;
  const seen = [];
  const routes = {
    "/ok.png": (res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(png(8, 8));
    },
    "/page": (res) => {
      res.writeHead(200, { "content-type": "image/png" });
      res.end("<!doctype html><html>not a picture</html>");
    },
    "/svg": (res) => res.end("<svg xmlns='http://www.w3.org/2000/svg'/>"),
    "/gone": (res) => {
      res.writeHead(404);
      res.end("no");
    },
    "/error": (res) => {
      res.writeHead(500);
      res.end("no");
    },
    "/huge-pixels": (res) => res.end(png(60000, 60000)),
    "/declared-big": (res) => {
      res.writeHead(200, { "content-length": String(LIMITS.maxBytes + 1) });
      res.write(png());
    },
    "/endless": (res) => {
      res.write(png());
      const block = Buffer.alloc(64 * 1024);
      const pump = () => {
        while (!res.destroyed && res.write(block));
        if (!res.destroyed) res.once("drain", pump);
      };
      pump();
    },
    "/hang": () => {},
    "/slow-body": (res) => res.write(png()),
    "/cut": (res) => {
      res.writeHead(200, { "content-length": "5000" });
      res.write(png(), () => res.socket.destroy());
    },
    "/zipped": (res) => {
      res.writeHead(200, { "content-encoding": "gzip" });
      res.end(png());
    },
    "/loop": (res) => {
      res.writeHead(302, { location: "/loop" });
      res.end();
    },
    "/r3": (res) => redirect(res, "/r2"),
    "/r2": (res) => redirect(res, "/r1"),
    "/r1": (res) => redirect(res, "/ok.png"),
    "/r4": (res) => redirect(res, "/r3"),
    "/to-private": (res) => redirect(res, "https://inside.test/ok.png"),
    "/to-loopback": (res) => redirect(res, "https://127.0.0.1/ok.png"),
    "/to-decimal": (res) => redirect(res, "https://2130706433/ok.png"),
    "/to-http": (res) => redirect(res, "http://pics.test/ok.png"),
    "/to-port": (res) => redirect(res, "https://pics.test:8443/ok.png"),
    "/cookie": (res) => {
      res.writeHead(302, { location: "/ok.png", "set-cookie": "id=1" });
      res.end();
    },
  };
  function redirect(res, location) {
    res.writeHead(302, { location });
    res.end();
  }
  const DNS = {
    "pics.test": [PUBLIC],
    "inside.test": ["192.168.1.5"],
    "mixed.test": [PUBLIC, "10.0.0.5"],
    "mixed6.test": [PUBLIC, "::1"],
    "none.test": [],
  };
  const resolve = async (host) => {
    const found = DNS[host];
    if (!found) throw Object.assign(new Error("no such host"), { code: "ENOTFOUND" });
    return found.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  };
  /** Records where the real code would connect, then goes to the test server. */
  const connections = [];
  const request = (options) => {
    let pinned = options.hostname;
    options.lookup(options.hostname, {}, (_err, address) => {
      pinned = address;
    });
    connections.push({ hostname: options.hostname, pinned, options });
    const { lookup: _lookup, servername: _servername, ...rest } = options;
    return http.request({
      ...rest,
      protocol: "http:",
      hostname: "127.0.0.1",
      port,
    });
  };
  const loader = (extra = {}) =>
    createPictureLoader({ resolve, request, localSubnets: () => [], ...extra });

  before(async () => {
    server = http.createServer((req, res) => {
      seen.push({ url: req.url, headers: req.headers });
      const route = routes[req.url];
      if (route) route(res);
      else redirect(res, "/gone");
    });
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    port = server.address().port;
  });
  after(() => {
    server.closeAllConnections();
    server.close();
  });

  const fails = async (url, error, extra) =>
    assert.deepEqual(await loader(extra)(url), { ok: false, error });

  it("loads a picture, whatever the header says, with a bare request", async () => {
    seen.length = 0;
    connections.length = 0;
    const result = await loader()("https://pics.test/ok.png");
    assert.equal(result.ok, true);
    assert.equal(result.mime, "image/png");
    assert.deepEqual(Buffer.from(result.bytes), png(8, 8));
    assert.equal(connections[0].pinned, PUBLIC);
    assert.equal(connections[0].options.agent, false);
    assert.equal(connections[0].options.port, 443);
    const headers = seen[0].headers;
    assert.equal(headers.host, "pics.test");
    assert.equal(headers["user-agent"], "Mozilla/5.0");
    for (const name of ["cookie", "referer", "authorization", "origin"]) {
      assert.equal(headers[name], undefined, name);
    }
  });

  it("connects to the checked address and never asks DNS again", async () => {
    const options = connectOptions(new URL("https://pics.invalid/ok.png"), {
      address: "127.0.0.1",
      family: 4,
    });
    assert.equal(options.servername, "pics.invalid");
    seen.length = 0;
    const status = await new Promise((done, reject) => {
      const req = http.request({ ...options, protocol: "http:", port });
      req.on("response", (res) => {
        res.resume();
        done(res.statusCode);
      });
      req.on("error", reject);
      req.end();
    });
    assert.equal(status, 200);
    assert.equal(seen[0].headers.host, "pics.invalid");
  });

  it("refuses private, mixed and literal private hosts without connecting", async () => {
    connections.length = 0;
    for (const url of [
      "https://inside.test/a.png",
      "https://mixed.test/a.png",
      "https://mixed6.test/a.png",
      "https://127.0.0.1/a.png",
      "https://[::1]/a.png",
      "https://[::ffff:10.0.0.1]/a.png",
      "https://2130706433/a.png",
      "https://0x7f000001/a.png",
      "https://017700000001/a.png",
      "https://127.1/a.png",
      "https://0/a.png",
      "http://pics.test/ok.png",
    ]) {
      await fails(url, PICTURE_ERRORS.notAllowed);
    }
    assert.equal(connections.length, 0);
  });

  it("checks every redirect and follows at most three", async () => {
    assert.equal((await loader()("https://pics.test/r3")).ok, true);
    assert.equal((await loader()("https://pics.test/cookie")).ok, true);
    assert.equal(seen.at(-1).headers.cookie, undefined);
    await fails("https://pics.test/r4", PICTURE_ERRORS.failed);
    await fails("https://pics.test/loop", PICTURE_ERRORS.failed);
    for (const path of ["to-private", "to-loopback", "to-decimal", "to-http", "to-port"]) {
      connections.length = 0;
      await fails(`https://pics.test/${path}`, PICTURE_ERRORS.notAllowed);
      assert.equal(connections.length, 1, path);
    }
  });

  it("says plainly what went wrong", async () => {
    await fails("https://pics.test/gone", PICTURE_ERRORS.missing);
    await fails("https://nowhere.test/a.png", PICTURE_ERRORS.missing);
    await fails("https://none.test/a.png", PICTURE_ERRORS.missing);
    await fails("https://pics.test/error", PICTURE_ERRORS.failed);
    await fails("https://pics.test/page", PICTURE_ERRORS.notPicture);
    await fails("https://pics.test/svg", PICTURE_ERRORS.notPicture);
    await fails("https://pics.test/huge-pixels", PICTURE_ERRORS.failed);
    await fails("https://pics.test/cut", PICTURE_ERRORS.failed);
    await fails("https://pics.test/zipped", PICTURE_ERRORS.failed);
  });

  it("stops at the size limit, declared or counted", async () => {
    assert.equal(LIMITS.maxBytes, 10 * 1024 * 1024);
    await fails("https://pics.test/declared-big", PICTURE_ERRORS.failed);
    await fails("https://pics.test/endless", PICTURE_ERRORS.failed, {
      maxBytes: 200_000,
    });
  });

  it("stops at the time limit, also while DNS hangs", async () => {
    assert.equal(LIMITS.timeoutMs, 10_000);
    for (const path of ["hang", "slow-body"]) {
      await fails(`https://pics.test/${path}`, PICTURE_ERRORS.failed, {
        timeoutMs: 100,
      });
    }
    await fails("https://pics.test/ok.png", PICTURE_ERRORS.failed, {
      timeoutMs: 100,
      resolve: () => new Promise(() => {}),
    });
  });

  it("runs at most three loads at once and frees the slot afterwards", async () => {
    const load = loader({ timeoutMs: 200 });
    const hanging = [1, 2, 3].map(() => load("https://pics.test/hang"));
    assert.deepEqual(await load("https://pics.test/ok.png"), {
      ok: false,
      error: PICTURE_ERRORS.failed,
    });
    await Promise.all(hanging);
    assert.equal((await load("https://pics.test/ok.png")).ok, true);
  });
});

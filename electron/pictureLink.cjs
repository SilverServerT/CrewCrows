"use strict";
// Loads one picture linked in chat, only when this viewer clicks for it.
// The link may come from a peer or an agent, so it is untrusted: https only,
// public addresses only, the connection goes to the address that was checked,
// every redirect is checked again, and only bitmap bytes come back.
const dns = require("node:dns");
const https = require("node:https");
const net = require("node:net");
const os = require("node:os");

const LIMITS = Object.freeze({
  maxUrlLength: 2048,
  maxBytes: 10 * 1024 * 1024,
  maxSide: 16_384,
  maxPixels: 40_000_000,
  maxRedirects: 3,
  maxActive: 3,
  timeoutMs: 10_000,
});

const PICTURE_ERRORS = Object.freeze({
  missing: "This picture doesn't exist (any more).",
  notPicture: "This link isn't a picture.",
  notAllowed: "This address isn't allowed.",
  failed: "Couldn't load the picture.",
});

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const SNIFF_BYTES = 12;

function blockList(type, subnets) {
  const list = new net.BlockList();
  for (const [address, prefix] of subnets) list.addSubnet(address, prefix, type);
  return list;
}

const REFUSED_V4 = blockList("ipv4", [
  ["0.0.0.0", 8], // this network
  ["10.0.0.0", 8],
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8],
  ["169.254.0.0", 16], // link-local, cloud metadata
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24], // 6to4 relay
  ["192.168.0.0", 16],
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["168.63.129.16", 32], // Azure's in-VM service address
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved and broadcast
]);

// IPv6 is the other way round: only global unicast (2000::/3) is allowed,
// which already refuses loopback, IPv4-mapped and -compatible, NAT64,
// unique-local, link-local and multicast. Then the special blocks inside it.
const GLOBAL_V6 = blockList("ipv6", [["2000::", 3]]);
const REFUSED_V6 = blockList("ipv6", [
  ["2001::", 23], // protocol assignments, including Teredo
  ["2001:db8::", 32],
  ["2002::", 16], // 6to4 embeds an IPv4 address
  ["3ffe::", 16],
  ["3fff::", 20],
]);

/** ISATAP interface ids (::5efe:a.b.c.d) embed an IPv4 address too. */
function isIsatap(address) {
  return /(?:^|:)(?:0{0,4}|0?200):5efe:(?:[^:]+:[^:]+|\d+\.\d+\.\d+\.\d+)$/i.test(
    address,
  );
}

/** This computer's own networks: a public address there can still be local. */
function ownSubnets() {
  return Object.values(os.networkInterfaces())
    .flatMap((list) => list ?? [])
    .filter((entry) => !entry.internal && entry.cidr)
    .map((entry) => ({
      address: entry.address,
      prefix: Number(entry.cidr.split("/")[1]),
      family: entry.family,
    }));
}

function isOnSubnet(address, type, subnets) {
  return subnets.some((subnet) => {
    const family = subnet.family === "IPv6" || subnet.family === 6 ? "ipv6" : "ipv4";
    if (family !== type) return false;
    // A very wide netmask (some VPNs) must not refuse the whole internet.
    const widest = type === "ipv4" ? 16 : 48;
    const own = type === "ipv4" ? 32 : 128;
    const prefix = subnet.prefix >= widest ? subnet.prefix : own;
    const plain = subnet.address.split("%")[0];
    return blockList(type, [[plain, prefix]]).check(address, type);
  });
}

/** Whether an IP address (not a name) is on the public internet. */
function isPublicAddress(address, subnets = ownSubnets()) {
  if (typeof address !== "string" || address.includes("%")) return false;
  const family = net.isIP(address);
  if (family === 4) {
    return (
      !REFUSED_V4.check(address, "ipv4") && !isOnSubnet(address, "ipv4", subnets)
    );
  }
  if (family === 6) {
    return (
      GLOBAL_V6.check(address, "ipv6") &&
      !REFUSED_V6.check(address, "ipv6") &&
      !isIsatap(address) &&
      !isOnSubnet(address, "ipv6", subnets)
    );
  }
  return false;
}

/** The parsed URL when it may be asked for at all, else null. */
function checkPictureUrl(value) {
  if (typeof value !== "string" || value.length > LIMITS.maxUrlLength) return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  // The parser drops a default port and rewrites decimal and hex IPv4 hosts.
  if (url.protocol !== "https:" || url.port || url.username || url.password) {
    return null;
  }
  return url.hostname ? url : null;
}

/** The first bytes decide the type; the server's header is never read. */
function sniffPicture(buf) {
  if (buf.length >= 8 && buf.readUInt32BE(0) === 0x89504e47 && buf.readUInt32BE(4) === 0x0d0a1a0a) {
    return "image/png";
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  const head = buf.toString("latin1", 0, 12);
  if (head.startsWith("GIF87a") || head.startsWith("GIF89a")) return "image/gif";
  if (head.startsWith("RIFF") && head.slice(8) === "WEBP") return "image/webp";
  return null;
}

const size = (width, height) => (width > 0 && height > 0 ? { width, height } : null);
const larger = (a, b) =>
  a ? { width: Math.max(a.width, b.width), height: Math.max(a.height, b.height) } : b;

function pngSize(buf) {
  if (buf.length < 24 || buf.toString("latin1", 12, 16) !== "IHDR") return null;
  return size(buf.readUInt32BE(16), buf.readUInt32BE(20));
}

function jpegSize(buf) {
  let at = 2;
  while (at + 4 <= buf.length) {
    if (buf[at] !== 0xff) return null;
    const marker = buf[at + 1];
    if (marker === 0xff) {
      at += 1;
    } else if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2;
    } else if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (at + 9 > buf.length) return null;
      return size(buf.readUInt16BE(at + 7), buf.readUInt16BE(at + 5));
    } else if (marker === 0xd9 || marker === 0xda) {
      return null;
    } else {
      at += 2 + buf.readUInt16BE(at + 2);
    }
  }
  return null;
}

/** The larger of the GIF screen and its first frame, which may exceed it. */
function gifSize(buf) {
  if (buf.length < 10) return null;
  const screen = size(buf.readUInt16LE(6), buf.readUInt16LE(8));
  const flags = buf[10] ?? 0;
  let at = 13 + (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  while (at < buf.length && buf[at] === 0x21) {
    at += 2;
    while (at < buf.length && buf[at] !== 0) at += buf[at] + 1;
    at += 1;
  }
  if (buf[at] !== 0x2c || at + 9 > buf.length) return screen;
  const frame = size(buf.readUInt16LE(at + 5), buf.readUInt16LE(at + 7));
  return frame ? larger(screen, frame) : screen;
}

function webpFrameSize(buf, type, at) {
  if (type === "VP8X" && at + 10 <= buf.length) {
    return size(buf.readUIntLE(at + 4, 3) + 1, buf.readUIntLE(at + 7, 3) + 1);
  }
  if (type === "VP8 " && at + 10 <= buf.length) {
    return size(buf.readUInt16LE(at + 6) & 0x3fff, buf.readUInt16LE(at + 8) & 0x3fff);
  }
  if (type === "VP8L" && at + 5 <= buf.length) {
    const bits = buf.readUInt32LE(at + 1);
    return size((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
  }
  return null;
}

function webpSize(buf) {
  let found = null;
  for (let at = 12; at + 8 <= buf.length; ) {
    const type = buf.toString("latin1", at, at + 4);
    const length = buf.readUInt32LE(at + 4);
    const frame = webpFrameSize(buf, type, at + 8);
    if (frame) found = larger(found, frame);
    at += 8 + length + (length % 2);
  }
  return found;
}

const SIZE_READERS = {
  "image/png": pngSize,
  "image/jpeg": jpegSize,
  "image/gif": gifSize,
  "image/webp": webpSize,
};

/** Pixel size from the header, before anything decodes the picture. */
function pictureSize(buf, mime) {
  return SIZE_READERS[mime]?.(buf) ?? null;
}

/**
 * Request options that can only reach `target`: the lookup answers with the
 * checked address, so DNS cannot change in between, while the certificate is
 * still checked against the host name. No agent, so no reused connection.
 */
function connectOptions(url, target) {
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  return {
    protocol: "https:",
    hostname,
    port: 443,
    path: `${url.pathname}${url.search}`,
    method: "GET",
    agent: false,
    autoSelectFamily: false,
    ...(net.isIP(hostname) ? {} : { servername: hostname }),
    lookup: (_host, options, callback) => {
      if (options?.all) callback(null, [target]);
      else callback(null, target.address, target.family);
    },
    // Nothing that identifies the viewer: no cookies, login or referrer.
    headers: {
      host: url.host,
      accept: "image/png,image/jpeg,image/webp,image/gif",
      "accept-encoding": "identity",
      "user-agent": "Mozilla/5.0",
    },
  };
}

class PictureError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

/** Rejects with the signal, for waits that cannot be cancelled themselves. */
function abortable(promise, signal) {
  return new Promise((resolve, reject) => {
    const stop = () => reject(new PictureError("failed"));
    if (signal.aborted) return stop();
    signal.addEventListener("abort", stop, { once: true });
    promise.then(resolve, reject);
  });
}

async function checkedTarget(url, deps, signal) {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const family = net.isIP(host);
  let found;
  try {
    found = family
      ? [{ address: host, family }]
      : await abortable(deps.resolve(host), signal);
  } catch (err) {
    throw new PictureError(err?.code === "ENOTFOUND" ? "missing" : "failed");
  }
  if (!found.length) throw new PictureError("missing");
  const subnets = deps.localSubnets();
  // One private answer among public ones refuses the whole name.
  if (!found.every((entry) => isPublicAddress(entry.address, subnets))) {
    throw new PictureError("notAllowed");
  }
  return found[0];
}

/** Collects the body, giving up as soon as it is too big or not a picture. */
function readBody(response, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let sniffed = false;
    const give = (code) => {
      reject(new PictureError(code));
      response.destroy();
    };
    const encoding = response.headers["content-encoding"];
    if (encoding && encoding !== "identity") return give("failed");
    if (Number(response.headers["content-length"]) > maxBytes) return give("failed");
    response.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) return give("failed");
      chunks.push(chunk);
      if (!sniffed && total >= SNIFF_BYTES) {
        sniffed = true;
        if (!sniffPicture(Buffer.concat(chunks))) give("notPicture");
      }
    });
    response.on("end", () => {
      if (response.complete) resolve(Buffer.concat(chunks));
      else give("failed");
    });
    response.on("error", () => give("failed"));
    response.on("close", () => reject(new PictureError("failed")));
  });
}

/** One request. Resolves to {location} for a redirect, else {body}. */
function requestOnce(url, target, deps, signal) {
  return new Promise((resolve, reject) => {
    const fail = (code) => reject(new PictureError(code));
    const request = deps.request({ ...connectOptions(url, target), signal });
    request.on("error", () => fail("failed"));
    request.on("response", (response) => {
      const status = response.statusCode;
      if (status === 200) {
        readBody(response, deps.maxBytes).then((body) => resolve({ body }), reject);
        return;
      }
      response.destroy();
      const { location } = response.headers;
      if (REDIRECT_STATUSES.has(status) && location) resolve({ location });
      else fail(status === 404 || status === 410 ? "missing" : "failed");
    });
    request.end();
  });
}

function checkedPicture(body) {
  const mime = sniffPicture(body);
  if (!mime) throw new PictureError("notPicture");
  const pixels = pictureSize(body, mime);
  if (
    !pixels ||
    Math.max(pixels.width, pixels.height) > LIMITS.maxSide ||
    pixels.width * pixels.height > LIMITS.maxPixels
  ) {
    throw new PictureError("failed");
  }
  return { ok: true, mime, bytes: body };
}

async function fetchPicture(value, deps, signal) {
  let url = checkPictureUrl(value);
  for (let redirects = 0; ; redirects += 1) {
    if (!url) throw new PictureError("notAllowed");
    const target = await checkedTarget(url, deps, signal);
    const reply = await requestOnce(url, target, deps, signal);
    if (reply.body) return checkedPicture(reply.body);
    if (redirects >= LIMITS.maxRedirects) throw new PictureError("failed");
    let next = null;
    try {
      next = new URL(reply.location, url).href;
    } catch {
      // Refused just below.
    }
    url = checkPictureUrl(next);
  }
}

const defaultDeps = {
  resolve: (host) => dns.promises.lookup(host, { all: true, verbatim: true }),
  request: (options) => https.request(options),
  localSubnets: ownSubnets,
  timeoutMs: LIMITS.timeoutMs,
  maxBytes: LIMITS.maxBytes,
  maxActive: LIMITS.maxActive,
};

/**
 * `load(url)` -> {ok:true, mime, bytes} or {ok:false, error} with one of the
 * short texts. Never throws, and never says more than the text.
 */
function createPictureLoader(overrides = {}) {
  const deps = { ...defaultDeps, ...overrides };
  let active = 0;
  return async function loadPicture(value) {
    if (active >= deps.maxActive) return { ok: false, error: PICTURE_ERRORS.failed };
    active += 1;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), deps.timeoutMs);
    try {
      return await fetchPicture(value, deps, controller.signal);
    } catch (err) {
      const code = err instanceof PictureError ? err.code : "failed";
      return { ok: false, error: PICTURE_ERRORS[code] };
    } finally {
      clearTimeout(timer);
      controller.abort();
      active -= 1;
    }
  };
}

module.exports = {
  LIMITS,
  PICTURE_ERRORS,
  checkPictureUrl,
  connectOptions,
  createPictureLoader,
  isPublicAddress,
  pictureSize,
  sniffPicture,
};

// node --test electron/hotloadServer.check.cjs  (gitRunner.check pattern)
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const {
  HotSession,
  computeBuildIdFromEntries,
  decideServePath,
  generateToken,
  isValidBuildId,
  isValidToken,
  mimeFor,
  resolveServeFile,
  scanDir,
} = require("./hotloadServer.cjs");

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hotload-check-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeBuild(root, marker) {
  fs.writeFileSync(path.join(root, "index.html"), `<h1>${marker}</h1>`);
  fs.writeFileSync(path.join(root, "app.js"), `console.log("${marker}");`);
  fs.mkdirSync(path.join(root, "assets"), { recursive: true });
  fs.writeFileSync(path.join(root, "assets", "style.css"), `/* ${marker} */`);
}

function get(port, p, method = "GET") {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, path: p, method },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () =>
          resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });
}

test("token format: 128-bit hex, validatable", () => {
  const token = generateToken();
  assert.match(token, /^[a-f0-9]{32}$/);
  assert.equal(isValidToken(token), true);
  assert.equal(isValidToken(""), false);
  assert.equal(isValidToken("zz"), false);
  assert.equal(isValidToken(token.slice(0, 31)), false);
  assert.notEqual(generateToken(), token);
});

test("buildId: deterministic across entry order and mtime-only changes", async (t) => {
  const a = tmpDir(t);
  writeBuild(a, "v1");
  const scanA = await scanDir(a);
  assert.equal(scanA.fileCount, 3);
  assert.match(scanA.buildId, /^[a-f0-9]{16}$/);
  assert.equal(isValidBuildId(scanA.buildId), true);

  // Same content written in the opposite order in a second dir.
  const b = tmpDir(t);
  fs.mkdirSync(path.join(b, "assets"), { recursive: true });
  fs.writeFileSync(path.join(b, "assets", "style.css"), "/* v1 */");
  fs.writeFileSync(path.join(b, "app.js"), 'console.log("v1");');
  fs.writeFileSync(path.join(b, "index.html"), "<h1>v1</h1>");
  assert.equal((await scanDir(b)).buildId, scanA.buildId);

  // mtime-only change does not alter the hash.
  const future = new Date(Date.now() + 60_000);
  fs.utimesSync(path.join(a, "app.js"), future, future);
  assert.equal((await scanDir(a)).buildId, scanA.buildId);

  // Pure helper: entry order never matters.
  const entries = scanA.files;
  assert.equal(computeBuildIdFromEntries([...entries].reverse()), scanA.buildId);
});

test("buildId: byte-sensitive (CRLF conversion changes the hash, documented v1 behaviour)", async (t) => {
  const a = tmpDir(t);
  writeBuild(a, "v1");
  const lf = (await scanDir(a)).buildId;
  fs.writeFileSync(path.join(a, "app.js"), 'console.log("v1");\r\n');
  assert.notEqual((await scanDir(a)).buildId, lf);
});

test("scan refusals: missing index, repo root, symlinks, caps", async (t) => {
  const empty = tmpDir(t);
  await assert.rejects(scanDir(empty), /index\.html/);

  const repo = tmpDir(t);
  writeBuild(repo, "v1");
  fs.mkdirSync(path.join(repo, ".git"));
  await assert.rejects(scanDir(repo), /repo or project root/);

  const linked = tmpDir(t);
  writeBuild(linked, "v1");
  fs.symlinkSync(path.join(linked, "app.js"), path.join(linked, "link.js"));
  await assert.rejects(scanDir(linked), /symlinks/);

  const many = tmpDir(t);
  writeBuild(many, "v1");
  await assert.rejects(scanDir(many, { maxFiles: 2 }), /more than 2 files/);
});

test("path decisions: traversal, backslash, NUL, wrong prefix all refuse", (t) => {
  const token = generateToken();
  assert.equal(decideServePath(token, `/hot/${token}/`), "");
  assert.equal(decideServePath(token, `/hot/${token}`), "");
  assert.equal(decideServePath(token, `/hot/${token}/app.js`), "app.js");
  assert.equal(decideServePath(token, `/hot/${token}/a/b.css`), "a/b.css");
  assert.equal(decideServePath(token, `/hot/${token}/../secret`), null);
  assert.equal(decideServePath(token, `/hot/${token}/a/../../secret`), null);
  assert.equal(decideServePath(token, `/hot/${token}/a%5cb`), null); // backslash
  assert.equal(decideServePath(token, `/hot/${token}/a%00b`), null); // NUL
  assert.equal(decideServePath(token, `/hot/${token}/%zz`), null); // bad encoding
  assert.equal(decideServePath(token, `/hot/${generateToken()}/app.js`), null); // wrong token
  assert.equal(decideServePath(token, "/app.js"), null);
  assert.equal(decideServePath(token, "/"), null);
  assert.equal(decideServePath("nope", `/hot/nope/app.js`), null);

  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hotload-root-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.equal(resolveServeFile(root, "app.js"), path.join(root, "app.js"));
  assert.equal(resolveServeFile(root, "../escape"), null);
  assert.equal(resolveServeFile(root, "a/../../escape"), null);
});

test("mime table covers build assets", () => {
  assert.equal(mimeFor("index.html"), "text/html; charset=utf-8");
  assert.equal(mimeFor("app.js"), "text/javascript; charset=utf-8");
  assert.equal(mimeFor("style.css"), "text/css; charset=utf-8");
  assert.equal(mimeFor("data.json"), "application/json; charset=utf-8");
  assert.equal(mimeFor("icon.svg"), "image/svg+xml");
  assert.equal(mimeFor("photo.webp"), "image/webp");
  assert.equal(mimeFor("font.woff2"), "font/woff2");
  assert.equal(mimeFor("favicon.ico"), "image/x-icon");
  assert.equal(mimeFor("bundle.js.map"), "application/json; charset=utf-8");
  assert.equal(mimeFor("blob.bin"), "application/octet-stream");
});

test("server: token gate, serving, headers, methods, no listing", async (t) => {
  const root = tmpDir(t);
  writeBuild(root, "marker-v1");
  const session = new HotSession(root);
  t.after(() => session.stop());
  const started = await session.start();
  const base = `/hot/${session.token}`;

  const home = await get(started.port, `${base}/`);
  assert.equal(home.status, 200);
  assert.match(home.body, /marker-v1/);
  assert.equal(home.headers["content-type"], "text/html; charset=utf-8");
  assert.equal(home.headers["cache-control"], "no-store");
  assert.equal(home.headers["x-content-type-options"], "nosniff");
  assert.match(home.headers["content-security-policy"], /connect-src 'self'/);
  // The app embeds from a different origin; frame-ancestors 'self' would
  // refuse the app's own frame (rig-proven) — must stay absent.
  assert.equal(home.headers["content-security-policy"].includes("frame-ancestors"), false);
  assert.equal(home.headers["access-control-allow-origin"], undefined);
  assert.equal(home.headers["set-cookie"], undefined);

  assert.equal((await get(started.port, "/")).status, 404);
  assert.equal((await get(started.port, `/hot/${generateToken()}/`)).status, 404);
  assert.equal((await get(started.port, `${base}/missing.js`)).status, 404);
  assert.equal((await get(started.port, `${base}/assets/`)).status, 404); // no listing
  assert.equal((await get(started.port, `${base}/assets/style.css`)).status, 200);
  assert.equal((await get(started.port, `${base}/`, "POST")).status, 405);
  const head = await get(started.port, `${base}/app.js`, "HEAD");
  assert.equal(head.status, 200);
  assert.equal(head.body, "");
});

test("watcher: settled edit reports a new buildId exactly via onChanged", async (t) => {
  const root = tmpDir(t);
  writeBuild(root, "marker-v1");
  let notify;
  const changed = new Promise((resolve) => { notify = resolve; });
  const session = new HotSession(root, { onChanged: notify });
  t.after(() => session.stop());
  const started = await session.start();
  fs.writeFileSync(path.join(root, "index.html"), "<h1>marker-v2</h1>");
  const event = await Promise.race([
    changed,
    new Promise((_resolve, reject) =>
      setTimeout(() => reject(new Error("no hot:changed within 8s")), 8000),
    ),
  ]);
  assert.notEqual(event.buildId, started.buildId);
  assert.match(event.buildId, /^[a-f0-9]{16}$/);
});

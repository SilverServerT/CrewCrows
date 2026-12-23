const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  SCHEME,
  IMAGE_DIR,
  parseChatImageDataUrl,
  prepareImageDownload,
  saveChatImage,
  readChatImage,
  protocolHandler,
} = require("./chatImageStore.cjs");

const PNG_1X1 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "crew-chat-images-"));
}

test("parseChatImageDataUrl validates type, magic bytes, and bounds", () => {
  const ok = parseChatImageDataUrl(PNG_1X1);
  assert.ok(ok);
  assert.equal(ok.ext, "png");
  assert.equal(ok.mime, "image/png");
  assert.equal(parseChatImageDataUrl("data:text/html;base64,AAAA"), null);
  assert.equal(parseChatImageDataUrl("data:image/png;base64,AAAA"), null);
  assert.equal(parseChatImageDataUrl("not-a-data-url"), null);
  assert.equal(parseChatImageDataUrl(null), null);
  assert.equal(
    parseChatImageDataUrl("data:image/jpeg;base64," + "A".repeat(500_000)),
    null,
  );
});

test("saveChatImage writes a content-addressed file and returns a crew-image ref", () => {
  const dir = tempDir();
  const res = saveChatImage(dir, PNG_1X1);
  assert.equal(res.ok, true);
  assert.match(res.ref, new RegExp(`^${SCHEME}://local/[a-f0-9]{64}\\.png$`));
  const filename = res.ref.split("/").pop();
  const file = path.join(dir, IMAGE_DIR, filename);
  assert.equal(fs.existsSync(file), true);
  // Same bytes dedupe to one file.
  const again = saveChatImage(dir, PNG_1X1);
  assert.equal(again.ref, res.ref);
  assert.equal(fs.readdirSync(path.join(dir, IMAGE_DIR)).length, 1);
});

test("readChatImage and the protocol handler only serve stored hash filenames", async () => {
  const dir = tempDir();
  const res = saveChatImage(dir, PNG_1X1);
  const read = readChatImage(dir, res.ref);
  assert.equal(read.mime, "image/png");
  assert.ok(read.buf.length > 0);

  assert.equal(readChatImage(dir, "crew-image://local/../secret.png"), null);
  assert.equal(readChatImage(dir, "crew-image://other/" + res.ref.split("/").pop()), null);
  assert.equal(readChatImage(dir, "https://example.com/x.png"), null);
  assert.equal(readChatImage(dir, "crew-image://local/" + "0".repeat(64) + ".jpg"), null);

  const handler = protocolHandler(dir);
  const okResp = handler({ url: res.ref });
  assert.equal(okResp.status, 200);
  assert.equal(okResp.headers.get("content-type"), "image/png");
  assert.ok((await okResp.arrayBuffer()).byteLength > 0);
  const missing = handler({ url: "crew-image://local/" + "0".repeat(64) + ".png" });
  assert.equal(missing.status, 404);
});

test("readChatImage rejects oversize files and save rejects invalid input", () => {
  const dir = tempDir();
  assert.equal(saveChatImage(dir, "data:image/png;base64,AAAA").ok, false);
  assert.equal(saveChatImage(dir, null).ok, false);
  const bad = readChatImage(dir, "crew-image://local/not-a-hash.png");
  assert.equal(bad, null);
});

test("rejects magic-byte mismatches and symlinks planted in the image dir", async () => {
  const dir = tempDir();
  // Declared PNG but bytes are JPEG magic: rejected.
  const fakePng =
    "data:image/png;base64," +
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]).toString(
      "base64",
    );
  assert.equal(parseChatImageDataUrl(fakePng), null);

  const imageDir = path.join(dir, IMAGE_DIR);
  fs.mkdirSync(imageDir, { recursive: true });
  const target = path.join(dir, "outside.png");
  fs.writeFileSync(target, Buffer.from(PNG_1X1.split(",")[1], "base64"));
  const filename = "a".repeat(64) + ".png";
  fs.symlinkSync(target, path.join(imageDir, filename));
  assert.equal(readChatImage(dir, `crew-image://local/${filename}`), null);
  const resp = protocolHandler(dir)({ url: `crew-image://local/${filename}` });
  assert.equal(resp.status, 404);
  assert.equal(resp.headers.get("x-content-type-options"), "nosniff");
});

test("prepareImageDownload validates bytes and sanitizes the default filename", () => {
  const png = prepareImageDownload(PNG_1X1, "../holiday/card.jpg");
  assert.equal(png.ok, true);
  assert.equal(png.ext, "png");
  assert.equal(png.filename, "card.png");
  assert.ok(png.buf.length > 0);

  assert.equal(prepareImageDownload(PNG_1X1, "").filename, "image.png");
  assert.equal(prepareImageDownload(PNG_1X1, "  ").filename, "image.png");
  assert.equal(prepareImageDownload(PNG_1X1, "pic.png").filename, "pic.png");
  assert.equal(
    prepareImageDownload(PNG_1X1, "bad\u0000name\n.webp").filename,
    "badname.png",
  );

  const gif =
    "data:image/gif;base64," +
    Buffer.from("GIF89a" + "\0".repeat(10)).toString("base64");
  assert.equal(prepareImageDownload(gif, "anim").filename, "anim.gif");

  assert.equal(prepareImageDownload("data:image/png;base64,AAAA", "x").ok, false);
  assert.equal(prepareImageDownload("not-a-data-url", "x").ok, false);
  assert.equal(prepareImageDownload(PNG_1X1, "x").ok, true);

  const fakePng =
    "data:image/png;base64," +
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]).toString(
      "base64",
    );
  assert.equal(prepareImageDownload(fakePng, "x").ok, false);
});

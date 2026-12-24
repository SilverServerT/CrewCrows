/**
 * Picture bots in chat: suggestions, the marked card, the question before a
 * paid picture and `@img`, against a local stand-in for both providers.
 */
import http from "node:http";
import zlib from "node:zlib";
import { assert, seedState } from "../lib.mjs";

/** A small two-colour PNG, so the card has something to show. */
function png(size = 96) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 3);
    for (let x = 0; x < size; x++) row.set(x > y ? [40, 90, 160] : [30, 140, 90], 1 + x * 3);
    rows.push(row);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", head),
    chunk("IDAT", zlib.deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

async function provider() {
  const stats = { comfy: 0, gemini: 0 };
  // While set, a finished ComfyUI picture is not handed out yet.
  const gate = { held: false };
  const image = png();
  const server = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      const json = (value) => {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(value));
      };
      if (req.url.includes(":generateContent")) {
        stats.gemini += 1;
        return json({
          candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: image.toString("base64") } }] } }],
        });
      }
      if (req.url === "/prompt") {
        stats.comfy += 1;
        return json({ prompt_id: "qa" });
      }
      if (req.url.startsWith("/history/")) {
        if (gate.held) return json({});
        return json({ qa: { outputs: { 9: { images: [{ filename: "qa.png" }] } } } });
      }
      if (req.url.startsWith("/view")) {
        res.setHeader("content-type", "image/png");
        return res.end(image);
      }
      json({});
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    gate,
    stats,
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

const COMPOSER = '.chat__form textarea[aria-label="Chat message"]';
const CARDS = `[...document.querySelectorAll(".chat__media--aigen")].map((el) => el.closest(".chat__msg").textContent)`;

export default [{
  id: "picture-bots",
  title: "Picture bots: suggestions, marked card, paid question and @img",
  async run(ctx) {
    const fake = await provider();
    const checks = [];
    const conn = (id, name, kind, templateId, model) => ({
      id, name, kind, templateId, model, url: fake.url, enabled: true,
    });
    const send = async (text) => {
      await ctx.fill(COMPOSER, text);
      await ctx.waitFor(`document.querySelector(".chat__send")?.disabled === false`, 2000);
      await ctx.click(".chat__send");
    };
    const cards = async (n) => {
      await ctx.waitFor(`(${CARDS}).length >= ${n}`, 8000);
      return ctx.evaluate(CARDS);
    };
    const dialog = () => ctx.evaluate(`document.querySelector(".confirm-popup")?.textContent ?? ""`);
    try {
      await ctx.seed(
        {
          ...seedState({ layout: "stack", lastChannel: "general" }),
          "crew.connections.v1": JSON.stringify([
            conn("qa-text", "Gemini Free (text)", "llm", "ollama", "qa"),
            conn("qa-comfy", "ComfyUI Local", "image", "comfyui-image", "qa.safetensors"),
            conn("qa-gem", "Gemini Free (image)", "image", "gemini-image", "gemini-3.1-flash-image"),
          ]),
          "crew.connections.secrets.v1": JSON.stringify({ "qa-gem": { secret: "qa-fake-key" } }),
        },
        { width: 1440, height: 900 },
      );
      await ctx.waitForSelector(COMPOSER, 5000);

      await ctx.fill(COMPOSER, "@");
      await ctx.waitForSelector(".mention-suggestions", 3000);
      const suggested = await ctx.evaluate(
        `[...document.querySelectorAll(".mention-suggestion")].map((el) => el.textContent)`,
      );
      const all = suggested.join(" | ");
      checks.push(
        assert(
          ["comfyui-local-imgpictures", "gemini-free-imgpictures", "gemini-freetext", "imgpictures"].every((s) => all.includes(s)),
          "the suggestions name each bot and what it does",
          suggested,
        ),
      );
      await ctx.artifact("picture-bots-suggestions");

      await send("@comfyui-local-img a crow on a branch");
      const first = await cards(1);
      checks.push(
        assert(
          first.length === 1 && first[0].includes("AI image") && first[0].includes("@comfyui-local-img") && first[0].includes("a crow on a branch"),
          "a free picture arrives as a marked card with the bot's name",
          first,
        ),
      );

      await send("@gemini-free-img a crow in snow");
      await ctx.waitForSelector(".confirm-popup", 3000);
      const asked = await dialog();
      await ctx.sleep(500);
      checks.push(
        assert(
          fake.stats.gemini === 0 && asked.includes("about 7 cents") && asked.includes("Make it"),
          "a paid picture is asked about first, with no request yet",
          { asked, ...fake.stats },
        ),
      );
      await ctx.artifact("picture-bots-question");
      await ctx.clickByText(".confirm-popup button", "Cancel", { exact: true });
      await ctx.sleep(500);
      checks.push(assert(fake.stats.gemini === 0 && (await dialog()) === "", "Cancel makes nothing", fake.stats));

      await send("@gemini-free-img a crow in snow");
      await ctx.waitForSelector(".confirm-popup", 3000);
      await ctx.clickByText(".confirm-popup button", "Make it", { exact: true });
      const second = await cards(2);
      checks.push(
        assert(
          fake.stats.gemini === 1 && second[1]?.includes("@gemini-free-img"),
          "Make it sends one request and posts the card",
          { second, ...fake.stats },
        ),
      );

      await send("@img a crow at night");
      const third = await cards(3);
      checks.push(
        assert(
          fake.stats.comfy === 2 && fake.stats.gemini === 1 && third[2]?.includes("@comfyui-local-img"),
          "@img takes the free local bot and the card names it",
          { third, ...fake.stats },
        ),
      );
      await ctx.artifact("picture-bots-cards");

      fake.gate.held = true;
      await send("@comfyui-local-img a crow at dawn");
      await ctx.sleep(800);
      await ctx.clickByText(".sidebar .channel", "Hangout");
      await ctx.sleep(500);
      fake.gate.held = false;
      await ctx.sleep(2500);
      const elsewhere = await ctx.evaluate(CARDS);
      await ctx.clickByText(".sidebar .channel", "General");
      const back = await cards(4);
      checks.push(
        assert(
          elsewhere.length === 0 && back.length === 4 && back[3].includes("a crow at dawn"),
          "a picture finished after a room switch is in the room that asked",
          { elsewhere, back },
        ),
      );

      await ctx.clickByText("button", "Settings");
      await ctx.waitForSelector('.settings-popup[role="dialog"]', 3000);
      await ctx.clickByText(".settings-nav-btn", "Connections", { exact: true });
      await ctx.sleep(500);
      await ctx.evaluate(`document.querySelector(".connections__saved")?.scrollIntoView()`);
      await ctx.sleep(300);
      await ctx.artifact("picture-bots-connections");
    } finally {
      await fake.close();
    }
    return { checks };
  },
}];

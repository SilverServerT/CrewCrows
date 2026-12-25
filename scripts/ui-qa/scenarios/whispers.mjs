/**
 * What outside AIs send has its own room: pictures in ImageGen, texts in Build
 * Room, whatever room is open or asked for. Uses the real intake on a free port.
 */
import { assert, freePort, seedState, sleep } from "../lib.mjs";

const PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const setIntake = (ctx, enabled, port) =>
  ctx.evaluate(`window.crewDesktop.setWhisperIntake(${JSON.stringify({ enabled, port })})`);

/** Which room holds each of the test's messages: text to { room, entry }. */
const kept = async (ctx) =>
  Object.fromEntries(
    Object.entries(JSON.parse(await ctx.evaluate(`localStorage.getItem("crew.chatHistory.v1") || "{}"`))).flatMap(
      ([key, entries]) =>
        entries.filter((e) => e.text.startsWith("qa ")).map((e) => [e.text, { room: key.split(":").pop(), ...e }]),
    ),
  );

const roomRow = (name) => `[...document.querySelectorAll(".channel")].find((b) => b.innerText.includes(${JSON.stringify(name)}))`;

export default [
  {
    id: "whispers-ai-rooms",
    title: "AI pictures land in ImageGen and AI texts in Build Room, both shown as unread",
    async run(ctx) {
      const checks = [];
      const seed = seedState({ layout: "stack", lastChannel: "general" });
      const crews = JSON.parse(seed["crew.crews.v1"]);
      crews[0].channels.push({ id: "build-room", name: "Build Room", mode: "voice" });
      seed["crew.crews.v1"] = JSON.stringify(crews);
      await ctx.seed(seed);
      const port = await freePort();
      const intake = await setIntake(ctx, true, port);
      const send = (body) =>
        fetch(`http://127.0.0.1:${port}/whisper`, {
          method: "POST",
          headers: { "x-whisper-token": intake.token },
          body: JSON.stringify({ sender: "QA agent", ...body }),
        }).then((res) => res.status);
      try {
        await send({ image: PIXEL, text: "qa picture", channelId: "general", prompt: "a crow on a lantern", model: "qa-paint" });
        await send({ image: PIXEL, text: "qa picture two", channelId: "no-such-room" });
        await send({ text: "qa private text" });
        await send({ text: "qa public text", public: true, channelId: "general" });
        let got = {};
        for (let i = 0; i < 40 && Object.keys(got).length < 4; i += 1) {
          await sleep(250);
          got = await kept(ctx);
        }
        const place = Object.fromEntries(Object.entries(got).map(([text, e]) => [text, e.room]));
        checks.push(assert(place["qa picture"] === "image-gen" && place["qa picture two"] === "image-gen", "Pictures are in ImageGen, whatever room was asked for", place));
        checks.push(assert(place["qa private text"] === "build-room" && place["qa public text"] === "build-room", "Texts are in Build Room", place));
        checks.push(assert(got["qa private text"]?.private === true && !got["qa public text"]?.private, "Only the public text may be shared", got));
        const marks = await ctx.evaluate(`JSON.stringify(["ImageGen", "Build Room", "General"].map((n) =>
          [...document.querySelectorAll(".channel")].find((b) => b.innerText.includes(n))?.querySelector(".channel__unread")?.textContent ?? ""))`);
        checks.push(assert(marks === JSON.stringify(["2", "2", ""]), "The room list shows them as unread", marks));
        await ctx.evaluate(`${roomRow("ImageGen")}.click()`);
        const shown = `[...document.querySelectorAll(".chat__msg")].find((m) => m.innerText.includes("a crow on a lantern"))?.innerText ?? ""`;
        await ctx.waitFor(`(${shown}).length > 0`, 5000);
        const row = await ctx.evaluate(shown);
        checks.push(assert(/QA agent · .+'s AI · qa-paint/.test(row), "The picture says which AI made it, whose it is and the model", row));
        checks.push(assert(await ctx.waitFor(`!${roomRow("ImageGen")}.querySelector(".channel__unread")`, 4000), "Opening the room clears its mark"));
      } finally {
        await setIntake(ctx, false, port);
      }
      return { checks };
    },
  },
];

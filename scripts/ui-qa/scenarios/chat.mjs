/**
 * Chat panel scenarios: sending messages, image cards, AI image cards,
 * lightbox open/close, and long-message wrapping. All data is fake/local.
 */
import { assert, near, seedState } from "../lib.mjs";

// 96x52 WebP (src/assets/brand/slot-1.webp, 438 bytes) as a tiny data URL.
// Accepted by isValidStoredImage (data:image/…, under 60k chars).
const IMAGE_DATA_URL =
  "data:image/webp;base64,UklGRq4BAABXRUJQVlA4IKIBAADwCwCdASpgADQAPtVmplEoJSMjprM7WQAaiWcAzYgMIgLb5GWG7Yd3kNwZ/2lhH8kyiofU/Z8iFAnTbZQ4F/4Oc0PISvHQWT+ZC+QZqW1jADDBsHQNU4uwnBNkHrYVpYkwnMaIT8A14AD++frOrQAFMQQnQZDU5+ASw7vQPSoPnvqOBKC/60cZKsxEJeA7mkC09BwWsukHHeJ/IHzczcG192Z2Xhx/InSu0fWB0tfkdyMS8+VJgplh5jOihB89DbqKsNbFha/sXjc8V1NoMjChw/UstgEKNBFITbxrdhWizrJTrGPUc5eoGUhetfRWxFDMvi0n5P7hR3mNrpcnQkvUVmX7IGm3havSzeNpZGQPnd3oiu0cpCEEXpFmPnpcuQckxmZMHmhDg6jbKFFahkvzgMwObBAfsP8ulGip/YL4m+HIg7a3bPOw/4yd98JTrrN68886iNVhQMTsmglQYj0cURsLSk0HvhTsaKMSfDxRpTU7v1jlCHeQg4JMvhN8kdYnpTUK6BeZgY1IZ+PS6NdyCJHFB9G8fDWGb+oTFQSlXkAA";

const CHAT_KEY = "crew.chatHistory.v1";
const CHANNEL_KEY = "qa-crew:general";
const FIXED_TIME = Date.UTC(2026, 0, 15, 18, 30);

const SMALL_PICTURE =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

export default [
  {
    id: "chat-send-1440x900",
    title: "Chat composer sends a message, persists it, and clears the input",
    async run(ctx) {
      await ctx.seed(seedState({ layout: "stack", lastChannel: "general" }), {
        width: 1440,
        height: 900,
      });

      const text = "Hello from UI QA";
      await ctx.fill('.chat__form textarea[aria-label="Chat message"]', text);

      const sendReady = await ctx.evaluate(`(() => {
        const btn = document.querySelector(".chat__send");
        return Boolean(btn) && !btn.disabled && btn.textContent.trim() === "Send";
      })()`);
      await ctx.clickByText("button", "Send", { exact: true });

      const appeared = await ctx.waitFor(
        `[...document.querySelectorAll(".chat__msg")].some((el) => (el.textContent || "").includes(${JSON.stringify(text)}))`,
        4000,
      );
      const persisted = await ctx.waitFor(
        `(() => {
          try {
            const all = JSON.parse(localStorage.getItem(${JSON.stringify(CHAT_KEY)}) || "{}");
            const list = all[${JSON.stringify(CHANNEL_KEY)}] || [];
            return list.some((e) => e && e.text === ${JSON.stringify(text)});
          } catch { return false; }
        })()`,
        3000,
      );

      const stored = await ctx.readStorage(CHAT_KEY);
      const entries = Array.isArray(stored?.[CHANNEL_KEY])
        ? stored[CHANNEL_KEY]
        : [];
      const sent = entries.find((e) => e && e.text === text) || null;

      const dom = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const input = document.querySelector('.chat__form textarea[aria-label="Chat message"]');
          const chat = document.querySelector(".chat");
          const msgs = [...document.querySelectorAll(".chat__msg")];
          const msg = msgs.find((el) => (el.textContent || "").includes(${JSON.stringify(text)})) || null;
          const form = document.querySelector(".chat__form");
          const wrap = document.querySelector(".chat__input-wrap");
          const send = document.querySelector(".chat__send");
          const plus = document.querySelector(".chat__form .chat__plus-btn");
          const speaker = document.querySelector(".chat__msg--speakable .chat__speak");
          const speakerMsg = speaker ? speaker.closest(".chat__msg") : null;
          const speakerBefore = speaker ? getComputedStyle(speaker) : null;
          const speakerInfo = speaker ? {
            opacityBefore: speakerBefore.opacity,
            pointerEventsBefore: speakerBefore.pointerEvents,
            position: speakerBefore.position,
            ariaLabel: speaker.getAttribute("aria-label"),
            title: speaker.getAttribute("title"),
            msgPaddingRight: speakerMsg ? parseFloat(getComputedStyle(speakerMsg).paddingRight) : 0,
          } : null;
          if (speaker) {
            speaker.focus();
            speakerInfo.pointerEventsFocused = getComputedStyle(speaker).pointerEvents;
            speaker.blur();
          }
          const r = (el) => {
            if (!el) return null;
            const b = el.getBoundingClientRect();
            return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height };
          };
          return {
            inputValue: input ? input.value : null,
            chat: r(chat),
            msg: r(msg),
            msgCount: msgs.length,
            form: r(form),
            input: r(input),
            wrap: r(wrap),
            send: r(send),
            plus: plus
              ? {
                  rect: r(plus),
                  label: plus.getAttribute("aria-label"),
                  title: plus.getAttribute("title"),
                }
              : null,
            speaker: speakerInfo,
            docScrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          };
        })())`),
      );

      const midY = (rect) => (rect ? (rect.top + rect.bottom) / 2 : null);

      return {
        checks: [
          assert(sendReady, "Send button enabled after typing"),
          assert(appeared, "sent message rendered in DOM"),
          assert(
            persisted &&
              sent &&
              sent.from === "Alex" &&
              sent.self === true &&
              typeof sent.time === "number",
            "stored chat history has self message from Alex",
            sent,
          ),
          assert(
            dom.inputValue === "",
            "composer input cleared after send",
            { inputValue: dom.inputValue },
          ),
          assert(
            dom.msg &&
              dom.chat &&
              dom.msg.left >= dom.chat.left - 1 &&
              dom.msg.right <= dom.chat.right + 1,
            "sent message sits inside the chat column",
            { msg: dom.msg, chat: dom.chat },
          ),
          assert(
            dom.docScrollWidth <= dom.innerWidth + 1,
            "no horizontal page overflow after send",
            { docScrollWidth: dom.docScrollWidth, innerWidth: dom.innerWidth },
          ),
          assert(
            dom.form &&
              dom.input &&
              dom.send &&
              dom.wrap &&
              Math.abs(midY(dom.input) - midY(dom.send)) <= 8 &&
              Math.abs(midY(dom.plus?.rect) - midY(dom.send)) <= 8 &&
              dom.send.right <= dom.form.right + 1 &&
              dom.plus &&
              dom.plus.rect &&
              dom.plus.rect.top >= dom.form.top - 1 &&
              dom.plus.rect.bottom <= dom.form.bottom + 1 &&
              dom.plus.rect.right <= dom.form.right + 1 &&
              dom.plus.label &&
              dom.plus.title,
            "composer keeps +, input, and Send on one row",
            {
              form: dom.form,
              input: dom.input,
              send: dom.send,
              plus: dom.plus,
            },
          ),
          assert(
            dom.speaker &&
              dom.speaker.opacityBefore === "0" &&
              dom.speaker.pointerEventsBefore === "none" &&
              dom.speaker.pointerEventsFocused === "auto" &&
              dom.speaker.position === "absolute" &&
              dom.speaker.msgPaddingRight > 0 &&
              (dom.speaker.ariaLabel || "").includes("Speak message") &&
              Boolean(dom.speaker.title),
            "speaker button is hover/focus-only with reserved layout slot",
            dom.speaker,
          ),
        ],
      };
    },
  },
  {
    id: "chat-input-no-scrollbar",
    title: "Message box fits its text and shows no scrollbar behind the emoji button",
    async run(ctx) {
      await ctx.seed(seedState({ layout: "stack", lastChannel: "general" }), {
        width: 1440,
        height: 900,
      });
      const box = '.chat__form textarea[aria-label="Chat message"]';
      const measure = async (text) => {
        await ctx.fill(box, text);
        return ctx.evaluate(`(() => {
          const el = document.querySelector(${JSON.stringify(box)});
          return {
            height: el.offsetHeight,
            hidden: el.scrollHeight - el.clientHeight,
            scrollbar: el.offsetWidth - el.clientWidth - 2,
            styled: getComputedStyle(el).scrollbarWidth,
          };
        })()`);
      };
      const one = await measure("Hi");
      const three = await measure("one\ntwo\nthree");
      const long = await measure("line\n".repeat(20));
      return {
        checks: [
          assert(one.hidden <= 0, "one line fits in the box", one),
          assert(three.hidden <= 0 && three.height > one.height, "three lines fit in the box", three),
          assert(long.hidden > 0 && long.height <= 121, "a long text scrolls inside the box", long),
          assert(
            [one, three, long].every((m) => m.scrollbar <= 0 && m.styled === "none"),
            "no scrollbar beside the text",
            { one, three, long },
          ),
        ],
      };
    },
  },
  {
    id: "chat-composer-1180x760",
    title:
      "Composer stays compact at 1180x760: input + icon buttons + Send on one row, AI panel opens",
    async run(ctx) {
      await ctx.seed(seedState({ layout: "stack", lastChannel: "general" }), {
        width: 1180,
        height: 760,
      });
      await ctx.waitForSelector(".chat__form", 4000);
      await ctx.waitForSelector(".chat__send", 3000);

      const m = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const r = (el) => {
            if (!el) return null;
            const b = el.getBoundingClientRect();
            return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height };
          };
          const form = document.querySelector(".chat__form");
          const input = document.querySelector('.chat__form textarea[aria-label="Chat message"]');
          const wrap = document.querySelector(".chat__input-wrap");
          const send = document.querySelector(".chat__send");
          const plus = document.querySelector(".chat__plus-btn");
          return {
            chat: r(document.querySelector(".chat")),
            form: r(form),
            input: r(input),
            wrap: r(wrap),
            send: r(send),
            plus: plus ? { rect: r(plus), label: plus.getAttribute("aria-label") } : null,
            sendText: send ? (send.textContent || "").trim() : null,
            docScrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          };
        })())`),
      );
      const midY = (rect) => (rect ? (rect.top + rect.bottom) / 2 : null);
      const sameRow =
        Boolean(m.input && m.send && m.wrap && m.plus?.rect) &&
        Math.abs(midY(m.input) - midY(m.send)) <= 8 &&
        Math.abs(midY(m.wrap) - midY(m.send)) <= 8 &&
        Math.abs(midY(m.plus.rect) - midY(m.send)) <= 8;

      await ctx.click(".chat__plus-btn");
      const menuReady = await ctx.waitForSelector(".chat__plus-menu", 3000);
      const plusMenu = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const menu = document.querySelector(".chat__plus-menu");
          const items = [...(menu ? menu.querySelectorAll(".chat__plus-item") : [])];
          const b = menu ? menu.getBoundingClientRect() : null;
          return {
            rect: b ? { left: b.left, right: b.right, top: b.top, bottom: b.bottom } : null,
            items: items.map((el) => ({
              text: (el.textContent || "").replace(/\\s+/g, " ").trim(),
              label: el.getAttribute("aria-label"),
            })),
          };
        })())`),
      );
      await ctx.click('.chat__plus-menu button[aria-label="Generate an AI image"]');
      const genOpened = await ctx.waitForSelector(".chat__genpanel", 3000);
      const gen = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const r = (el) => {
            if (!el) return null;
            const b = el.getBoundingClientRect();
            return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height };
          };
          const panel = document.querySelector(".chat__genpanel");
          const prompt = document.querySelector(".chat__genprompt");
          const chat = document.querySelector(".chat");
          const pr = r(panel);
          const cr = r(chat);
          return {
            panel: pr,
            prompt: r(prompt),
            fits:
              Boolean(pr && cr && prompt) &&
              pr.left >= cr.left - 1 &&
              pr.right <= cr.right + 1 &&
              pr.right <= window.innerWidth + 1 &&
              r(prompt).width > 0,
          };
        })())`),
      );
      await ctx.click(".chat__genclose");
      const genClosed = await ctx.waitFor(
        `!document.querySelector(".chat__genpanel")`,
        2000,
      );

      const emptySendDisabled = await ctx.evaluate(
        `Boolean(document.querySelector(".chat__send")?.disabled)`,
      );
      await ctx.fill('.chat__form textarea[aria-label="Chat message"]', "line one");
      const typedSendEnabled = await ctx.evaluate(
        `Boolean(document.querySelector(".chat__send") && !document.querySelector(".chat__send").disabled)`,
      );
      await ctx.click('.chat__form textarea[aria-label="Chat message"]');
      const keyPress = async (modifiers) => {
        const info = {
          key: "Enter",
          code: "Enter",
          windowsVirtualKeyCode: 13,
          nativeVirtualKeyCode: 13,
          modifiers,
          ...(modifiers ? { text: "\r", unmodifiedText: "\r" } : {}),
        };
        await ctx.cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...info });
        await ctx.cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...info });
        await ctx.sleep(120);
      };
      await keyPress(8);
      const shiftedValue = await ctx.evaluate(
        `document.querySelector('.chat__form textarea[aria-label="Chat message"]')?.value || ""`,
      );
      const shiftNewline = shiftedValue.includes("line one\n");
      await keyPress(0);
      const enterSent = await ctx.waitFor(
        `[...document.querySelectorAll(".chat__msg")].some((el) => (el.textContent || "").includes("line one"))`,
        3000,
      );

      return {
        checks: [
          assert(
            m.chat && m.form && m.input && m.send && m.wrap,
            "composer elements rendered at 1180x760",
            { chat: m.chat, form: m.form, input: m.input, send: m.send },
          ),
          assert(
            menuReady &&
              plusMenu.items.length === 3 &&
              plusMenu.items.some((i) => i.text.includes("Image") && i.label === "Send an image") &&
              plusMenu.items.some((i) => i.text.includes("AI image") && i.label === "Generate an AI image") &&
              plusMenu.items.some((i) => i.text.includes("Screenshot") && i.label === "Screenshot"),
            "+ menu holds Image, AI image, and Screenshot",
            plusMenu,
          ),
          assert(
            m.sendText === "Send" &&
              sameRow &&
              m.input.width >= 48 &&
              m.send.right <= m.form.right + 1 &&
              m.plus?.rect?.right <= m.form.right + 1,
            "+ button, message box, and Send stay on one row at 1180x760",
            {
              sameRow,
              input: m.input,
              send: m.send,
              form: m.form,
              plus: m.plus,
            },
          ),
          assert(
            m.chat &&
              m.form &&
              m.form.left >= m.chat.left - 1 &&
              m.form.right <= m.chat.right + 1 &&
              m.docScrollWidth <= m.innerWidth + 1,
            "compact composer fits chat column without overflow",
            {
              chat: m.chat,
              form: m.form,
              docScrollWidth: m.docScrollWidth,
              innerWidth: m.innerWidth,
            },
          ),
          assert(
            genOpened && gen.fits,
            "AI image button opens the generation panel inside the chat column",
            gen,
          ),
          assert(genClosed, "AI image panel closes from its close button"),
          assert(
            emptySendDisabled && typedSendEnabled,
            "Send is inactive only when there is nothing to send",
            { emptySendDisabled, typedSendEnabled },
          ),
          assert(
            shiftNewline && enterSent,
            "Shift+Enter adds a newline and Enter sends",
            { shiftedValue, shiftNewline, enterSent },
          ),
        ],
      };
    },
  },
  {
    id: "chat-image-lightbox-1440x900",
    title:
      "Chat image cards and AI image card render within column; lightbox opens and closes",
    async run(ctx) {
      const messages = [
        {
          id: 101,
          text: "Cabins pics from the trip.",
          from: "Maya",
          self: false,
          time: FIXED_TIME,
        },
        {
          id: 102,
          text: "",
          from: "Maya",
          self: false,
          time: FIXED_TIME + 1000,
          image: IMAGE_DATA_URL,
          imageName: "cabin.webp",
        },
        {
          id: 103,
          text: "",
          from: "Alex",
          self: true,
          time: FIXED_TIME + 2000,
          image: IMAGE_DATA_URL,
          imageName: "ai-crow.webp",
          aiImage: {
            prompt: "A cozy crow wearing headphones in warm studio light",
            connection: "Local ComfyUI",
            model: "sdxl-turbo",
          },
        },
      ];
      await ctx.seed(
        seedState({
          layout: "stack",
          lastChannel: "general",
          chatHistory: { [CHANNEL_KEY]: messages },
        }),
        { width: 1440, height: 900 },
      );

      const cardRendered = await ctx.waitForSelector(".chat__media", 4000);
      const imgsLoaded = await ctx.waitFor(
        `(() => {
          const imgs = [...document.querySelectorAll(".chat .chat__img")];
          return imgs.length >= 2 && imgs.every((img) => img.complete && img.naturalWidth > 0);
        })()`,
        5000,
      );

      const metrics = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const r = (el) => {
            if (!el) return null;
            const b = el.getBoundingClientRect();
            return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height };
          };
          const chat = document.querySelector(".chat");
          const media = [...document.querySelectorAll(".chat__media")];
          const regular = media.find((el) => !el.classList.contains("chat__media--aigen")) || null;
          const aigen = document.querySelector(".chat__media--aigen");
          const regularMsg = regular ? regular.closest(".chat__msg") : null;
          const aigenMsg = aigen ? aigen.closest(".chat__msg") : null;
          const regularImg = regular ? regular.querySelector(".chat__img") : null;
          const aigenImg = aigen ? aigen.querySelector(".chat__aigen-img") : null;
          const provider = document.querySelector(".chat__aigen-provider");
          const prompt = document.querySelector(".chat__aigen-prompt");
          const aiChip = document.querySelector(".chat__media-chip--ai");
          const chip = document.querySelector(".chat__media-chip");
          const chipCs = chip ? getComputedStyle(chip) : null;
          const imgInfo = (img) => img ? {
            complete: img.complete,
            naturalWidth: img.naturalWidth,
            naturalHeight: img.naturalHeight,
            rect: r(img),
          } : null;
          return {
            chat: r(chat),
            mediaCount: media.length,
            aigenCount: document.querySelectorAll(".chat__media--aigen").length,
            regular: r(regular),
            regularMsg: r(regularMsg),
            regularBtn: r(regular ? regular.querySelector(".chat__imgbtn") : null),
            regularImg: imgInfo(regularImg),
            aigen: r(aigen),
            aigenMsg: r(aigenMsg),
            aigenBtn: r(aigen ? aigen.querySelector(".chat__aigen-media") : null),
            aigenImg: imgInfo(aigenImg),
            providerText: provider ? (provider.textContent || "").replace(/\\s+/g, " ").trim() : null,
            promptText: prompt ? (prompt.textContent || "").trim() : null,
            crowbadgeCount: document.querySelectorAll(".chat__crowbadge").length,
            chipCount: document.querySelectorAll(".chat__media-chip").length,
            aiChip: r(aiChip),
            aiChipText: aiChip ? (aiChip.textContent || "").trim() : null,
            aiChipTitle: aiChip ? aiChip.getAttribute("title") : null,
            chipPointerEvents: chipCs ? chipCs.pointerEvents : null,
            docScrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          };
        })())`),
      );

      // Open the regular image in the lightbox.
      await ctx.click(".chat__media:not(.chat__media--aigen) .chat__imgbtn");
      const lightboxOpened = await ctx.waitForSelector(".chat__lightbox", 3000);
      const lightboxInfo = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const lb = document.querySelector(".chat__lightbox");
          if (!lb) return null;
          const close = lb.querySelector(".chat__lightbox-close");
          const img = lb.querySelector("img");
          const closeRect = close ? close.getBoundingClientRect() : null;
          const imgRect = img ? img.getBoundingClientRect() : null;
          return {
            role: lb.getAttribute("role"),
            ariaModal: lb.getAttribute("aria-modal"),
            closeText: close ? (close.textContent || "").trim() : null,
            closeLabel: close ? close.getAttribute("aria-label") : null,
            closeVisible: Boolean(closeRect && closeRect.width > 0 && closeRect.height > 0),
            imgLoaded: Boolean(img && img.complete && img.naturalWidth > 0),
            imgRect: imgRect ? { width: imgRect.width, height: imgRect.height } : null,
            captionText: (lb.querySelector(".chat__lightbox-meta")?.textContent || "").trim(),
          };
        })())`),
      );

      await ctx.click(".chat__lightbox-close");
      const closed = await ctx.waitFor(
        `!document.querySelector(".chat__lightbox")`,
        3000,
      );

      // Open the AI image in the lightbox and verify prompt/provider meta.
      await ctx.click(".chat__aigen-media");
      const aiLightboxOpened = await ctx.waitForSelector(".chat__lightbox", 3000);
      const aiLightbox = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const lb = document.querySelector(".chat__lightbox");
          if (!lb) return null;
          return {
            text: (lb.textContent || "").replace(/\\s+/g, " ").trim(),
            imgLoaded: Boolean(lb.querySelector("img")?.complete && lb.querySelector("img")?.naturalWidth > 0),
          };
        })())`),
      );
      await ctx.press("Escape");
      const aiClosed = await ctx.waitFor(
        `!document.querySelector(".chat__lightbox")`,
        3000,
      );

      const fitsColumn = (rect) =>
        Boolean(
          rect &&
            metrics.chat &&
            rect.left >= metrics.chat.left - 1 &&
            rect.right <= metrics.chat.right + 1,
        );

      return {
        checks: [
          assert(cardRendered, "image cards rendered"),
          assert(
            metrics.mediaCount >= 2 && metrics.aigenCount === 1,
            "one regular image card and one AI image card rendered",
            { mediaCount: metrics.mediaCount, aigenCount: metrics.aigenCount },
          ),
          assert(
            imgsLoaded &&
              metrics.regularImg?.complete &&
              metrics.regularImg.naturalWidth > 0 &&
              metrics.aigenImg?.complete &&
              metrics.aigenImg.naturalWidth > 0,
            "image card thumbnails loaded with natural dimensions",
            {
              regular: metrics.regularImg,
              aigen: metrics.aigenImg,
            },
          ),
          assert(
            fitsColumn(metrics.regular) &&
              metrics.regularImg &&
              metrics.regularImg.rect.width <= 231,
            "regular image card fits chat column at ~230px width",
            {
              regular: metrics.regular,
              regularImg: metrics.regularImg,
              chat: metrics.chat,
            },
          ),
          assert(
            fitsColumn(metrics.aigen) &&
              metrics.aigen &&
              metrics.aigen.width <= 259 &&
              metrics.aigenImg &&
              metrics.aigenImg.rect.width <= 251,
            "AI image card fits chat column at <=258px width",
            {
              aigen: metrics.aigen,
              aigenImg: metrics.aigenImg,
              chat: metrics.chat,
            },
          ),
          assert(
            metrics.regular &&
              metrics.regularMsg &&
              metrics.aigen &&
              metrics.aigenMsg &&
              Math.abs(metrics.regular.left - metrics.regularMsg.left) <= 2 &&
              Math.abs(metrics.aigen.left - metrics.aigenMsg.left) <= 2,
            "image cards left-align with their message text",
            {
              regular: metrics.regular,
              regularMsg: metrics.regularMsg,
              aigen: metrics.aigen,
              aigenMsg: metrics.aigenMsg,
            },
          ),
          assert(
            metrics.crowbadgeCount === 0 &&
              metrics.chipCount === 2 &&
              metrics.aiChip &&
              metrics.aiChipText === "AI image" &&
              metrics.aiChipTitle === "AI image" &&
              metrics.aiChip.width > metrics.aiChip.height + 8 &&
              metrics.chipPointerEvents === "none",
            "image cards use a non-circular, non-interactive attribution chip",
            {
              crowbadgeCount: metrics.crowbadgeCount,
              chipCount: metrics.chipCount,
              aiChip: metrics.aiChip,
              aiChipText: metrics.aiChipText,
              aiChipTitle: metrics.aiChipTitle,
              chipPointerEvents: metrics.chipPointerEvents,
            },
          ),
          assert(
            (metrics.providerText || "").includes("Local ComfyUI") &&
              (metrics.providerText || "").includes("sdxl-turbo") &&
              (metrics.promptText || "").includes(
                "A cozy crow wearing headphones in warm studio light",
              ),
            "AI image provider/model and prompt text visible",
            {
              providerText: metrics.providerText,
              promptText: metrics.promptText,
            },
          ),
          assert(
            metrics.docScrollWidth <= metrics.innerWidth + 1,
            "no horizontal page overflow with image cards",
            {
              docScrollWidth: metrics.docScrollWidth,
              innerWidth: metrics.innerWidth,
            },
          ),
          assert(
            lightboxOpened &&
              lightboxInfo &&
              lightboxInfo.role === "dialog" &&
              lightboxInfo.ariaModal === "true" &&
              lightboxInfo.closeVisible &&
              lightboxInfo.imgLoaded,
            "clicking image opens lightbox with loaded image and close control",
            lightboxInfo,
          ),
          assert(closed, "clicking lightbox close button dismisses it"),
          assert(
            aiLightboxOpened &&
              aiLightbox &&
              aiLightbox.imgLoaded &&
              aiLightbox.text.includes("Local ComfyUI") &&
              aiLightbox.text.includes(
                "A cozy crow wearing headphones in warm studio light",
              ),
            "AI image lightbox shows image with provider and prompt meta",
            aiLightbox,
          ),
          assert(aiClosed, "Escape dismisses AI image lightbox"),
        ],
      };
    },
  },
  {
    id: "chat-long-message-1440x900",
    title: "Long unbroken chat message wraps inside the chat column without overflow",
    async run(ctx) {
      const longToken = "https://example.com/" + "a".repeat(400);
      const messages = [
        {
          id: 201,
          text: longToken,
          from: "Maya",
          self: false,
          time: FIXED_TIME,
        },
        { id: 202, text: "first\nsecond\nthird", from: "Maya", self: false, time: FIXED_TIME },
        {
          id: 203,
          text: "",
          from: "Maya",
          self: false,
          time: FIXED_TIME,
          image: SMALL_PICTURE,
          aiImage: { prompt: "a crow", connection: "Gemini", model: "test" },
        },
      ];
      await ctx.seed(
        seedState({
          layout: "stack",
          lastChannel: "general",
          chatHistory: { [CHANNEL_KEY]: messages },
        }),
        { width: 1440, height: 900 },
      );

      const rendered = await ctx.waitFor(
        `[...document.querySelectorAll(".chat__msg")].some((el) => (el.textContent || "").includes("aaaaaaaaaa"))`,
        4000,
      );
      const m = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const r = (el) => {
            if (!el) return null;
            const b = el.getBoundingClientRect();
            return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height };
          };
          const chat = document.querySelector(".chat");
          const msg = [...document.querySelectorAll(".chat__msg")].find((el) => (el.textContent || "").includes("aaaaaaaaaa")) || null;
          const textEl = msg ? msg.querySelector(".chat__text") : null;
          return {
            chat: r(chat),
            msg: r(msg),
            msgScrollWidth: msg ? msg.scrollWidth : null,
            msgClientWidth: msg ? msg.clientWidth : null,
            textScrollWidth: textEl ? textEl.scrollWidth : null,
            textClientWidth: textEl ? textEl.clientWidth : null,
            docScrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            lines: [...document.querySelectorAll(".chat__text")].find((el) => el.textContent.includes("second"))?.innerText.trim().split("\\n").length,
            aiMark: (() => {
              const el = document.querySelector(".chat__ai-badge--image");
              if (!el) return null;
              const text = document.createRange();
              text.selectNodeContents(el);
              const lines = text.getClientRects().length;
              return { lines, fits: lines === 1 };
            })(),
          };
        })())`),
      );

      return {
        checks: [
          assert(rendered, "long message rendered"),
          assert(
            m.msg &&
              m.chat &&
              m.msg.left >= m.chat.left - 1 &&
              m.msg.right <= m.chat.right + 1,
            "long message stays inside chat column",
            { msg: m.msg, chat: m.chat },
          ),
          assert(
            m.msgScrollWidth !== null &&
              m.msgClientWidth !== null &&
              m.msgScrollWidth <= m.msgClientWidth + 1,
            "message content wraps instead of scrolling horizontally",
            {
              msgScrollWidth: m.msgScrollWidth,
              msgClientWidth: m.msgClientWidth,
              textScrollWidth: m.textScrollWidth,
              textClientWidth: m.textClientWidth,
            },
          ),
          assert(m.lines === 3, "a message keeps its line breaks", m.lines),
          assert(m.aiMark?.fits === true, "the AI mark of a picture fits its label", m.aiMark),
          assert(
            m.docScrollWidth <= m.innerWidth + 1,
            "no horizontal page overflow from long message",
            {
              docScrollWidth: m.docScrollWidth,
              innerWidth: m.innerWidth,
            },
          ),
        ],
      };
    },
  },
  {
    id: "chat-stage-locked-layout",
    title:
      "Call rooms lock the camera stage width at 380px; widening/narrowing resizes the chat column with a 300px minimum",
    async run(ctx) {
      await ctx.seed(seedState({ layout: "stack", lastChannel: "general" }), {
        width: 1440,
        height: 900,
      });
      const wide = await ctx.stageMetrics();
      await ctx.cdp.send("Emulation.setDeviceMetricsOverride", {
        width: 1600,
        height: 900,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await ctx.waitFor(`window.innerWidth === 1600`, 2500);
      const wider = await ctx.stageMetrics();
      await ctx.cdp.send("Emulation.setDeviceMetricsOverride", {
        width: 1024,
        height: 768,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await ctx.waitFor(`window.innerWidth === 1024`, 2500);
      const narrow = await ctx.stageMetrics();
      // Collapsed sidebar: stage stays locked, chat takes the extra width.
      const collapseIndex = await ctx.evaluate(
        `[...document.querySelectorAll(".sidebar button")].findIndex((b) => b.getAttribute("aria-label") === "Collapse sidebar")`,
      );
      let collapsedStage = null;
      if (collapseIndex >= 0) {
        await ctx.click(".sidebar button", collapseIndex);
        await ctx.waitFor(
          `Boolean(document.querySelector(".shell--collapsed"))`,
          2500,
        );
        collapsedStage = await ctx.stageMetrics();
      }
      return {
        checks: [
          assert(
            wide.stage && wider.stage && narrow.stage && near(wide.stage.width, 380, 2) && near(wider.stage.width, 380, 2) && near(narrow.stage.width, 380, 2),
            "camera stage width stays locked at 380px across 1024/1440/1600px windows",
            { wideStage: wide.stage?.width, widerStage: wider.stage?.width, narrowStage: narrow.stage?.width },
          ),
          assert(
            wide.chat && wider.chat && narrow.chat && wider.chat.width > wide.chat.width + 100 && wide.chat.width > narrow.chat.width + 50,
            "chat column grows and shrinks with the window instead of the stage",
            { narrowChat: narrow.chat?.width, wideChat: wide.chat?.width, widerChat: wider.chat?.width },
          ),
          assert(
            narrow.chat && narrow.chat.width >= 300 && near(narrow.chat.width, narrow.stageRow.width - narrow.stage.width, 2) && wider.chat && near(wider.chat.width, wider.stageRow.width - wider.stage.width, 2),
            "chat column fills remaining row width and keeps its 300px logical minimum",
            { chat: narrow.chat?.width, row: narrow.stageRow?.width, stage: narrow.stage?.width, widerChat: wider.chat?.width },
          ),
          assert(
            narrow.doc.scrollWidth <= narrow.viewport.width + 1 && narrow.controls && narrow.controls.bottom <= narrow.viewport.height + 1,
            "no horizontal overflow or control clipping at 1024x768",
            { doc: narrow.doc, viewport: narrow.viewport, controls: narrow.controls },
          ),
          assert(
            collapsedStage &&
              near(collapsedStage.stage.width, 380, 2) &&
              collapsedStage.chat.width > narrow.chat.width + 150 &&
              collapsedStage.doc.scrollWidth <= collapsedStage.viewport.width + 1,
            "Collapsing the sidebar grows chat while stage remains locked at 380px",
            {
              stage: collapsedStage?.stage?.width,
              chat: collapsedStage?.chat?.width,
              doc: collapsedStage?.doc,
            },
          ),
        ],
      };
    },
  },
  {
    id: "chat-test-injection",
    title:
      "Test hook injects chat as the current user through the same send path (no DOM typing)",
    async run(ctx) {
      await ctx.seed(seedState({ layout: "stack", lastChannel: "general" }), {
        width: 1440,
        height: 900,
      });
      const text = "Injected from test hook";
      const injected = await ctx.injectChat(text);
      const rejectedEmpty = await ctx.injectChat("   ");
      const appeared = await ctx.waitFor(
        `[...document.querySelectorAll(".chat__msg")].some((el) => (el.textContent || "").includes(${JSON.stringify(text)}))`,
        4000,
      );
      const stored = await ctx.readStorage(CHAT_KEY);
      const entries = Array.isArray(stored?.[CHANNEL_KEY])
        ? stored[CHANNEL_KEY]
        : [];
      const sent = entries.find((e) => e && e.text === text) || null;
      const inputValue = await ctx.evaluate(
        `document.querySelector('.chat__form textarea[aria-label="Chat message"]').value`,
      );
      return {
        checks: [
          assert(
            injected.ok && injected.channelId === "general",
            "test hook accepts injection in the active channel",
            injected,
          ),
          assert(
            !rejectedEmpty.ok && rejectedEmpty.reason === "empty",
            "test hook rejects blank messages",
            rejectedEmpty,
          ),
          assert(appeared, "injected message rendered in the chat"),
          assert(
            sent && sent.from === "Alex" && sent.self === true && typeof sent.uid === "string",
            "injected message persisted as the current user",
            sent,
          ),
          assert(
            inputValue === "",
            "injection leaves the composer input untouched",
            { inputValue },
          ),
        ],
      };
    },
  },
  {
    id: "chat-autoscroll-1440x900",
    title:
      "Chat opens at latest, follows injected messages, and shows jump pill after manual scroll-up",
    async run(ctx) {
      const FIXED = Date.UTC(2026, 0, 15, 18, 30);
      const many = [];
      for (let i = 1; i <= 28; i += 1) {
        many.push({
          id: i,
          text: `Seeded message number ${i} with enough text to fill a row.`,
          from: i % 2 ? "Maya" : "Alex",
          self: i % 2 === 0,
          time: FIXED + i * 1000,
        });
      }
      many.push({
        id: 29,
        text: "",
        from: "Alex",
        self: true,
        time: FIXED + 30000,
        image: IMAGE_DATA_URL,
        imageName: "scroll.webp",
      });
      const seed = seedState({ layout: "stack", lastChannel: "general" });
      seed["crew.chatHistory.v1"] = JSON.stringify({
        "qa-crew:general": many,
      });
      await ctx.seed(seed, { width: 1440, height: 900 });
      await ctx.waitForSelector(".chat__messages", 4000);
      await ctx.sleep(500);

      const readScroll = async () =>
        JSON.parse(
          await ctx.evaluate(`JSON.stringify((() => {
            const el = document.querySelector(".chat__messages");
            if (!el) return null;
            const last = el.querySelector(".chat__msg:last-child");
            const er = el.getBoundingClientRect();
            const lr = last ? last.getBoundingClientRect() : null;
            return {
              scrollTop: el.scrollTop,
              scrollHeight: el.scrollHeight,
              clientHeight: el.clientHeight,
              bottomGap: el.scrollHeight - el.scrollTop - el.clientHeight,
              lastVisible: Boolean(lr && lr.bottom <= er.bottom + 2 && lr.top >= er.top - 2),
              jump: Boolean(document.querySelector(".chat__jump")),
            };
          })())`),
        );

      const initial = await readScroll();

      // Inject a new message while pinned; the list should follow it to the bottom.
      await ctx.injectChat("Auto-scroll follow test");
      await ctx.waitFor(
        `[...document.querySelectorAll(".chat__msg")].some((el) => (el.textContent || "").includes("Auto-scroll follow test"))`,
        3000,
      );
      await ctx.sleep(300);
      const afterInject = await readScroll();

      // Scroll up manually; new messages must not yank the view, jump pill shows.
      await ctx.evaluate(`(() => {
        const el = document.querySelector(".chat__messages");
        el.scrollTop = 0;
        el.dispatchEvent(new Event("scroll", { bubbles: false }));
      })()`);
      await ctx.sleep(150);
      const afterScrollUp = await readScroll();
      await ctx.injectChat("While reading history");
      await ctx.waitFor(
        `[...document.querySelectorAll(".chat__msg")].some((el) => (el.textContent || "").includes("While reading history"))`,
        3000,
      );
      await ctx.sleep(300);
      const afterInjectScrolledUp = await readScroll();

      // Clicking the jump pill returns to the bottom.
      const jump = await ctx.waitForSelector(".chat__jump", 1500);
      if (jump) await ctx.click(".chat__jump");
      await ctx.sleep(450);
      const afterJump = await readScroll();

      return {
        checks: [
          assert(
            initial && initial.bottomGap <= 8 && initial.lastVisible,
            "chat opens at the latest message even with a lazy-loaded image",
            initial,
          ),
          assert(
            afterInject && afterInject.bottomGap <= 8 && afterInject.lastVisible,
            "new injected message auto-scrolls the chat to the bottom",
            afterInject,
          ),
          assert(
            afterScrollUp && afterScrollUp.bottomGap > 40 && afterScrollUp.jump,
            "manual scroll-up shows the jump-to-latest pill",
            afterScrollUp,
          ),
          assert(
            afterInjectScrolledUp &&
              afterInjectScrolledUp.scrollTop === 0 &&
              afterInjectScrolledUp.jump,
            "new message does not yank a user who scrolled up",
            afterInjectScrolledUp,
          ),
          assert(
            afterJump && afterJump.bottomGap <= 8 && !afterJump.jump,
            "jump pill returns the chat to the latest message",
            afterJump,
          ),
        ],
      };
    },
  },
  {
    id: "chat-resize-keeps-latest",
    title: "A lower window keeps the newest message in view, and a scrolled-up chat where it was",
    async run(ctx) {
      const seed = seedState({ layout: "stack", lastChannel: "general" });
      const key = Object.keys(JSON.parse(seed["crew.chatHistory.v1"]))[0];
      const list = Array.from({ length: 60 }, (_, i) => ({
        id: i + 1,
        uid: `resize-${i}`,
        from: "Maya",
        self: false,
        time: 1766500000000 + i * 60000,
        text: `Resize line ${i}`,
      }));
      await ctx.seed(
        { ...seed, "crew.chatHistory.v1": JSON.stringify({ [key]: list }) },
        { width: 1180, height: 800 },
      );
      await ctx.waitForSelector(".chat__messages .chat__msg", 4000);
      await ctx.sleep(500);
      const resize = async (height) => {
        await ctx.cdp.send("Emulation.setDeviceMetricsOverride", { width: 1180, height, deviceScaleFactor: 1, mobile: false });
        await ctx.sleep(300);
      };
      const state = () =>
        ctx.evaluate(`(() => {
          const el = document.querySelector(".chat__messages");
          return { below: Math.round(el.scrollHeight - el.scrollTop - el.clientHeight), top: Math.round(el.scrollTop) };
        })()`);
      const gaps = [];
      for (const height of [800, 700, 560, 760]) {
        await resize(height);
        gaps.push((await state()).below);
      }
      await ctx.evaluate(`document.querySelector(".chat__messages").scrollTop = 200`);
      await ctx.sleep(200);
      await resize(600);
      const up = await state();
      return {
        checks: [
          assert(gaps.every((g) => g <= 2), "the newest message stays in view at every height", gaps),
          assert(up.top === 200, "a chat scrolled up doesn't jump", up),
        ],
      };
    },
  },
];

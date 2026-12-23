/**
 * Chat panel scenarios: sending messages, image cards, AI image cards,
 * lightbox open/close, and long-message wrapping. All data is fake/local.
 */
import { assert, seedState } from "../lib.mjs";

// 96x52 WebP (src/assets/brand/slot-1.webp, 438 bytes) as a tiny data URL.
// Accepted by isValidStoredImage (data:image/…, under 60k chars).
const IMAGE_DATA_URL =
  "data:image/webp;base64,UklGRq4BAABXRUJQVlA4IKIBAADwCwCdASpgADQAPtVmplEoJSMjprM7WQAaiWcAzYgMIgLb5GWG7Yd3kNwZ/2lhH8kyiofU/Z8iFAnTbZQ4F/4Oc0PISvHQWT+ZC+QZqW1jADDBsHQNU4uwnBNkHrYVpYkwnMaIT8A14AD++frOrQAFMQQnQZDU5+ASw7vQPSoPnvqOBKC/60cZKsxEJeA7mkC09BwWsukHHeJ/IHzczcG192Z2Xhx/InSu0fWB0tfkdyMS8+VJgplh5jOihB89DbqKsNbFha/sXjc8V1NoMjChw/UstgEKNBFITbxrdhWizrJTrGPUc5eoGUhetfRWxFDMvi0n5P7hR3mNrpcnQkvUVmX7IGm3havSzeNpZGQPnd3oiu0cpCEEXpFmPnpcuQckxmZMHmhDg6jbKFFahkvzgMwObBAfsP8ulGip/YL4m+HIg7a3bPOw/4yd98JTrrN68886iNVhQMTsmglQYj0cURsLSk0HvhTsaKMSfDxRpTU7v1jlCHeQg4JMvhN8kdYnpTUK6BeZgY1IZ+PS6NdyCJHFB9G8fDWGb+oTFQSlXkAA";

const CHAT_KEY = "crew.chatHistory.v1";
const CHANNEL_KEY = "qa-crew:general";
const FIXED_TIME = Date.UTC(2026, 0, 15, 18, 30);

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
      await ctx.fill('.chat__form input[aria-label="Chat message"]', text);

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
          const input = document.querySelector('.chat__form input[aria-label="Chat message"]');
          const chat = document.querySelector(".chat");
          const msgs = [...document.querySelectorAll(".chat__msg")];
          const msg = msgs.find((el) => (el.textContent || "").includes(${JSON.stringify(text)})) || null;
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
            docScrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          };
        })())`),
      );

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
          const regularImg = regular ? regular.querySelector(".chat__img") : null;
          const aigenImg = aigen ? aigen.querySelector(".chat__aigen-img") : null;
          const provider = document.querySelector(".chat__aigen-provider");
          const prompt = document.querySelector(".chat__aigen-prompt");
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
            regularBtn: r(regular ? regular.querySelector(".chat__imgbtn") : null),
            regularImg: imgInfo(regularImg),
            aigen: r(aigen),
            aigenBtn: r(aigen ? aigen.querySelector(".chat__aigen-media") : null),
            aigenImg: imgInfo(aigenImg),
            providerText: provider ? (provider.textContent || "").replace(/\\s+/g, " ").trim() : null,
            promptText: prompt ? (prompt.textContent || "").trim() : null,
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
];

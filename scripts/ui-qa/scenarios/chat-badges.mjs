/**
 * Sidebar unread/@mention badges (channels + crew tiles + collapsed rail)
 * and chat system join-line rendering. All data is seeded fake local state.
 */
import { assert, seedState } from "../lib.mjs";

const CHAT_READ_KEY = "crew.chatRead.v1";
const CHAT_HISTORY_KEY = "crew.chatHistory.v1";
const CREWS_KEY = "crew.crews.v1";
const ACTIVE_CREW_ID = "qa-crew";
const SECOND_CREW_ID = "qa-crew-two";
const GENERAL_KEY = `${ACTIVE_CREW_ID}:general`;
const HANGOUT_KEY = `${ACTIVE_CREW_ID}:hangout`;
const SECOND_GENERAL_KEY = `${SECOND_CREW_ID}:general`;

function buildBadgeSeed() {
  const now = Date.now();
  const seed = seedState({ layout: "stack", lastChannel: "general" });
  const crews = JSON.parse(seed[CREWS_KEY]);
  const activeCrew = crews[0];
  const secondCrew = {
    id: SECOND_CREW_ID,
    name: "Second Crew",
    room: "crew-ui-qa-fake-room-two",
    password: "qa-fake-password-two",
    owned: false,
    channels: [
      { id: "general", name: "General", mode: "video" },
      { id: "hangout", name: "Hangout", mode: "video" },
      { id: "afk", name: "AFK", mode: "idle" },
    ],
    customChannels: [],
  };
  seed[CREWS_KEY] = JSON.stringify([activeCrew, secondCrew]);

  const hangoutMessages = [
    {
      id: 202,
      text: "Anyone up for a late call?",
      from: "Maya",
      self: false,
      time: now - 120000,
    },
    {
      id: 203,
      text: "Hey @Alex can you check the playlist?",
      from: "Maya",
      self: false,
      time: now - 60000,
    },
  ];
  const secondCrewMessages = [
    {
      id: 301,
      text: "Second crew ping one.",
      from: "Maya",
      self: false,
      time: now - 180000,
    },
    {
      id: 302,
      text: "Second crew ping two.",
      from: "Maya",
      self: false,
      time: now - 150000,
    },
    {
      id: 303,
      text: "@Alex second crew needs a hand.",
      from: "Maya",
      self: false,
      time: now - 120000,
    },
  ];
  seed[CHAT_HISTORY_KEY] = JSON.stringify({
    [GENERAL_KEY]: [
      {
        id: 201,
        text: "General is caught up.",
        from: "Maya",
        self: false,
        time: now - 60000,
      },
    ],
    [HANGOUT_KEY]: hangoutMessages,
    [SECOND_GENERAL_KEY]: secondCrewMessages,
  });
  seed[CHAT_READ_KEY] = JSON.stringify({
    [ACTIVE_CREW_ID]: {
      general: now - 30000,
      hangout: now - 300000,
    },
    [SECOND_CREW_ID]: {
      general: now - 300000,
    },
  });

  return {
    seed,
    now,
    hangoutMessages,
    secondCrewMessages,
    newestHangoutTime: hangoutMessages[hangoutMessages.length - 1].time,
    oldHangoutReadAt: now - 300000,
  };
}

function channelSnapshotExpression() {
  return `JSON.stringify((() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const num = (v) => {
      const n = parseFloat(v);
      return Number.isFinite(n) ? n : 0;
    };
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
    };
    const chip = (el) => {
      if (!el) return null;
      const cs = getComputedStyle(el);
      return {
        text: norm(el.textContent),
        title: el.getAttribute("title"),
        className: el.className,
        rect: rect(el),
        backgroundColor: cs.backgroundColor,
        color: cs.color,
        fontSize: cs.fontSize,
        fontWeight: cs.fontWeight,
      };
    };
    const channels = [...document.querySelectorAll(".sidebar .channel")].map((btn) => {
      const nameEl = btn.querySelector(".channel__name");
      return {
        label: nameEl ? norm(nameEl.textContent) : "",
        ariaLabel: btn.getAttribute("aria-label"),
        active: btn.classList.contains("channel--active"),
        ariaCurrent: btn.getAttribute("aria-current"),
        rect: rect(btn),
        nameWeight: Number(getComputedStyle(btn.querySelector(".channel__name")).fontWeight),
        unread: chip(btn.querySelector(".channel__unread")),
        mention: chip(btn.querySelector(".channel__mention")),
        count: chip(btn.querySelector(".channel__count")),
        badges: [...btn.querySelectorAll(".channel__badges > *")].map((el) => el.className),
      };
    });
    const crewTiles = [...document.querySelectorAll(".sidebar .crew-tile")].map((btn) => {
      const badge = btn.querySelector(".crew-tile__unread");
      return {
        ariaLabel: btn.getAttribute("aria-label"),
        title: btn.getAttribute("title"),
        className: btn.className,
        active: btn.classList.contains("crew-tile--active"),
        ariaCurrent: btn.getAttribute("aria-current"),
        rect: rect(btn),
        badge: chip(badge),
      };
    });
    const railButtons = [...document.querySelectorAll(".sidebar--rail .rail-btn")].map((btn) => {
      const badge = btn.querySelector(".rail-btn__badge");
      return {
        ariaLabel: btn.getAttribute("aria-label"),
        title: btn.getAttribute("title"),
        className: btn.className,
        active: btn.classList.contains("rail-btn--active"),
        ariaCurrent: btn.getAttribute("aria-current"),
        badge: chip(badge),
      };
    });
    const sidebar = document.querySelector(".sidebar");
    return {
      channels,
      crewTiles,
      railButtons,
      railPresent: Boolean(document.querySelector(".sidebar--rail")),
      sidebarPresent: Boolean(sidebar),
      sidebarScrollWidth: sidebar ? sidebar.scrollWidth : null,
      sidebarClientWidth: sidebar ? sidebar.clientWidth : null,
      docScrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      chatTitle: norm(document.querySelector(".chat__title")?.textContent),
      locationHref: location.href,
    };
  })())`;
}

async function readChannelSnapshot(ctx) {
  return JSON.parse(await ctx.evaluate(channelSnapshotExpression()));
}

function findChannel(snap, label) {
  return snap.channels.find(
    (c) => c.label === label || String(c.ariaLabel || "").startsWith(`${label} (`),
  );
}

function findCrewTile(snap, name) {
  return snap.crewTiles.find((t) =>
    String(t.ariaLabel || "").startsWith(name),
  );
}

function channelIndexExpression(label) {
  return `(() => {
    const want = ${JSON.stringify(label)};
    return [...document.querySelectorAll(".sidebar .channel")].findIndex((btn) => {
      const name = (btn.querySelector(".channel__name")?.textContent || "").replace(/\\s+/g, " ").trim();
      return name === want || (btn.getAttribute("aria-label") || "").startsWith(want + " (");
    });
  })()`;
}

export default [
  {
    id: "sidebar-unread-badges-1440x900",
    title:
      "Sidebar channel and crew unread/@mention badges render, stay distinct from people counts, and clear when reading a channel",
    async run(ctx) {
      const setup = buildBadgeSeed();
      await ctx.seed(setup.seed, { width: 1440, height: 900 });
      await ctx.waitForSelector(".sidebar .channel", 4000);

      const checks = [];
      const snap = await readChannelSnapshot(ctx);
      const general = findChannel(snap, "General");
      const hangout = findChannel(snap, "Hangout");
      const secondTile = findCrewTile(snap, "Second Crew");
      const activeTile = findCrewTile(snap, "Crew Hangout");

      checks.push(
        assert(
          Boolean(general) &&
            general.active === true &&
            general.ariaCurrent === "true" &&
            general.unread === null &&
            general.mention === null &&
            !/unread/i.test(general.ariaLabel || ""),
          "Active General channel has no unread or mention badge",
          general,
        ),
      );
      checks.push(
        assert(
          Boolean(hangout) &&
            hangout.active === false &&
            hangout.unread &&
            hangout.unread.text === "2" &&
            /2 unread messages/i.test(hangout.unread.title || "") &&
            hangout.nameWeight >= 800 &&
            general.nameWeight < 800,
          "Inactive Hangout has a bold name and shows unread count badge 2",
          hangout,
        ),
      );
      checks.push(
        assert(
          Boolean(hangout?.mention) &&
            hangout.mention.text === "@" &&
            /1 unread mention/i.test(hangout.mention.title || ""),
          "Hangout shows the @ mention indicator for the message mentioning @Alex",
          hangout?.mention,
        ),
      );
      checks.push(
        assert(
          /, 2 unread messages, 1 mention\)/.test(hangout?.ariaLabel || ""),
          "Hangout aria-label announces unread count and mention count",
          { ariaLabel: hangout?.ariaLabel },
        ),
      );
      checks.push(
        assert(
          Boolean(hangout?.count) &&
            hangout.count.title === "People in this room" &&
            hangout.count.text !== hangout.unread?.text &&
            hangout.unread?.rect &&
            hangout.count?.rect &&
            hangout.unread.rect.right <= hangout.count.rect.left + 1,
          "Unread badge is a separate pill from the people-count chip",
          {
            unread: hangout?.unread,
            count: hangout?.count,
            badges: hangout?.badges,
          },
        ),
      );
      checks.push(
        assert(
          Boolean(hangout?.mention?.rect && hangout?.unread?.rect) &&
            hangout.mention.rect.width > 0 &&
            hangout.unread.rect.width > 0 &&
            hangout.mention.rect.right <= hangout.unread.rect.left + 1 &&
            hangout.mention.backgroundColor !== hangout.unread.backgroundColor,
          "Mention pill (@) and unread count pill are visually distinct and non-overlapping",
          {
            mention: hangout?.mention,
            unread: hangout?.unread,
          },
        ),
      );
      checks.push(
        assert(
          Boolean(secondTile) &&
            secondTile.active === false &&
            secondTile.badge &&
            secondTile.badge.text === "@" &&
            /\bcrew-tile__unread\b/.test(secondTile.badge.className) &&
            /\bcrew-tile__mention\b/.test(secondTile.badge.className) &&
            /, 3 unread messages, 1 mention/.test(secondTile.ariaLabel || "") &&
            /Switch to Second Crew/.test(secondTile.title || ""),
          "Non-active Second Crew tile shows aggregate unread mention badge and aria announcement",
          secondTile,
        ),
      );
      checks.push(
        assert(
          Boolean(activeTile) &&
            activeTile.active === true &&
            activeTile.badge === null &&
            !/unread/i.test(activeTile.ariaLabel || ""),
          "Active crew tile shows no unread badge",
          activeTile,
        ),
      );
      checks.push(
        assert(
          snap.docScrollWidth <= snap.innerWidth + 1 &&
            snap.sidebarScrollWidth <= snap.sidebarClientWidth + 1,
          "Expanded sidebar with badges has no horizontal overflow",
          {
            docScrollWidth: snap.docScrollWidth,
            innerWidth: snap.innerWidth,
            sidebarScrollWidth: snap.sidebarScrollWidth,
            sidebarClientWidth: snap.sidebarClientWidth,
          },
        ),
      );

      // --- Collapsed rail repeats the badges ---
      await ctx.click('button[aria-label="Collapse sidebar"]');
      const railReady = await ctx.waitFor(
        'document.querySelector(".sidebar--rail")',
        2500,
      );
      await ctx.sleep(150);
      const rail = await readChannelSnapshot(ctx);
      const railHangout = rail.railButtons.find((b) =>
        String(b.ariaLabel || "").startsWith("Hangout ("),
      );
      const railSecondCrew = rail.railButtons.find((b) =>
        String(b.ariaLabel || "").startsWith("Second Crew"),
      );
      const railGeneral = rail.railButtons.find((b) =>
        String(b.ariaLabel || "").startsWith("General ("),
      );
      checks.push(
        assert(
          railReady &&
            rail.railPresent &&
            Boolean(railHangout?.badge) &&
            railHangout.badge.text === "@" &&
            /\brail-btn__badge\b/.test(railHangout.badge.className) &&
            /\brail-btn__badge--mention\b/.test(railHangout.badge.className) &&
            /, 2 unread messages, 1 mention/.test(railHangout.ariaLabel || ""),
          "Collapsed rail Hangout button shows unread mention badge with aria announcement",
          railHangout ?? rail.railButtons,
        ),
      );
      checks.push(
        assert(
          Boolean(railSecondCrew?.badge) &&
            railSecondCrew.badge.text === "@" &&
            /\brail-btn__badge\b/.test(railSecondCrew.badge.className) &&
            /\brail-btn__badge--mention\b/.test(railSecondCrew.badge.className) &&
            /, 3 unread messages, 1 mention/.test(railSecondCrew.ariaLabel || "") &&
            Boolean(railGeneral) &&
            railGeneral.badge === null,
          "Collapsed rail crew tile shows aggregate unread badge while active General has none",
          { railSecondCrew, railGeneral },
        ),
      );
      await ctx.click('button[aria-label="Expand sidebar"]');
      const expandedAgain = await ctx.waitFor(
        '!document.querySelector(".sidebar--rail") && document.querySelector(".sidebar .channel")',
        2500,
      );
      await ctx.sleep(150);
      checks.push(
        assert(expandedAgain, "Sidebar expands back from the rail"),
      );

      // --- Open Hangout: badge clears and read state persists ---
      const hangoutIndex = await ctx.evaluate(channelIndexExpression("Hangout"));
      if (typeof hangoutIndex !== "number" || hangoutIndex < 0) {
        throw new Error("Hangout channel button not found before click");
      }
      await ctx.click(".sidebar .channel", hangoutIndex);
      const switched = await ctx.waitFor(
        `(() => {
          const btn = [...document.querySelectorAll(".sidebar .channel")].find((el) =>
            (el.querySelector(".channel__name")?.textContent || "").replace(/\\s+/g, " ").trim() === "Hangout"
          );
          return Boolean(btn && btn.classList.contains("channel--active"));
        })()`,
        4000,
      );
      const clearedLive = await ctx.waitFor(
        `(() => {
          const btn = [...document.querySelectorAll(".sidebar .channel")].find((el) =>
            (el.querySelector(".channel__name")?.textContent || "").replace(/\\s+/g, " ").trim() === "Hangout"
          );
          return Boolean(btn && !btn.querySelector(".channel__unread") && !btn.querySelector(".channel__mention"));
        })()`,
        3000,
      );
      const readPersisted = await ctx.waitFor(
        `(() => {
          try {
            const read = JSON.parse(localStorage.getItem(${JSON.stringify(CHAT_READ_KEY)}) || "{}");
            return Boolean(
              read[${JSON.stringify(ACTIVE_CREW_ID)}] &&
              read[${JSON.stringify(ACTIVE_CREW_ID)}].hangout >= ${setup.newestHangoutTime}
            );
          } catch { return false; }
        })()`,
        3000,
      );
      const afterOpen = await readChannelSnapshot(ctx);
      const afterHangout = findChannel(afterOpen, "Hangout");
      const storedAfterOpen = await ctx.readStorage(CHAT_READ_KEY);
      checks.push(
        assert(
          switched &&
            clearedLive &&
            afterHangout?.active === true &&
            afterHangout.unread === null &&
            afterHangout.mention === null &&
            /Chat · Hangout/.test(afterOpen.chatTitle || "") &&
            afterOpen.docScrollWidth <= afterOpen.innerWidth + 1,
          "Opening Hangout activates it, hides its badges, and loads Chat · Hangout without overflow",
          {
            switched,
            clearedLive,
            afterHangout,
            chatTitle: afterOpen.chatTitle,
            docScrollWidth: afterOpen.docScrollWidth,
            innerWidth: afterOpen.innerWidth,
          },
        ),
      );
      checks.push(
        assert(
          readPersisted &&
            storedAfterOpen?.[ACTIVE_CREW_ID]?.hangout >=
              setup.newestHangoutTime &&
            storedAfterOpen[ACTIVE_CREW_ID].hangout >
              setup.oldHangoutReadAt,
          "Opening Hangout persists an advanced crew.chatRead.v1 timestamp",
          {
            readPersisted,
            hangoutReadAt: storedAfterOpen?.[ACTIVE_CREW_ID]?.hangout ?? null,
            newestMessageTime: setup.newestHangoutTime,
            oldReadAt: setup.oldHangoutReadAt,
          },
        ),
      );

      // --- Leave Hangout: it stays read on return to General ---
      const generalIndex = await ctx.evaluate(channelIndexExpression("General"));
      if (typeof generalIndex !== "number" || generalIndex < 0) {
        throw new Error("General channel button not found before click");
      }
      await ctx.click(".sidebar .channel", generalIndex);
      const backToGeneral = await ctx.waitFor(
        `(() => {
          const btn = [...document.querySelectorAll(".sidebar .channel")].find((el) =>
            (el.querySelector(".channel__name")?.textContent || "").replace(/\\s+/g, " ").trim() === "General"
          );
          return Boolean(
            btn &&
            btn.classList.contains("channel--active") &&
            !btn.querySelector(".channel__unread") &&
            !btn.querySelector(".channel__mention")
          );
        })()`,
        4000,
      );
      await ctx.sleep(120);
      const finalSnap = await readChannelSnapshot(ctx);
      const finalHangout = findChannel(finalSnap, "Hangout");
      const finalGeneral = findChannel(finalSnap, "General");
      checks.push(
        assert(
          backToGeneral &&
            finalGeneral?.active === true &&
            finalGeneral.unread === null &&
            finalHangout?.active === false &&
            finalHangout.unread === null &&
            finalHangout.mention === null &&
            !/unread/i.test(finalHangout.ariaLabel || "") &&
            finalSnap.docScrollWidth <= finalSnap.innerWidth + 1,
          "Returning to General leaves Hangout read with no badges and no overflow",
          {
            backToGeneral,
            finalGeneral,
            finalHangout,
            docScrollWidth: finalSnap.docScrollWidth,
            innerWidth: finalSnap.innerWidth,
          },
        ),
      );

      return { checks };
    },
  },
  {
    id: "chat-system-join-line-1440x900",
    title:
      "System join line renders centered and small without avatar or speaker button while normal messages keep them",
    async run(ctx) {
      const now = Date.now();
      const messages = [
        {
          id: 401,
          text: "Ready for game night?",
          from: "Maya",
          self: false,
          time: now - 30000,
        },
        {
          id: 402,
          text: "Bella joined General",
          from: "Crew",
          self: false,
          time: now - 20000,
          system: true,
        },
        {
          id: 403,
          text: "Welcome Bella!",
          from: "Alex",
          self: true,
          time: now - 10000,
        },
      ];
      await ctx.seed(
        seedState({
          layout: "stack",
          lastChannel: "general",
          chatHistory: { [GENERAL_KEY]: messages },
        }),
        { width: 1440, height: 900 },
      );
      await ctx.waitForSelector(".chat__system", 4000);

      const info = JSON.parse(
        await ctx.evaluate(`JSON.stringify((() => {
          const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
          const num = (v) => {
            const n = parseFloat(v);
            return Number.isFinite(n) ? n : 0;
          };
          const rect = (el) => {
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, x: r.x, y: r.y };
          };
          const system = document.querySelector(".chat__system");
          const systemCs = system ? getComputedStyle(system) : null;
          const normal = [...document.querySelectorAll(".chat__msg")].find((el) =>
            (el.textContent || "").includes("Ready for game night?")
          );
          const normalCs = normal ? getComputedStyle(normal) : null;
          const secondNormal = [...document.querySelectorAll(".chat__msg")].find((el) =>
            (el.textContent || "").includes("Welcome Bella!")
          );
          const chat = document.querySelector(".chat");
          const list = document.querySelector(".chat__messages-inner");
          const children = list
            ? [...list.children].map((el) => ({
                className: el.className,
                text: norm(el.textContent).slice(0, 80),
              }))
            : [];
          const systemR = rect(system);
          const chatR = rect(chat);
          return {
            systemPresent: Boolean(system),
            systemText: system ? norm(system.textContent) : null,
            systemRole: system ? system.getAttribute("role") : null,
            systemHasAvatar: system
              ? Boolean(system.querySelector(".crow-avatar-frame, img, .crow-avatar"))
              : null,
            systemButtonCount: system ? system.querySelectorAll("button").length : null,
            systemSpeakCount: system ? system.querySelectorAll(".chat__speak").length : null,
            systemRect: systemR,
            chatRect: chatR,
            systemInsideChat: Boolean(
              systemR && chatR &&
              systemR.left >= chatR.left - 1 &&
              systemR.right <= chatR.right + 1
            ),
            systemTextAlign: systemCs ? systemCs.textAlign : null,
            systemAlignSelf: systemCs ? systemCs.alignSelf : null,
            systemFontSize: systemCs ? num(systemCs.fontSize) : null,
            systemColor: systemCs ? systemCs.color : null,
            normalPresent: Boolean(normal),
            normalText: normal ? norm(normal.textContent).slice(0, 120) : null,
            normalHasAvatar: normal
              ? Boolean(normal.querySelector(".crow-avatar-frame img, .crow-avatar"))
              : null,
            normalHasHead: normal ? Boolean(normal.querySelector(".chat__msg-head")) : null,
            normalHasSpeak: normal ? Boolean(normal.querySelector(".chat__speak")) : null,
            normalFontSize: normalCs ? num(normalCs.fontSize) : null,
            normalColor: normalCs ? normalCs.color : null,
            normalSpeakLabel: normal
              ? normal.querySelector(".chat__speak")?.getAttribute("aria-label") ?? null
              : null,
            secondNormalPresent: Boolean(secondNormal),
            secondNormalHasAvatar: secondNormal
              ? Boolean(secondNormal.querySelector(".crow-avatar-frame img, .crow-avatar"))
              : null,
            secondNormalHasSpeak: secondNormal
              ? Boolean(secondNormal.querySelector(".chat__speak"))
              : null,
            children,
            docScrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          };
        })())`),
      );

      const systemIndex = info.children.findIndex((c) =>
        /\bchat__system\b/.test(c.className),
      );
      const checks = [
        assert(
          info.systemPresent &&
            info.systemText === "Bella joined General" &&
            info.systemRole === "note",
          "System join entry renders as a chat__system note with its text",
          {
            systemPresent: info.systemPresent,
            systemText: info.systemText,
            systemRole: info.systemRole,
          },
        ),
        assert(
          info.systemHasAvatar === false &&
            info.systemButtonCount === 0 &&
            info.systemSpeakCount === 0 &&
            info.systemTextAlign === "center" &&
            info.systemAlignSelf === "center" &&
            info.systemFontSize > 0 &&
            info.normalFontSize > 0 &&
            info.systemFontSize < info.normalFontSize,
          "System line is centered, smaller than normal messages, and has no avatar or speaker button",
          {
            systemHasAvatar: info.systemHasAvatar,
            systemButtonCount: info.systemButtonCount,
            systemSpeakCount: info.systemSpeakCount,
            systemTextAlign: info.systemTextAlign,
            systemAlignSelf: info.systemAlignSelf,
            systemFontSize: info.systemFontSize,
            normalFontSize: info.normalFontSize,
          },
        ),
        assert(
          info.normalPresent &&
            info.secondNormalPresent &&
            info.normalHasAvatar &&
            info.secondNormalHasAvatar &&
            info.normalHasHead &&
            info.normalHasSpeak &&
            info.secondNormalHasSpeak &&
            info.normalSpeakLabel === "Speak message",
          "Normal messages keep their avatar, head, and speaker control around the system line",
          {
            normalHasAvatar: info.normalHasAvatar,
            normalHasHead: info.normalHasHead,
            normalHasSpeak: info.normalHasSpeak,
            secondNormalHasAvatar: info.secondNormalHasAvatar,
            secondNormalHasSpeak: info.secondNormalHasSpeak,
            normalSpeakLabel: info.normalSpeakLabel,
          },
        ),
        assert(
          systemIndex === 1 &&
            info.children.length === 3 &&
            /chat__msg/.test(info.children[0].className) &&
            /chat__msg/.test(info.children[2].className),
          "System line sits between the two normal messages in the chat list",
          { systemIndex, children: info.children },
        ),
        assert(
          info.systemInsideChat &&
            info.docScrollWidth <= info.innerWidth + 1,
          "System join line stays inside the chat column with no horizontal overflow",
          {
            systemRect: info.systemRect,
            chatRect: info.chatRect,
            systemInsideChat: info.systemInsideChat,
            docScrollWidth: info.docScrollWidth,
            innerWidth: info.innerWidth,
          },
        ),
      ];

      return { checks };
    },
  },
];
